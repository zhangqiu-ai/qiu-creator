# Shared by the ai-lab scripts. Sourced, not run.
LAB="${AI_LAB_HOME:-/Users/feature/code/qiu-creator-ai-lab}"
REAL="$HOME/CreatorHub"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

lab_fail() { echo "ai-lab: $*" >&2; exit 1; }

# The lab folder must be outside every git repository and private.
lab_check_dir() {
  case "$LAB" in
    "$REAL"|"$REAL"/*) lab_fail "the lab folder must not be inside $REAL" ;;
  esac
  mkdir -p "$LAB"
  chmod 700 "$LAB"
  if git -C "$LAB" rev-parse --git-dir >/dev/null 2>&1; then
    lab_fail "$LAB is inside a git repository"
  fi
}
