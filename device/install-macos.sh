#!/bin/bash
set -euo pipefail
: "${RELAY_DEVICE_ORIGIN:?Set RELAY_DEVICE_ORIGIN to the trusted HTTPS Relay origin}"
: "${RELAY_DEVICE_AGENT:?Set RELAY_DEVICE_AGENT to the local Agent ID registered in Relay}"
base="$HOME/Library/Application Support/Relay Local Browser"
src="$(cd "$(dirname "$0")" && pwd)"
node_path="$(command -v node)"
label=com.qiuqionglin.relay-local-browser
agent_file="$HOME/Library/LaunchAgents/$label.plist"
app="$base/Relay Local Browser.app"
umask 077
mkdir -p "$base/app" "$HOME/Library/LaunchAgents"
"$node_path" "$src/manual-login.mjs" "$RELAY_DEVICE_ORIGIN" "$base"
cp "$src"/{host.mjs,daily.mjs,mcp.mjs,open.mjs,manual-login.mjs,package.json,package-lock.json} "$base/app/"
ln -sfn "$node_path" "$base/node"
if [ -n "${NPM_CLI:-}" ]; then
  "$node_path" "$NPM_CLI" ci --prefix "$base/app" --ignore-scripts --no-audit --no-fund
else
  npm ci --prefix "$base/app" --ignore-scripts --no-audit --no-fund
fi
/usr/bin/osacompile -o "$app" "$src/Launcher.applescript"
/usr/bin/python3 - "$app/Contents/Info.plist" "$agent_file" "$base" "$label" <<'PY'
import os,pathlib,plistlib,sys
info,agent_file,base,label=sys.argv[1:]
p=pathlib.Path(info); v=plistlib.loads(p.read_bytes())
v.update(CFBundleIdentifier=label+'.opener',LSUIElement=True,CFBundleURLTypes=[{'CFBundleURLName':'Relay Local Browser','CFBundleURLSchemes':['relay-local-browser']}])
p.write_bytes(plistlib.dumps(v))
env={'RELAY_DEVICE_ORIGIN':os.environ['RELAY_DEVICE_ORIGIN'],'RELAY_DEVICE_AGENT':os.environ['RELAY_DEVICE_AGENT'],'RELAY_DEVICE_HOME':base}
conf={'Label':label,'ProgramArguments':[base+'/node',base+'/app/host.mjs'],'EnvironmentVariables':env,'RunAtLoad':True,'KeepAlive':True,'ProcessType':'Interactive','StandardErrorPath':base+'/service.log'}
pathlib.Path(agent_file).write_bytes(plistlib.dumps(conf))
PY
/usr/bin/codesign --force --sign - "$app" >/dev/null
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$app"
domain="gui/$(id -u)"
if /bin/launchctl print "$domain/$label" >/dev/null 2>&1; then /bin/launchctl bootout "$domain/$label"; fi
for attempt in {1..12}; do
  if /bin/launchctl bootstrap "$domain" "$agent_file" 2>/dev/null; then break; fi
  sleep .4
done
/bin/launchctl print "$domain/$label" >/dev/null
for attempt in {1..50}; do [ -S "$base/browser.sock" ] && break; sleep .2; done
[ -S "$base/browser.sock" ] || { echo '本机浏览器服务尚未启动，请查看 service.log。' >&2; exit 1; }
codex mcp add relay_local_browser -- "$base/node" "$base/app/mcp.mjs"
