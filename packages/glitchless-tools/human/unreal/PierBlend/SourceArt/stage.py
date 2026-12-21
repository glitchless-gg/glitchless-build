"""Build the Concourse level after importing Ren into a clean project."""
from pathlib import Path
import unreal as ue

levels = ue.get_editor_subsystem(ue.LevelEditorSubsystem)
actors = ue.get_editor_subsystem(ue.EditorActorSubsystem)
assets = ue.EditorAssetLibrary
v = ue.Vector
c = ue.LinearColor

def spawn(kind, name, pos, target=None):
    rot = ue.MathLibrary.find_look_at_rotation(pos, target) if target is not None else ue.Rotator()
    obj = actors.spawn_actor_from_class(kind, pos, rot)
    obj.set_actor_label(name)
    return obj

def material(label, rgb, glow=False):
    name = "M_" + label
    path = "/Game/Studio/" + name
    if assets.does_asset_exist(path):
        return ue.load_asset(path)
    mat = ue.AssetToolsHelpers.get_asset_tools().create_asset(name,"/Game/Studio",ue.Material,ue.MaterialFactoryNew())
    edit = ue.MaterialEditingLibrary
    node = edit.create_material_expression(mat,ue.MaterialExpressionConstant3Vector,-300,0)
    node.set_editor_property("constant",c(*rgb,1))
    slot = ue.MaterialProperty.MP_EMISSIVE_COLOR if glow else ue.MaterialProperty.MP_BASE_COLOR
    assert edit.connect_material_property(node,"",slot)
    assert assets.save_loaded_asset(mat)
    return mat

def block(name, pos, size, mat, shadow=False):
    obj = spawn(ue.StaticMeshActor,name,v(*pos))
    obj.static_mesh_component.set_static_mesh(ue.load_asset("/Engine/BasicShapes/Cube"))
    obj.static_mesh_component.set_material(0,mat)
    obj.static_mesh_component.set_cast_shadow(shadow)
    obj.set_actor_scale3d(v(*(n/100 for n in size)))
    return obj

level = "/Game/Concourse"
assert levels.new_level(level)
platform = material("Track",(.072,.101,.121))
rubber = material("Rubber",(.018,.021,.03))
trim = material("Trim",(.34,.38,.42))
floor = material("Floor",(.069,.078,.084))
ice = material("Ice",(.28,1.6,2.35),True)
fire = material("Amber",(3.1,.64,.21),True)
def backdrop():
    path = "/Game/Studio/M_Marina"
    if assets.does_asset_exist(path):
        return ue.load_asset(path)
    image = Path(ue.Paths.convert_relative_path_to_full(ue.Paths.project_dir())) / "SourceArt/marina.png"
    if not image.exists():
        return material("Horizon", (.32,.47,.66), True)
    tools = ue.AssetToolsHelpers.get_asset_tools()
    task = ue.AssetImportTask()
    for key, value in dict(filename=str(image), destination_path="/Game/Studio",
                           automated=True, replace_existing=False, save=True).items():
        task.set_editor_property(key, value)
    tools.import_asset_tasks([task])
    tex = ue.load_asset("/Game/Studio/marina")
    mat = tools.create_asset("M_Marina","/Game/Studio",ue.Material,ue.MaterialFactoryNew())
    mat.set_editor_property("shading_model",ue.MaterialShadingModel.MSM_UNLIT)
    edit = ue.MaterialEditingLibrary
    node = edit.create_material_expression(mat,ue.MaterialExpressionTextureSample,-300,0)
    node.set_editor_property("texture",tex)
    assert edit.connect_material_property(node,"RGB",ue.MaterialProperty.MP_EMISSIVE_COLOR)
    assert assets.save_loaded_asset(mat)
    return mat

