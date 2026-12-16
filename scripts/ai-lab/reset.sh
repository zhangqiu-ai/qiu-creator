#!/bin/bash
# (Re)create a working copy from the clean base with an APFS clone.
# Usage: scripts/ai-lab/reset.sh [name]   (default name: main)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
lab_check_dir
NAME="${1:-main}"
case "$NAME" in *[!A-Za-z0-9_-]*|"") lab_fail "name must be letters, digits, - or _" ;; esac
[ -d "$LAB/base/data" ] || lab_fail "no base yet; run create.sh first"
DEST="$LAB/work/$NAME"
if pgrep -f "ai-lab-server.ts" >/dev/null 2>&1 && [ -f "$DEST/.pid" ] && kill -0 "$(cat "$DEST/.pid")" 2>/dev/null; then
  lab_fail "work copy '$NAME' is running (pid $(cat "$DEST/.pid")); stop it first"
fi
mkdir -p "$LAB/work"; chmod 700 "$LAB/work"
rm -rf "$LAB/work/$NAME"
cp -c -R "$LAB/base" "$DEST"
chmod 700 "$DEST"
# Never inherited from the base: the token is created fresh on first start.
rm -f "$DEST/data/api-token" "$DEST/.created-at"
echo "work copy ready: $DEST"
