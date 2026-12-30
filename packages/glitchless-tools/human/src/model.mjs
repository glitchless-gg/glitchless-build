import { BufferGeometry, BufferAttribute, Matrix4, Vector3, Quaternion } from '../runtime/three.js'
import { retarget } from './motion.mjs'
import { variantNames } from './variations.mjs'
import { writeGlb } from '../runtime/sparse.js'
import { texture, fitSurface, eyeTexture } from './surface.mjs'
import { sculpt, expression } from './photo/sculpt.mjs'
import { refineHead } from './photo/head-detail.mjs'
import { portraitSpeech } from './speech-layer.mjs'
import { softenClosure, margins, irisMap, eyeFront, lidContact } from './photo/eyes.mjs'
import { glasses } from './photo/glasses.mjs'
import { layers } from './layers.mjs'
import { fitCap } from './photo/groom.mjs'
import { isSportswear } from './wardrobe/presets.mjs'
import { crop } from './hair.mjs'

import { facialShapes, performance, photoControls } from './dialogue.mjs'
import { mouth, openMouth } from './mouth.mjs'

const vec = (a, i) => new Vector3().fromArray(a, i * 3)

// Humanoit evaluates into reusable world-space buffers. Snapshot a frame as local
// TRS before asking for the next one. The skin and motion share the same bind.
function frame(body, model) {
  const world = body.jointNames.map((_, i) =>
    new Matrix4().compose(
      vec(model.joints, i),
      new Quaternion().fromArray(model.rotations, i * 4).normalize(),
      new Vector3().setScalar(model.scales[i]),
    ),
  )
  const inverse = world.map((matrix) => matrix.clone().invert())
  const nodes = world.map((matrix, i) => {
    const parent = body.parents[i]
    const local = parent < 0 ? matrix : matrix.clone().premultiply(inverse[parent])
    const t = new Vector3(),
      r = new Quaternion(),
      s = new Vector3()
    local.decompose(t, r, s)
    return {
      name: body.jointNames[i],
      translation: t.toArray(),
      rotation: r.normalize().toArray(),
      scale: s.toArray(),
    }
  })
  return { nodes, inverse }
}

function writer(doc) {
  const parts = []
  let size = 0
  function view(array, target) {
    const data = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const padding = Buffer.alloc((4 - (data.length % 4)) % 4)
    const id = doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.length, target }) - 1
    parts.push(data, padding)
    size += data.length + padding.length
    return id
  }
  function accessor(data, width, target, bounds = false) {
    const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5125
    const a = {
      bufferView: view(data, target),
      componentType,
      count: data.length / width,
      type: width === 1 ? 'SCALAR' : width === 16 ? 'MAT4' : 'VEC' + width,
    }
    if (bounds) {
      a.min = Array(width).fill(Infinity)
      a.max = Array(width).fill(-Infinity)
      for (let i = 0; i < data.length; i++) {
        const k = i % width
        a.min[k] = Math.min(a.min[k], data[i])
        a.max[k] = Math.max(a.max[k], data[i])
      }
    }
    return doc.accessors.push(a) - 1
  }
  function map(name, png) {
    const source = doc.images.push({ name, bufferView: view(png), mimeType: 'image/png' }) - 1
    return { index: doc.textures.push({ source }) - 1 }
  }
  function material(name, png, roughnessFactor) {
    return (
      doc.materials.push({
        name,
        pbrMetallicRoughness: {
          baseColorTexture: map(name, png),
          metallicFactor: 0,
          roughnessFactor,
        },
      }) - 1
    )
  }
  function primitive({ position, normal, uv, joints, weights, indices }, material) {
    return {
      material,
      indices: accessor(indices, 1, 34963),
      attributes: {
        POSITION: accessor(position, 3, 34962, true),
        NORMAL: accessor(normal, 3, 34962),
        TEXCOORD_0: accessor(uv, 2, 34962),
        JOINTS_0: accessor(joints, 4, 34962),
        WEIGHTS_0: accessor(weights, 4, 34962),
      },
    }
  }
  return {
    accessor,
    material,
    primitive,
    map,
    finish: () => {
      doc.buffers = [{ byteLength: size }]
      return writeGlb(doc, Buffer.concat(parts, size))
    },
  }
}

