"""Sample world landmarks from an animated biped. Nothing from the source mesh is exported."""
import json
import math
from pathlib import Path
import re
import sys

import bpy
from mathutils import Vector

source, action_name, output = sys.argv[sys.argv.index("--") + 1:]
source = Path(source)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 60
kind = source.suffix.lower()
if kind == ".bvh":
    bpy.ops.import_anim.bvh(filepath=str(source), update_scene_fps=True, update_scene_duration=True)
elif kind == ".fbx":
    bpy.ops.import_scene.fbx(filepath=str(source), use_image_search=False, ignore_leaf_bones=False)
elif kind == ".glb":
    bpy.ops.import_scene.gltf(filepath=str(source), import_pack_images=False)
else:
    raise ValueError("Use a BVH, FBX or self-contained GLB.")

rigs = [obj for obj in scene.objects if obj.type == "ARMATURE"]
if len(rigs) != 1:
    raise ValueError("Expected one animated humanoid armature.")
rig = rigs[0]
data = rig.animation_data
if not data:
    raise ValueError("The armature has no animation.")
actions = [a for a in bpy.data.actions if any(slot.target_id_type == "OBJECT" for slot in a.slots)]
if action_name:
    matches = [a for a in actions if a.name == action_name or a.name.split("|")[-1] == action_name]
    if len(matches) != 1:
        raise ValueError("Choose one action from " + ", ".join(a.name for a in actions)[:240])
    data.action = matches[0]
    data.use_nla = False
if not data.action:
    raise ValueError("Choose an action with #NAME. Available actions: " + ", ".join(a.name for a in actions)[:240])
start, end = data.action.frame_range
rate = scene.render.fps / scene.render.fps_base
seconds = (end-start)/rate
if not 0.02 <= seconds <= 90:
    raise ValueError("Use an animated take up to 90 seconds long.")

def canonical(name):
    key = re.sub("[^a-z0-9]", "", name.lower().split(":")[-1].split("|")[-1])
    return re.sub(r"^(mixamorig\d*|bip0*1|armature|meshy)", "", key)

aliases = {
    "pelvis": ["hips", "pelvis", "root"],
    "neck": ["neck", "neck01", "cneck", "upperchest", "spine03", "spine2"],
    "head": ["head", "chead"],
}
for prefix, side in [("l", "left"), ("r", "right")]:
    for key, suffixes in {
        "hip": ["upleg", "upperleg", "thigh", "femur"],
        "knee": ["leg", "lowerleg", "calf", "shin", "lowleg", "knee"],
        "ankle": ["foot", "ankle"],
        "toe": ["toebase", "ball", "toe", "toes", "toe0"],
        "shoulder": ["arm", "upperarm", "uparm", "humerus"],
        "elbow": ["forearm", "lowerarm", "lowarm", "elbow"],
        "hand": ["hand", "wrist"],
    }.items():
        aliases[prefix+key] = [label for part in suffixes for s in (side, prefix)
                               for label in (s+part, part+s)]

bones = {canonical(b.name): b for b in rig.pose.bones}
mapping = {role: next((bones[n] for n in options if n in bones), None)
           for role, options in aliases.items()}
missing = [k for k, v in mapping.items() if v is None and not k.endswith("toe")]
if missing:
    raise ValueError("Missing biped joints: " + ", ".join(missing))
mapping = {k: v for k, v in mapping.items() if v}
if len({b.name for b in mapping.values()}) != len(mapping):
    raise ValueError("Ambiguous biped joint names.")

def xyz(v):
    return [round(x, 6) for x in (v.x, v.z, -v.y)]

# Retain head direction and a forward marker for skeletons with no toe joint.
def rest(name):
    return mapping[name].bone.head_local
across = (rest("lhip")-rest("rhip")).normalized()
up = (rest("neck")-rest("pelvis")).normalized()
front = across.cross(up).normalized()
axes = {k: b.bone.matrix_local.to_quaternion().inverted() @ front
        for k, b in mapping.items() if k in ("head", "lankle", "rankle")}
count = max(2, round(seconds * min(rate, 60)))
frames = []
for i in range(count+1):
    time = start+(end-start)*i/count
    scene.frame_set(math.floor(time), subframe=time % 1)
    world = rig.matrix_world
    row = {k: xyz(world @ b.head) for k, b in mapping.items()}
    for k, vector in axes.items():
        row[k+"Forward"] = xyz((world @ mapping[k].matrix).to_quaternion() @ vector)
    frames.append(row)

clip = dict(sourceAction=data.action.name, joints={k: b.name for k, b in mapping.items()},
            duration=seconds, frames=frames)
Path(output, "motion.json").write_text(json.dumps(clip, allow_nan=False, separators=(",", ":")))

