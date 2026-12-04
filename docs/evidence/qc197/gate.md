# QC-197 閘門摘要

`pnpm gate`，worktree `qiu-creator-qc197`，退修後、rebase 到 origin/main（含 QC-198）之後，2026-12-04 15:42。

```text
gate: static checks and the e2e build; load 3.94
gate: summary
gate:   ok   typecheck     18 s  load 3.94 → 4.74
gate:   ok   lint          38 s  load 3.94 → 4.94
gate:   ok   format        13 s  load 3.94 → 4.71
gate:   ok   e2e build      0 s  load 3.94 → 3.94
gate:   ok   unit          43 s  load 4.94 → 10.22  1853 passed / 0 failed / 1853 total, 13 packages
gate:   ok   e2e         1402 s  load 10.22 (when the lanes started) → 19.44  normal passed: 241 passed, 0 failed, 0 flaky, 11 skipped, 252 total; 945 s on 3 workers; v1 passed: 175 passed, 0 failed, 0 flaky, 10 skipped, 185 total; 453 s on 3 workers; motion passed: 241 passed, 0 failed, 0 flaky, 11 skipped, 252 total; 1402 s on 3 workers
gate:   1483 s in all
e2e/run:   v1 lane leaves out (e2e/v1-lane.json): 40 v2 only, 0 known (the v1 fallback does not support them; 0 in principle); normal and motion leave out 13 v1 only
```

第一次閘門（退修前、rebase 前）也全綠：normal 239／v1 173／motion 239 passed，0 failed。
