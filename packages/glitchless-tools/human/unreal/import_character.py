"""Run with Unreal's PythonScript commandlet. Import into a new content folder."""
import json
import os
from pathlib import Path
import re
import struct

import unreal as ue


def wardrobe_source(source, project, folder):
    """Keep the GLB portable. Give Interchange a single skeletal mesh with multiple sections."""
    with source.open("rb") as f:
        header = f.read(20)
        if len(header) != 20 or header[:4] != b"glTF" or header[-4:] != b"JSON":
            raise ValueError("Expected a binary glTF 2.0 model.")
        doc = json.loads(f.read(int.from_bytes(header[12:16], "little")))
        # Frames, hinges and lenses carry PBR factors without a color map.
        # These sections can appear on a portrait with or without clothing.
        slots = {mat["name"]: (mat, doc, False) for mat in doc["materials"]
                 if mat["name"] in ("Acetate", "Hinges", "Lenses")}
        if len(doc["meshes"]) == 1:
            return source, slots
        chunk = f.read(8)
        data = bytearray(f.read())
        if (chunk[4:] != b"BIN\0" or int.from_bytes(chunk[:4], "little") != len(data)
                or len(doc["buffers"]) != 1):
            raise ValueError("Expected one embedded GLB buffer")

    # Generated garment and hardware nodes are independent, untransformed
    # roots after the actor. Removing only this suffix preserves every joint
    # and animation target index. Never flatten an arbitrary scene.
    face, *layers = doc["meshes"]
    roots = doc["scenes"][0]["nodes"]
    first = len(doc["nodes"]) - len(layers)
    suffix = list(range(first, len(doc["nodes"])))
    if (len(doc["skins"]) != 1 or len(doc["scenes"]) != 1 or first < 1
            or roots[-len(layers):] != suffix
            or doc["nodes"][first-1].get("mesh") != 0 or doc["nodes"][first-1].get("skin") != 0
            or any(i >= first for i in doc["skins"][0]["joints"])
            or any(i >= first for n in doc["nodes"] for i in n.get("children", []))
            or any(c["target"].get("node", 0) >= first
                   for a in doc.get("animations", []) for c in a["channels"])):
        raise ValueError("Expected clothing and gear on the same Glitchless Human rig")
    for index, layer in enumerate(layers, 1):
        node = doc["nodes"][first+index-1]
        if (node.get("mesh") != index or node.get("skin") != 0
                or set(node) - {"name", "mesh", "skin"}
                or node.get("name") != layer.get("name")
                or not (layer.get("name") == "Custom panels" or layer.get("name", "").startswith("Wardrobe • "))
                or not layer.get("primitives")
                or any(not {"JOINTS_0", "WEIGHTS_0", "POSITION"}.issubset(part["attributes"])
                       or "targets" in part for part in layer["primitives"])):
            raise ValueError("Export each garment in the actor's bind space with skin weights")

    # Interchange identifies textures and material slots by sanitized asset
    # names, ignoring case. Two twill layers can have different grain maps.
    def unique(name, used, tag):
        key = re.sub(r"[^A-Za-z0-9_]", "_", name)[:64] or tag
        if key.casefold() in used:
            base = key[:48]
            n = 1
            while key.casefold() in used:
                key = f"{base}_{tag}{n}"
                n += 1
        used.add(key.casefold())
        return key

    images = set()
    for image in doc.get("images", []):
        image["name"] = unique(image["name"], images, "Map")
    names = {doc["materials"][part["material"]]["name"].replace(" ", "_").casefold()
             for part in face["primitives"]}
    positions = {}
    for layer in layers:
        for part in layer["primitives"]:
            mat = doc["materials"][part["material"]]
            key = unique(mat["name"], names, "Gear")
            mat["name"] = key
            slots[key] = (mat, doc, "COLOR_0" in part["attributes"])
            # Every primitive must declare the same morph channels. Share
            # one zero-delta stream per vertex count across neutral shapes.
            count = doc["accessors"][part["attributes"]["POSITION"]]["count"]
            if count not in positions:
                if count < 1 or count > 1000000:
                    raise ValueError("Invalid garment vertex count")
                size = 12 * count
                doc["bufferViews"].append(dict(buffer=0, byteLength=size, byteOffset=len(data), target=34962))
                data.extend(bytes(size))
                positions[count] = len(doc["accessors"])
                doc["accessors"].append(dict(componentType=5126, type="VEC3", count=count,
                                             min=[0, 0, 0], max=[0, 0, 0],
                                             bufferView=len(doc["bufferViews"]) - 1))
            part["targets"] = [{"POSITION": positions[count]} for _ in face["weights"]]
            face["primitives"].append(part)
    del roots[-len(layers):]
    del doc["nodes"][first:]
    del doc["meshes"][1:]
    doc["buffers"][0]["byteLength"] = len(data)
    encoded = json.dumps(doc, separators=(",", ":")).encode("utf8")
    encoded += b" " * (-len(encoded) % 4)
    out = project / "SourceArt" / "GlitchlessImports" / folder / source.name
    out.parent.mkdir(parents=True, exist_ok=True)
    binary = struct.pack("<4sIII4s", b"glTF", 2, 28 + len(encoded) + len(data), len(encoded), b"JSON")
    binary += encoded + struct.pack("<I4s", len(data), b"BIN\0") + data
    if out.exists():
        if out.read_bytes() != binary:
            raise FileExistsError("Choose a fresh GLITCHLESS_FOLDER for the wardrobe import.")
    else:
        with out.open("xb") as f:
            f.write(binary)
    return out, slots


