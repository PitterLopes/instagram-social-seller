#!/usr/bin/env bash
# Runs one service of this instance under launchd: chrome | panel | worker.
# Reads the instance's .env for the panel port and the Chrome port; the worker waits for Chrome before starting,
# so a reboot brings everything up in the right order without anyone typing a command.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:$PATH"
value() { sed -n "s/^$1=//p" .env 2>/dev/null | head -1 | tr -d '"' | tr -d "'" ; }
CDP_URL="$(value CHROME_CDP_URL)"; CDP_URL="${CDP_URL:-http://127.0.0.1:9222}"
CDP_PORT="${CDP_URL##*:}"; CDP_PORT="${CDP_PORT%%/*}"
case "${1:-}" in
  chrome)
    export CHROME_DEBUG_PORT="$CDP_PORT"
    HEADLESS="$(value CHROME_HEADLESS)"; export CHROME_HEADLESS="${CHROME_HEADLESS:-${HEADLESS:-false}}"
    exec "$ROOT/scripts/chrome-debug.sh"
    ;;
  panel)
    exec node "$ROOT/scripts/panel.mjs"
    ;;
  worker)
    # The worker drives the dedicated Chrome: give it up to 2 minutes to answer before the first job.
    for _ in $(seq 1 60); do
      curl -sf -m 2 "$CDP_URL/json/version" >/dev/null 2>&1 && break
      sleep 2
    done
    exec "$ROOT/node_modules/.bin/tsx" "$ROOT/src/worker/index.ts"
    ;;
  *)
    echo "uso: $0 chrome|panel|worker" >&2
    exit 2
    ;;
esac
