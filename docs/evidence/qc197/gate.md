# QC-197 閘門摘要

`pnpm gate`，worktree `qiu-creator-qc197`，2026-12-04 14:01。

```text
gate: static checks and the e2e build; load 11.06
gate: waiting: /private/tmp/claude-501/qc-fullsuite.lock is held: gate QC-126 gate /Users/feature/code/qiu-creator-qc198 2026-12-04T20:57:05.106Z pid 34525
gate: waiting: load 15.8 ≥ 15
gate: waiting: load 16.8 ≥ 15
gate: waiting: load 15.9 ≥ 15
gate: waiting: load 17.0 ≥ 15
gate: waiting: load 15.9 ≥ 15
gate: waiting: load 15.8 ≥ 15
gate: waiting: load 16.0 ≥ 15
gate: waiting: load 16.2 ≥ 15
gate: waiting: load 15.2 ≥ 15
gate: waiting: /private/tmp/claude-501/qc-fullsuite.lock is held: gate QC-126 gate /Users/feature/code/qiu-creator-qc198 2026-12-04T20:57:05.106Z pid 34525
gate: summary
gate:   ok   typecheck     48 s  load 11.06 → 12.10
gate:   ok   lint          88 s  load 11.06 → 10.38
gate:   ok   format        33 s  load 11.06 → 13.39
gate:   ok   e2e build      0 s  load 11.06 → 11.06
gate:   ok   unit          58 s  load 7.23 → 10.63  1846 passed / 0 failed / 1846 total, 12 packages
gate:   ok   e2e         1373 s  load 10.63 (when the lanes started) → 13.69  normal passed: 239 passed, 0 failed, 0 flaky, 11 skipped, 250 total; 933 s on 3 workers; v1 passed: 173 passed, 0 failed, 0 flaky, 10 skipped, 183 total; 404 s on 3 workers; motion passed: 239 passed, 0 failed, 0 flaky, 11 skipped, 250 total; 1373 s on 3 workers
gate:   2341 s in all
e2e/run:   v1 lane leaves out (e2e/v1-lane.json): 40 v2 only, 0 known (the v1 fallback does not support them; 0 in principle); normal and motion leave out 13 v1 only
```
