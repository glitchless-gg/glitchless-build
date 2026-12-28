"""Run inside this project's Unreal 5.9 Python commandlet."""
import hashlib
import json
import math
from pathlib import Path

import unreal as ue

root = Path(ue.Paths.convert_relative_path_to_full(ue.Paths.project_dir()))
src = root / "SourceArt"
folder = "/Game/MotionAvatar"
lib = ue.EditorAssetLibrary
tools = ue.AssetToolsHelpers.get_asset_tools()
api = ue.MaterialEditingLibrary
spec = json.loads((src / "material.json").read_text(encoding="utf-8"))
dest = folder + "/Materials"


def load_files(files, path):
    tasks = []
    for filename in files:
        task = ue.AssetImportTask()
        task.filename = str(filename)
        task.destination_path = path
        task.automated = True
        task.replace_existing = False
        task.save = True
        tasks.append(task)
    if tasks:
        tools.import_asset_tasks(tasks)


def assets(path):
    return [lib.load_asset(p) for p in lib.list_assets(path)]


def material(name, **settings):
    name = "M_" + name
    if lib.does_asset_exist(dest + "/" + name):
        mat = lib.load_asset(dest + "/" + name)
        api.delete_all_material_expressions(mat)
    else:
        mat = tools.create_asset(name, dest, ue.Material, ue.MaterialFactoryNew())
    mat.set_editor_property("shading_model", ue.MaterialShadingModel.MSM_UNLIT)
    for key, value in settings.items():
        mat.set_editor_property(key, value)
    return mat


def node(kind, x, y, **params):
    n = api.create_material_expression(mat, getattr(ue, "MaterialExpression" + kind), x, y)
    for key, value in params.items():
        n.set_editor_property(key, value)
    return n


def output(item, channel, prop):
    if not api.connect_material_property(item, channel, getattr(ue.MaterialProperty, "MP_" + prop)):
        raise RuntimeError(prop)


def shade(label, code, **sources):
    pins = []
    for name in sources:
        pin = ue.CustomInput()
        pin.set_editor_property("input_name", name)
        pins.append(pin)
    item = node("Custom", -310, -160, description=label, code=code, inputs=pins,
                output_type=ue.CustomMaterialOutputType.CMOT_FLOAT3)
    for key, (source, channel) in sources.items():
        if not api.connect_material_expressions(source, channel, item, key):
            raise RuntimeError(key)
    output(item, "", "EMISSIVE_COLOR")


def vector(values):
    return "float3(" + ",".join(str(float(v)) for v in values[:3]) + ")"


def save(asset):
    if not lib.save_loaded_asset(asset, False):
        raise RuntimeError(asset.get_name())


if not lib.does_directory_exist(folder + "/Model"):
    load_files([src / "Avatar.glb"], folder + "/Model")
mesh = next((o for o in assets(folder + "/Model") if isinstance(o, ue.SkeletalMesh)), None)
if not mesh:
    raise RuntimeError("Expected one imported skeletal mesh in MotionAvatar/Model")
slots = list(mesh.get_editor_property("materials"))
morphs = [str(n) for n in mesh.get_all_morph_target_names()]
files = sorted(src.glob("T_*.*"))
load_files([f for f in files if not lib.does_asset_exist(folder + "/Maps/" + f.stem)], folder + "/Maps")
paints = {obj.get_name(): obj for obj in assets(folder + "/Maps")}
materials = {d["name"]: d for d in spec["slots"]}
retro = spec["style"] == "PS2"
if len(slots) != len(materials):
    raise RuntimeError("Missing character material slots")
for tex in paints.values():
    tex.set_editor_property("srgb", True)
    tex.set_editor_property("compression_no_alpha", False)
    tex.set_editor_property("compression_settings", ue.TextureCompressionSettings.TC_DEFAULT)
    if retro:
        tex.set_editor_property("filter", ue.TextureFilter.TF_NEAREST)
    save(tex)