// The neutral Momentum surface spans the opening between the lids. Remove
// only the long triangles crossing that gap, in template millimetres. Otherwise
// the skin intersects the cornea and cuts through the iris as the eyes blink.
function openLids({ indices, anchor }) {
  const visible = []
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t],
      b = indices[t + 1],
      c = indices[t + 2]
    const y = anchor[3 * a + 1]
    if (y > 1.612 && y < 1.634 && anchor[3 * a + 2] > 0.108) {
      const points = [a, b, c].map((i) => vec(anchor, i).multiplyScalar(1000))
      const heights = points.map((p) => p.y)
      if (
        points.every(
          (p) => Math.abs(p.x) > 16 && Math.abs(p.x) < 48 && p.y > 1613 && p.y < 1633 && p.z > 109,
        ) &&
        Math.max(...heights) - Math.min(...heights) > 1.8
      )
        continue
    }
    visible.push(a, b, c)
  }
  return Uint32Array.from(visible)
}

function eyes(body, model, detailed, portrait) {
  const position = [],
    normal = [],
    uv = [],
    joints = [],
    weights = [],
    indices = []
  const sockets = []
  const rings = portrait ? 60 : detailed ? 36 : 24,
    sides = portrait ? 80 : detailed ? 56 : 40
  for (const side of ['left', 'right']) {
    const mark = body.landmarks[side]
    const upper = vec(model.positions, mark.eyeUpper),
      lower = vec(model.positions, mark.eyeLower)
    const radius = vec(model.positions, mark.eyeInner).distanceTo(vec(model.positions, mark.eyeOuter)) * 0.585
    const center = upper.lerp(lower, 0.5)
    center.z -= radius * (portrait ? 1.029 : detailed ? 1.036 : 0.987)
    center.y -= detailed ? 0.00022 : 0.00075
    sockets[Number(center.x > 0)] = { center, radius, sizeOnly: portrait?.sizeOnly }
    const bone = body.jointNames.indexOf(side[0] + '_eye')
    const start = position.length / 3
    // The limbus lies at r = 0.172 in the eye texture. Convert a measured
    // diameter to UV scale without resizing the eye or changing its pivot.
    const irisUV = portrait?.iris
      ? Math.min(0.559, Math.max(0.448, (0.344 * radius) / (portrait.scale * portrait.iris)))
      : 0.52
    for (let i = 0; i <= rings; i++) {
      const phi = (i * Math.PI) / rings
      for (let j = 0; j < sides; j++) {
        const theta = (j * 2 * Math.PI) / sides
        const x = Math.cos(theta) * Math.sin(phi),
          y = Math.sin(theta) * Math.sin(phi),
          z = Math.cos(phi)
        const dome = portrait && z > 0 ? Math.max(0, 1 - (x * x + y * y) / 0.183) : 0
        position.push(
          center.x + radius * x,
          center.y + radius * y,
          center.z + radius * (portrait && z > 0
            ? eyeFront(x * Math.sign(center.x), y, portrait.sizeOnly)
            : z - (detailed ? .139 : .065) * x * Math.sign(center.x)),
        )
        if (dome) {
          const convex = 1 + 1.11 * dome,
            mag = Math.hypot(x * convex, y * convex, z)
          normal.push((x * convex) / mag, (y * convex) / mag, z / mag)
        } else normal.push(x, y, z)
        if (portrait)
          uv.push(
            0.5 + x * irisUV + 0.005 * Math.sign(center.x),
            (portrait.iris && !portrait.sizeOnly ? 0.541 : 0.522) - y * irisUV,
          )
        else uv.push(0.5 + x * 0.5 - (detailed ? 0.044 - 0.012 * Math.sign(center.x) : 0), 0.5 - y * 0.5)
        joints.push(bone, 0, 0, 0)
        weights.push(1, 0, 0, 0)
        const a = start + i * sides + j,
          b = start + i * sides + ((j + 1) % sides)
        if (i && i < rings) indices.push(a, a + sides, b)
        if (i < rings - 1) indices.push(b, a + sides, b + sides)
      }
    }
  }
  return {
    sockets,
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    uv: new Float32Array(uv),
    joints: new Uint16Array(joints),
    weights: new Float32Array(weights),
    indices: new Uint16Array(indices),
  }
}

