"""Open the delivered rig, dress a Cycles studio and pack a portable .blend."""
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Matrix, Vector
import numpy as np


def create_object(name, data, position=(0, 0, 0), aim=None):
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = position
    if aim is not None:
        obj.rotation_euler = (Vector(aim) - obj.location).to_track_quat("-Z", "Y").to_euler()
    return obj


def shader(mat):
    return mat.node_tree.nodes["Principled BSDF"]


def microstructure(material, scale, depth, strength):
    tree = material.node_tree
    nodes = tree.nodes
    coordinates = nodes.new("ShaderNodeTexCoord")
    coordinates.location = (-1020, -820)
    noise = nodes.new("ShaderNodeTexNoise")
    noise.location = (-820, -820)
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 2.7
    noise.inputs["Roughness"].default_value = 0.62
    bump = nodes.new("ShaderNodeBump")
    bump.location = (-530, -760)
    bump.inputs["Distance"].default_value = depth
    bump.inputs["Strength"].default_value = strength
    normal = shader(material).inputs["Normal"]
    if normal.is_linked:
        tree.links.new(normal.links[0].from_socket, bump.inputs["Normal"])
    tree.links.new(coordinates.outputs["UV"], noise.inputs["Vector"])
    tree.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    tree.links.new(bump.outputs["Normal"], normal)


def materials(obj, coords, polygons, indices, eye_height, scale):
    # Split the skin from the jacket in the offline scene, retaining the
    # original atlas, normals, rig and shape keys.
    slots = obj.data.materials
    jacket = slots[0]
    skin = jacket.copy()
    skin.name = "Skin · warm scatter"
    slots.append(skin)
    face = (indices == 0) & (coords[polygons, 2].mean(axis=1) > eye_height - 0.137 * scale)
    indices[face] = len(slots) - 1
    obj.data.polygons.foreach_set("material_index", indices)
    surface = shader(skin)
    surface.subsurface_method = "RANDOM_WALK_SKIN"
    surface.inputs["Subsurface Weight"].default_value = 0.38
    surface.inputs["Subsurface Radius"].default_value = (1.0, 0.44, 0.26)
    surface.inputs["Subsurface Scale"].default_value = 0.00175
    surface.inputs["Specular IOR Level"].default_value = 0.34
    surface.inputs["IOR"].default_value = 1.41
    surface.inputs["Coat Weight"].default_value = 0.065
    surface.inputs["Coat Roughness"].default_value = 0.38
    microstructure(skin, 1730, 0.000092, 0.46)
    shader(jacket).inputs["Specular IOR Level"].default_value = 0.32
    microstructure(jacket, 2100, 0.00013, 0.32)
    eyes = shader(slots[1])
    eyes.inputs["IOR"].default_value = 1.376
    eyes.inputs["Roughness"].default_value = 0.19
    eyes.inputs["Coat Weight"].default_value = 0.76
    eyes.inputs["Coat Roughness"].default_value = 0.065
    hair = shader(slots[2])
    hair.inputs["Roughness"].default_value = 0.65
    hair.inputs["Specular IOR Level"].default_value = 0.26


