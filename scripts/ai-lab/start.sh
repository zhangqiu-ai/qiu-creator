#!/bin/bash
# Start the dev service on a working copy. Refuses anything outside the lab.
# Usage: scripts/ai-lab/start.sh [name] [port] [--ai]   (default: main, 7430, offline)
# The service always runs under a macOS sandbox that denies every outbound
# connection except unix sockets, its own port and, with --ai, one local
# allowlist proxy (proxy.mjs) that tunnels HTTPS only to the AI providers'
# hostnames and logs every refused hostname to <lab>/work/<name>.denied.log.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
NAME="${1:-main}"
PORT="${2:-7430}"
MODE="${3:-offline}"
case "$MODE" in offline|--ai) ;; *) lab_fail "third argument must be --ai (or omitted)" ;; esac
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
PROFILE="$LABPATH/work/$NAME.sb"
RULES='(allow network-outbound (remote unix-socket))'
if [ "$MODE" = "--ai" ]; then
  PROXY_PORT=$((PORT + 1000))
  HOSTS="$LABPATH/work/$NAME.hosts"
  DENIED="$LABPATH/work/$NAME.denied.log"
  printf '%s\n' generativelanguage.googleapis.com api.anthropic.com api.openai.com > "$HOSTS"
  : > "$DENIED"
  # Upstream: the macOS proxy setting, when one is on (read from scutil).
  UPSTREAM="$(scutil --proxy | awk '/HTTPSEnable : 1/{e=1} /HTTPSPort/{p=$3} END{if(e) print p}')"
  node "$HERE/proxy.mjs" "$PROXY_PORT" "$HOSTS" "$DENIED" $UPSTREAM &
  PROXY_PID=$!
  trap 'kill $PROXY_PID 2>/dev/null' EXIT
  RULES="$RULES
(allow network-outbound (remote ip \"localhost:$PROXY_PORT\"))"
  export HTTPS_PROXY="http://127.0.0.1:$PROXY_PORT" HTTP_PROXY="http://127.0.0.1:$PROXY_PORT"
  export https_proxy="$HTTPS_PROXY" http_proxy="$HTTP_PROXY" NODE_USE_ENV_PROXY=1
  export AI_LAB_HOSTS_FILE="$HOSTS"
  unset NO_PROXY no_proxy
else
  unset HTTPS_PROXY HTTP_PROXY https_proxy http_proxy ALL_PROXY NODE_USE_ENV_PROXY
fi
cat > "$PROFILE" <<EOF
(version 1)
(allow default)
(deny network-outbound)
$RULES
(allow network-outbound (remote ip "localhost:$PORT"))
EOF
# No exec: the trap must stop the proxy when the service ends.
sandbox-exec -f "$PROFILE" node --import tsx scripts/ai-lab-server.ts
