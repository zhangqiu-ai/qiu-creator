#!/bin/bash
# Start the dev service on a working copy. Refuses anything outside the lab.
# Usage: scripts/ai-lab/start.sh [name] [port] [--online]   (default: main, 7430, offline)
# Offline (default): the process runs under a macOS sandbox profile that denies
# every outbound connection except unix sockets and its own port, so nothing
# can leave the Mac. --online lifts only that network rule, for the real-model
# tests (AI calls then go out; every other outward path is still cut in the
# copy and in the server's options).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
NAME="${1:-main}"
PORT="${2:-7430}"
MODE="${3:-offline}"
case "$MODE" in offline|--online) ;; *) lab_fail "third argument must be --online (or omitted)" ;; esac
case "$NAME" in *[!A-Za-z0-9_-]*|"") lab_fail "name must be letters, digits, - or _" ;; esac
case "$PORT" in *[!0-9]*|"") lab_fail "port must be a number" ;; esac
[ "$PORT" != 7420 ] && [ "$PORT" != 7421 ] || lab_fail "ports 7420 and 7421 belong to the real service"
HOME_DIR="$LAB/work/$NAME"
[ -d "$HOME_DIR/data" ] || lab_fail "no work copy '$NAME'; run reset.sh $NAME"
# The folder must really be under the lab (symlinks resolved) and not the real library.
REALPATH="$(cd "$HOME_DIR" && pwd -P)"
LABPATH="$(cd "$LAB" && pwd -P)"
case "$REALPATH" in "$LABPATH"/work/*) ;; *) lab_fail "CREATORHUB_HOME is not under $LABPATH" ;; esac
unset CREATORHUB_LAUNCHED_BY CREATORHUB_LOOPX_DIR CREATORHUB_TOKEN
export CREATORHUB_HOME="$REALPATH"
export CREATORHUB_PORT="$PORT"
export CREATORHUB_HOST=127.0.0.1
export CREATORHUB_RELAY=off
export AI_LAB_HOME="$LABPATH"
cd "$HERE/../../services/mac-server"
if [ "$MODE" = "--online" ]; then
  echo "ai-lab: ONLINE mode, AI calls can leave the Mac" >&2
  exec node --import tsx scripts/ai-lab-server.ts
fi
PROFILE="$LABPATH/work/$NAME.sb"
cat > "$PROFILE" <<EOF
(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote unix-socket))
(allow network-outbound (remote ip "localhost:$PORT"))
EOF
exec sandbox-exec -f "$PROFILE" node --import tsx scripts/ai-lab-server.ts
