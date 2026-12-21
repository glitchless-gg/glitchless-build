"""Generate Humanoit skin and eye materials in Unreal. Set GLITCHLESS_PORTRAIT to a local JSON file.
Optics adapted from Humanoit (MIT). Keep Portrait-NOTICE.txt with the integration.
"""
import json
import math
import os
import re
from pathlib import Path

import unreal as u

lib = u.EditorAssetLibrary
api = u.MaterialEditingLibrary
tools = u.AssetToolsHelpers.get_asset_tools()
config = json.loads(Path(os.environ["GLITCHLESS_PORTRAIT"]).read_text(encoding="utf-8"))
look = config["look"]


def path(key):
    p = config[key]
    if not re.fullmatch(r"/Game(?:/[A-Za-z0-9_]+)+", p):
        raise ValueError("Expected a project asset path for " + key)
    return p


def amount(name):
    value = look[name]
    if type(value) not in (int, float) or not 0 <= value <= 100:
        raise ValueError(name)
    return value / 100.0


def load(p, cls):
    obj = lib.load_asset(p)
    if not isinstance(obj, cls):
        raise ValueError("Missing or incompatible asset " + p)
    return obj


def owned(name, cls, factory):
    p = folder + "/" + name
    if lib.does_asset_exist(p):
        if config.get('bind') is not True:
            raise ValueError('Choose a new preview folder to protect existing assets')
        asset = load(p, cls)
        if lib.get_metadata_tag(asset, "GlitchlessPortrait") != mesh_path:
            raise ValueError("Choose an unused output folder. Asset already exists at " + p)
        asset.modify()
    else:
        asset = tools.create_asset(name, folder, cls, factory())
        if not asset:
            raise RuntimeError("Cannot create " + p)
        lib.set_metadata_tag(asset, "GlitchlessPortrait", mesh_path)
    return asset


def save(asset):
    if not lib.save_loaded_asset(asset, False):
        raise RuntimeError("Cannot save " + asset.get_path_name())


def node(kind, **opts):
    n = api.create_material_expression(material, getattr(u, "MaterialExpression" + kind), -400, 0)
    for k, v in opts.items():
        n.set_editor_property(k, v)
    return n


def link(source, target, name=""):
    a, pin = source if isinstance(source, tuple) else (source, "")
    if not api.connect_material_expressions(a, pin, target, name):
        raise ValueError(f"Cannot connect {pin} to {target.get_name()}.{name}")


def output(source, prop):
    if not api.connect_material_property(source, "", getattr(u.MaterialProperty, "MP_" + prop)):
        raise ValueError("Cannot bind " + prop)


def expression(label, width, code, **args):
    pins = []
    for key in args:
        p = u.CustomInput()
        p.set_editor_property("input_name", key)
        pins.append(p)
    out = getattr(u.CustomMaterialOutputType, "CMOT_FLOAT" + str(width))
    n = node("Custom", description=label, output_type=out, inputs=pins, code=code)
    for key, value in args.items():
        link(value, n, key)
    return n


def sample(name, kind="COLOR", uv=None):
    n = node("TextureSample", texture=maps[name],
             sampler_type=getattr(u.MaterialSamplerType, "SAMPLERTYPE_" + kind))
    if uv:
        link(uv, n, "UVs")
    return (n, "RGB")


def knob(name, value):
    return node("ScalarParameter", parameter_name=name, default_value=float(value))


def view(src):
    n = node("Transform", transform_source_type=u.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_WORLD,
             transform_type=u.MaterialVectorCoordTransform.TRANSFORM_VIEW)
    link(src, n)
    return n