def make_pbr(destination, name, textures, mat, doc, vertex_color):
    """Bind the kit’s garment maps or glasses with their original PBR factors."""
    editor = ue.MaterialEditingLibrary
    props, types = ue.MaterialProperty, ue.MaterialSamplerType
    material = ue.AssetToolsHelpers.get_asset_tools().create_asset(
        "M_" + name, destination + "/CharacterMaterials", ue.Material, ue.MaterialFactoryNew())
    material.set_editor_property("used_with_morph_targets", True)
    material.set_editor_property("used_with_skeletal_mesh", True)
    material.set_editor_property("two_sided", mat.get("doubleSided", False))

    def node(cls, x, y):
        return editor.create_material_expression(material, cls, x, y)

    def write(expr, channel, prop):
        if not editor.connect_material_property(expr, channel, prop):
            raise RuntimeError(f"Cannot connect {prop} on {name}")

    def sample(desc, x, y, sampler):
        index = doc["textures"][desc["index"]]["source"]
        texture = textures[doc["images"][index]["name"].replace(" ", "_")]
        expr = node(ue.MaterialExpressionTextureSample, x, y)
        expr.set_editor_property("texture", texture)
        expr.set_editor_property("sampler_type", sampler)
        return expr

    def multiply(a, channel, b, x, y):
        expr = node(ue.MaterialExpressionMultiply, x, y)
        if not (editor.connect_material_expressions(a, channel, expr, "A")
                and editor.connect_material_expressions(b, "", expr, "B")):
            raise RuntimeError(f"Cannot tint {name}")
        return expr

    def number(v, y):
        value = node(ue.MaterialExpressionConstant, -540, y)
        value.set_editor_property("r", v)
        return value

    pbr = mat["pbrMetallicRoughness"]
    if mat.get("alphaMode") == "BLEND":
        material.set_editor_property("blend_mode", ue.BlendMode.BLEND_TRANSLUCENT)
        write(number(pbr["baseColorFactor"][3], 340), "", props.MP_OPACITY)
    rgb = node(ue.MaterialExpressionConstant3Vector, -980, -380)
    rgb.set_editor_property("constant", ue.LinearColor(*pbr["baseColorFactor"]))
    if "baseColorTexture" in pbr:
        color = sample(pbr["baseColorTexture"], -980, -225, types.SAMPLERTYPE_COLOR)
        rgb = multiply(color, "RGB", rgb, -590, -320)
    if vertex_color:
        paint = node(ue.MaterialExpressionVertexColor, -560, -120)
        rgb = multiply(paint, "", rgb, -270, -220)
    write(rgb, "", props.MP_BASE_COLOR)
    write(number(pbr["metallicFactor"], 55), "", props.MP_METALLIC)
    rough = number(pbr["roughnessFactor"], 145)
    if "metallicRoughnessTexture" in pbr:
        finish = sample(pbr["metallicRoughnessTexture"], -600, 245, types.SAMPLERTYPE_LINEAR_COLOR)
        rough = multiply(finish, "G", rough, -255, 140)
    write(rough, "", props.MP_ROUGHNESS)
    if "normalTexture" in mat:
        grain = sample(mat["normalTexture"], -550, 585, types.SAMPLERTYPE_NORMAL)
        write(grain, "RGB", props.MP_NORMAL)
    if not ue.EditorAssetLibrary.save_loaded_asset(material):
        raise RuntimeError(f"Could not save {name}")
    return material


