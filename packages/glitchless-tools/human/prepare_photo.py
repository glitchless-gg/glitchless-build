"""Add the local face and hair models and JPEG decoder to a prepared runtime."""
import argparse
import hashlib
from pathlib import Path
import shutil
import tarfile
import tempfile
import urllib.request

BASE = Path(__file__).resolve().parent
SOURCE = "https://github.com/yakhyo/mediapipe-face-mesh-onnx"
WEIGHTS = SOURCE + "/releases/download/weights/"
SEGMENTER = "https://huggingface.co/senty-au/selfie_multiclass_256x256-ONNX"
REVISION = "6db8421a7150ac20558f2c24675078eb3a1a04d0"
SHA256 = "35ec1ecd9ee7f85073c99c00020b7f6751b69506eeacf683bc8665f6117f85b0"
INPUTS = {
    "face_detection_short_range.onnx": "2f2689b040becf555706d2cb978d2f0e3296ea82413734fba9a856c66c5f2b17",
    "face_landmarker_Nx3x256x256.onnx": "111795f8703cdeb6d0c68a9f3cc966a0f23f8786bb00f4577a11f461fc4276ac",
    "jpeg-js-0.4.4.tgz": "269f988267bc71efe58baf97e8b2da064b5bbbbb8b0eab11e2149049935e1160",
}


def add_segmenter(target, local=None):
    """Upgrade a prepared photo runtime without replacing the face models."""
    if target.is_symlink() or not (target / "jpeg.js").is_file():
        raise FileNotFoundError("Prepare the base photo runtime first.")
    name = "selfie.onnx"
    dest = target / name
    notice = target / "SEGMENTATION.txt"
    if dest.is_symlink() or notice.is_symlink():
        raise ValueError("Expected local hair model files.")
    with tempfile.TemporaryDirectory(dir=target) as work:
        source = dest if dest.exists() else (local or Path(work)) / name
        if not dest.exists() and not local:
            url = f"{SEGMENTER}/resolve/{REVISION}/onnx/model.onnx"
            with urllib.request.urlopen(url, timeout=120) as data, source.open("xb") as out:
                shutil.copyfileobj(data, out)
        if hashlib.sha256(source.read_bytes()).hexdigest() != SHA256:
            raise ValueError(f"Unexpected checksum for {name}")
        text = (
            "Google MediaPipe SelfieMulticlass 256x256. ONNX conversion by senty-au.\n"
            f"{SEGMENTER}/tree/{REVISION}\nApache-2.0, see ../notices/LICENSE.txt.\n"
        )
        if not notice.exists():
            with notice.open("x") as out:
                out.write(text)
        if source != dest:
            staged = Path(work) / "checked.onnx"
            shutil.copyfile(source, staged)
            staged.rename(dest)


def build_photo(runtime, local=None):
    target = runtime / "photo"
    if target.exists() or target.is_symlink():
        raise FileExistsError(target)
    if not (runtime / "voice" / "ort.wasm.min.mjs").is_file():
        raise FileNotFoundError("Prepare the voice runtime first for the shared ONNX engine.")
    with tempfile.TemporaryDirectory(dir=runtime) as workspace:
        temp = Path(workspace)
        result = temp / "photo"
        result.mkdir()
        for name, sha in INPUTS.items():
            archive = name.endswith(".tgz")
            file = (local or temp) / name
            if not local:
                url = ("https://registry.npmjs.org/jpeg-js/-/" if archive else WEIGHTS) + name
                with urllib.request.urlopen(url, timeout=120) as data, file.open("xb") as out:
                    shutil.copyfileobj(data, out)
            if hashlib.sha256(file.read_bytes()).hexdigest() != sha:
                raise ValueError(f"Unexpected checksum for {name}")
            if not archive:
                shutil.copyfile(file, result / name)
                continue
            with tarfile.open(file) as tar:
                (result / "jpeg.js").write_bytes(tar.extractfile("package/lib/decoder.js").read())
                (result / "JPEG-LICENSE.txt").write_bytes(tar.extractfile("package/LICENSE").read())
            (result / "package.json").write_text('{"type":"commonjs"}\n')
        (result / "NOTICE.txt").write_text(
            f"Unmodified BlazeFace and Face Landmarker V2 ONNX weights from {SOURCE}\n"
            "Google MediaPipe, ONNX export by Yakhyokhuja Valikhujaev. Apache-2.0, see ../notices/LICENSE.txt.\n"
            "JPEG decoding uses jpeg-js 0.4.4. See JPEG-LICENSE.txt and the notices in jpeg.js.\n"
        )
        add_segmenter(result, local)
        result.rename(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path)
    parser.add_argument("--hair-only", action="store_true", help="Upgrade an existing photo runtime")
    args = parser.parse_args()
    if args.hair_only:
        add_segmenter(BASE / "runtime" / "photo", args.archives)
    else:
        build_photo(BASE / "runtime", args.archives)