def skin():
    profile = owned("SP_Dermis", u.SubsurfaceProfile, u.SubsurfaceProfileFactory)
    settings = profile.get_editor_property("settings")
    for name, value in dict(enable_burley=True, enable_mean_free_path=True,
                            mean_free_path_distance=1.16, world_unit_scale=.10,
                            mean_free_path_color=u.LinearColor(1., .32, .16, 1.),
                            roughness0=.68, roughness1=1.19, lobe_mix=.83-amount("skinOil")*.60,
                            ior=1.42).items():
        settings.set_editor_property(name, value)
    profile.set_editor_property("settings", settings)
    save(profile)
    material.set_editor_property("shading_model", u.MaterialShadingModel.MSM_SUBSURFACE_PROFILE)
    material.set_editor_property("subsurface_profile", profile)
    # Interchange imports Y-up/+Z forward as Z-up/+Y forward. Compute masks before animation.
    rest = node("VertexInterpolator")
    link(node("PreSkinnedPosition"), rest)
    eye = knob("EyeHeightCm", height)
    size = knob("FaceScale", scale)
    zone = expression("Forehead, nose and cheek oil", 1, """
float2 mm = float2(abs(P.x), P.z-Height)*10.0/Size;
float2 nose = (mm-float2(0,-16))/float2(15,26);
float2 brow = (mm-float2(0,33))/float2(41,21);
float2 cheek = (mm-float2(36,-15))/float2(21,16);
return saturate(exp(-dot(nose,nose))+exp(-dot(brow,brow))+0.24*exp(-dot(cheek,cheek)));
""", P=rest, Height=eye, Size=size)
    orm = sample("orm", "LINEAR_COLOR")
    oil = knob("Oil", amount("skinOil"))
    # Interchange can insert a red placeholder in sections without COLOR_0.
    # The face texture already contains its pigment. Never assume a vertex tint.
    toned = node("Multiply")
    link(sample("base"), toned, "A")
    link(node("Constant3Vector", constant=u.LinearColor(*gain, 1.)), toned, "B")
    # Temper the level's flat ambient fill at the sockets, nasolabial plane and jaw.
    # Multiply the diffuse response so the face still goes dark in shadow.
    output(expression("Portrait fill and orbital contact", 3, """
float3 n = normalize(float3(Nv.xy,abs(Nv.z)));
float2 mm = float2(abs(P.x),P.z-Height)*10./Size;
float2 orbital = (mm-float2(31.,1.))/float2(21.,9.5);
float2 ala = (mm-float2(10.,-32.))/float2(8.,4.);
float contact = 1.-.235*exp(-dot(orbital,orbital))-.445*exp(-dot(ala,ala));
float key = dot(n,normalize(float3(-.52,.67,.66)));
float wrap = saturate((key+.21)/1.21);
float fill = .365+.991*wrap;
float rim = Fuzz * pow(1.-saturate(n.z),3.);
float weight = Studio*(1.-smoothstep(180.,335.,DistanceCm));
return Dye*lerp(1.,contact*(fill+rim),weight);
""", Dye=toned, Nv=view(node("PixelNormalWS")), P=rest, Height=eye, Size=size,
                      Fuzz=knob("Fuzz", amount("skinFuzz")), Studio=knob("PortraitFill", studio),
                      DistanceCm=node("PixelDepth")), "BASE_COLOR")
    output(expression("Skin film", 1, """
return clamp(Packed.g * (0.58+0.76*Finish) - Oil*(0.09+0.26*Zone),0.265,0.86);
""", Packed=orm, Zone=zone, Oil=oil, Finish=knob("Finish", amount("skinRoughness"))), "ROUGHNESS")
    output(expression("Specular response", 1, "return saturate(0.20 + 0.35*Spec + 0.31*Zone*Oil);",
                      Spec=knob("SkinSpecular", amount("skinSpecular")), Zone=zone, Oil=oil), "SPECULAR")
    output(expression("Retain pore normals", 3, "return normalize(float3(Detail.xy*Relief,Detail.z));",
                      Detail=sample("normal", "NORMAL"), Relief=knob("Relief", amount("skinNormal")*1.26)), "NORMAL")
    output(knob("Scatter", amount("skinScatter")), "OPACITY")