az = math.radians(spec["light"]["azimuth"])
elev = math.radians(spec["light"]["elevation"])
light = [math.sin(az)*math.cos(elev), math.cos(az)*math.cos(elev), math.sin(elev)]
for slot in slots:
    d = materials[str(slot.get_editor_property("material_slot_name"))]
    cutoff = float(d["cutoff"]) if d["tex"] else 0.0
    mat = material(d["name"], two_sided=d["double"], used_with_morph_targets=True, used_with_skeletal_mesh=True,
                   blend_mode=ue.BlendMode.BLEND_MASKED if cutoff else ue.BlendMode.BLEND_OPAQUE,
                   opacity_mask_clip_value=cutoff)
    params = {}
    code = "float3 base=" + vector(d["color"]) + ";\n"
    if d["tex"]:
        tex = node("TextureSample", -900, -170, texture=paints[d["tex"]], sampler_type=ue.MaterialSamplerType.SAMPLERTYPE_COLOR)
        if cutoff:
            output(tex, "A", "OPACITY_MASK")
            # Clothing layers can share exactly the same depth. Retest coverage in
            # the colour pass even when only the depth prepass evaluates the mask.
            params["Coverage"] = (tex, "A")
            code += "clip(Coverage-" + str(cutoff) + ");\n"
        params["Paint"] = (tex, "RGB")
        code += "base*=Paint;\n"
    if d["vertex"]:
        params["Tint"] = (node("VertexColor", -900, -360), "")
        code += "base*=Tint.rgb;\n"
    if d["ink"]:
        shade("Outline", code + "return float3(.034,.012,.026)+base*.081;", **params)
    else:
        params["Nrm"] = (node("PixelNormalWS", -850, 210), "")
        params["VV"] = (node("CameraVectorWS", -850, 360), "")
        code += "float3 L=normalize(" + vector(light) + ");\n"
        if retro:
            code += """float sun=smoothstep(-.52,.99,dot(Nrm,normalize(float3(-.72,.68,.91))));
float3 col=base*lerp(float3(.235,.218,.344),float3(1.35,1.19,1.18),sun);
"""
        else:
            code += """float light=dot(Nrm,L);
float sun=.42*smoothstep(-.31,-.15,light)+.58*smoothstep(.046,.215,light);
float3 col=base*lerp(SHADE,float3(1.,.983,.966),sun)*(.965+.074*saturate(Nrm.z));
float rim=pow(1.-saturate(dot(Nrm,VV)),4.);
col+=.035*rim*float3(1.,.81,.73)*saturate(light+.5);
""".replace("SHADE",vector(d["shade"]))
            if d["hair"]:
                code += """float strand=dot(Nrm,normalize(VV+L));
float band=smoothstep(.9,.965,strand)*(1.-smoothstep(.035,.078,abs(Nrm.z-.48)));
col+=float3(.077,.049,.037)*band*smoothstep(.25,.48,light);
"""
        kind = d.get("hybrid")
        if d["iris"]:
            params["uv"] = (node("TextureCoordinate", -850, 480), "")
            code += (src / ("Hybrid_iris.ush" if kind == "iris" else "Iris.ush")).read_text()
        elif kind in ("hair", "skin", "cloth"):
            local = node("PreSkinnedPosition", -1350, 540)
            vertex = node("VertexInterpolator", -980, 540)
            if not api.connect_material_expressions(local, "", vertex, ""):
                raise RuntimeError("Missing bind position")
            params["RestPoint"] = (vertex, "")
            code += "float3 bindPos=RestPoint.xzy*.01;\n" + (src / ("Hybrid_" + kind + ".ush")).read_text()
        shade("Toon shading", code + "\nreturn col*" + str(float(spec["light"]["intensity"])/100) + ";", **params)
    save(mat)
    slot.set_editor_property("material_interface",mat)

mesh.modify()
mesh.set_editor_property("materials", slots)
save(mesh)

mat = material("Floor", two_sided=True)
shade("Studio floor", """float2 p=Pos.xy/80.;
float2 stripe=1.-smoothstep(.002,.002+max(fwidth(p),.0001),abs(frac(p+.5)-.5));
float3 base=lerp(float3(.871,.798,.716),float3(.637,.545,.496),max(stripe.x,stripe.y)*.38*saturate(1.-length(Pos.xy)/1400.));
float2 q=(Pos.xy-Anchor.xy)/float2(108.,58.);
return lerp(base,float3(.105,.056,.13),.54*exp(-dot(q,q)*22.));""",
      Pos=(node("WorldPosition",-850,100),""),Anchor=(node("ActorPositionWS",-850,280),""))