function motion(name, body, spec, bind, accessor, shapeCount, capture) {
  const sample = (pose, angles) => frame(body, body.evaluate(spec.body, pose, { angles })).nodes
  // Rig-local axes mirror across the arms. Drop both shoulders, let the
  // fingertips curl inward, and turn the head slightly toward the light.
  const ease = { l_clavicle: [0, -5, 1], r_clavicle: [0, -4, 1], l_uparm: [0, -3, 0], r_uparm: [0, -2, 0] }
  for (const side of ['l', 'r']) {
    for (const [i, finger] of ['index', 'middle', 'ring', 'pinky'].entries()) {
      const id = side + '_' + finger
      const grip =
        name === 'Arc' || variantNames.includes(name)
          ? side === 'r'
            ? 36
            : 8
          : ['Run', 'Leap', 'Dodge'].includes(name)
            ? 21
            : 0
      ease[id + '1'] = [0, 0, 9 + grip + 2 * i]
      ease[id + '2'] = [0, 0, 18 + grip + 3 * i]
      ease[id + '3'] = [0, 0, 9 + grip + 2 * i]
    }
  }
  if (name === 'Dialogue')
    return dialogueClip(spec.dialogue, bind, sample('relaxed', ease), accessor, shapeCount, spec.look === 'photo')
  const smiling = spec.look === 'photo' && name === 'Smile'
  if (!smiling && !['Idle', 'Reach'].includes(name)) {
    const { frames, times, report } = capture(name, sample('relaxed', ease))
    return { ...skeletalClip(name, bind, accessor, frames, times), extras: report }
  }
  const photoPose = (n) =>
    sample('relaxed', {
      ...ease,
      c_spine2: [-0.75 * n, 0, -0.6 * n],
      c_neck: [0.65 * n, 0, 0.14 * n],
      c_head: [0.46 * n, 0, -0.18 * n],
    })
  const rest =
    spec.look === 'photo'
      ? photoPose(0)
      : sample('relaxed', { ...ease, c_spine2: [-4, -2, -1], c_neck: [5, 3, 1], c_head: [4, 2, 2] })
  const inhale =
    spec.look === 'photo'
      ? photoPose(1)
      : sample('relaxed', {
          ...ease,
          c_spine2: [-4, -2, -1.7],
          c_neck: [7, 3.6, 1],
          c_head: [7, 2, 1.5],
          l_clavicle: [0, -4, 2],
          r_clavicle: [0, -3.3, 0.8],
        })
  const frames = name === 'Reach' ? [rest, inhale, sample('reach'), rest] : [rest, inhale, rest]
  const times = name === 'Reach' ? [0, 0.45, 1.4, 2.6] : [0, 2.1, 4.2]
  return skeletalClip(name, bind, accessor, frames, times, shapeCount, smiling)
}

