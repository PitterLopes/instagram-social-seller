#!/usr/bin/env bash
# Registers this instance as three macOS login services (launchd agents): the dedicated Chrome, the panel and
# the worker. They start at login and come back if they die; the terminal is no longer part of the system.
#   scripts/launchd/install.sh <nome-da-instancia>      registra (ou atualiza) os três
#   scripts/launchd/install.sh <nome-da-instancia> remove  tira os três
# Logs: logs/launchd-<servico>.log dentro da pasta da instância. Para parar um serviço à mão:
#   launchctl bootout gui/$(id -u)/br.prospector.<nome>.<servico>
set -euo pipefail
NAME="${1:?informe o nome da instância, ex.: minhaempresa}"
ACTION="${2:-install}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
UID_NUM="$(id -u)"
mkdir -p "$AGENTS" "$ROOT/logs"
for SVC in chrome panel worker; do
  LABEL="br.prospector.$NAME.$SVC"
  PLIST="$AGENTS/$LABEL.plist"
  launchctl bootout "gui/$UID_NUM/$LABEL" >/dev/null 2>&1 || true
  if [ "$ACTION" = "remove" ]; then rm -f "$PLIST"; echo "removido $LABEL"; continue; fi
  cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$ROOT/scripts/launchd/run.sh</string><string>$SVC</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>$ROOT/logs/launchd-$SVC.log</string>
  <key>StandardErrorPath</key><string>$ROOT/logs/launchd-$SVC.log</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string><key>HOME</key><string>$HOME</string></dict>
</dict>
</plist>
PLIST
  launchctl bootstrap "gui/$UID_NUM" "$PLIST"
  echo "registrado $LABEL"
done
[ "$ACTION" = "remove" ] || launchctl list | grep "br.prospector.$NAME" || true
