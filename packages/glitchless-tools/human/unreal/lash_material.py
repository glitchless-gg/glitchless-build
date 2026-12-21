"""Optional close-up material for skinned lash ribbons. Does not assign to a mesh."""
import os
import re
import unreal as ue

asset=os.environ.get("GLITCHLESS_LASH_MATERIAL", "/Game/PortraitGrooms/M_LashCoverage")
if not re.fullmatch(r"/Game(?:/[A-Za-z0-9_]+){2,}",asset):
    raise ValueError("Expected an Unreal material path under /Game")
folder,name=asset.rsplit("/",1)
rebuild=os.environ.get("GLITCHLESS_REBUILD_LASH") == "1"
lib=ue.EditorAssetLibrary
api=ue.MaterialEditingLibrary
def material(name):
    if lib.does_asset_exist(folder+'/'+name):
        mat=lib.load_asset(folder+'/'+name)
        if not rebuild or lib.get_metadata_tag(mat,'GhLashCoverage')!='1' or not isinstance(mat,ue.Material):
            raise ValueError('Asset is not a generated coverage material')
        mat.modify()
        api.delete_all_material_expressions(mat)
    else:
        mat=ue.AssetToolsHelpers.get_asset_tools().create_asset(name,folder,ue.Material,ue.MaterialFactoryNew())
        if not mat: raise RuntimeError('Missing lash material')
        lib.set_metadata_tag(mat,'GhLashCoverage','1')

    return mat

mat=material(name)
for key,val in dict(used_with_morph_targets=True,used_with_skeletal_mesh=True,two_sided=True,
                    blend_mode=ue.BlendMode.BLEND_TRANSLUCENT,
                    translucency_pass=ue.MaterialTranslucencyPass.MTP_BEFORE_DOF,
                    translucency_lighting_mode=ue.TranslucencyLightingMode.TLM_SURFACE_PER_PIXEL_LIGHTING).items():
    mat.set_editor_property(key,val)
def node(kind,**kw):
    n=api.create_material_expression(mat,getattr(ue,'MaterialExpression'+kind),0,0)
    for k,v in kw.items(): n.set_editor_property(k,v)
    return n
def scalar(name,x):
    return node('ScalarParameter',parameter_name=name,default_value=float(x))
def expression(label,dim,code,**params):
    inputs=[]
    for name in params:
        x=ue.CustomInput()
        x.set_editor_property('input_name',name)
        inputs.append(x)
    n=node('Custom',description=label,inputs=inputs,code=code,output_type=getattr(ue.CustomMaterialOutputType,'CMOT_FLOAT'+str(dim)))
    for key,src in params.items():
        a,p=src if isinstance(src,tuple) else (src,'')
        if not api.connect_material_expressions(a,p,n,key): raise RuntimeError(key)
    return n
def output(n,channel):
    if not api.connect_material_property(n,'',getattr(ue.MaterialProperty,'MP_'+channel)):
        raise ValueError(channel)
uv=node('TextureCoordinate')
pigment_value=(node('VertexColor'),'R')
# U is transverse to the ribbon. Expand symmetrically about the skinned centreline.
# Keep the displacement under 0.45 mm per edge on extreme camera changes.
output(expression('Subpixel support on skinned lash ribbons',3,"""
float mmPerPixel = 7.68*length(Cam-P)/max(640.,Res.x);
float radius = clamp(.05*Support*mmPerPixel,0.,.045);
float grade = lerp(1.14,1.025,smoothstep(.24,.46,A));
return normalize(T+float3(.000001,0,0))*((Coord.x*2.-1.)*radius*grade);
""",T=node('VertexTangentWS'),Coord=uv,A=pigment_value,Support=scalar('LashSupport',1.36),
       Res=node('ViewSize'),P=node('WorldPosition'),Cam=node('CameraPositionWS')),'WORLD_POSITION_OFFSET')
# Taper each skinned ribbon continuously at both edges and the tip.
output(expression('Lash density and tapered edges',1,"""
float profile = 1.-smoothstep(.18,1.02,abs(Coord.x*2.-1.));
// The source uses grayscale linear RGB, with the lower row deliberately paler.
float lower = smoothstep(.23,.42,A);
float density = lerp(lerp(.72,.48,smoothstep(.093,.198,A)),lerp(.46,.27,smoothstep(.40,.75,A)),lower);
float area = 1.-.42*smoothstep(.53,1.,Coord.y);
return saturate(Density * density * area * lerp(.21,1.,profile));
""",Coord=uv,A=pigment_value,Density=scalar('LashDensity',.94)),'OPACITY')
output(node('Constant3Vector',constant=ue.LinearColor(.041,.018,.010,1.)),'BASE_COLOR')
output(scalar('LashGlint',.041),'SPECULAR')
output(scalar('LashRoughness',.78),'ROUGHNESS')
api.layout_material_expressions(mat)
mat.modify()
if not lib.save_loaded_asset(mat,False): raise RuntimeError('Cannot save coverage material')
print('LASH built',mat.get_path_name())
