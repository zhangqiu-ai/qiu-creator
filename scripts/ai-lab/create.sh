#!/bin/bash
# Build the clean base copy of the library for AI hands-on tests.
# Reads ~/CreatorHub only (SQLite online backup + APFS clones); the service
# keeps running and nothing under ~/CreatorHub is written.
# Usage: scripts/ai-lab/create.sh [--replace]
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
lab_check_dir
[ -d "$REAL/data" ] || lab_fail "no library at $REAL"
if [ -e "$LAB/base" ]; then
  [ "${1:-}" = "--replace" ] || lab_fail "base already exists; pass --replace to rebuild it (work copies are kept)"
fi

TMP="$LAB/base.tmp"
rm -rf "$TMP"
mkdir -p "$TMP/data"
chmod 700 "$TMP" "$TMP/data"

# 1. Consistent database snapshot first (online backup API, read-only source)...
python3 - "$REAL/data/creatorhub.sqlite" "$TMP/data/creatorhub.sqlite" <<'PY'
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst)
ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
dst.execute("PRAGMA journal_mode=DELETE")
dst.close(); src.close()
if ok != "ok":
    sys.exit("integrity_check failed: " + ok)
PY
# 2. ...then the files, so every row in the snapshot has its file.
cp -c -R "$REAL/library" "$TMP/library"
cp -c -R "$REAL/models" "$TMP/models"
mkdir -p "$TMP/cache"
for d in thumbnails work-thumbnails media-variants; do
  [ -d "$REAL/cache/$d" ] && cp -c -R "$REAL/cache/$d" "$TMP/cache/$d"
done
[ -f "$REAL/memory-revocations.sqlite" ] && cp -c "$REAL/memory-revocations.sqlite" "$TMP/memory-revocations.sqlite"
# Deliberately NOT copied: api-token, media-signing.key, service-owner.sqlite*,
# backups, incoming, uploads, cache/publishing, cache/ai-images.
chmod -R go-rwx "$TMP"

# 3. Cut everything outward-facing, then prove it.
python3 "$HERE/sever.py" "$TMP/data/creatorhub.sqlite"
python3 "$HERE/verify-sever.py" "$TMP/data/creatorhub.sqlite"

rm -rf "$LAB/base"
mv "$TMP" "$LAB/base"
date -u +%FT%TZ > "$LAB/base/.created-at"
echo "base ready: $LAB/base ($(du -sh "$LAB/base" | cut -f1) apparent)"
