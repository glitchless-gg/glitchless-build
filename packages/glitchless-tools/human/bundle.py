"""Make a portable agent kit from a prepared checkout with no host-specific files."""
import argparse
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

BASE = Path(__file__).resolve().parent
FILES = ("LICENSE", "README.md", "package.json", "prepare.py", "prepare_voice.py", "prepare_emotion.py", "prepare_photo.py", "prepare_wizard.mjs", "bundle.py", "bin/glitchless-human")
FILES += tuple("unreal/PierBlend/" + name for name in (
    "PierBlend.uproject", "Config/DefaultInput.ini", "Config/DefaultEngine.ini",
    "Source/PierBlend.Target.cs", "Source/PierBlendEditor.Target.cs",
    "Source/PierBlend/PierBlend.Build.cs", "Source/PierBlend/PierBlend.cpp",
    "Source/PierBlend/PierBlendMode.cpp", "Source/PierBlend/PierBlendMode.h", "Source/PierBlend/SwordSocket.h",
))
FILES += ("unreal/GroomDialogue.h", "unreal/GroomFrameTimes.h")
FOLDERS = ("blender", "examples", "looks", "runtime", "skills", "src", "test", "unreal")


def bundle(destination):
    if not (BASE / "runtime/momentum.fmr").is_file():
        raise FileNotFoundError("Prepare the runtime before bundling")
    if not (BASE / "runtime/voice/phones.onnx").is_file():
        raise FileNotFoundError("Run prepare_voice.py before bundling")
    if not (BASE / "runtime/voice/emotion.onnx").is_file():
        raise FileNotFoundError("Run prepare_emotion.py before bundling")
    for name in ("face_detection_short_range.onnx", "face_landmarker_Nx3x256x256.onnx", "selfie.onnx", "SEGMENTATION.txt", "jpeg.js", "package.json", "JPEG-LICENSE.txt", "NOTICE.txt"):
        if not (BASE / "runtime/photo" / name).is_file():
            raise FileNotFoundError("Run prepare_photo.py before bundling")
    for name in ("runtime/platform/host.js", "runtime/platform/pack-reader.js", "src/photo/upstream/LICENSE.txt"):
        if not (BASE / name).is_file():
            raise FileNotFoundError(f"Missing Humanoit v1.1 dependency {name}")
    wizard = BASE / "runtime/wizard"
    for name in ("bridge.mjs", "package.json", "NOTICES.txt", "mcp/server.mjs", "mcp/SKILL.md",
                 "skills/humanoit-wizard/SKILL.md"):
        if not (wizard / name).is_file():
            raise FileNotFoundError(f"Run prepare_wizard.mjs before bundling. Missing {name}")
    members = [BASE / name for name in FILES]
    for folder in FOLDERS:
        for path in sorted((BASE / folder).rglob("*")):
            if path.is_symlink():
                raise ValueError(f"Refusing to bundle a link at {path}")
            if path.is_file() and path.suffix in {".js", ".mjs", ".json", ".md", ".png", ".html",
                                                  ".txt", ".fmr", ".py", ".wav", ".mp3", ".wasm", ".onnx"}:
                members.append(path)
    with ZipFile(destination, "x", compression=ZIP_DEFLATED, compresslevel=6) as archive:
        for path in members:
            if path.is_symlink() or BASE not in path.resolve().parents:
                raise ValueError(f"Expected a local kit file at {path}")
            archive.write(path, Path("glitchless-human") / path.relative_to(BASE))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    bundle(parser.parse_args().destination)
