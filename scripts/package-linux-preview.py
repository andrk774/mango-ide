"""Build an unsigned Linux preview using the public 0.1.4 shell and local VSIX files."""
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "artifacts/development"
SHELL_SHA256 = "a727da4b5d383f752f61e83d07eaf59a5826b52c4b1664d5c56f444301076709"


def digest(file):
    with file.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def verify(file, expected):
    if digest(file) != expected:
        raise ValueError(f"SHA-256 mismatch for {file.name}")


def unpack_vsix(file, destination):
    destination.mkdir()
    with zipfile.ZipFile(file) as archive:
        for member in archive.infolist():
            if not member.filename.startswith("extension/") or member.is_dir():
                continue
            relative = Path(member.filename[len("extension/"):])
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError("Bad VSIX path")
            target = destination / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(member) as source, target.open("xb") as output:
                shutil.copyfileobj(source, output)
            target.chmod(0o755 if member.external_attr >> 16 & 0o111 else 0o644)


def write(base, name, content, mode=0o644):
    target = base / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    target.chmod(mode)


def build(base, debugger, stage):
    pkg = json.loads((ROOT / "extensions/mango/package.json").read_text())
    version = pkg["version"]
    vsix = OUTPUT / f'mango-assistant-{version}-linux-x64.vsix'
    info = json.loads(Path(str(vsix) + ".json").read_text())
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if info["dirty"] or head != info["commit"] or info["target"] != "linux-x64":
        raise ValueError("Build a clean Linux x64 VSIX for this commit first")
    verify(vsix, info["sha256"])
    verify(base, SHELL_SHA256)
    entry = json.loads(subprocess.check_output([
        "node", "-p", "JSON.stringify(require('./extensions/mango/tool-catalog').find(x=>x.id==='ms-vscode.js-debug'))"
    ], cwd=ROOT))
    verify(debugger, entry["builds"]["universal"]["sha256"])
    deb = stage / "package"
    app = deb / "opt/mango-ide-dev"
    app.parent.mkdir(parents=True)
    with tarfile.open(base) as archive:
        archive.extractall(stage, filter="data")
    (stage / "VSCode-linux-x64").rename(app)
    editor = app / "resources/app"
    extensions = editor / "extensions"
    (extensions / "mango").rename(stage / "old-extension")
    unpack_vsix(vsix, extensions / "mango")
    unpack_vsix(debugger, extensions / entry["id"])
    product = json.loads((editor / "product.json").read_text())
    product["mangoVersion"] = version + "-dev"
    product.setdefault("extensionEnabledApiProposals", {})["jeanp413.open-remote-ssh"] = ["resolvers", "contribViewsRemote"]
    write(editor, "product.json", json.dumps(product, indent=2) + "\n")
    provenance = {"commit": head, "baseShell": "0.1.4", "baseSha256": SHELL_SHA256,
                  "extensionSha256": info["sha256"], "debugger": entry, "signed": False}
    write(app, "MANGO-PREVIEW.json", json.dumps(provenance, indent=2) + "\n")
    shutil.copyfile(ROOT / "docs/INTEGRATIONS_RU.md", app / "INTEGRATIONS_RU.md")
    write(deb, "DEBIAN/control", f"""Package: mango-ide-dev
Version: {version}~dev+git{head[:10]}
Architecture: amd64
Maintainer: Mango IDE developers
Section: devel
Priority: optional
Depends: libc6, libgtk-3-0, libnss3, libxss1, libasound2 | libasound2t64, libgbm1, libxkbcommon0, libsecret-1-0, libxshmfence1
Description: Mango IDE development preview for Linux
 Code-OSS with Mango tools and JavaScript debugging.
""")
    write(deb, "usr/bin/mango-ide-dev", """#!/bin/sh
exec /opt/mango-ide-dev/bin/mango-ide --user-data-dir="${XDG_CONFIG_HOME:-$HOME/.config}/mango-ide-dev" --extensions-dir="$HOME/.mango-ide-dev/extensions" "$@"
""", 0o755)
    write(deb, "usr/share/applications/mango-ide-dev.desktop", """[Desktop Entry]
Type=Application
Name=Mango IDE (Dev)
Exec=/usr/bin/mango-ide-dev %F
Icon=/opt/mango-ide-dev/resources/app/resources/linux/code.png
Categories=Development;IDE;
Terminal=false
StartupNotify=true
""")
    subprocess.run(["chmod", "-R", "u=rwX,go=rX", deb], check=True)
    name = "Mango-IDE-dev-linux-x64"
    portable = stage / (name + ".tar.gz")
    installer = stage / (name + ".deb")
    subprocess.run(["tar", "--owner=0", "--group=0", "-czf", portable, "-C", app.parent, app.name],
                   env={**os.environ, "GZIP": "-1"}, check=True)
    subprocess.run(["dpkg-deb", "--build", "--root-owner-group", "-Zgzip", "-z1", deb, installer], check=True)
    for file in (portable, installer):
        checksum = digest(file)
        file.replace(OUTPUT / file.name)
        write(OUTPUT, file.name + ".sha256", f"{checksum}  {file.name}\n")
        print(file.name, checksum)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.platform != "linux" or platform.machine() != "x86_64":
        raise SystemExit("Linux x64: python3 scripts/package-linux-preview.py BASE.tar.gz JS-DEBUG.vsix")
    with tempfile.TemporaryDirectory(dir=OUTPUT) as folder:
        build(Path(sys.argv[1]), Path(sys.argv[2]), Path(folder))
