// diff-faster: a fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly makefun-diff 1.0.0's diffPatch({ old, new }):
// the same Myers greedy search (furthest point on each diagonal, the
// deletion winning every tie), the same common prefix/suffix trim, the same
// hunks (3 kept lines of context, runs at most 6 kept lines apart sharing a
// hunk) and the same "%" marker for a line with no trailing newline.
//
// Speed comes from doing the same search on integers instead of strings:
// every distinct line is hashed to a small id once (a line is its text plus
// whether it ends in "\n"), the search runs on Int32Arrays with no per-step
// allocation, and the only history kept is the furthest-x table, one
// Uint16Array row per edit distance, which the backtrack reads to rebuild
// the one winning script. No other shortcut is taken: the search visits
// exactly the states the reference visits, in the same order.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;

// Reused across run() calls in one process (the harness answers 4 cases
// in a row): the furthest-x working array and the per-distance trace.
let vBuf = null;
let vCap = 0;
let traceBuf = null;
let traceCap = 0;
let traceIs16 = true;

function ensureV(size) {
  if (vCap < size) {
    vBuf = new Int32Array(size);
    vCap = size;
  }
  return vBuf;
}

function ensureTrace(size, use16) {
  if (traceCap < size || traceIs16 !== use16) {
    const next = use16 ? new Uint16Array(size) : new Int32Array(size);
    if (traceBuf !== null && traceIs16 === use16) next.set(traceBuf.subarray(0, Math.min(traceCap, size)));
    traceBuf = next;
    traceCap = size;
    traceIs16 = use16;
  }
  return traceBuf;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;

  // Lines as ids: a line is its text plus whether it ends in "\n" (the last
  // line of a text may not). Two maps keep those namespaces apart, so the
  // bare last line "a" and the terminated line "a\n" never share an id.
  const midMap = new Map();
  const lastMap = new Map();
  let nextId = 0;

  const oldParts = oldText.split('\n');
  const newParts = newText.split('\n');
  const oldLast = oldParts.length - 1;
  const newLast = newParts.length - 1;
  const a = new Int32Array(oldParts.length);
  const b = new Int32Array(newParts.length);
  let n = 0;
  for (let i = 0; i < oldLast; i++) {
    let id = midMap.get(oldParts[i]);
    if (id === undefined) { id = nextId++; midMap.set(oldParts[i], id); }
    a[n++] = id;
  }
  if (oldParts[oldLast] !== '') {
    let id = lastMap.get(oldParts[oldLast]);
    if (id === undefined) { id = nextId++; lastMap.set(oldParts[oldLast], id); }
    a[n++] = id;
  }
  let m = 0;
  for (let j = 0; j < newLast; j++) {
    let id = midMap.get(newParts[j]);
    if (id === undefined) { id = nextId++; midMap.set(newParts[j], id); }
    b[m++] = id;
  }
  if (newParts[newLast] !== '') {
    let id = lastMap.get(newParts[newLast]);
    if (id === undefined) { id = nextId++; lastMap.set(newParts[newLast], id); }
    b[m++] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const N = n - prefix - suffix;
  const M = m - prefix - suffix;
  const aMid = a.subarray(prefix, n - suffix);
  const bMid = b.subarray(prefix, m - suffix);

  // The edit script of the middle, as runs [{ kind, count }] in order.
  // Reversed segments are collected first, then reversed and merged.
  const rev = [];
  const pushRev = (kind, count) => { if (count > 0) rev.push(kind, count); };

  if (N === 0) {
    pushRev(INSERT, M);
  } else if (M === 0) {
    pushRev(DELETE, N);
  } else {
    // Myers's greedy search on the middle, in counts: V[k] is the old
    // lines consumed after d edits and the snake on diagonal k (x - y).
    const off = N + M + 1;
    const V = ensureV(2 * (N + M) + 3);
    V.fill(-1);
    // The trace: row d holds V_d[k] for k = -d, -d+2, ..., d, packed as
    // (d+1) entries at offset d*(d+1)/2; the sentinel is 0xFFFF (Uint16,
    // x <= N < 65534) or -1 (Int32, for very long texts).
    const use16 = N < 65534;
    const TSENT = use16 ? 0xffff : -1;
    let trace = ensureTrace(1024, use16);
    const traceAt = (d, k) => trace[(d * (d + 1) >> 1) + ((k + d) >> 1)];

    // d = 0: the snake from (0, 0).
    let x = 0;
    let y = 0;
    while (x < N && y < M && aMid[x] === bMid[y]) { x++; y++; }
    V[off] = x;
    trace[0] = x;
    let D = -1;
    let kF = 0;
    if (x === N && y === M) {
      D = 0;
      kF = 0;
    } else {
      let tbase = 1;
      outer: for (let d = 1; d <= N + M; d++) {
        if (tbase + d + 1 > traceCap) {
          let nc = traceCap === 0 ? 1024 : traceCap;
          while (nc < tbase + d + 1) nc *= 2;
          trace = ensureTrace(nc, use16);
        }
        let ti = tbase;
        for (let k = -d; k <= d; k += 2) {
          const vi = k + off;
          const vd = V[vi - 1];
          const vn = V[vi + 1];
          // Deletion: one old line past the (d-1)-point on k-1, when there
          // is an old line to delete. Insertion: one new line past the
          // (d-1)-point on k+1, when there is a new line to insert. The
          // deletion wins when both reach the same point into the old text.
          let xx = vd >= 0 && vd < N ? vd + 1 : -1;
          const xi = vn >= 0 && vn - k - 1 < M ? vn : -1;
          if (xx < 0) {
            if (xi < 0) { V[vi] = -1; trace[ti++] = TSENT; continue; }
            xx = xi;
          } else if (xi > xx) {
            xx = xi;
          }
          let yy = xx - k;
          while (xx < N && yy < M && aMid[xx] === bMid[yy]) { xx++; yy++; }
          V[vi] = xx;
          trace[ti++] = xx;
          if (xx === N && yy === M) { D = d; kF = k; break outer; }
        }
        tbase += d + 1;
      }
      if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
    }

    // Backtrack from (D, kF, N, M): at each step the stored (d-1)-values
    // say which predecessor the forward search took, and the snake length
    // is the gap between the step's edit and its stored furthest point.
    let k = kF;
    let X = N;
    for (let d = D; d >= 1; d--) {
      // The predecessor diagonals k-1 and k+1 of row d-1 exist only
      // inside that row's range; outside it the packed trace would read
      // a neighbouring row, so out-of-range predecessors are absent.
      const vd = k - 1 >= -(d - 1) ? traceAt(d - 1, k - 1) : TSENT;
      const vn = k + 1 <= d - 1 ? traceAt(d - 1, k + 1) : TSENT;
      const xDel = vd !== TSENT && vd < N ? vd + 1 : -1;
      const xIns = vn !== TSENT && vn - k - 1 < M ? vn : -1;
      const isDel = xDel >= 0 && xDel >= xIns;
      const xs = isDel ? xDel : xIns;
      pushRev(KEEP, X - xs);
      pushRev(isDel ? DELETE : INSERT, 1);
      if (isDel) { k = k - 1; X = vd; } else { k = k + 1; X = vn; }
    }
    pushRev(KEEP, X); // the d = 0 snake, from (0, 0) to (V_0[0], V_0[0])
  }

  // Forward runs, adjacent runs of one kind merged.
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // The change runs: each a stretch of deletions and insertions between
  // two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let r = 0; r < runs.length; r++) {
    const kind = runs[r][0];
    const count = runs[r][1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) {
        out.push(at < oldLast ? `=${oldParts[at]}\n` : `=${oldParts[at]}\n%\n`);
      }
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push(idx < oldLast ? `-${oldParts[idx]}\n` : `-${oldParts[idx]}\n%\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push(idx < newLast ? `+${newParts[idx]}\n` : `+${newParts[idx]}\n%\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) {
      out.push(at < oldLast ? `=${oldParts[at]}\n` : `=${oldParts[at]}\n%\n`);
    }
  }
  return out.join('');
}
