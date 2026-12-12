"""A single bounded transaction against the local LoopX CLI, inside the sandbox."""

import contextlib
import fcntl
import io
import json
import re
import subprocess
import sys
from pathlib import Path
from uuid import UUID

from loopx import __version__
from loopx.entrypoint import main

GOAL = "creator-jobs"
AGENT = "creator-bot"


def require(condition, stage):
    if not condition:
        raise RuntimeError(stage)


def cli(*args):
    output = io.StringIO()
    with contextlib.redirect_stdout(output):
        code = main(["--format", "json", *args, "--goal-id", GOAL])
    result = json.loads(output.getvalue())
    require(code == 0 and result.get("ok") is True and result.get("goal_id") == GOAL,
            " ".join(args[:2]))
    return result


def prepare():
    project = Path("project")
    project.mkdir(exist_ok=True)
    if not Path(".loopx/registry.global.json").exists():
        created = cli("bootstrap", "--project", "project", "--objective",
                      "Track local jobs through settlement with outcome and SHA-256 evidence")
        require(created["storage_selection"]["provider"] == "sqlite", "storage")
    # Registration is idempotent, including recovery after an interrupted bootstrap.
    registered = cli("register-agent", "--agent-id", AGENT, "--execute")
    require(AGENT in registered["registered_agents"], "registration")


def current(todo_id):
    detail = cli("todo", "list", "--todo-id", todo_id)
    require(detail["source"] == "sqlite_v0" and detail["todo"]["todo_id"] == todo_id,
            "current Todo")
    return detail["todo"]


def lookup_id(job):
    # Before the first bootstrap there is no Goal to query. Do not recreate a lost registry.
    if not Path(".loopx/registry.global.json").exists():
        require(not Path("project/.loopx/registry.json").exists(), "missing global registry")
        return None
    operation = "job-" + job
    receipt = cli("todo", "receipt", "--operation-id", operation)
    require(receipt["source_authority"] == "sqlite_v0" and
            receipt["operation_id"] == operation, "job receipt source")
    if receipt["status"] == "missing":
        return None
    require(receipt["status"] == "found" and len(receipt["receipts"]) == 1, "job receipt")
    return receipt["receipts"][0]["todo_id"]


def inspect(job):
    todo_id = lookup_id(job)
    require(todo_id is not None, "missing job")
    todo = current(todo_id)
    lease = cli("task-lease", "inspect", "--todo-id", todo_id)
    return dict(todo_id=todo_id, status=todo["status"], owner=todo.get("claimed_by"),
                note=todo.get("note"), evidence=todo.get("evidence"),
                receipt=todo.get("completion_receipt_id"), active=lease["active"],
                acquired=lease["lease"].get("acquired_at"))


def transition(job, outcome=None, digest=None, *, reconcile=False):
    if outcome is None:
        prepare()
        created = cli("todo", "add", "--operation-id", "job-" + job, "--role", "agent",
                      "--text", "Record final outcome for job " + job)
        todo_id = created["todo_id"]
    else:
        # Never manufacture a missing job to acknowledge a finish request.
        todo_id = lookup_id(job)
        if todo_id is None:
            require(reconcile, "missing job")
            return "absent"
    # A replayed add receipt describes creation, never current ownership or status.
    todo = current(todo_id)
    evidence = "sha256:" + digest if digest else None
    if todo["status"] == "done":
        if (outcome is not None and todo.get("completion_receipt_id") and
                todo.get("note") == outcome and todo.get("evidence") == evidence):
            return "settled"
        require(reconcile, "already settled")
        return "conflict"
    if todo["status"] != "open" or todo.get("claimed_by") not in (None, AGENT):
        require(reconcile, "ownership")
        return "conflict"
    # Reconciliation can resume between add, claim and update. It only records
    # the caller's terminal result and never launches the underlying work.
    if outcome is not None and not reconcile:
        require(todo.get("claimed_by") == AGENT and todo.get("note") == "running", "progress")
    target = ["--todo-id", todo_id, "--agent-id", AGENT]
    # A fresh claim checks the live lease, including after expiry or process death.
    claim = cli("todo", "claim", *target, "--claimed-by", AGENT, "--ttl-seconds", "86400")
    require(claim["execution_managed"] and claim["claimed_by"] == AGENT and
            claim["handoff_mode"] == "hard_lease", "claim")
    proof = [*target, "--claim-operation-id", claim["claim_operation_id"]]
    if outcome is None:
        if todo.get("note") != "running":
            cli("todo", "update", *proof, "--note", "running")
            require(current(todo_id).get("note") == "running", "progress")
        return
    done = cli("todo", "complete", *proof, "--note", outcome, "--evidence", evidence,
               "--no-follow-up")
    require(done["status"] == "done" and done["completion_receipt_id"] and
            done["terminal_decision"]["next_lease"]["status"] == "released", "completion")
    saved = current(todo_id)
    require(saved["status"] == "done" and saved["note"] == outcome and
            saved["evidence"] == evidence and
            saved.get("completion_receipt_id") == done["completion_receipt_id"], "evidence")
    return "settled"


def run(action, job, *args):
    require(str(UUID(job)) == job, "job id")
    require(sys.version_info[:3] == (3, 11, 15) and __version__ == "2.4.2", "version")
    versions = subprocess.check_output(
        ["node", "-p", "process.version + '/' + process.versions.sqlite"], timeout=5)
    require(versions.strip() == b"v22.23.3/3.51.3", "Node/SQLite")
    with open("worker.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if action == "inspect" and not args:
            print(json.dumps(inspect(job)))
        elif action == "claim" and not args:
            transition(job)
        elif action in ("finish", "reconcile") and len(args) == 2:
            outcome, digest = args
            require(outcome in ("succeeded", "cancelled", "failed") and
                    re.fullmatch("[0-9a-f]{64}", digest), "settlement")
            result = transition(job, outcome, digest, reconcile=action == "reconcile")
            if action == "reconcile":
                print(result)
        else:
            raise ValueError("invalid command")


if __name__ == "__main__":
    run(*sys.argv[1:])
