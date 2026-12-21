"""Build a strand-only UE Hair material from a portable Humanoit groom recipe.
Set GLITCHLESS_GROOM_FINISH to the local groom.json path. No mesh or level edits.
"""
import json
import os
from pathlib import Path
import re
import unreal as u


settings = json.loads(Path(os.environ["GLITCHLESS_GROOM_FINISH"]).read_text(encoding="utf-8"))
lib = u.EditorAssetLibrary
api = u.MaterialEditingLibrary


def color(key):
    text = settings[key]
    if not re.fullmatch("#[0-9a-fA-F]{6}", text):
        raise ValueError(key)
    def linear(i):
        x = int(text[i:i+2], 16) / 255.
        return x / 12.92 if x <= .04045 else ((x+.055)/1.055)**2.4
    return u.LinearColor(linear(1), linear(3), linear(5), 1.)


def value(key):
    x = settings[key]
    if type(x) not in (float, int) or not 0 <= x <= 1:
        raise ValueError("Expected 0 to 1 for " + key)
    return float(x)


path = settings["material"]
if not re.fullmatch(r"/Game(?:/[A-Za-z0-9_]+){2,}", path):
    raise ValueError("Use a material path under /Game")
roots, ends = color("roots"), color("color")
settings.setdefault("rootDark", .4)
root_dark = value("rootDark")
span, gloss, tips, dye = map(value, ("rootLength", "gloss", "tips", "fileTint"))
# The portrait finish requires a separate asset. Existing recipes keep the original graph.
close = settings.get("finish", "standard")
layout = settings.get("rootLayout", "off")
if close not in ("standard", "separated") or layout not in ("off", "planar", "polar"):
    raise ValueError("Unknown finish or rootLayout")
settings.setdefault("separation", .55)
settings.setdefault("glint", .43)
separation, glint = value("separation"), value("glint")
folder, name = path.rsplit("/", 1)
if lib.does_asset_exist(path):
    mat = lib.load_asset(path)
    if (settings.get("rebuild") is not True or not isinstance(mat, u.Material) or
            lib.get_metadata_tag(mat, "GhStrandMaterial") != "1"):
        raise ValueError("Choose a new output. Rebuild applies only to generated strand materials")
    mat.modify()
else:
    mat = u.AssetToolsHelpers.get_asset_tools().create_asset(name, folder, u.Material, u.MaterialFactoryNew())
    if not mat:
        raise RuntimeError("Cannot create strand material")
    lib.set_metadata_tag(mat, "GhStrandMaterial", "1")
mat.set_editor_property("used_with_hair_strands", True)
mat.set_editor_property("shading_model", u.MaterialShadingModel.MSM_HAIR)
api.delete_all_material_expressions(mat)


def node(kind, **props):
    n = api.create_material_expression(mat, getattr(u, "MaterialExpression"+kind), -500, 0)
    for k, v in props.items():
        n.set_editor_property(k, v)
    return n


def knob(name, v):
    if isinstance(v, u.LinearColor):
        return node("VectorParameter", parameter_name=name, default_value=v)
    return node("ScalarParameter", parameter_name=name, default_value=v)


def shader(name, typ, text, **values):
    pins = []
    for key in values:
        p = u.CustomInput()
        p.set_editor_property("input_name", key)
        pins.append(p)
    expr = node("Custom", inputs=pins, code=text, description=name,
                output_type=getattr(u.CustomMaterialOutputType, "CMOT_FLOAT"+str(typ)))
    for key, src in values.items():
        n, port = src if isinstance(src, tuple) else (src, "")
        if not api.connect_material_expressions(n, port, expr, key):
            raise RuntimeError("Invalid groom connection " + key + " from " + port)
    return expr


def output(slot, n):
    if not api.connect_material_property(n, "", getattr(u.MaterialProperty, "MP_"+slot)):
        raise RuntimeError("Cannot bind hair channel " + slot)


attr = node("HairAttributes", use_tangent_space=False)
along = (attr, "U")
strand = (attr, "Seed")
direction = node("Transform", transform_source_type=u.MaterialVectorCoordTransformSource.TRANSFORMSOURCE_WORLD,
                 transform_type=u.MaterialVectorCoordTransform.TRANSFORM_VIEW)
if not api.connect_material_expressions(attr, "Tangent", direction, ""):
    raise RuntimeError("Hair Attributes world tangent is required")
