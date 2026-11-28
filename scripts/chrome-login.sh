#!/usr/bin/env bash
# Opens the dedicated Chrome WITH a window, for logging in to Instagram or answering a challenge. The invisible Chrome
# (CHROME_HEADLESS=true) is stopped while the window is open; close the window (Cmd+Q) and it comes back on its own.
#   scripts/chrome-login.sh <nome-da-instancia>     ex.: scripts/chrome-login.sh minhaempresa
# Pause the browser queue in the panel first, so no job is half-way when Chrome stops.
set -euo pipefail
NAME="${1:?informe o nome da instância, ex.: minhaempresa}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="br.prospector.$NAME.chrome"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"
cd "$ROOT"
value() { sed -n "s/^$1=//p" .env 2>/dev/null | head -1 | tr -d '"' | tr -d "'" ; }
CDP_URL="$(value CHROME_CDP_URL)"; CDP_URL="${CDP_URL:-http://127.0.0.1:9222}"
PORT="${CDP_URL##*:}"; PORT="${PORT%%/*}"
restore() {
  if [ -f "$PLIST" ]; then
    launchctl bootstrap "gui/$UID_NUM" "$PLIST" 2>/dev/null || true
    echo "Chrome invisível de volta ($LABEL)."
  fi
}
trap restore EXIT
if [ -f "$PLIST" ]; then
  launchctl bootout "gui/$UID_NUM/$LABEL" >/dev/null 2>&1 || true
  sleep 2
fi
echo "Abrindo o Chrome da automação com janela. Faça o login no Instagram e feche a janela (Cmd+Q) quando terminar."
CHROME_HEADLESS=false CHROME_DEBUG_PORT="$PORT" "$ROOT/scripts/chrome-debug.sh"
