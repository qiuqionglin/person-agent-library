#!/bin/bash
set -eu
if [ "$(uname -s)" != Darwin ] || [ "$#" -ne 1 ]; then
  echo '用法：worker/install-macos.sh /绝对路径/config.json（在 Mac 用户会话运行）' >&2
  exit 2
fi
case "$1" in /*) config="$1";; *) echo '配置文件需要绝对路径。' >&2; exit 2;; esac
node_path="$(command -v node)"
src="$(cd "$(dirname "$0")" && pwd)"
"$node_path" "$src/worker.mjs" check "$config"
umask 077
base="$HOME/Library/Application Support/Relay Document Worker"
label=com.qiuqionglin.relay-document-worker
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
mkdir -p "$base/app" "$HOME/Library/LaunchAgents"
cp "$src/local-mcp.mjs" "$base/app/local-mcp.mjs.new"
mv "$base/app/local-mcp.mjs.new" "$base/app/local-mcp.mjs"
cp "$src/inventory.mjs" "$base/app/inventory.mjs.new"
mv "$base/app/inventory.mjs.new" "$base/app/inventory.mjs"
cp "$src/inbox.mjs" "$base/app/inbox.mjs.new"
mv "$base/app/inbox.mjs.new" "$base/app/inbox.mjs"
cp "$src/native-plist.mjs" "$base/app/native-plist.mjs.new"
mv "$base/app/native-plist.mjs.new" "$base/app/native-plist.mjs"
cp "$src/wake-channel.mjs" "$base/app/wake-channel.mjs.new"
mv "$base/app/wake-channel.mjs.new" "$base/app/wake-channel.mjs"
cp "$src/codex-delegate.mjs" "$base/app/codex-delegate.mjs.new"
mv "$base/app/codex-delegate.mjs.new" "$base/app/codex-delegate.mjs"
cp "$src/worker.mjs" "$base/app/worker.mjs.new"
mv "$base/app/worker.mjs.new" "$base/app/worker.mjs"
/usr/bin/python3 - "$plist" "$label" "$node_path" "$base" "$config" <<'PY'
import os, plistlib, sys, tempfile
from pathlib import Path
plist, label, node, base, cfg = sys.argv[1:]
spec = {
    'Label': label,
    'ProgramArguments': [node, str(Path(base)/'app'/'worker.mjs'), 'run', cfg],
    'RunAtLoad': True,
    'KeepAlive': {'SuccessfulExit': False},
    'ThrottleInterval': 10,
    'StandardErrorPath': str(Path(base)/'worker.log'),
}
with tempfile.NamedTemporaryFile(dir=Path(plist).parent, delete=False) as out:
    plistlib.dump(spec,out)
    temp = out.name
os.replace(temp,plist)
PY
/usr/bin/plutil -lint "$plist" >/dev/null
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
  for attempt in {1..50}; do
    if ! launchctl print "$domain/$label" >/dev/null 2>&1; then break; fi
    sleep 0.2
  done
fi
for attempt in {1..25}; do
  if bootstrap_message=$(launchctl bootstrap "$domain" "$plist" 2>&1); then break; fi
  if [ "$attempt" -eq 25 ]; then printf '%s\n' "$bootstrap_message" >&2; exit 1; fi
  sleep 0.2
done
printf '已注册登录自启动服务 %s。可在 Relay 的设备页查看上线状态。\n' "$label"