function skeletalClip(name, bind, accessor, frames, times, shapeCount, smiling = false) {
  const input = accessor(new Float32Array(times), 1, undefined, true)
  const channels = [],
    samplers = []
  for (let node = 0; node < bind.length; node++) {
    for (const path of ['translation', 'rotation', 'scale']) {
      const base = bind[node][path]
      const values = frames.flatMap((frame) => frame[node][path])
      if (values.every((v, i) => Math.abs(v - base[i % base.length]) < 1e-6)) continue
      const output = accessor(new Float32Array(values), base.length)
      const sampler = samplers.push({ input, output }) - 1
      channels.push({ sampler, target: { node, path } })
    }
  }
  if (!shapeCount) return { name, channels, samplers }
  // Keep a separate clock for the much shorter eyelid motion.
  const blink = name === 'Idle' ? 2.65 : 0.5
  const clock = smiling
    ? Float32Array.from({ length: 127 }, (_, i) => i / 30)
    : new Float32Array([0, blink - 0.1, blink, blink + 0.04, blink + 0.19, times.at(-1)])
  const weights = new Float32Array(clock.length * shapeCount)
  const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
  for (let i = 0; i < clock.length; i++) {
    weights[i * shapeCount] = smiling ? ease((i - 50) / 3) * ease((58 - i) / 4) : Number(i === 2 || i === 3)
    if (smiling) {
      const peak = ease((i - 11) / 30) * ease((119 - i) / 32)
      // Dialogue keeps PhotoSmile last. In a portrait it remains second.
      const portrait = shapeCount === 2 + photoControls.length
      weights[i * shapeCount + (portrait ? 1 : shapeCount - 1)] = peak
      if (portrait) weights[i * shapeCount + 2 + photoControls.indexOf('Squint')] =
        0.5 * peak * (1 - weights[i * shapeCount])
    }
  }
  const sampler =
    samplers.push({
      input: accessor(clock, 1, undefined, true),
      output: accessor(weights, 1),
    }) - 1
  channels.push({ sampler, target: { node: bind.length, path: 'weights' } })
  return { name, channels, samplers }
}

// Shade the compressed eyelid with the surrounding curved skin. Tiny
// triangles along the rolled border can otherwise draw a second hard line.
// Use only the closed normal target so the relaxed eye stays unchanged.
function softenLidNormals(body, positions, normals, sockets) {
  for (let k=0;k<positions.length;k+=3) {
    const r=Math.abs(body.anchor[k]), y=body.anchor[k+1]
    if (r<.015 || r>.05 || y<1.607 || y>1.64 || body.anchor[k+2]<.106) continue
    const {center,radius}=sockets[Number(positions[k]>0)]
    const x=(positions[k]-center.x)/radius, v=(positions[k+1]-center.y)/radius
    const z=(positions[k+2]-center.z)/radius
    if (z<.48 || Math.abs(x)>1.05) continue
    const falloff=Math.exp(-((v+.235)**2)/.055 - (x**6)/.65)
    const w=.59*falloff
    const nx=normals[k]*(1-w)+w*(x*.68+Math.sign(center.x)*.10)
    const ny=normals[k+1]*(1-w)+w*v*.65
    const nz=normals[k+2]*(1-w)+w*z
    const mag=Math.hypot(nx,ny,nz)
    if (mag>1e-6) normals.set([nx/mag,ny/mag,nz/mag],k)
  }
}

function shellNormals(body, positions) {
  const sum = new Float32Array(positions.length)
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3()
  for (let i = 0; i < body.indices.length; i += 3) {
    a.fromArray(positions, 3 * body.indices[i])
    b.fromArray(positions, 3 * body.indices[i + 1]).sub(a)
    c.fromArray(positions, 3 * body.indices[i + 2]).sub(a)
    b.cross(c)
    for (let j = i; j < i + 3; j++) {
      const k = body.baseIndex[body.indices[j]] * 3
      sum[k] += b.x
      sum[k + 1] += b.y
      sum[k + 2] += b.z
    }
  }
  const normals = new Float32Array(positions.length)
  for (let i = 0; i < body.vertexCount; i++) {
    a.fromArray(sum, 3 * body.baseIndex[i])
      .normalize()
      .toArray(normals, 3 * i)
  }
  return normals
}