def layered_strands(mesh, rig, coords, polygons, indices, spec):
    """Use the exported strip centers for detail. Keep the game hair in the file."""
    slot = mesh.data.materials.find("Layered hair")
    if slot < 0:
        raise ValueError("Missing layered hair guides")
    ids = np.unique(polygons[indices == slot])
    samples = 25  # Two strip vertices at each sample, see src/layers.mjs.
    if len(ids) == 0 or len(ids) % (2 * samples):
        raise ValueError("Invalid layered hair guide stride")
    guides = coords[ids].reshape(-1, samples, 2, 3)
    centers = guides.mean(axis=2)
    if np.abs(np.diff(centers, axis=1)).max() > 0.076:
        raise ValueError("Unexpected order of the layered hair guides")
    group = mesh.vertex_groups.new(name="Game hair")
    group.add(ids.tolist(), 1.0, "REPLACE")
    mask = mesh.modifiers.new("Use individual hairs", "MASK")
    mask.vertex_group = group.name
    mask.invert_vertex_group = True
    rng = np.random.default_rng(867)
    count = 39
    steps = 25
    n = len(guides) * count
    # Resample smooth centerlines, taper to fine points and keep the roots close
    # together. A few loose strands separate from their guides towards the tips.
    t = np.linspace(0, 1, steps, dtype="f")[None, :, None]
    t = t * rng.uniform(0.921, 1.018, (n, 1, 1)).astype("f")
    idx = np.repeat(np.arange(len(guides)), count)[:, None]
    i = np.minimum(((samples - 1) * t[:, :, 0]).astype(np.int32), samples - 2)
    a, b, c, d = [centers[idx, np.clip(i + k, 0, samples - 1)] for k in range(-1, 3)]
    w = (samples - 1) * t - i[..., None].astype("f")
    path = b + 0.5 * w * ((c - a) + w * ((2 * a - 5 * b + 4 * c - d) + w * (3 * (b - c) + d - a)))
    fly = rng.random((n, 1, 1)) < 0.062
    spread = np.linalg.norm(guides[:, 4, 0] - guides[:, 4, 1], axis=1)
    width = np.repeat(spread, count)[:, None, None] * 0.265
    offset = rng.normal(0, 1, (n, 1, 3)).astype("f") * width * (1 + 3.15 * fly)
    path += offset * (0.55 + 0.84 * np.sin(t * 3.1) + 0.38 * t)
    phase = rng.uniform(0, 6.28, (n, 1, 3)).astype("f")
    path += 0.40 * width * np.sin(phase + t * rng.uniform(7, 19, (n, 1, 1)).astype("f")) * (0.5 + t)
    path += rng.normal(0, 0.000112, path.shape).astype("f")
    radii = rng.uniform(0.000027, 0.000047, (n, 1, 1)) * (1 - 0.96 * t**5) * (1 - 0.38 * fly)
    # A fine edge guide carries less hair than a full lock. Keep the same
    # sample count while reducing its optical weight at the hairline.
    radii *= np.clip(width / 0.00056, 0.23, 1.0)
    data = bpy.data.hair_curves.new("Layered strands")
    data.add_curves([steps] * n)
    data.position_data.foreach_set("vector", path.ravel())
    radius = data.attributes.new("radius", "FLOAT", "POINT")
    radius.data.foreach_set("value", radii.astype("f").ravel())
    obj = create_object("Layered strands", data)
    obj.parent = rig
    obj.parent_type = "BONE"
    obj.parent_bone = "c_head"
    bone = rig.data.bones["c_head"]
    obj.matrix_parent_inverse = (
        rig.matrix_world @ bone.matrix_local @ Matrix.Translation((0, bone.length, 0))
    ).inverted()
    mat = bpy.data.materials.new("Hair · roots and lengths")
    if mat.node_tree is None:
        mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()

    def node(ty, x, y):
        nd = tree.nodes.new(ty)
        nd.location = (x, y)
        return nd

    info = node("ShaderNodeHairInfo", -860, 80)
    shader = node("ShaderNodeBsdfHairPrincipled", -150, 40)
    shader.parametrization = "COLOR"
    shader.inputs["Roughness"].default_value = 0.281
    shader.inputs["Random Roughness"].default_value = 0.238

    def ramp(stops, output, y):
        a = node("ShaderNodeValToRGB", -625, y)
        cr = a.color_ramp
        cr.elements.remove(cr.elements[-1])
        for j, (u, col) in enumerate(stops):
            q = cr.elements.new(u) if j else cr.elements[0]
            q.position = u
            q.color = (*col, 1)
        tree.links.new(info.outputs[output], a.inputs[0])
        return a.outputs[0]

    def pigment(hex_color):
        return [min(1.0, 1.9 * (v / 255) ** 2.2) for v in bytes.fromhex(hex_color[1:])]

    root = pigment(spec["hair"])
    tip = pigment(spec.get("tips", spec["hair"]))
    base = ramp([(0.058, root), (0.23, tip)], "Intercept", 230)
    streaks = ramp(
        [(0, (0.245, 0.171, 0.09)), (0.21, (0.705, 0.575, 0.408)), (0.69, (0.98, 0.94, 0.84)), (1, (1, 1, 1))],
        "Random",
        -55,
    )
    mul = node("ShaderNodeMixRGB", -337, 145)
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1
    tree.links.new(base, mul.inputs[1])
    tree.links.new(streaks, mul.inputs[2])
    # Vary whole locks as well as individual hairs. This prevents a uniform
    # grey band on light hair where thousands of child fibers overlap.
    tone = data.attributes.new("Lock shade", "FLOAT", "CURVE")
    shades = rng.choice([.11, .42, 1., 1.13, 1.46], len(guides), p=[.095, .125, .26, .29, .23])
    tone.data.foreach_set("value", np.repeat(shades, count).astype("f"))
    tag = node("ShaderNodeAttribute", -330, -220)
    tag.attribute_name = "Lock shade"
    tint = node("ShaderNodeMixRGB", -102, 106)
    tint.blend_type = "MULTIPLY"
    tint.inputs[0].default_value = .98
    tree.links.new(mul.outputs[0], tint.inputs[1])
    tree.links.new(tag.outputs["Fac"], tint.inputs[2])
    tree.links.new(tint.outputs[0], shader.inputs["Color"])
    shader.location = (120, 60)
    tree.links.new(shader.outputs[0], node("ShaderNodeOutputMaterial", 415, 40).inputs["Surface"])
    data.materials.append(mat)
    return n