def eye_surface(side):
    uv = node("TextureCoordinate")
    # These centres use the standard Humanoit atlas in millimetres. Its V axis points up the face.
    q = expression("Iris frame", 2, "return ((UV0-.5)*26.18-float2(Offset,-1.18))/Radius;",
                   UV0=uv, Offset=knob("Offset", .37 if side == "right" else -.37),
                   Radius=knob("Radius", 6.04*(.774+.452*amount("eyeIris"))))
    camera = view(node("CameraVectorWS"))
    normal = view(node("PixelNormalWS"))
    ior = knob("CorneaIOR", cornea_ior)
    # Aperture measured on the Humanoit globe in mm. Drive closure independently on each eye.
    lid = expression("Upper lid contact and lower meniscus", 3, """
float2 p = (UV0-.5)*26.18;
float arc = 1.-smoothstep(1.7,15.4,abs(p.x));
float lower = -2.95-3.80*arc;
float upper = lerp(-1.45+5.4*arc,lower+.12,clamp(Closure,-.18,1.));
float top = upper-p.y;
float bottom = p.y-lower;
float contact = lerp(.25,1.,smoothstep(-.6,5.5,top))*lerp(.51,1.,smoothstep(-.9,1.65,bottom));
float band = .16+.56*min(1.,fwidth(bottom));
float film = exp(-pow(abs(bottom-.27)/band,2.))*.16/band;
return float3(contact,smoothstep(-.5,1.95,top)*arc,film*smoothstep(.55,2.5,top)*arc);
""", UV0=uv, Closure=knob("LidClosure", 0.))
    shift = expression("Corneal chamber", 2, """
float2 xy = Q/1.39;
float3 dome = normalize(float3(xy,sqrt(max(.01,1.-dot(xy,xy)))));
float2 axisTilt = clamp(Nv.xy-(UV0-.5)*1.94,-.84,.84);
float3 V = normalize(float3(Cam.xy-axisTilt,abs(Cam.z)));
float3 ray = refract(-V,dome,1./IOR);
float3 axis = refract(float3(0,0,-1),dome,1./IOR);
float2 travel = ray.xy/max(.32,-ray.z)-axis.xy/max(.32,-axis.z);
return UV0 + travel*((1.05+3.1*Depth)*saturate(1.-dot(Q,Q))/26.18);
""", UV0=uv, Q=q, Cam=camera, Nv=normal, IOR=ior, Depth=knob("IrisDepth", amount("eyeIrisDepth")))
    wet = knob("Wetness", amount("eyeWetness"))
    output(expression("Iris fibres, lid contact and limbal ring", 3, """
float r = length(Q);
float iris = 1.-smoothstep(.83,1.08,r);
float lid = Aperture.x;
float corners = 1.-.49*smoothstep(1.12,2.15,abs(Q.x));
float3 tissue = lerp(Tex,dot(Tex,float3(.28,.59,.13)).xxx,.23*iris);
float arc = exp(-22.*(r-.68)*(r-.68))*saturate(.5*Q.x-Q.y);
return tissue * lid * corners * (lerp(.82,1.25,iris) + 1.13*iris*arc);
""", Q=q, Aperture=lid, Tex=sample(side, uv=shift)), "BASE_COLOR")
    output(expression("Tear film", 1, "return lerp(.34,.174,Wet);", Wet=wet), "ROUGHNESS")
    output(knob("CorneaSpecular", .096), "SPECULAR")
    # A view-relative softbox reflected by the moving globe. Keep real scene lighting & highlights.
    output(expression("Softbox reflection and tear rim", 3, """
float3 N = normalize(float3(Nv.xy,abs(Nv.z)));
float3 V = normalize(float3(Cam.xy,abs(Cam.z)));
float r = length(Q);
float cornea = 1.-smoothstep(.84,1.12,r);
float3 cap = normalize(float3(Q*.7194,sqrt(max(.01,1.-dot(Q,Q)*.5176))));
float2 tilt = clamp(N.xy-(UV0-.5)*1.94,-.84,.84);
cap = normalize(float3(cap.xy + tilt,cap.z));
float3 R = reflect(-V,normalize(lerp(N,cap,.6*cornea)));
float2 pane = (R.xy-float2(-.39,.457))/float2(.131,.108);
float blur = clamp(.31*length(fwidth(pane)),.08,2.8);
float variance = 1.+blur*blur;
float d = dot(pane,pane);
float glint = exp(-1.20*d/variance)/variance + .10*exp(-.135*d);
float2 fill = (R.xy-float2(.61,.18))/float2(.092,.099);
float bounce = exp(-dot(fill,fill)/variance)/variance;
float f0 = (IOR-1.)/(IOR+1.);
float fresnel = f0*f0 + (1.-f0*f0)*pow(1.-saturate(dot(N,V)),5.);
float sky = smoothstep(-.22,.75,R.y);
float show = smoothstep(.30,.83,R.z)*Aperture.y*lerp(.22,1.,cornea);
float3 panel = float3(1.,.94,.91)*glint+float3(.66,.83,1.)*(.112*bounce+.011*sky);
float3 rim = float3(.067,.086,.10)*Aperture.z;
return (1.-smoothstep(180.,335.,DepthCm))*Wet*Power*(show*min(.075,fresnel)*panel+rim*.029);
""", Q=q, Nv=normal, UV0=uv, Cam=camera, Wet=wet, Aperture=lid, IOR=ior,
                       DepthCm=node("PixelDepth"), Power=knob("Panel", 86.*studio)), "EMISSIVE_COLOR")