def ribbon_material():
    # The mesh carries a timestamp fade and softer inner edge in vertex alpha.
    if assets.does_asset_exist("/Game/Studio/M_Ribbon"):
        return
    tools = ue.AssetToolsHelpers.get_asset_tools()
    mat = tools.create_asset("M_Ribbon", "/Game/Studio", ue.Material, ue.MaterialFactoryNew())
    mat.set_editor_property("shading_model", ue.MaterialShadingModel.MSM_UNLIT)
    mat.set_editor_property("blend_mode", ue.BlendMode.BLEND_ADDITIVE)
    mat.set_editor_property("two_sided", True)
    edit = ue.MaterialEditingLibrary
    color = edit.create_material_expression(mat, ue.MaterialExpressionVertexColor, -530, 0)
    gain = edit.create_material_expression(mat, ue.MaterialExpressionMultiply, -260, -210)
    gain.set_editor_property("const_b", 4.5)
    assert edit.connect_material_expressions(color, "", gain, "A")
    assert edit.connect_material_property(gain, "", ue.MaterialProperty.MP_EMISSIVE_COLOR)
    assert edit.connect_material_property(color, "A", ue.MaterialProperty.MP_OPACITY)
    assert assets.save_loaded_asset(mat)

ribbon_material()
marina = backdrop()
chalk = material("Porcelain",(.54,.58,.57))
stripe = material("Tangerine",(.96,.18,.036))
dark = material("Dark",(.013,.028,.045))
deck = material("Stone",(.245,.27,.29))
material("Pearl",(6,7,8),True)
material("Plasma",(.24,4,7),True)
material("Solar",(9,2.6,.19),True)
block("Deck",(0,1250,-16),(3100,5770,30),deck)
for x in range(-6,7):
    block("Strip",(x*200,1250,-.55),(198.8,5540,.88),floor if abs(x)>=4 else deck)
for s in [-1,1]:
    block("Safety margin",(s*655,1250,.12),(32,5570,.4),stripe)
    block("Stripe",(s*617,1250,.1),(6,5570,.3),chalk)
    block("Line",(s*146,1250,.08),(3,5570,.25),chalk)
    block("Raised rail",(s*978,1250,35),(35,5590,70),platform)
    block("Edge",(s*957,1250,69),(8,5590,3),ice)
    block("Border",(s*985,1250,478),(45,5600,156),dark)
    for y in [-750,650,2050,3450]:
        block("Marina",(s*1350,y,163),(2,1405,793),marina)
        for i in range(4):
            k=y+350*i-700
            block("Post",(s*989,k,260),(30,18,440),platform)
            block("Facing",(s*971,k,260),(6,7,440),trim)
            block("Lamp",(s*965,k,303),(3,5,145),fire if i%2==0 else ice)
        block("Grid",(0,y+675,512),(2030,33,30),dark)
        block("Tube",(0,y+675,494),(970,10,6),ice)
for y in range(-1450,4050,200):
    block("Seam",(0,y,.08),(1800,1.2,.3),rubber)
    for x in (-500,-300,300,500):
        block("Dash",(x,y,.21),(4,90,.4),trim)
    for s in [-1,1]:
        block("Tick",(s*585,y,.12),(30,8,.35),chalk)
    block("Guide",(0,y,.22),(8,42,.47),fire if y%600==150 else chalk)
for y in [-1460,4030]:
    block("Door",(0,y,300),(2710,21,650),platform)
    for i in range(-8,9):
        block("Rib",(i*130,y,230),(108,34,460),floor)
        block("Detail",(i*130,y,222),(5,39,391),stripe if i%3==0 else dark)
        block("Lighting",(i*130,y,367),(91,40,6),fire if i%3==0 else ice)
block("Roof",(0,1250,592),(2450,5550,30),floor)
for x in [-620,-540,540,620]:
    block("Truss",(x,1250,524),(21,5550,22),trim)
for label, pos, power, color in [
    ("Key", v(186,218,268),3.14,c(1,.81,.61,1)),
    ("Fill",v(265,-152,185),1.89,c(.6,.77,1,1)),
    ("Rim",v(-190,-185,245),5.1,c(.55,.76,1,1)),
    ("Sun",v(-230,149,228),6.1,c(1,.58,.32,1)),
    ("Bounce",v(0,71,60),.44,c(.9,.98,1,1)),
]:
    light=spawn(ue.DirectionalLight,label,pos,v(0,0,110)).light_component
    light.set_mobility(ue.ComponentMobility.MOVABLE)
    light.set_intensity(power)
    light.set_editor_property("specular_scale",.38 if label=="Key" else .17)
    light.set_light_color(color)
    light.set_cast_shadows(label in ("Key","Sun","Rim"))
spawn(ue.PlayerStart,"Arrival",v(0,-1150,155))
actors.set_selected_level_actors([])
assert levels.save_current_level()

