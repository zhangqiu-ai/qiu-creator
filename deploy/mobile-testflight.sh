#!/usr/bin/env bash
# Build, export, and upload the qiu-creator iOS/iPadOS app to TestFlight via asc CLI (QC-234).
# Usage:
#   deploy/mobile-testflight.sh [--group <group_id>] [--notes <text>] [--locale <locale>] [--build-number <n>] [--version <x.y.z>] [--skip-prebuild]
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ID="6844042066"
TEAM_ID="9465MM7HUA"
WORKSPACE="$REPO_ROOT/apps/mobile/ios/app.xcworkspace"
INFO_PLIST="$REPO_ROOT/apps/mobile/ios/app/Info.plist"
SCHEME="app"
EXPORT_OPTIONS="$REPO_ROOT/apps/mobile/.asc/ExportOptions.plist"

GROUP_ID=""
TEST_NOTES=""
LOCALE="zh-Hans"
BUILD_NUMBER=""
APP_VERSION=""
SKIP_PREBUILD=0

usage() {
  cat <<'EOF'
Usage: deploy/mobile-testflight.sh [options]

Options:
  --group <group_id>      TestFlight beta group ID or name to distribute to
  --notes <text>          "What to Test" release notes for TestFlight testers
  --locale <locale>       Locale for --notes (default: zh-Hans)
  --build-number <n>      Override CFBundleVersion / CURRENT_PROJECT_VERSION
  --version <x.y.z>       Override CFBundleShortVersionString / MARKETING_VERSION
  --skip-prebuild         Skip `expo prebuild --platform ios`
  -h, --help              Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --group)
      [[ $# -ge 2 ]] || { echo "Error: --group requires a value" >&2; exit 1; }
      GROUP_ID="$2"
      shift 2
      ;;
    --notes)
      [[ $# -ge 2 ]] || { echo "Error: --notes requires a value" >&2; exit 1; }
      TEST_NOTES="$2"
      shift 2
      ;;
    --locale)
      [[ $# -ge 2 ]] || { echo "Error: --locale requires a value" >&2; exit 1; }
      LOCALE="$2"
      shift 2
      ;;
    --build-number)
      [[ $# -ge 2 ]] || { echo "Error: --build-number requires a value" >&2; exit 1; }
      BUILD_NUMBER="$2"
      shift 2
      ;;
    --version)
      [[ $# -ge 2 ]] || { echo "Error: --version requires a value" >&2; exit 1; }
      APP_VERSION="$2"
      shift 2
      ;;
    --skip-prebuild)
      SKIP_PREBUILD=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Error: unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

for cmd in pnpm xcodebuild asc; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: required command not found in PATH: $cmd" >&2
    exit 1
  fi
done

if [[ ! -f "$EXPORT_OPTIONS" ]]; then
  echo "Error: ExportOptions.plist not found at $EXPORT_OPTIONS" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d /tmp/qiu-creator-testflight.XXXXXX)"
ARCHIVE_PATH="$TMP_DIR/app.xcarchive"
IPA_PATH="$TMP_DIR/app.ipa"

cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

export ASC_TELEMETRY_DISABLED=1

cd "$REPO_ROOT"

if [[ "$SKIP_PREBUILD" -eq 0 ]]; then
  echo "==> Running expo prebuild --platform ios"
  pnpm --filter @qiu-creator/mobile exec expo prebuild --platform ios
fi

if [[ ! -d "$WORKSPACE" ]]; then
  echo "Error: Xcode workspace not found at $WORKSPACE" >&2
  exit 1
fi

if [[ -n "$BUILD_NUMBER" || -n "$APP_VERSION" ]]; then
  if [[ ! -f "$INFO_PLIST" ]]; then
    echo "Error: Info.plist not found at $INFO_PLIST" >&2
    exit 1
  fi
  if [[ -n "$BUILD_NUMBER" ]]; then
    echo "==> Setting CFBundleVersion=$BUILD_NUMBER in Info.plist"
    /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD_NUMBER" "$INFO_PLIST"
  fi
  if [[ -n "$APP_VERSION" ]]; then
    echo "==> Setting CFBundleShortVersionString=$APP_VERSION in Info.plist"
    /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $APP_VERSION" "$INFO_PLIST"
  fi
fi

ARCHIVE_ARGS=(
  -workspace "$WORKSPACE"
  -scheme "$SCHEME"
  -configuration Release
  -sdk iphoneos
  -destination "generic/platform=iOS"
  -archivePath "$ARCHIVE_PATH"
  -allowProvisioningUpdates
  CODE_SIGN_STYLE=Automatic
  "DEVELOPMENT_TEAM=$TEAM_ID"
)

if [[ -n "$BUILD_NUMBER" ]]; then
  ARCHIVE_ARGS+=("CURRENT_PROJECT_VERSION=$BUILD_NUMBER")
fi

if [[ -n "$APP_VERSION" ]]; then
  ARCHIVE_ARGS+=("MARKETING_VERSION=$APP_VERSION")
fi

echo "==> Archiving iOS Release build"
xcodebuild archive "${ARCHIVE_ARGS[@]}"

echo "==> Exporting IPA via asc xcode export"
asc xcode export \
  --archive-path "$ARCHIVE_PATH" \
  --export-options "$EXPORT_OPTIONS" \
  --ipa-path "$IPA_PATH" \
  --overwrite \
  --timeout 15m \
  --xcodebuild-flag=-allowProvisioningUpdates

PUBLISH_ARGS=(
  --app "$APP_ID"
  --ipa "$IPA_PATH"
  --poll-interval 30s
  --timeout 60m
)

if [[ -n "$GROUP_ID" ]]; then
  PUBLISH_ARGS+=(--group "$GROUP_ID" --wait)
  if [[ -n "$TEST_NOTES" ]]; then
    PUBLISH_ARGS+=(--test-notes "$TEST_NOTES" --locale "$LOCALE")
  fi
else
  PUBLISH_ARGS+=(--upload-only)
  if [[ -n "$TEST_NOTES" ]]; then
    echo "==> Note: skipping --test-notes and --locale in --upload-only mode (requires --group)"
  fi
fi

echo "==> Publishing IPA to TestFlight (App ID: $APP_ID)"
asc publish testflight "${PUBLISH_ARGS[@]}"

echo "==> TestFlight upload complete."
