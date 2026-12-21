"""Add the pinned offline phoneme model, ONNX Runtime and MP3 decoder to a prepared kit."""
import argparse
from prepare_emotion import build_emotion
import hashlib
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import urllib.request

BASE = Path(__file__).resolve().parent
MODEL = "https://huggingface.co/ron-jo/hubert-base-phoneme-en-onnx"
VERSION = "f3bb2cd6e990ec859a9a2f7bb5e29d083893dd41"
ORT = "https://raw.githubusercontent.com/microsoft/onnxruntime/v1.22.0"
SOURCES = {
    "phones.onnx": (
        f"{MODEL}/resolve/{VERSION}/hubert_phoneme_int8.onnx",
        "87d0debefeef6ebbc2b5e5bcdafeeebf171714c424abe517c66cedac198eba06",
    ),
    "onnxruntime-web-1.22.0.tgz": (
        "https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.22.0.tgz",
        "e293551f9d36d003e293d0f2937fee7b3dfdcef76d71d1449b55e2d4157c7aea",
    ),
    "minimp3-wasm-0.1.0.tgz": (
        "https://registry.npmjs.org/minimp3-wasm/-/minimp3-wasm-0.1.0.tgz",
        "c6143c39fa1d66fbf5f26147ba16800fffd0aad93631d3349329ee2cc18f50ba",
    ),
    "ort-license.txt": (
        ORT + "/LICENSE",
        "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c",
    ),
    "ort-notices.txt": (
        ORT + "/ThirdPartyNotices.txt",
        "e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc",
    ),
}


def build_voice(runtime, local=None):
    target = runtime / "voice"
    if os.path.lexists(target):
        raise FileExistsError(target)
    with tempfile.TemporaryDirectory(dir=runtime) as work:
        tmp = Path(work)
        out = tmp / "voice"
        out.mkdir()
        for name, (url, checksum) in SOURCES.items():
            path = (local or tmp) / name
            if not local:
                print(f"Downloading {name}", file=sys.stderr)
                with urllib.request.urlopen(url, timeout=180) as src, path.open("xb") as dest:
                    shutil.copyfileobj(src, dest)
            with path.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != checksum:
                    raise ValueError(f"Checksum mismatch for {name}")
            if not name.endswith(".tgz"):
                shutil.copyfile(path, out / name)
                continue
            members = (
                {
                    "ort.wasm.min.mjs": "dist/ort.wasm.min.mjs",
                    "ort-wasm-simd-threaded.mjs": "dist/ort-wasm-simd-threaded.mjs",
                    "ort-wasm-simd-threaded.wasm": "dist/ort-wasm-simd-threaded.wasm",
                }
                if name.startswith("onnx")
                else {
                    "minimp3.mjs": "dist/minimp3-wasm.js",
                    "mp3.wasm": "dist/decoder.opt.wasm",
                    "Apache-2.0.txt": "LICENSE",
                }
            )
            with tarfile.open(path) as tar:
                for filename, member in members.items():
                    (out / filename).write_bytes(tar.extractfile("package/" + member).read())
        (out / "NOTICE.txt").write_text(
            f"phones.onnx is the unchanged quantized HuBERT English phoneme model from {MODEL}/tree/{VERSION}, "
            "derived from Peacockery/hubert-base-phoneme-en. Apache-2.0.\n"
            "ONNX Runtime Web 1.22.0, Microsoft. See ort-license.txt and ort-notices.txt.\n"
            "minimp3-wasm 0.1.0 by bashi, Apache-2.0. The JS module was renamed with an mjs extension.\n"
            "See Apache-2.0.txt for the Apache license.\n"
        )
        build_emotion(out, local)
        out.rename(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path)
    args = parser.parse_args()
    build_voice(BASE / "runtime", args.archives)
