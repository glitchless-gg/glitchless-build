"""Install the pinned speech emotion model in a prepared offline kit."""
import argparse
import hashlib
from pathlib import Path
import shutil
import sys
import tempfile
import urllib.request

BASE = Path(__file__).resolve().parent
MODEL = "https://huggingface.co/onnx-community/wav2vec2-base-superb-er-ONNX"
REVISION = "e2191e9e8b692c19c7d96e2a1d789ab1df5b7259"
DIGEST = "f7e09610480e331ffb3055c381b64001de623da55334a0f3fb4bd36cafb0d1c0"


def build_emotion(target, local=None):
    model = target / "emotion.onnx"
    if not target.is_dir():
        raise FileNotFoundError("Prepare the speech runtime first")
    if model.exists():
        raise FileExistsError(model)
    with tempfile.TemporaryDirectory(dir=target) as work:
        source = (local or Path(work)) / "superb.onnx"
        if not local:
            print("Downloading the speech emotion model", file=sys.stderr)
            url = f"{MODEL}/resolve/{REVISION}/onnx/model_q4.onnx"
            with urllib.request.urlopen(url, timeout=180) as src, source.open("xb") as dest:
                shutil.copyfileobj(src, dest)
        with source.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != DIGEST:
                raise ValueError("Speech emotion model checksum mismatch")
        (target / "Emotion-NOTICE.txt").write_text(
            f"emotion.onnx is the unmodified model_q4.onnx from {MODEL}/tree/{REVISION}.\n"
            "ONNX conversion by onnx-community of superb/wav2vec2-base-superb-er, "
            "a port of S3PRL Wav2Vec2 for SUPERB Emotion Recognition.\n"
            "https://huggingface.co/superb/wav2vec2-base-superb-er\n"
            "Apache-2.0. See Apache-2.0.txt in this directory.\n"
        )
        staged = Path(work) / "emotion.onnx"
        shutil.copyfile(source, staged)
        staged.rename(model)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path)
    args = parser.parse_args()
    build_emotion(BASE / "runtime/voice", args.archives)
