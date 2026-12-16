#!/usr/bin/env python3
"""Check an AI-lab database has nothing outward-facing left. Counts only."""
import sqlite3
import sys

ZERO = [
    "paired_devices", "device_certificates", "reminder_devices", "reminder_outbox",
    "reminder_rules", "reminder_goals", "bot_tasks", "publish_accounts",
    "publish_connections", "publish_relays", "publications", "api_tokens", "mounts",
]
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
bad = []
for t in ZERO:
    n = db.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
    print(f"{t}: {n}")
    if n:
        bad.append(t)
for t, where in [("background_jobs", "status!='succeeded'"), ("ai_jobs", "status!='succeeded'"),
                 ("import_jobs", "status!='succeeded'"),
                 ("memory_outbox", "status NOT IN ('done','withdrawn')"),
                 ("app_settings", "key IN ('relay','relay_tunnel') OR key LIKE 'reminder_local_sync:%'"),
                 ("works", "mount_id IS NOT NULL"), ("assets", "mount_id IS NOT NULL"),
                 ("assets", "path LIKE '/%' OR path LIKE '~%' OR path LIKE '%..%'")]:
    n = db.execute(f'SELECT count(*) FROM "{t}" WHERE {where}').fetchone()[0]
    print(f"{t} [{where[:30]}]: {n}")
    if n:
        bad.append(t)
if bad:
    print("NOT CLEAN:", bad)
    sys.exit(1)
print("clean")
