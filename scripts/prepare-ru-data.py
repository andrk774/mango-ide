"""Regenerate the data-only Mango Russian catalog from the pinned Open VSX file."""
import argparse
import gzip
import hashlib
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "resources" / "ru" / "ru.json.gz"
VSIX_SHA256 = "f961ceac443284b149ced913701934ac93462b97091843212258196aa251de52"


def prepare(path):
    source = path.read_bytes()
    if hashlib.sha256(source).hexdigest() != VSIX_SHA256:
        raise ValueError("Unexpected Russian VSIX SHA-256")
    # Never install the extension or run scripts from package.json.
    with ZipFile(BytesIO(source)) as archive:
        package = json.loads(archive.read("extension/package.json"))
        version = json.loads((ROOT / "upstream.lock.json").read_bytes())["version"]
        (locale,) = package["contributes"]["localizations"]
        if (package["publisher"], package["name"], package["version"], locale["languageId"]) != (
            "MS-CEINTL", "vscode-language-pack-ru", version, "ru"
        ):
            raise ValueError("Unexpected locale or Code-OSS version")
        catalogs = {
            spec["id"]: json.loads(archive.read("extension/" + spec["path"][2:]))
            for spec in locale["translations"]
        }
        core = catalogs.pop("vscode")["contents"]
    data = {"version": version, "core": core, "extensions": catalogs}
    raw = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    # Preserve an equivalent committed stream across different zlib releases.
    if not OUT.exists() or gzip.decompress(OUT.read_bytes()) != raw:
        with OUT.open("wb") as f, gzip.GzipFile(
            filename="", mode="wb", fileobj=f, compresslevel=9, mtime=0
        ) as stream:
            stream.write(raw)
    print("Uncompressed SHA-256", hashlib.sha256(raw).hexdigest())
    print("Catalog bytes", len(raw), "compressed bytes", OUT.stat().st_size)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vsix", type=Path)
    prepare(parser.parse_args().vsix)
