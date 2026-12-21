from pathlib import Path
import os
import runpy
import unreal as ue
root = Path(ue.Paths.convert_relative_path_to_full(ue.Paths.project_dir()))/"SourceArt"
if not ue.EditorAssetLibrary.does_asset_exist("/Game/Ren/character/SkeletalMeshes/character"):
    os.environ["GLITCHLESS_FOLDER"] = "Ren"
    os.environ["GLITCHLESS_GLB"] = str(root / "character.glb")
    runpy.run_path(str(root / "import_character.py"),run_name="__main__")
if not ue.EditorAssetLibrary.does_asset_exist("/Game/Concourse"):
    runpy.run_path(str(root / "stage.py"),run_name="__main__")