cornea_ior = config.get("corneaIOR", 1.41)
if type(cornea_ior) not in (float, int) or not 1.2 <= cornea_ior <= 1.6:
    raise ValueError("Expected corneaIOR between 1.2 and 1.6")
mesh_path = path("mesh")
folder = path("output")
mesh = load(mesh_path, u.SkeletalMesh)
slots = list(mesh.get_editor_property("materials"))
height, scale = config["eyeHeightCm"], config["faceScale"]
studio = config.get("studio", .77)
if type(studio) not in (float, int) or not 0 <= studio <= 1:
    raise ValueError("Studio fill must be between 0 and 1")
gain = config.get("gain", [1., 1., 1.])
if len(gain) != 3 or not all(type(x) in (int, float) and math.isfinite(x) and 0 < x <= 400
                             for x in [height, scale, *gain]) or scale > 10 or max(gain) > 4:
    raise ValueError("Invalid bind measurements or gain")
for k in ("skinFuzz", "skinNormal", "skinRoughness", "skinSpecular", "skinOil", "skinScatter",
          "eyeWetness", "eyeIrisDepth", "eyeIris"):
    amount(k)
maps = {k: load(path(k), u.Texture2D) for k in ("base", "normal", "orm", "left", "right")}
for k, tex in maps.items():
    if tex.get_editor_property("srgb") != (k in ("base", "left", "right")):
        raise ValueError("Check sRGB for " + k)
if maps["normal"].get_editor_property("compression_settings") != u.TextureCompressionSettings.TC_NORMALMAP:
    raise ValueError("Expected normal map compression")
bindings = {}
for kind in ("skin", "left", "right"):
    name = config["slots"][kind]
    asset_name = "M_Portrait_" + kind.capitalize()
    matches = [i for i, s in enumerate(slots) if s.material_interface and (
        s.material_interface.get_name() == name or
        s.material_interface.get_path_name().split(".")[0] == folder + "/" + asset_name)]
    if len(matches) != 1 or matches[0] in bindings:
        raise ValueError("Expected one distinct material for " + name)
    bindings[matches[0]] = (kind, asset_name)
for i, (kind, name) in bindings.items():
    material = owned(name, u.Material, u.MaterialFactoryNew)
    material.set_editor_property("used_with_morph_targets", True)
    material.set_editor_property("used_with_skeletal_mesh", True)
    api.delete_all_material_expressions(material)
    if kind == "skin":
        skin()
    else:
        eye_surface(kind)
    api.layout_material_expressions(material)
    if os.environ.get("GLITCHLESS_RECOMPILE") == "1":
        api.recompile_material(material)
    material.modify()
    save(material)
    slots[i].set_editor_property("material_interface", material)
    print("PORTRAIT prepared", i, material.get_path_name())
if config.get("bind") is True:
    mesh.modify()
    mesh.set_editor_property("materials", slots)
    save(mesh)
    print("PORTRAIT bound", mesh_path)
