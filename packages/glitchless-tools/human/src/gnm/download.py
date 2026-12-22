"""Installer only. Fetch a fixed, verified head subset into an empty directory."""

import hashlib
import json
from pathlib import Path
import tarfile
from urllib.request import urlopen

manifest = json.loads(Path(__file__).with_name("models.json").read_text())
for name, (url, size, expected) in manifest["files"].items():
    path = Path(name)
    path.parent.mkdir(exist_ok=True)
    digest = hashlib.sha256()
    with urlopen(url, timeout=90) as response, path.open("xb") as out:
        while chunk := response.read(1024 * 1024):
            if out.tell() + len(chunk) > size:
                raise ValueError(f"Oversize download for {name}")
            out.write(chunk)
            digest.update(chunk)
    if path.stat().st_size != size or digest.hexdigest() != expected:
        raise ValueError(f"Failed integrity check for {name}")

archive = Path("google.tar.gz")
with tarfile.open(archive) as source:
    for item in source:
        if not item.isfile():
            continue
        rel = Path(item.name).relative_to("GNM-" + manifest["revision"])
        if ".." in rel.parts or rel.is_absolute():
            raise ValueError("Invalid archive path")
        if str(rel) == "LICENSE" or (
            rel.parts[0] == "gnm" and rel.suffix in (".py", ".npz", ".txt")
        ):
            rel.parent.mkdir(parents=True, exist_ok=True)
            rel.write_bytes(source.extractfile(item).read())
archive.unlink()