if close == "separated":
    # A continuous scalp coordinate moves with the roots. Use off on an unverified
    # UV layout. Never derive a random ID from screen pixels or a moving tangent.
    wave = {"polar": "cos((UV.x-.5)*6.2831853)*cos((UV.y-.5)*3.14159265)",
            "planar": "UV.y + .12*UV.x"}
    if layout == "off":
        locks = knob("LockContrast", 0.)
    else:
        locks = shader("Coherent root pigment", 1, """
float front = """ + wave[layout] + """;
float s = front + .016*sin(19.*front+.45) + .005*sin(37.*front);
float broad = .42*sin(58.*s+.19) + .35*sin(102.*s+1.7);
float fine = .26*sin(182.*s+1.34*sin(26.*front)) + .12*sin(263.*s+.72);
return clamp(broad + fine,-1.,1.);
""", UV=(attr, "Root UV"))
    flow = shader("Broad tangent response", 1, """
float3 t = normalize(float3(T.xy,-T.z)+float3(1.e-6,0,0));
float tilt = dot(t,normalize(float3(-.38,.54,1.55)));
return exp2(-11.*tilt*tilt);
""", T=direction)
    output("BASE_COLOR", shader("Locks, graduated ends and diffuse return", 3, """
float u = saturate(U);
float rise = smoothstep(.0,max(.015,Span),u+.009*(Id-.5));
float3 dye = lerp(RootTint, EndTint, rise);
float3 color = lerp(dye, FileRGB, FileMix);
float root = 1.-.72*RootDark*(1.-smoothstep(.0,.19,u));
float tip = 1.+Tips*smoothstep(.35,.95,u)-.26*smoothstep(.30,.76,u);
// Concentrate contrast on the sweep, lifting only the bright side of the locks
// near the ends. This avoids groups of dark tips cutting through the outer layer.
float pattern = Lock * Separation * (.90+.10*smoothstep(.01,.20,u)) * (1.-.74*smoothstep(.245,.62,u));
float tone = exp2(1.46*pattern + .18*abs(pattern)) * (1.+.046*(Id-.5));
float3 tint = lerp(float3(1.,1.,1.), color/max(.01,max(color.x,max(color.y,color.z))),.20);
float3 radiance = color*Gain*root*tip*tone*(.85+.20*Sheen)*tint;
float3 floorDye = EndTint * float3(.75,.66,.65) * smoothstep(.15,.365,u);
return saturate(max(radiance, floorDye));
""", U=along, Id=strand, Lock=locks, Sheen=flow, Separation=knob("Separation", separation),
           Span=knob("RootLength", span), Tips=knob("Tips", tips), RootDark=knob("RootDark", root_dark),
           EndTint=knob("Lengths", ends), RootTint=knob("Roots", roots),
           FileRGB=(attr, "BaseColor"), FileMix=knob("FileTint", dye), Gain=knob("Gain", 1.4)))
    output("ROUGHNESS", shader("Tip roughness", 1,
           "return clamp(Finish+.048*U-.02*Sheen, .26, .73);",
           Finish=knob("Roughness", .64-.21*gloss), U=along, Sheen=flow))
    output("SPECULAR", shader("Restrained highlights", 1,
           "return saturate(Strength*(.62+.71*Sheen)*(.76+.55*Glint));",
           Strength=knob("Specular", .012+.042*gloss), Glint=knob("Glint", glint), Sheen=flow))
    output("METALLIC", knob("Scatter", .035))
else:
    # Keep the engine's anisotropic response. The broad band follows the moving tangent.
    flow = shader("Fiber alignment", 1, """
float3 t = normalize(float3(T.xy,-T.z)+float3(1.e-6,0,0));
float tilt = dot(t, normalize(float3(-.38,.54,1.55)))+.024*(Id-.5);
return exp2(-16.*tilt*tilt);
    """, T=direction, Id=strand)
    output("BASE_COLOR", shader("Root transition, dyed length and strand variation", 3, """
float u = saturate(U);
float transition = smoothstep(.0,max(.015,Span),u+.042*(Id-.5));
float3 pigment = lerp(RootTint,EndTint,transition);
float3 color = lerp(pigment,FileRGB,FileMix);
float tip = 1.+Tips*smoothstep(.35,.95,u);
float root = 1.-.76*RootDark*(1.-smoothstep(.0,.19,u));
float body = lerp(.73,1.27,Id)*tip*root;
return saturate(color*Gain*body*(.83+.32*Sheen));
    """, U=along, Id=strand, Sheen=flow, Span=knob("RootLength", span), Tips=knob("Tips", tips),
                           RootDark=knob("RootDark", root_dark), EndTint=knob("Lengths", ends), RootTint=knob("Roots", roots),
                           FileRGB=(attr, "BaseColor"), FileMix=knob("FileTint", dye), Gain=knob("Gain", .78)))
    output("ROUGHNESS", shader("Broader tips and irregular glints", 1,
          "return clamp(Finish+.092*(Id-.5)+.06*U-.036*Sheen,.24,.68);",
          Finish=knob("Roughness", .55-.21*gloss), Id=strand, U=along, Sheen=flow))
    output("SPECULAR", shader("Fibre sheen", 1,
          "return saturate(Strength*(.42+1.09*Sheen)*(.86+.28*Id));",
          Strength=knob("Specular", .035+.20*gloss), Id=strand, Sheen=flow))
    output("METALLIC", knob("Scatter", .053))
api.layout_material_expressions(mat)
mat.modify()
if os.environ.get("GLITCHLESS_RECOMPILE") == "1":
    api.recompile_material(mat)
if not lib.save_loaded_asset(mat, False):
    raise RuntimeError("Cannot save groom finish")
print("GROOM FINISH", mat.get_path_name())