export function generate(body, spec, refine, identity, custom = new Map(), travel = false) {
  const expressions = new Float32Array(72)
  if (spec.look === 'ren') {
    expressions[0] = 0.09
    expressions[28] = 0.32
    expressions[29] = 0.26
    expressions[32] = 0.13
    expressions[33] = 0.08
  }
  if (spec.look === 'mack') {
    expressions[0] = 0.18
    expressions[1] = 0.14
    expressions[28] = 0.26
    expressions[29] = 0.32
  }
  if (refine && spec.look !== 'photo') {
    // Soft default gaze. The keyed blink still ends at the closed pose.
    expressions[12] = 0.09
    expressions[13] = 0.095
  }
  const model = body.evaluate(spec.body, 'a', { expressions })
  const { nodes, inverse } = frame(body, model)
  const joints = nodes.map((_, i) => i)
  for (const i of joints) {
    const parent = body.parents[i]
    if (parent >= 0) (nodes[parent].children ??= []).push(i)
  }
  const mesh = nodes.push({ name: spec.name, mesh: 0, skin: 0 }) - 1
  const doc = {
    asset: {
      version: '2.0',
      generator: 'Glitchless Human / Humanoit Momentum',
      copyright:
        'Modified Momentum Human Rig v1.2.2 © Meta Platforms, Inc. and affiliates. Apache-2.0. See accompanying notices.',
    },
    scene: 0,
    scenes: [{ nodes: [0, mesh], extras: { name: spec.name, heightCm: spec.body.height, look: spec.look } }],
    nodes,
    accessors: [],
    bufferViews: [],
    materials: [],
    textures: [],
    images: [],
  }
  const { accessor, material, primitive, map, finish } = writer(doc)
  const matrices = new Float32Array(inverse.flatMap((matrix) => matrix.elements))
  doc.skins = [{ name: 'Momentum', skeleton: 0, joints, inverseBindMatrices: accessor(matrices, 16) }]
  const ids = body.skinIndices.map((id, i) => (body.skinWeights[i] ? id : 0))
  const style =
    spec.look === 'photo'
      ? {
          ...spec,
          outfit: identity.outfit,
          brows: identity.shape.brow,
          chinShade: identity.chinShade,
          tracedBrow: !!identity.report?.face?.browTrace,
          hairlineOffset: Math.max(-0.32, Math.min(1.52, (identity.hairline - 0.98) * 4.55)),
        }
      : spec
  if (identity?.groom?.cut && spec.cut === identity.groom.cut)
    style.cap = fitCap(body, model, identity.groom, identity.report.hair)
  const position = fitSurface(body, model, style)
  const portrait = spec.look === 'photo' ? sculpt(body, position, identity, spec.features) : null
  const shell = refine || spec.dialogue || portrait ? { ...body, indices: openLids(body) } : body
  if (spec.dialogue || portrait) shell.indices = openMouth(body, shell.indices)
  // The evaluator reuses the joint buffer. Preserve the bind pivot for motion checks.
  const jawOffset = 3 * body.jointNames.indexOf('c_jaw')
  const pivot = portrait && model.joints.slice(jawOffset, jawOffset + 3)
  const ocular = eyes(body, model, !!refine || !!spec.dialogue || !!portrait, portrait)
  const rest = model.positions.slice()
  const baseExpression = expressions.slice()
  const extra = spec.dialogue || portrait ? facialShapes(body, spec, expressions, rest) : []
  expressions[12] = expressions[13] = 0.99
  const closed = body.evaluate(spec.body, 'a', { expressions })
  const delta = closed.positions.map((v, i) => (body.anchor[i - (i % 3) + 1] > 1.55 ? v - rest[i] : 0))
  if (portrait) for (let i = 0; i < delta.length; i++) delta[i] -= portrait.lidDelta[i]
  if (portrait) {
    identity.report.face.lidContact = lidContact(body.anchor, position, delta, ocular.sockets, portrait.scale)
    const smile = expression(body, spec, baseExpression, rest, identity, portrait.scale).delta
    identity.report.face.lidClosure = softenClosure(body, shell.indices, position, delta, portrait.scale, smile)
    refineHead(body, position, identity, spec.features, { indices: shell.indices, blink: delta, smile, pivot, extra })
  }
  const outer = {
    position,
    normal: shellNormals(shell, position),
    uv: body.uv,
    weights: body.skinWeights,
    joints: ids,
    indices: shell.indices,
  }
  const pass = refine?.(body, outer, style, delta)
  const maps = texture(body, style, pass?.ao, identity)
  const fitted = isSportswear(spec.wardrobe)
  const suit = material(portrait ? 'Portrait surface' : 'Flight suit', maps.color, maps.normal ? 1 : 0.81)
  const primitives = [
    primitive(outer, suit),
    primitive(
      ocular,
      material(
        'Eyes',
        portrait ? irisMap(spec.iris) : eyeTexture(spec.iris, !!pass || fitted, fitted),
        portrait ? 0.18 : pass ? 0.19 : 0.28,
      ),
    ),
  ]
  if (maps.normal) {
    const surface = doc.materials[suit]
    surface.normalTexture = map('Surface normals', maps.normal)
    surface.pbrMetallicRoughness.metallicRoughnessTexture = map('Surface roughness', maps.roughness)
    const buffer = new BufferGeometry()
    buffer.setIndex(new BufferAttribute(outer.indices, 1))
    for (const key of ['position', 'normal', 'uv'])
      buffer.setAttribute(key, new BufferAttribute(outer[key], key === 'uv' ? 2 : 3))
    buffer.computeTangents()
    const tangents = buffer.getAttribute('tangent').array
    primitives[0].attributes.TANGENT = accessor(tangents, 4, 34962)
  }
  const hair =
    pass?.hair ??
    ((spec.cut === 'crop' && spec.look !== 'sport') || ((portrait || fitted) && spec.cut === 'buzz')
      ? crop(body, outer, portrait || fitted ? style : null, spec.hair)
      : null)
  if (hair) {
    const id = material('Groom', hair.texture, pass ? 0.73 : 0.92)
    doc.materials[id].doubleSided = true
    primitives.push(primitive(hair, id))
  }
  const shapes = [{ name: 'Blink', delta }, ...(spec.dialogue ? extra : [])]
  const oral = spec.dialogue || portrait ? mouth(body, outer, !!portrait, identity?.report?.face?.likeness?.teeth) : null
  let mouthPrimitive
  if (oral) {
    mouthPrimitive = primitive(oral, material('Mouth', oral.texture, 0.49))
    primitives.push(mouthPrimitive)
    if (spec.dialogue) shapes.push({ name: 'Tongue' })
  }
  if (portrait) {
    shapes.push(expression(body, spec, baseExpression, rest, identity, portrait.scale, oral))
    if (!spec.dialogue) shapes.push(...extra)
    if (identity.frames)
      primitives.push(...glasses(body, position, portrait.scale, doc, primitive, identity.frameOffset, identity.frameHeight))
  }
  let margin, rim
  if (portrait) {
    margin = margins(body, outer, portrait.scale, spec)
    const slot = material('Lid margins', margin.texture, 0.19)
    doc.materials[slot].doubleSided = true
    rim = primitive(margin, slot)
    primitives.push(rim)
  }
  if (spec.cut === 'layers') {
    const cards = layers(
      body,
      outer,
      spec,
      identity?.templeClearance,
      identity?.fringe,
      identity?.groom,
      identity?.report?.hair,
    )
    const id = material('Layered hair', cards.texture, 0.54)
    doc.materials[id].doubleSided = true
    primitives.push(primitive(cards, id))
  }
  for (const [index, p] of primitives.entries()) {
    const count = doc.accessors[p.attributes.POSITION].count
    const zero = new Float32Array(count * 3)
    p.targets = shapes.map((shape) => {
      let change = zero
      if (index === 0 && shape.delta) change = shape.delta
      else if (p === rim && shape.delta) change = margin.follow(shape.delta, shape.name === 'Blink')
      else if (p === mouthPrimitive && shape.teeth) change = shape.teeth
      else if (p === mouthPrimitive && shape.name === 'Tongue') change = oral.tongue
      else if (index === 2 && hair?.roots && shape.delta) {
        change = shape.name === 'Blink' ? hair.blink : new Float32Array(count * 3)
        if (shape.name !== 'Blink') {
          for (let i = 0; i < hair.roots.length; i++) {
            const k = hair.roots[i] * 3
            for (let v = 0; v < 15; v++) change[15 * i + v] = shape.delta[k + (v % 3)]
          }
        }
      }
      const target = { POSITION: accessor(change, 3, 34962, true) }
      if (portrait && index === 0) {
        let normals = zero
        if (change !== zero) {
          const posed = position.map((v, i) => v + change[i])
          const surface = shellNormals(shell, posed)
          if (shape.name === 'Blink') softenLidNormals(body, posed, surface, ocular.sockets)
          normals = surface.map((n, i) => n - outer.normal[i])
        }
        target.NORMAL = accessor(normals, 3, 34962, true)
      }
      return target
    })
  }
  const targetNames = shapes.map((s) => s.name)
  doc.meshes = [{ name: spec.name, primitives, weights: shapes.map(() => 0), extras: { targetNames } }]
  const reports = new Map()
  const capture = (name, relaxed) => {
    const clip = retarget(name, custom.get(name), relaxed, body, outer, inverse, travel)
    reports.set(name, clip.report)
    return clip
  }
  if (spec.clips.length)
    doc.animations = spec.clips.map((name) =>
      motion(name, body, spec, nodes.slice(0, mesh), accessor, shapes.length, capture),
    )
  return {
    glb: finish(),
    summary: {
      heightCm: spec.body.height,
      joints: joints.length,
      triangles: primitives.reduce((n, p) => n + doc.accessors[p.indices].count / 3, 0),
      clips: spec.clips,
      ...(reports.size && { locomotion: Object.fromEntries(reports) }),
      ...(oral && { morphs: targetNames }),
      ...(spec.dialogue && { duration: spec.dialogue.duration }),
      ...(pass && { groom: pass.report }),
    },
  }
}

