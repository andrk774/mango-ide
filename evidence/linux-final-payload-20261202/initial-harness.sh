#!/usr/bin/env bash
set -euo pipefail
[[ $(id -un) == mango-acceptance ]]
packages=/mnt/c/dev/mango-ide/artifacts/linux-x64/linux-package-resume-20261202-190206
run=/home/mango-acceptance/acceptance/packages014
[[ ! -e "$run" ]]
mkdir -p "$run/tar" "$run/deb" "$run/storage"
cd "$packages"
sha256sum --check SHA256SUMS
tar -xzf Mango-IDE-linux-x64.tar.gz -C "$run/tar"
dpkg-deb -x mango-ide_1.148.0-1796220139_amd64.deb "$run/deb"
app="$run/deb/usr/share/mango-ide"
test -x "$app/mango-ide"
python3 - "$run" <<'PY'
import hashlib,json,pathlib,sys
root=pathlib.Path(sys.argv[1]); staged=pathlib.Path('/home/mango-acceptance/acceptance/app014/VSCode-linux-x64')
tar=root/'tar/VSCode-linux-x64'; deb=root/'deb/usr/share/mango-ide'
def inventory(base):
    return {str(p.relative_to(base)):('link',p.readlink().as_posix()) if p.is_symlink() else ('file',hashlib.sha256(p.read_bytes()).hexdigest(),p.stat().st_mode&0o777) for p in base.rglob('*') if p.is_file() or p.is_symlink()}
a,b=inventory(tar),inventory(deb)
assert a==b, f'TAR/DEB payload differs: {len(a)} vs {len(b)}'
critical=['mango-ide','resources/app/extensions/mango/secret-store.js','resources/app/out/vs/workbench/workbench.desktop.main.js']
for p in critical: assert hashlib.sha256((staged/p).read_bytes()).digest()==hashlib.sha256((deb/p).read_bytes()).digest(),p
(root/'payload.json').write_text(json.dumps({'status':'PASS','tarDebFiles':len(a),'criticalFilesIdenticalToTestedStage':critical,'scope':'Extracted final TAR and DEB payload hashes, symlinks and modes; not a system package-manager installation'},indent=2)+'\n')
print('PASS: TAR/DEB identical payload and tested stage identity')
PY
bash /mnt/c/dev/mango-ide/scripts/test-linux-storage.sh "$app" "$run/storage"
