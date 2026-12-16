# AI lab: isolated copy of the library for real-model tests (QC-271)

Folder: `/Users/feature/code/qiu-creator-ai-lab` (mode 700, outside every git repo; override with `AI_LAB_HOME`).

```sh
scripts/ai-lab/create.sh [--replace]        # clean base from ~/CreatorHub (read-only), outward links cut and verified
scripts/ai-lab/reset.sh [name]              # fresh working copy from the base (APFS clone); default name: main
scripts/ai-lab/start.sh [name] [port] [--ai]   # dev service on the copy; default port 7430; offline unless --ai
```

- The token is created on first start in `work/<name>/data/api-token`. Ports 7420 and 7421 are refused.
- Always under `sandbox-exec`: only unix sockets and its own port are allowed. `--ai` also allows one local allowlist proxy (`proxy.mjs`) that tunnels HTTPS only to the AI providers' hostnames; refused hostnames go to `<lab>/work/<name>.denied.log`.
- Keychain: AI keys are read from it on demand, like the app. Setting or deleting a key only changes memory. Relay and publishing secrets are in memory. "Move to Trash" goes to `<copy>/.lab-trash`.
- `sever.py` removes paired devices, relay certificates, push registrations, reminders, Bot tasks, publishing accounts and sends, old tokens, mounts and every unfinished or failed job; `verify-sever.py` checks it.
- Never put work titles or content in the repository.