// Animate the actual eye and jaw joints. The MHR neck and head use local X
// for yaw and Z for forward tilt. Eye and jaw bind axes are close to world.
function dialogueClip(data, bind, relaxed, accessor, shapeCount, portrait) {
  const frames = performance(data)
  const input = accessor(
    Float32Array.from(frames, (f) => f.t),
    1,
    undefined,
    true,
  )
  const samplers = [],
    channels = []
  function write(node, path, values, width) {
    const output = accessor(Float32Array.from(values), width)
    const sampler = samplers.push({ input, output }) - 1
    channels.push({ sampler, target: { node, path } })
  }
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
  const degrees = Math.PI / 180
  const gestures = {
    c_spine2: (f) => [0.38 * f.breath, 0, -0.56 * f.breath + f.lean],
    c_neck: (f) => [0.32 * f.yaw, 0.23 * f.roll, -0.29 * f.pitch - 0.52 * f.lean],
    c_head: (f) => [0.68 * f.yaw, 0.77 * f.roll, -0.71 * f.pitch],
    c_jaw: (f) => [f.jaw, 0, 0],
    l_eye: (f) => [-f.y, f.x - 4.05, 0],
    r_eye: (f) => [-f.y, f.x - 3.5, 0],
    l_clavicle: (f) => [0, 0.56 * f.breath, 0.5 * f.breath],
    r_clavicle: (f) => [0, 0.47 * f.breath, 0.5 * f.breath],
  }
  for (const [node, rest] of relaxed.entries()) {
    const rotate = gestures[rest.name]
    for (const path of ['translation', 'scale', 'rotation']) {
      const v = rest[path]
      if (path === 'rotation' && rotate) {
        write(
          node,
          path,
          frames.flatMap((f) => {
            const q = new Quaternion().fromArray(v)
            for (const [k, d] of rotate(f).entries())
              q.multiply(new Quaternion().setFromAxisAngle(axes[k], d * degrees))
            return q.normalize().toArray()
          }),
          4,
        )
      } else if (v.some((n, i) => Math.abs(n - bind[node][path][i]) > 1e-6)) {
        write(
          node,
          path,
          frames.flatMap(() => v),
          v.length,
        )
      }
    }
  }
  write(
    bind.length,
    'weights',
    frames.flatMap((f) => {
      const row = portrait ? portraitSpeech(f.jaw, f.weights) : f
      const values = [...row.weights, f.tongue]
      if (portrait) values.push(row.fitted)
      if (values.length !== shapeCount) throw Error('Unexpected dialogue morph layout')
      return values
    }),
    1,
  )
  return { name: 'Dialogue', channels, samplers }
}
