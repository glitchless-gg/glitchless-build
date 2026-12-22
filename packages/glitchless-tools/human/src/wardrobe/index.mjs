// Only operates on the kit's own tightly packed Momentum mesh, before file export.
import { chunks, writeGlb } from '../../runtime/sparse.js'
import png from '../../runtime/pngjs/png-sync.js'
import { collarHeight } from '../ren.mjs'
import { trouserFold, shaftHeight } from './legs.mjs'
import { fitControls } from './controls.mjs'
import { bakeCloth } from './bake.mjs'
import { isSportswear } from './presets.mjs'
import { sportswear } from './sportswear.mjs'
import { draft } from './pattern.mjs'
import { bodyColliders } from './upstream/cloth-contact.js'
import { panelCut } from './panels.mjs'
import { sleeveWeights } from './arms.mjs'
import { swatches } from './fabric.mjs'
import { bell, mix, smooth } from './upstream/sand-finish.js'
import { Vector3, Matrix4, BufferGeometry, BufferAttribute, Color } from '../../runtime/three.js'
const { abs, min, max, sqrt, sin, cos } = Math
const ease = (a, b, n) => smooth((n - a) / (b - a)),
  V = (...p) => new Vector3(...p)
function base(bytes, spec) {
  const { json: j, bin } = chunks(bytes)
  const primitive = j.meshes[0].primitives[0]
  const attr = (id) => {
    const a = j.accessors[id],
      v = j.bufferViews[a.bufferView],
      C = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
    return new C(
      bin.buffer,
      bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0),
      a.count * { VEC3: 3, VEC4: 4, VEC2: 2, MAT4: 16, SCALAR: 1 }[a.type],
    )
  }
  const { POSITION: P, NORMAL: N, JOINTS_0: J, WEIGHTS_0: W } = primitive.attributes
  const p = attr(P),
    normal = attr(N),
    joint = attr(J),
    weight = attr(W),
    ib = attr(j.skins[0].inverseBindMatrices),
    triangles = attr(primitive.indices)
  const joints = j.skins[0].joints.map((i, k) =>
    new Vector3().setFromMatrixPosition(new Matrix4().fromArray(ib, k * 16).invert()),
  )
  const names = j.skins[0].joints.map((i) => j.nodes[i].name)
  const bone = (n) => joints[names.indexOf(n)]
  return { spec, j, bin, p, primitive, normal, joint, weight, triangles, ib, attr, joints, names, bone }
}
function neckline(body, spec) {
  const ref = body.evaluate(spec.body, 'a', { expressions: new Float32Array(72) })
  const zone = []
  for (let i = 0; i < body.anchor.length; i += 3) {
    const x = Math.abs(body.anchor[i]) * 100,
      y = body.anchor[i + 1] * 100,
      z = body.anchor[i + 2] * 100
    if (y < 134 || y > 155 || x > 19) continue
    const collar = spec.look === 'sport' ? 149 : collarHeight(x, z)
    if (y < collar + 1.6)
      zone.push([
        i / 3,
        ...Array.from(ref.positions.subarray(i, i + 3)).map((t) => +t.toFixed(7)),
        +y.toFixed(3),
        +x.toFixed(3),
        +(y - collar).toFixed(3),
      ])
  }

  return zone
}
export function dress(glb, spec, { body, neck, pixels, groom } = {}) {
  const frame = base(glb, spec)
  if (body && frame.p.length !== body.anchor.length) throw Error('Incompatible Momentum body.')
  if (isSportswear(spec.wardrobe)) {
    const cut = sportswear(frame, body)
    return exportOutfit(frame, cut, swatches(cut.palette, spec.wardrobe.wear))
  }
  trouserFold(frame)
  fitNeck(frame, neck ?? neckline(body, spec))
  const cut = draft(frame, groom)
  return exportOutfit(frame, cut, swatches(cut.palette, spec.wardrobe.wear), pixels)
}
export function attachPanels(glb,spec,panels) {
  const frame=base(glb,spec)
  const cut = panelCut(frame,panels)
  if (cut.attached.some(bone=>bone==null))
    cut.tree=bodyColliders({triangles:frame.triangles},{positions:frame.p})[0].tree
  return { ...exportOutfit(frame,cut,swatches(cut.palette,spec.wardrobe?.wear ?? .15)), garment: Object.keys(cut.palette) }
}
function exportOutfit(frame, cut, cloth, pixels) {
  const { j, bin, spec } = frame
  const { positions: P, indices: ix, groups, regions, uv, ao, tree, palette } = cut
  const data = [bin]
  let n = bin.length
  function view(buf, target) {
    const bytes = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength),
      padding = (4 - (bytes.length % 4)) % 4
    const id = j.bufferViews.push({ buffer: 0, byteOffset: n, byteLength: bytes.length, target }) - 1
    n += bytes.length + padding
    data.push(bytes, Buffer.alloc(padding))
    return id
  }
  function acc(d, s, target = 34962, bounds = false) {
    let type = ['', 'SCALAR', 'VEC2', 'VEC3', 'VEC4'][s],
      desc = {
        type,
        count: d.length / s,
        bufferView: view(d, target),
        componentType: d instanceof Uint16Array ? 5123 : d instanceof Uint32Array ? 5125 : 5126,
      }
    if (bounds) {
      desc.min = [1e3, 1e3, 1e3]
      desc.max = [-1e3, -1e3, -1e3]
      for (let i = 0; i < d.length; i++) {
        desc.min[i % 3] = min(desc.min[i % 3], d[i])
        desc.max[i % 3] = max(desc.max[i % 3], d[i])
      }
    }
    return j.accessors.push(desc) - 1
  }
  const maps = {}
  for (const [fiber, images] of Object.entries(cloth)) {
    maps[fiber] = images.map((d, i) => {
      const source =
        j.images.push({
          name: fiber + ' ' + ['dye', 'grain', 'finish'][i],
          bufferView: view(d),
          mimeType: 'image/png',
        }) - 1
      return j.textures.push({ source }) - 1
    })
  }
  const whole = tree ? weightField(frame, tree) : null
  const attach =
    tree && !cut.attached && regions.includes('Sleeves')
      ? sleeveWeights(frame, cut, whole, (triangles) =>
          weightField({ ...frame, triangles }, bodyColliders({ triangles }, { positions: frame.p })[0].tree),
        )
      : whole
  const colors = new Float32Array(P.length),
    W = new Float32Array((P.length / 3) * 4),
    J = new Uint16Array(W.length)

  for (let i = 0; i < regions.length; i++) {
    const id = 3 * i,
      x = P[id],
      y = P[id + 1],
      z = P[id + 2],
      r = regions[i]
    const weights = cut.attached?.[i] != null ? new Map([[cut.attached[i],1]]) :
      cut.weights ? cut.weights[i] : !cut.attached && ['Curls', 'Locks', 'Honey'].includes(r)
      ? new Map([[frame.names.indexOf('c_head'), 1]])
      : attach(x, y, z)
    const top = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = top.reduce((a, e) => a + e[1], 0)
    if (!sum) throw Error('Missing attachment')
    for (let a = 0; a < top.length; a++) {
      J[4 * i + a] = top[a][0]
      W[4 * i + a] = top[a][1] / sum
    }
    // Cavity shadows and rubbing on exposed leather ridges survive export.
    const dye = 1 - (ao[i] || 0) * 0.85
    const rub =
      palette[r][3] === 'hide'
        ? (spec.wardrobe?.wear ?? .15) *
          (0.18 +
            0.15 * sin(x * 27 + y * 83) * cos(z * 71 - y * 35) +
            0.08 * sin(x * 233 + y * 118 + z * 542)) *
          (r === 'Binding' ? 3.7 : 1)
        : 0
    for (let h = 0; h < 3; h++)
      colors[id + h] = min(1, dye * (palette[r][3] === 'hide' ? 0.82 : 1) * (1 + rub * (1 + 0.46 * h)))
    uv[i * 2] *= 6
    uv[i * 2 + 1] *= 6
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(P, 3))
  g.setIndex(new BufferAttribute(ix, 1))
  g.computeVertexNormals()
  // UV poles, stitch ends and discarded liner faces may have no attached
  // triangle. Supply a unit frame for these otherwise unused attributes.
  if (cut.normals) g.setAttribute('normal', new BufferAttribute(cut.normals, 3))
  const N = g.attributes.normal.array
  for (let i = 0; i < N.length; i += 3)
    if (!(Math.hypot(N[i], N[i + 1], N[i + 2]) > 0.99)) N.set([0, 1, 0], i)
  const tangents = tangentFrame(g, uv)
  let simulation
  if (!cut.attached && spec.wardrobe?.cloth) {
    const fitted = fitControls(frame, cut, J, W, view)
    simulation = bakeCloth(frame, fitted, view)
  }
  const attributes = {
    POSITION: acc(P, 3, 34962, true),
    NORMAL: acc(N, 3),
    JOINTS_0: acc(J, 4),
    WEIGHTS_0: acc(W, 4),
    TEXCOORD_0: acc(uv, 2),
    COLOR_0: acc(colors, 3),
  }
  const tanId = acc(tangents, 4)
  g.dispose()
  const primitives = groups.map(({ name: slot, start, count }) => {
    const [color, rough, metal = 0, fiber] = palette[slot]
    const pbr = {
      baseColorFactor: [...new Color(color).toArray(), 1],
      roughnessFactor: rough,
      metallicFactor: metal,
    }
    const m = { name: slot, doubleSided: true, pbrMetallicRoughness: pbr }
    if (fiber) {
      const [albedo, normal, finish] = maps[fiber]
      pbr.baseColorTexture = { index: albedo }
      m.normalTexture = { index: normal, scale: fiber === 'hide' ? 0.57 : 0.8 }
      pbr.metallicRoughnessTexture = { index: finish }
    }
    const material = j.materials.push(m) - 1
    return {
      attributes: fiber ? { ...attributes, TANGENT: tanId } : attributes,
      material,
      indices: acc(ix.subarray(start, start + count), 1, 34963),
    }
  })
  const label = cut.attached ? 'Custom panels' : 'Wardrobe • ' + spec.wardrobe.preset
  if (cut.exposed) {
    frame.primitive.indices = acc(Uint32Array.from(cut.exposed), 1, 34963)
    j.materials[frame.primitive.material].name = 'Skin'
  } else if (!cut.attached) redress(frame, acc, primitives, palette, pixels, maps)
  if (!cut.attached) j.scenes[0].extras = { ...j.scenes[0].extras, wardrobe: spec.wardrobe }
  const mesh = j.meshes.push({ name: label, primitives }) - 1
  const node = j.nodes.push({ name: label, skin: 0, mesh }) - 1
  j.scenes[0].nodes.push(node)
  if (!cut.attached) j.asset.generator += ' + Humanoit Clothing / Rillford patterns'
  j.buffers[0].byteLength = n
  const retained =
    primitives.reduce((n, p) => n + j.accessors[p.indices].count, 0) +
    j.accessors[frame.primitive.indices].count
  return {
    cloth: simulation,
    glb: writeGlb(j, Buffer.concat(data)),
    triangles: (retained - frame.triangles.length) / 3,
  }
}
function redress(frame, acc, primitives, palette, pixels, maps) {
  const { spec, j, triangles, p, primitive, bone } = frame,
    k = bone('c_head').y / 1.543
  const head = [],
    linen = [],
    skin = [],
    pants = [],
    leather = []
  for (let i = 0; i < triangles.length; i += 3) {
    const t = triangles.subarray(i, i + 3)
    const [x, y, z] = [0, 1, 2].map((idx) => t.reduce((a, h) => a + p[3 * h + idx], 0) / (3 * k))
    let bucket = head
    if (y < 0.129) continue // Replaced by the enclosed shoe.
    if (y < 1.431 || t.some((q) => frame.zone.has(q))) {
      if (y > 1.398 && abs(x) < 0.129) bucket = skin
      else if (y < shaftHeight(spec.wardrobe.preset) * 0.001) bucket = leather
      else if (abs(x) > 0.358 && y < 1.049) bucket = skin
      else if (y < 0.998 && abs(x) < 0.34) bucket = pants
      // Cull the old pressure suit inside each sleeve. It has a different
      // elbow radius and otherwise emerges on the outside during a stride.
      else if (y > 1.383 || (abs(x) > 0.323 && y < 1.091) || y < 1.011) bucket = linen
      else continue
    }
    bucket.push(...t)
  }
  primitive.indices = acc(Uint32Array.from(head), 1, 34963)
  j.materials[primitive.material].name = 'Face'
  const { POSITION, NORMAL, JOINTS_0, WEIGHTS_0 } = primitive.attributes
  const shade = new Float32Array(p.length)
  const uv = frame.attr(primitive.attributes.TEXCOORD_0)
  const baseImg = j.images[j.textures[j.materials[0].pbrMetallicRoughness.baseColorTexture.index].source]
  const bytes = j.bufferViews[baseImg.bufferView]
  const {
    data,
    width,
    height,
    channels = 4,
  } = pixels ??
  png.read(Buffer.from(frame.bin.subarray(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)), {})
  const ref = new Color(spec.skin).multiplyScalar(0.76)
  const edges = []
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 1] / k < 1.47 || p[i + 1] / k > 1.566 || abs(p[i]) > 0.102 || frame.zone.has(i / 3)) continue
    const a = Math.floor(uv[(2 * i) / 3] * width) + Math.floor(uv[(2 * i) / 3 + 1] * height) * width
    const col = new Color().setRGB(
      data[channels * a] / 255,
      data[channels * a + 1] / 255,
      data[channels * a + 2] / 255,
      'srgb',
    )
    edges.push([i, col])
  }
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] / k,
      y = p[i + 1] / k,
      z = p[i + 2] / k
    const side = abs(x)
    const jaw = bell(x / 0.064) * ease(1.419, 1.493, y) * ease(0.0, 0.068, z)
    const throat = 1.03 - 0.28 * jaw + 0.05 * ease(1.45, 1.52, y)
    let light = y > 1.38 ? throat : 0.97
    light += 0.081 * sin(1577 * x + 1555 * z) * cos(404 * y)
    const col = ref.clone().multiplyScalar(light)
    if (y > 1.425 && y < 1.548 && side < 0.104) {
      let dist = 0.003,
        c
      for (let [n, rgb] of edges) {
        let d = (p[i] - p[n]) ** 2 + (p[i + 1] - p[n + 1]) ** 2 + (p[i + 2] - p[n + 2]) ** 2
        if (d < dist) {
          dist = d
          c = rgb
        }
      }
      if (c) col.lerp(c, ease(0.035, 0, sqrt(dist)))
    }
    col.toArray(shade, i)
  }
  const C = acc(shade, 3)
  const lowerUV = acc(
    uv.map((v) => v * 14),
    2,
  )
  const dye = new Float32Array(p.length)
  for (let i = 0; i < p.length; i += 3) {
    const x = abs(p[i]) / k,
      y = p[i + 1] / k,
      z = p[i + 2] / k
    const stripe = bell((z + 0.006 - 0.032 * ease(0.47, 0.84, y)) / 0.017) * ease(0.13, 0.17, x)
    const knee = bell((y - 0.5) / 0.08) * ease(0.01, 0.07, z)
    const light =
      (1 - 0.42 * ease(0.768, 0.94, y)) * (1 - 0.38 * stripe + 0.24 * knee + 0.055 * sin(73 * y + 16 * x))
    dye.fill(min(1, light), i, i + 3)
  }
  const lowerColor = acc(dye, 3)
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(p, 3))
  g.setAttribute('normal', new BufferAttribute(frame.normal, 3))
  g.setIndex(new BufferAttribute(triangles, 1))
  const lowerTangent = acc(tangentFrame(g, uv), 4)
  g.dispose()
  for (const [slot, arr, c, r] of [
    ['Neck and hands', skin, '#ffffff', 0.71],
    ['Trouser wool', pants, palette.Trousers[0], 0.92],
    ['Boot leather', leather, palette.Boots[0], 0.69],
    ['Work shirt lining', linen, palette.Linen[0], 0.91],
  ]) {
    const material =
      j.materials.push({
        name: slot,
        pbrMetallicRoughness: {
          baseColorFactor: [...new Color(c).toArray(), 1],
          metallicFactor: 0,
          roughnessFactor: r,
        },
      }) - 1
    const extra = arr === skin ? { COLOR_0: C } : {}
    if (arr === leather || arr === pants) {
      const [albedo, normal, finish] = maps[arr === leather ? 'hide' : 'twill']
      extra.TANGENT = lowerTangent
      extra.TEXCOORD_0 = lowerUV
      extra.COLOR_0 = lowerColor
      const m = j.materials[material]
      m.pbrMetallicRoughness.baseColorTexture = { index: albedo }
      m.pbrMetallicRoughness.metallicRoughnessTexture = { index: finish }
      m.normalTexture = { index: normal, scale: 0.55 }
    }
    primitives.push({
      attributes: { POSITION, NORMAL, JOINTS_0, WEIGHTS_0, ...extra },
      material,
      indices: acc(Uint32Array.from(arr), 1, 34963),
    })
  }
}