def strands(mesh, rig, coords, first, count, spec, curl=None):
    """Scatter child fibers along exported guides and parent to the head bone."""
    if not count:
        return 0
    rng = np.random.default_rng(275)
    guides = coords[first : first + count * 5].reshape(-1, 5, 3)
    roots = guides[:, :2].mean(axis=1)
    mids = guides[:, 2:4].mean(axis=1)
    tips = guides[:, 4]
    spread = guides[:, 1] - guides[:, 0]
    # Leave the short game strips in the packed rig, but render their
    # fibers alone. Mask just the scalp group, preserving brows and lashes.
    if curl is not None:
        group = mesh.vertex_groups.new(name="Scalp strips")
        group.add(list(range(first, first + 5 * count)), 1.0, "REPLACE")
        mask = mesh.modifiers.new("Use fitted scalp fibers", "MASK")
        mask.vertex_group = group.name
        mask.invert_vertex_group = True
    children = 7 if curl is not None else 3
    n = count * children
    t = np.linspace(0, 1, 5)[None, :, None]
    t = t * rng.uniform(0.77, 1.10, (n, 1, 1))

    def repeat(v):
        return np.repeat(v, children, axis=0)[:, None, :]

    curve = (
        repeat(roots) * (1 - t) ** 2
        + 2 * repeat(2 * mids - 0.5 * (roots + tips)) * t * (1 - t)
        + repeat(tips) * t**2
    )
    curve += repeat(spread) * rng.normal(0, 1.35, (n, 1, 1)) * (1 + 1.2 * t)
    curve += rng.normal(0, 0.00018, curve.shape) * t
    widths = rng.uniform(0.000028, 0.000062, (n, 1)) * np.array([1.0, 0.93, 0.82, 0.65, 0.08])
    if (spec["look"] == "photo" and spec["cut"] == "buzz") or (curl or 0) > .32:
        # Curl each child in the plane perpendicular to its own guide.
        axis = repeat(tips - roots)
        axis /= np.maximum(1e-7, np.linalg.norm(axis, axis=2, keepdims=True))
        side = repeat(spread)
        side /= np.maximum(1e-7, np.linalg.norm(side, axis=2, keepdims=True))
        step = np.linspace(0, 1, 11)[None, :, None]
        phase = rng.uniform(-math.pi, math.pi, (n, 1, 1))
        angle = phase + step * rng.uniform(6.2, 9.3, (n, 1, 1))
        width = rng.uniform(.00051, .00155, (n, 1, 1))
        if curl is not None:
            # Give a bundle one bend direction. Anchor its roots and taper
            # very short side hairs so their loops never float off the skin.
            angle += step * curl * 3.1
            width *= np.minimum(1, np.linalg.norm(repeat(tips-roots), axis=2, keepdims=True) * 265)
            width = width * (.45 + .95 * curl) * (1 - np.exp(-step * 8))
            roots = roots + rng.normal(0, .00015, roots.shape)
            axis_noise = rng.normal(0, .00031, (n, 1, 3))
        curve = repeat(roots) + repeat(tips - roots) * step
        curve += width * (side * np.cos(angle) + np.cross(axis, side) * np.sin(angle))
        if curl is not None:
            curve += axis_noise * step
        widths = widths[:, :1] * (1 - .88 * step[0, :, 0] ** 3)
        if curl is not None:
            widths *= np.clip(np.linalg.norm(repeat(tips-roots), axis=2) * 270, .24, 1.0)
    data = bpy.data.hair_curves.new("Swept fibers")
    data.add_curves([curve.shape[1]] * n)
    data.position_data.foreach_set("vector", curve.astype("f").ravel())
    radius = data.attributes.new("radius", "FLOAT", "POINT")
    radius.data.foreach_set("value", widths.astype("f").ravel())
    fibers = create_object("Fine hair · Cycles", data)
    fibers.parent = rig
    fibers.parent_type = "BONE"
    fibers.parent_bone = "c_head"
    bone = rig.data.bones["c_head"]
    fibers.matrix_parent_inverse = (
        rig.matrix_world @ bone.matrix_local @ Matrix.Translation((0, bone.length, 0))
    ).inverted()
    material = bpy.data.materials.new("Hair · individual fibers")
    if material.node_tree is None:
        material.use_nodes = True
    tree = material.node_tree
    hair = tree.nodes.new("ShaderNodeBsdfHairPrincipled")
    hair.location = (-340, 75)
    hair.parametrization = "COLOR"
    rgb = [min(1.0, (v / 255) ** 2.2 * 2.1) for v in bytes.fromhex(spec["hair"][1:])]
    if curl is not None:
        # A dense coil has many lit intersections. Match dark root color
        # while retaining the separate highlights from the strand BSDF.
        mean = sum(rgb) / 3
        density = 1 - .77 * curl * max(0, 1 - mean * 3)
        rgb = [density * (c + (mean - c) * .52 * curl) for c in rgb]
    hair.inputs["Color"].default_value = (*rgb, 1)
    hair.inputs["Roughness"].default_value = 0.39 + .12 * (curl or 0)
    hair.inputs["Random Roughness"].default_value = 0.14
    tree.links.new(hair.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
    tree.nodes.remove(shader(material))
    data.materials.append(material)
    return n


def backdrop(camera, scale):
    # A camera-only emissive card, outside the character. Hide it from bounce
    # rays so the studio can be relit independently of the plate.
    image = bpy.data.images.load(str(Path(__file__).resolve().parents[1] / "looks/ren/marina.png"))
    image.pack()
    image.filepath = "//marina.png"
    canvas = bpy.data.meshes.new("Marina plate")
    canvas.from_pydata(
        [(-1.0, -0.56, 0), (1.0, -0.56, 0), (1.0, 0.56, 0), (-1.0, 0.56, 0)], [], [(0, 1, 2, 3)]
    )
    uv = canvas.uv_layers.new()
    uv.uv.foreach_set("vector", np.array([0, 0, 1, 0, 1, 1, 0, 1], dtype="f"))
    card = create_object("Marina · camera background", canvas)
    card.parent = camera
    card.location = (-0.135 * scale, 0, -4.0 * scale)
    card.scale = (1.29 * scale,) * 3
    card.visible_diffuse = card.visible_glossy = card.visible_shadow = False
    card.visible_transmission = card.visible_volume_scatter = False
    material = bpy.data.materials.new("Marina · unlit")
    if material.node_tree is None:
        material.use_nodes = True
    tree = material.node_tree
    tree.nodes.remove(shader(material))
    plate = tree.nodes.new("ShaderNodeTexImage")
    plate.location = (-550, 200)
    plate.image = image
    emission = tree.nodes.new("ShaderNodeEmission")
    emission.location = (-200, 150)
    emission.inputs["Strength"].default_value = 1.24
    tree.links.new(plate.outputs["Color"], emission.inputs["Color"])
    tree.links.new(emission.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
    canvas.materials.append(material)


def studio(scene, rig, scale, marina):
    eyes = (rig.pose.bones["l_eye"].head + rig.pose.bones["r_eye"].head) * 0.5
    center = eyes - Vector((0, -0.022, 0.047)) * scale

    def light(name, offset, size, power, color):
        data = bpy.data.lights.new(name, "AREA")
        data.shape = "DISK"
        data.size = size * scale
        data.energy = power * scale * scale
        data.color = color
        return create_object(name, data, eyes + Vector(offset) * scale, eyes)

    scene.world = bpy.data.worlds.new("Blue hour")
    scene.world.color = (0.058, 0.081, 0.118)
    light("Window", (1.04, -0.82, 0.73), 0.61, 37, (1.0, 0.80, 0.63))
    light("Bounce", (-1.4, -0.82, 0.27), 1.28, 14, (0.56, 0.79, 1.0))
    light("Sunset", (0.86, 0.84, 0.57), 0.31, 64, (1.0, 0.48, 0.18))
    light("Edge", (-0.78, 0.56, 0.34), 0.53, 22, (0.32, 0.69, 1.0))
    light("Eye light", (0.12, -0.84, 0.13), 0.092, 0.89, (1.0, 0.98, 0.94))
    angle = 0.47
    data = bpy.data.cameras.new("78 mm")
    position = center + Vector((math.sin(angle) * 1.37, -math.cos(angle) * 1.37, 0.045)) * scale
    camera = create_object("Portrait", data, position, center)
    data.lens = 78
    if marina:
        data.shift_x = -0.067
        backdrop(camera, scale)
    data.dof.use_dof = True
    data.dof.focus_distance = (position - eyes).length - 0.018 * scale
    data.dof.aperture_fstop = 4.5
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.cycles.device = "CPU"
    scene.cycles.max_bounces = 5
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"


def complexion(material):
    """Keep small changes in pigment and pores fixed to the animated UVs."""
    tree = material.node_tree
    surface = shader(material)
    bump = surface.inputs["Normal"].links[0].from_node
    bump.inputs["Strength"].default_value = 0.52
    bump.inputs["Distance"].default_value = 0.000123
    grain = bump.inputs["Height"].links[0].from_node
    grain.inputs["Scale"].default_value = 1510
    coords = grain.inputs["Vector"].links[0].from_socket
    # The first layer breaks up broad patches of pigment. A finer noise
    # adds warm and cool speckles without replacing freckles from the fit.
    port = surface.inputs["Base Color"]
    for i, (width, cold, warm) in enumerate(
        [
            (71, (0.96, 0.99, 1.005, 1), (1.05, 0.87, 0.79, 1)),
            (471, (0.85, 0.79, 0.77, 1), (1.115, 1.12, 1.14, 1)),
        ]
    ):
        y = -1240 - i * 480
        pattern = tree.nodes.new("ShaderNodeTexNoise")
        pattern.location = (-1190, y)
        pattern.inputs["Scale"].default_value = width
        pattern.inputs["Detail"].default_value = 3.0
        pattern.inputs["Roughness"].default_value = 0.66
        tree.links.new(coords, pattern.inputs["Vector"])
        pigment = tree.nodes.new("ShaderNodeValToRGB")
        pigment.location = (-970, y)
        for stop, x, col in zip(pigment.color_ramp.elements, (0.29, 0.71), (cold, warm)):
            stop.position = x
            stop.color = col
        tree.links.new(pattern.outputs["Fac"], pigment.inputs[0])
        mix = tree.nodes.new("ShaderNodeMixRGB")
        mix.location = (-637, y)
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 0.59
        tree.links.new(port.links[0].from_socket, mix.inputs[1])
        tree.links.new(pigment.outputs[0], mix.inputs[2])
        tree.links.new(mix.outputs[0], port)


def photo_studio(scene, rig, scale, mesh):
    """Same scale, camera and light for both expressions, no background image."""
    eyes = (rig.pose.bones["l_eye"].head + rig.pose.bones["r_eye"].head) * 0.5
    focus = eyes + Vector((0, -0.02, -0.04)) * scale
    scene.world = bpy.data.worlds.new("Portrait studio")
    world = scene.world.node_tree
    # A brighter neutral sweep only on camera rays, preserving eye contrast.
    path = world.nodes.new("ShaderNodeLightPath")
    mix = world.nodes.new("ShaderNodeMixRGB")
    mix.inputs[1].default_value = (0.043, 0.05, 0.067, 1)
    mix.inputs[2].default_value = (0.123, 0.133, 0.147, 1)
    world.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
    world.links.new(mix.outputs[0], world.nodes["Background"].inputs["Color"])
    for name, offset, power, size, tint in [
        ("Window", (0.99, -1.78, 1.14), 75, 0.93, (1, 0.936, 0.886)),
        ("Fill", (-1.54, -1.66, 0.08), 21, 1.73, (0.79, 0.9, 1)),
        ("Top", (0.2, -0.64, 1.63), 26, 1.65, (1, 0.94, 0.9)),
        ("Catchlight", (-0.32, -1.07, 0.24), 1.69, 0.107, (1, 0.985, 0.956)),
        ("Edge", (-0.5, 0.39, 0.47), 6.7, 0.42, (1, 0.91, 0.835)),
        ("Bounce", (0.13, -1.13, -0.46), 4.3, 0.74, (0.965, 0.98, 1)),
    ]:
        data = bpy.data.lights.new(name, "AREA")
        data.shape = "RECTANGLE"
        data.size = size * scale
        data.size_y = size * scale * 1.34
        if name in ("Window", "Edge", "Catchlight"):
            data.shape = "DISK"
        data.energy = power * scale * scale
        data.color = tint
        create_object(name, data, eyes + Vector(offset) * scale, focus)
    data = bpy.data.cameras.new("Face")
    pos = focus + Vector((0, -1.076, 0.045)) * scale
    data.lens = 104
    scene.camera = create_object("Face", data, pos, focus)
    scene.view_settings.exposure = -0.39
    for mat in mesh.data.materials:
        sh = shader(mat)
        if mat.name.startswith("Skin"):
            complexion(mat)
            sh.inputs["Subsurface Weight"].default_value = 0.35
            sh.inputs["Subsurface Scale"].default_value = 0.00128
            sh.inputs["Specular IOR Level"].default_value = 0.354
        if mat.name == "Acetate":
            sh.inputs["Specular IOR Level"].default_value = 0.162
            sh.inputs["Roughness"].default_value = 0.285
        if mat.name == "Lenses":
            sh.inputs["Transmission Weight"].default_value = 0.76
            sh.inputs["IOR"].default_value = 1.075
        if mat.name == "Eyes":
            sh.inputs["Coat Weight"].default_value = 0.42
            sh.inputs["Coat Roughness"].default_value = 0.103
            sh.inputs["Specular IOR Level"].default_value = 0.245
            sh.inputs["Subsurface Weight"].default_value = 0.12
            sh.inputs["Subsurface Scale"].default_value = 0.00065
        if mat.name == "Lid margins":
            sh.inputs["IOR"].default_value = 1.34
            sh.inputs["Coat Weight"].default_value = 0.38
            sh.inputs["Coat Roughness"].default_value = 0.102
            sh.inputs["Subsurface Weight"].default_value = 0.19
            sh.inputs["Subsurface Scale"].default_value = 0.00042
        if mat.name == "Mouth":
            sh.inputs["Subsurface Weight"].default_value = 0.25
            sh.inputs["Subsurface Scale"].default_value = 0.001
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.max_bounces = 5
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "Khronos PBR Neutral"


def build(folder, groom):
    recipe = json.loads((folder / "recipe.json").read_text())
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    bpy.ops.import_scene.gltf(filepath=str(folder / "character.glb"), merge_vertices=False)
    mesh = next(o for o in scene.objects if o.type == "MESH" and o.data.shape_keys)
    rig = mesh.find_armature()
    actions = {a.name: round(a.frame_range[1] / scene.render.fps, 3) for a in bpy.data.actions}
    keys = mesh.data.shape_keys
    controls = 128 if recipe.get("wardrobe", {}).get("cloth") else 0
    if (
        len(rig.data.bones) != 127 + controls
        or any(f"cloth_{i}" not in rig.data.bones for i in range(controls))
        or "Blink" not in keys.key_blocks
        or set(actions) != set(recipe["clips"])
    ):
        raise ValueError("Blender did not preserve the full rig, Blink and requested clips")
    scene.frame_start = 0
    scene.frame_end = (
        round(actions.get(recipe["clips"][0], 4.2) * scene.render.fps) - 1 if actions else 0
    )
    # Start a dialogue portrait between blinks.
    if recipe.get("dialogue"):
        times = recipe["dialogue"]["blinks"]
        frame = next((i for i in range(12, min(42, scene.frame_end + 1))
                      if all(abs(i / 30 - t) > .18 for t in times)), 0)
        scene.frame_set(frame)
    else:
        scene.frame_set(12 if actions else 0)
    data = mesh.data
    co = np.empty(len(data.vertices) * 3, dtype=np.float32)
    data.vertices.foreach_get("co", co)
    coords = co.reshape(-1, 3)
    ix = np.empty(len(data.polygons), dtype=np.int32)
    data.polygons.foreach_get("material_index", ix)
    tri = np.empty(len(data.polygons) * 3, dtype=np.int32)
    data.polygons.foreach_get("vertices", tri)
    polygons = tri.reshape(-1, 3)
    first = int(polygons[ix == 2].min())
    if first + groom["vertices"] != int(polygons[ix == 2].max()) + 1:
        raise ValueError("Unexpected vertex order while importing strand guides")
    height = rig.data.bones["l_eye"].head_local.z
    scale = recipe["body"]["height"] / 183
    materials(mesh, coords, polygons, ix, height, scale)
    if recipe["cut"] == "layers":
        count = layered_strands(mesh, rig, coords, polygons, ix, recipe)
    else:
        count = strands(mesh, rig, coords, first, groom.get("scalp", 0), recipe, groom.get("curl"))
    photo = recipe["look"] == "photo"
    smile_preview = photo and not recipe.get("dialogue") and "Smile" in actions
    if photo:
        if smile_preview:
            action = bpy.data.actions["Smile"]
            for owner, kind in [(rig, "OBJECT"), (keys, "KEY")]:
                anim = owner.animation_data
                anim.action = action
                anim.action_slot = next(slot for slot in action.slots if slot.target_id_type == kind)
            scene.frame_end = 125
            scene.frame_set(0)
        photo_studio(scene, rig, scale, mesh)
    else:
        studio(scene, rig, scale, recipe["look"] != "sport")
    scene.render.filepath = "//portrait.png"
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(
        filepath=str(folder / "character.blend"), compress=True, relative_remap=False
    )
    bpy.ops.render.render(write_still=True)
    if smile_preview:
        scene.frame_set(75)
        scene.render.filepath = "//smile.png"
        bpy.ops.render.render(write_still=True)
    report = dict(
        version=bpy.app.version_string,
        joints=len(rig.data.bones),
        clips=actions,
        morphs=list(keys.key_blocks.keys())[1:],
        curves=count,
    )
    (folder / "blender.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    build(Path(sys.argv[-1]), json.loads(sys.argv[-2]))