def bind_materials(mesh, objects, destination, slots_by_name):
    """Give every section project-local materials that support the Blink morph."""
    textures = {obj.get_name(): obj for obj in objects if isinstance(obj, ue.Texture2D)}
    detailed = "Surface_normals" in textures
    # Iterating Unreal's array yields temporary structs. Keep the edited
    # structs in a Python list, then assign the entire list back in one call.
    mesh.modify()
    slots = list(mesh.get_editor_property("materials"))
    imported = {slot.get_editor_property("material_interface").get_name() for slot in slots}
    missing = set(slots_by_name) - imported
    if missing:
        raise RuntimeError("Missing garment or accessory slots: " + ", ".join(sorted(missing)))
    for slot in slots:
        name = slot.get_editor_property("material_interface").get_name()
        if name in slots_by_name:
            material = make_pbr(destination, name, textures, *slots_by_name[name])
            slot.set_editor_property("material_interface", material)
            continue
        # Wardrobe crops the body and renames its section, leaving the
        # source texture name intact. Both surfaces use the detail maps.
        if name in ("Face", "Skin"):
            name = "Portrait_surface" if "Portrait_surface" in textures else "Flight_suit"
        if name not in SURFACES or name not in textures:
            raise ValueError(f"Unexpected imported material or missing color map for {name}")
        material = make_material(destination, name, textures, detailed)
        slot.set_editor_property("material_interface", material)
    mesh.set_editor_property("materials", slots)
    for slot in mesh.get_editor_property("materials"):
        path = slot.get_editor_property("material_interface").get_path_name()
        if not path.startswith(destination + "/CharacterMaterials/"):
            raise RuntimeError(f"Failed to bind the local material for {path}")
    if not ue.EditorAssetLibrary.save_loaded_asset(mesh, only_if_is_dirty=False):
        raise RuntimeError("Failed to save the skeletal mesh")


# Roughness, specular and sidedness for textured sections of a generated rig.
SURFACES = {
    "Flight_suit": (.81, .4, False), "Portrait_surface": (.81, .4, False),
    "Eyes": (.24, .32, False), "Groom": (.83, .15, True), "Mouth": (.49, .22, False),
    "Lid_margins": (.19, .32, True), "Layered_hair": (.54, .25, True),
}


