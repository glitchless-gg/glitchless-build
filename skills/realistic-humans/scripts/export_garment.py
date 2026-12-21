"""Export original meshes in the Garment collection from a bind-pose scene.

Run with Blender in background mode and pass -- panels.json. Scene units are
metres. Keep the imported actor at the origin. One fabric per mesh object.
"""
import json
import re
import sys
from pathlib import Path

import bpy


def piece(obj, graph):
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9 _-]{0,47}", obj.name):
        raise ValueError(f"Give {obj.name} a short, unique name without punctuation")
    if any(m.type == 'ARMATURE' for m in obj.modifiers):
        raise ValueError(f"Remove the armature modifier from {obj.name} before binding")
    evaluated = obj.evaluated_get(graph)
    world = evaluated.matrix_world
    mesh = evaluated.to_mesh()
    try:
        if len(mesh.materials) > 1:
            raise ValueError(f"Separate {obj.name} by material")
        if not mesh.polygons:
            raise ValueError(f"No faces on {obj.name}")
        mesh.calc_loop_triangles()
        uv = mesh.uv_layers.active
        data = {"name": obj.name, "color": obj["color"], "positions": [], "indices": []}
        for key in ("bone", "fiber", "roughness", "metal"):
            if key in obj:
                data[key] = obj[key]
        if uv:
            data["uv"] = []
        lookup = {}
        flip = world.to_3x3().determinant() < 0
        for triangle in mesh.loop_triangles:
            for i in reversed(triangle.loops) if flip else triangle.loops:
                v = mesh.loops[i].vertex_index
                tex = tuple(uv.data[i].uv) if uv else ()
                key = (v, tex)
                if key not in lookup:
                    x, y, z = world @ mesh.vertices[v].co
                    data["positions"].extend(round(n, 6) for n in (x, z, -y))
                    if tex:
                        data["uv"].extend((round(tex[0], 6), round(1 - tex[1], 6)))
                    lookup[key] = len(lookup)
                data["indices"].append(lookup[key])
        return data
    finally:
        evaluated.to_mesh_clear()


def main():
    out, = sys.argv[sys.argv.index("--") + 1:]
    objects = bpy.data.collections["Garment"].all_objects
    graph = bpy.context.evaluated_depsgraph_get()
    parts = [piece(obj, graph) for obj in objects if obj.type == "MESH"]
    if not 1 <= len(parts) <= 48:
        raise ValueError("Keep 1 to 48 original meshes in the Garment collection")
    with Path(out).open("x", encoding="utf8") as dest:
        json.dump({"pieces": parts}, dest, allow_nan=False, separators=(",", ":"))
    print(f"Exported {len(parts)} garment pieces")


if __name__ == "__main__":
    main()
