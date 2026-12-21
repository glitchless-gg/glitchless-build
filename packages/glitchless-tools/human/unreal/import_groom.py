"""Import one local Humanoit render groom in an Unreal Editor Python commandlet."""
import os
import re
from pathlib import Path

import unreal


def import_groom(name):
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", name):
        raise ValueError("Use a groom name starting with a letter and containing letters, digits or underscores.")
    project = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_dir())).resolve()
    source = project / "SourceArt" / "Hair" / (name + ".abc")
    if not source.is_file() or not source.resolve().is_relative_to(project):
        raise FileNotFoundError(f"Add the render groom to SourceArt/Hair/{name}.abc in the project.")
    if not hasattr(unreal, "GroomImportOptions"):
        raise RuntimeError("Enable Groom and Alembic Groom Importer and restart Unreal Editor.")
    folder = "/Game/PortraitGrooms"
    path = f"{folder}/{name}"
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        raise FileExistsError(f"{path} exists. Choose a new name for the new bake.")

    task = unreal.AssetImportTask()
    settings = dict(filename=str(source), destination_path=folder, destination_name=name,
                    automated=True, save=False, replace_existing=False, options=unreal.GroomImportOptions())
    for field, value in settings.items():
        task.set_editor_property(field, value)
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    assets = [unreal.load_asset(p) for p in task.get_editor_property("imported_object_paths")]
    groom = next((a for a in assets if isinstance(a, unreal.GroomAsset)), None)
    if not groom or groom.get_path_name().split(".")[0] != path:
        raise RuntimeError("Expected a Groom asset at the requested destination. Check the ABC and importer.")
    groups = groom.get_editor_property("hair_groups_info")
    if not groups:
        raise RuntimeError("No hair groups found. Export render strands along with the guides.")
    if not unreal.EditorAssetLibrary.save_loaded_asset(groom, False):
        raise RuntimeError(f"Unreal could not save {path}.")
    unreal.log(f"Imported {path} with {len(groups)} group(s). Check render curves and bind pose before hiding cards.")


if __name__ == "__main__":
    import_groom(os.environ.get("GLITCHLESS_GROOM_NAME", "Strands"))