save(mat)
mat = material("Back",two_sided=True)
output(node("Constant3Vector",-320,-100,constant=ue.LinearColor(.871,.798,.716,1.)),"","EMISSIVE_COLOR")
save(mat)
info = dict(mesh=mesh.get_path_name(), morphs=morphs, materials=len(slots))
blade = src / "Sword.glb"
if blade.is_file():
    paint = next((p for p in (src / "Sword.png", src / "Sword.jpg") if p.is_file()), None)
    files = [blade] + ([paint] if paint else [])
    # Keep custom props separate on reimport. Never replace a user's assets.
    fingerprint = hashlib.sha256(b"".join(p.read_bytes() for p in files)).hexdigest()[:12]
    path = folder + "/Blade_" + fingerprint
    if not lib.does_directory_exist(path):
        load_files(files, path)
    contents = assets(path)
    blades = [o for o in contents if isinstance(o, ue.StaticMesh)]
    if len(blades) != 1:
        raise RuntimeError("Supply one static mesh in SourceArt/Sword.glb")
    mat = material("Sword", two_sided=True, used_with_nanite=True)
    if paint:
        texture = next(o for o in contents if isinstance(o, ue.Texture2D) and o.get_name().startswith("Sword"))
        base = node("TextureSample", -850, -120, texture=texture, sampler_type=ue.MaterialSamplerType.SAMPLERTYPE_COLOR)
    else:
        base = node("VertexColor", -850, -120)
    shade("Honed edge", """float3 L=normalize(float3(-.45,.61,.78));
float shine=smoothstep(.89,.985,dot(Nrm,normalize(L+VV)));
float rim=pow(1.-saturate(dot(Nrm,VV)),4.);
return Albedo.rgb*(.6+.49*smoothstep(-.3,.37,dot(Nrm,L)))+(.38*shine+.103*rim)*float3(.84,.94,1.);""",
          Albedo=(base,"RGB" if paint else ""), Nrm=(node("PixelNormalWS",-850,130),""),
          VV=(node("CameraVectorWS",-850,300),""))
    save(mat)
    # Separate boot contacts stay legible in a wide guard or in midair.
    mat = material("TrainingFloor", two_sided=True)
    shade("Foot contacts", """float2 p=Pos.xy;
float2 grid=abs(frac(p/65.+.5)-.5);
float2 stripe=1.-smoothstep(.002,.002+max(fwidth(p/65.),.0001),grid);
float3 horizon=float3(.55,.64,.73);
float3 surface=lerp(float3(.70,.76,.80),horizon,smoothstep(55.,490.,length(p)));
surface-=.073*max(stripe.x,stripe.y)*saturate(1.-length(p)/650.);
float2 q=(p-Anchor.xy)/float2(49.,32.);
float ambient=.36*exp(-dot(q,q)*1.8);
float2 a=(p-BootA.xy)/float2(9.,14.);
float2 b=(p-BootB.xy)/float2(9.,14.);
float shadowA=exp(-dot(a,a)*.89)*saturate(1.46-BootA.z/21.);
float shadowB=exp(-dot(b,b)*.89)*saturate(1.46-BootB.z/21.);
return lerp(surface,float3(.037,.023,.064),saturate(ambient+.90*max(shadowA,shadowB)));""",
          Pos=(node("WorldPosition",-850,40),""), Anchor=(node("ActorPositionWS",-850,180),""),
          BootA=(node("VectorParameter",-850,350,parameter_name="BootA"),""),
          BootB=(node("VectorParameter",-850,510,parameter_name="BootB"),""))
    save(mat)
    mat = material("TrainingBack", two_sided=True)
    shade("Studio sweep", """return lerp(float3(.55,.64,.73),float3(.104,.173,.29),
smoothstep(0.,650.,max(Pos.z,0.)));""", Pos=(node("WorldPosition",-850,60),""))
    save(mat)
    mat = material("Trail", two_sided=True, blend_mode=ue.BlendMode.BLEND_TRANSLUCENT)
    tint = node("VertexColor", -340, 0)
    output(tint, "", "EMISSIVE_COLOR")
    output(tint, "A", "OPACITY")
    save(mat)
    info["sword"] = blades[0].get_path_name()
(src/"import.json").write_text(json.dumps(info,indent=2),encoding="utf-8")
print("MotionStage import ready",info)