function fitNeck(frame, part) {
  const { p, triangles, normal } = frame
  const zone = new Set()
  for (const [i, x, y, z, h, w, d] of part) {
    const a = ease(135, 142, h) * ease(17, 9, w) * ease(1.4, 0.28, d)
    if (d < 0.88) zone.add(i)
    const orig = V().fromArray(p, i * 3)
    orig.lerp(V(x, y, z), a).toArray(p, i * 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(p, 3))
  g.setIndex(new BufferAttribute(triangles, 1))
  g.computeVertexNormals()
  const norm = g.attributes.normal.array
  for (let i = 0; i < p.length; i += 3)
    if (p[i + 1] < 0.58 * frame.bone('c_head').y) normal.set(norm.subarray(i, i + 3), i)
  for (const [i, x, y, z, h, w, d] of part) {
    if (d < 1.4) normal.set(g.attributes.normal.array.subarray(i * 3, i * 3 + 3), i * 3)
  }
  g.dispose()
  frame.zone = zone
}

// Sample the body's barycentric weights on a smooth lattice. Pull the waist
// samples inward so a bent arm cannot grab the jacket hem or belt. All trim
// and underlying panels use the same continuous field at their seams.
function weightField({ bone, triangles, joint, weight }, tree) {
  const scale = bone('c_head').y / 1.543,
    spacing = 0.022
  const cache = new Map()
  function sample(i, j, k) {
    const key = i * 16384 + j * 128 + k
    if (cache.has(key)) return cache.get(key)
    const x = i * spacing,
      y = j * spacing,
      z = k * spacing
    const inset = ease(1.28, 1.15, y) * ease(0.266, 0.219, abs(x)) * ease(0.162, 0.054, abs(z))
    tree.closest(x * (1 - 0.23 * inset) * scale, y * scale, z * scale, Infinity, null)
    const weights = new Map()
    const bary = [1 - tree.u - tree.v, tree.u, tree.v]
    for (let a = 0; a < 3; a++) {
      const vi = 4 * triangles[tree.face + a]
      for (let h = 0; h < 4; h++) {
        const key = joint[vi + h],
          score = weight[vi + h] * bary[a]
        if (score > 0) weights.set(key, (weights.get(key) ?? 0) + score)
      }
    }
    cache.set(key, weights)
    return weights
  }
  return (x, y, z) => {
    const w = new Map(),
      a = x / (spacing * scale),
      b = y / (spacing * scale),
      c = z / (spacing * scale)
    const i = Math.floor(a),
      j = Math.floor(b),
      k = Math.floor(c)
    for (let v = i; v <= i + 1; v++)
      for (let u = j; u <= j + 1; u++)
        for (let t = k; t <= k + 1; t++) {
          const influence = (1 - abs(a - v)) * (1 - abs(b - u)) * (1 - abs(c - t))
          if (influence > 0)
            for (const [key, score] of sample(v, u, t)) w.set(key, (w.get(key) ?? 0) + score * influence)
        }
    return w
  }
}

function tangentFrame(g, uv) {
  g.setAttribute('uv', new BufferAttribute(uv, 2))
  g.computeTangents()
  const t = g.attributes.tangent.array,
    n = g.attributes.normal.array
  for (let i = 0; i < t.length; i += 4) {
    if (Math.hypot(t[i], t[i + 1], t[i + 2]) > 0.99) continue
    const a = V().fromArray(n, (i * 3) / 4)
    const v = abs(a.y) < 0.85 ? V(0, 1, 0) : V(1, 0, 0)
    v.cross(a).normalize().toArray(t, i)
    t[i + 3] = 1
  }
  return t
}