def make_material(destination, name, textures, detailed):
    editor = ue.MaterialEditingLibrary
    tools = ue.AssetToolsHelpers.get_asset_tools()
    props = ue.MaterialProperty
    samplers = ue.MaterialSamplerType
    mat = tools.create_asset("M_" + name, destination + "/CharacterMaterials",
                             ue.Material, ue.MaterialFactoryNew())
    mat.set_editor_property("used_with_morph_targets", True)
    mat.set_editor_property("used_with_skeletal_mesh", True)
    roughness, specular, double_sided = SURFACES[name]
    if double_sided:
        mat.set_editor_property("two_sided", True)

    def constant(value, slot, y):
        node = editor.create_material_expression(mat, ue.MaterialExpressionConstant, -250, y)
        node.set_editor_property("r", value)
        if not editor.connect_material_property(node, "", slot):
            raise RuntimeError(f"Could not connect {slot}")

    def texture(key, channel, slot, y, sampler):
        node = editor.create_material_expression(mat, ue.MaterialExpressionTextureSample, -575, y)
        node.set_editor_property("texture", textures[key])
        node.set_editor_property("sampler_type", sampler)
        # Keep dark texels at UV boundaries from behaving like mirrors.
        if slot == props.MP_ROUGHNESS:
            minimum = editor.create_material_expression(mat, ue.MaterialExpressionMax, -260, y)
            minimum.set_editor_property("const_b", 0.46)
            if not editor.connect_material_expressions(node, channel, minimum, "A"):
                raise RuntimeError("Could not connect the roughness channel")
            node, channel = minimum, ""
        if not editor.connect_material_property(node, channel, slot):
            raise RuntimeError(f"Could not connect {key}")

    texture(name, "RGB", props.MP_BASE_COLOR, -220, samplers.SAMPLERTYPE_COLOR)
    constant(specular, props.MP_SPECULAR, 70)
    if name in ("Flight_suit", "Portrait_surface") and detailed:
        texture("Surface_normals", "RGB", props.MP_NORMAL, 420, samplers.SAMPLERTYPE_NORMAL)
        texture("Surface_roughness", "G", props.MP_ROUGHNESS, 120, samplers.SAMPLERTYPE_LINEAR_COLOR)
    else:
        constant(roughness, props.MP_ROUGHNESS, 200)
    if not ue.EditorAssetLibrary.save_loaded_asset(mat):
        raise RuntimeError(f"Could not save {name}")
    return mat


def import_character():
    project = Path(ue.Paths.convert_relative_path_to_full(ue.Paths.project_dir()))
    source = Path(os.environ.get("GLITCHLESS_GLB", project / "SourceArt/character.glb")).resolve(strict=True)
    folder = os.environ.get("GLITCHLESS_FOLDER", "Ren")
    if not re.fullmatch("[A-Za-z][A-Za-z0-9_]{0,63}", folder):
        raise ValueError("Use a short folder name with letters, numbers or underscores.")
    if source.suffix.lower() != ".glb" or not source.is_file():
        raise ValueError("Expected a GLB file")
    destination = "/Game/" + folder
    library = ue.EditorAssetLibrary
    if library.does_directory_exist(destination) or library.does_asset_exist(destination):
        raise FileExistsError("Choose a new GLITCHLESS_FOLDER for the imported assets")
    source, slots_by_name = wardrobe_source(source, project, folder)
    task = ue.AssetImportTask()
    for key, value in dict(filename=str(source), destination_path=destination, automated=True,
                           replace_existing=False, save=True).items():
        task.set_editor_property(key, value)
    ue.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    objects = [library.load_asset(path) for path in library.list_assets(destination)]
    meshes = [obj for obj in objects if isinstance(obj, ue.SkeletalMesh)]
    if len(meshes) != 1:
        raise RuntimeError("Expected one skeletal mesh. Check the Interchange import log.")
    animations = {obj.get_name(): obj.get_play_length() for obj in objects if isinstance(obj, ue.AnimSequence)}
    mesh = meshes[0]
    bind_materials(mesh, objects, destination, slots_by_name)
    result = dict(mesh=mesh.get_path_name(), clips=animations,
                  wardrobe_slots=sorted(slots_by_name),
                  morph_targets=[str(name) for name in mesh.get_all_morph_target_names()],
                  material_count=len(mesh.get_editor_property("materials")),
                  skeleton=mesh.get_editor_property("skeleton").get_path_name())
    print("EXPORT", json.dumps(result))


if __name__ == "__main__":
    import_character()

