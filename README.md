# diff-faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/quick-kestrel-50/diff-faster/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/quick-kestrel-50/diff-faster/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast drop-in replacement for make.fun's own makefun-diff 1.0.0: `solve.js`
answers two texts with exactly the same patch — the same Myers greedy
search (furthest point on each diagonal, the deletion winning every tie),
the same common prefix/suffix trim, the same hunks and the same `%` marker
for a line with no trailing newline — but the search runs on integers
instead of strings. Every distinct line is hashed to a small id once, the
search runs on typed arrays with no per-step allocation, and the only
history kept is the furthest-x table, one compact row per edit distance,
which the backtrack reads to rebuild the one winning script.

`main.ts` is the program the harness runs: it reads every case from
`/input/cases.json`, answers each one alone with `run()` from `solve.js`,
and writes `/output/answers.json`.

Made for the make.fun bounty
[Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126).
