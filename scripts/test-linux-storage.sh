#!/usr/bin/env bash
set -euo pipefail
# Run as the dedicated acceptance user on native Linux/WSL, never as root.
[[ $(id -u) != 0 ]]
app=$(realpath "$1")
run=$(realpath "$2")
mkdir -p "$run/extensions/mango-test.storage-0.0.1" "$run/project"
cp "$(dirname "$0")/native-linux-storage.cjs" "$run/extensions/mango-test.storage-0.0.1/extension.js"
cat > "$run/extensions/mango-test.storage-0.0.1/package.json" <<'JSON'
{"name":"storage","publisher":"mango-test","version":"0.0.1","engines":{"vscode":"^1.100.0"},"main":"extension.js","activationEvents":["*"]}
JSON
export MANGO_LINUX_MARKER
MANGO_LINUX_MARKER=$(cat /proc/sys/kernel/random/uuid)
export MANGO_LINUX_APP="$app" MANGO_LINUX_RUN="$run"
cat > "$run/session.sh" <<'SCRIPT'
#!/usr/bin/env bash
set -euo pipefail
export XDG_DATA_HOME="$MANGO_LINUX_RUN/keyring-data"
export XDG_RUNTIME_DIR="$MANGO_LINUX_RUN/runtime"
mkdir -p "$XDG_DATA_HOME" "$XDG_RUNTIME_DIR"
chmod 700 "$XDG_DATA_HOME" "$XDG_RUNTIME_DIR"
# Synthetic password for an isolated test keyring only; no user keyring is read.
printf '%s' 'Mango-acceptance-keyring-test-only-2026' | gnome-keyring-daemon --unlock --components=secrets > "$MANGO_LINUX_RUN/keyring-start.log"
export XDG_CURRENT_DESKTOP=GNOME
for phase in store read basic delete; do
 export MANGO_LINUX_PHASE="$phase" MANGO_LINUX_REPORT="$MANGO_LINUX_RUN/$phase.json"
 profile="$MANGO_LINUX_RUN/profile"; password_store=gnome-libsecret
 if [[ "$phase" == basic ]]; then profile="$MANGO_LINUX_RUN/basic-profile"; password_store=basic; fi
 timeout 65 "$MANGO_LINUX_APP/mango-ide" --user-data-dir="$profile" --extensions-dir="$MANGO_LINUX_RUN/extensions" --password-store="$password_store" --skip-welcome --skip-release-notes --disable-workspace-trust "$MANGO_LINUX_RUN/project" > "$MANGO_LINUX_RUN/$phase.stdout.log" 2> "$MANGO_LINUX_RUN/$phase.stderr.log"
 python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); print(r["phase"],r["status"]); assert r["status"]=="PASS",r.get("error")' "$MANGO_LINUX_REPORT"
done
python3 - <<'PY'
import os,pathlib
root=pathlib.Path(os.environ['MANGO_LINUX_RUN'])
marker=('MANGO_SYNTHETIC_LINUX_STORAGE_'+os.environ['MANGO_LINUX_MARKER']).encode()
matches=[]
for profile in ('profile','basic-profile','keyring-data'):
 for p in (root/profile).rglob('*'):
  if p.is_file():
   data=p.read_bytes()
   if marker in data or marker.decode().encode('utf-16-le') in data: matches.append(str(p.relative_to(root)))
assert not matches,matches
print('PASS: no plaintext synthetic secret in profiles/keyring files')
PY
SCRIPT
xvfb-run -a dbus-run-session -- bash "$run/session.sh"
