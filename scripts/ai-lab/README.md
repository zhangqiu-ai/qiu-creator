# AI lab: isolated copy of the library for real-model tests (QC-271)

Folder: `/Users/feature/code/qiu-creator-ai-lab` (mode 700, outside every git repo; override with `AI_LAB_HOME`).

```sh
scripts/ai-lab/create.sh [--replace]        # clean base from ~/CreatorHub (read-only), outward links cut and verified
scripts/ai-lab/reset.sh [name]              # fresh working copy from the base (APFS clone); default name: main
scripts/ai-lab/start.sh [name] [port] [--online]   # dev service on the copy; default port 7430; offline by default
```

- The token is created on first start in `work/<name>/data/api-token`. Ports 7420 and 7421 are refused.
- Offline (default): the process runs under `sandbox-exec` with every outbound connection denied. `--online` lifts only that, for the real-model tests.
- Keychain is never used: the relay and publishing secrets are in memory, AI keys are read from `<lab>/ai-secrets.json` (mode 600, `{"<provider>": "<same string the Keychain holds>"}`), and setting or removing a key only edits that file.
- `sever.py` removes paired devices, relay certificates, push registrations, reminders, Bot tasks, publishing accounts and sends, old tokens, mounts and every unfinished or failed job; `verify-sever.py` checks it.
- Never put work titles or content in the repository.
