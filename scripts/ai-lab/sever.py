#!/usr/bin/env python3
"""Cut every outward-facing record out of an AI-lab copy of the library.

Runs on the copy's database BEFORE the service ever opens it. Never touches
the Keychain and never reads ~/CreatorHub. Prints counts only, no content.
"""
import json
import sqlite3
import sys

CLEAR = [
    # paired phones, relay certificates, push registrations
    "paired_devices", "device_certificates", "reminder_devices", "reminder_outbox",
    "reminder_events", "reminder_decisions", "reminder_rules", "reminder_goals",
    # Bot schedule
    "bot_tasks",
    # publishing accounts and sends
    "publish_accounts", "publish_connections", "publish_relays", "publications",
    "publish_image_cache",
    # old API tokens, their activity, replayable idempotency records
    "api_tokens", "token_activity", "idempotency_records",
    # external folders
    "mounts",
]
# Unfinished or failed work that would be retried (and billed) on start.
QUEUES = [
    ("background_jobs", "status NOT IN ('succeeded')"),
    ("ai_jobs", "status NOT IN ('succeeded')"),
    ("import_jobs", "status NOT IN ('succeeded')"),
    ("memory_outbox", "status NOT IN ('done','withdrawn')"),
]
SETTINGS_DROP = ["relay", "relay_tunnel", "reminder_local_sync:%"]


def main(path: str) -> None:
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys=OFF")
    report: dict[str, int] = {}
    with db:
        for table in CLEAR:
            report[table] = db.execute(f'DELETE FROM "{table}"').rowcount
        for table, where in QUEUES:
            report[table + " (open/failed)"] = db.execute(
                f'DELETE FROM "{table}" WHERE {where}'
            ).rowcount
        for key in SETTINGS_DROP:
            n = db.execute("DELETE FROM app_settings WHERE key LIKE ?", (key,)).rowcount
            report["app_settings:" + key] = n
        # Works and assets must not point outside the copy.
        db.execute("UPDATE works SET mount_id=NULL WHERE mount_id IS NOT NULL")
        db.execute("UPDATE assets SET mount_id=NULL WHERE mount_id IS NOT NULL")
    db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    ok = db.execute("PRAGMA integrity_check").fetchone()[0]
    fk = db.execute("PRAGMA foreign_key_check").fetchall()
    db.close()
    print(json.dumps({"removed": report, "integrity": ok, "fk_violations": len(fk)}, indent=1))
    if ok != "ok":
        sys.exit(1)


if __name__ == "__main__":
    main(sys.argv[1])
