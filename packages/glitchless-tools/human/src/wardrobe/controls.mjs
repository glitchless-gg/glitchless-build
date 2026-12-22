import { Matrix4, Vector3 } from '../../runtime/three.js'

const tau = 2 * Math.PI
const sat = (x) => Math.max(0, Math.min(1, x))
const v = (...a) => new Vector3(...a)
const ring = (a, cols) => ((a / tau + 1) * cols) % cols

// A continuous wrap for the lower shell and each forearm. Use the same
// coordinates for the seams, braid and lining, even at material boundaries.
// The first row (and the last row on sleeves) is pinned to the fitted rig.
export function fitControls(frame, cut, J, W, view) {
  const {
    j,
    bone,
    names,
    ib,
    spec: { wardrobe: w },
  } = frame
  const { positions: P, regions } = cut
  const k = bone('c_head').y / 1.543
  const skin = j.skins[0],
    start = skin.joints.length
  const matrices = Array.from(ib)
  const panels = []
  const axes = ['l_', 'r_'].map((prefix) => {
    const origin = bone(prefix + 'lowarm')
    const axis = v().subVectors(bone(prefix + 'wrist'), origin)
    const side = v()
      .crossVectors(axis, v(0, 0, 1))
      .normalize()
    const up = v().crossVectors(side, axis).normalize()
    return { prefix, origin, axis, side, up }
  })
  function writeWeights(i, influences) {
    const top = influences.sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = top.reduce((a, [, b]) => a + b, 0)
    for (let h = 0; h < 4; h++) {
      W[4 * i + h] = (top[h]?.[1] ?? 0) / sum
      // A fully pinned panel can retain an old spine entry at zero influence.
      J[4 * i + h] = W[4 * i + h] ? top[h][0] : 0
    }
  }
  const root = names.indexOf('root')
  const samples = [[], [], []]
  const pos = v()
  // Slim builds hang the cuffs closer than any fixed width. Ask which bones the
  // vertex follows so cuff trim never joins the hem and stretches off the wrist.
  const limb = names.map((name) => /^[lr]_(?:lowarm|wrist|thumb|index|middle|ring|pinky)/.test(name))
  for (let i = 0; i < regions.length; i++) {
    let share = 0
    for (let q = 4 * i; q < 4 * i + 4; q++) if (limb[J[q]]) share += W[q]
    const onArm = share > 0.5
    pos.fromArray(P, 3 * i)
    const x = pos.x / k,
      y = pos.y / k,
      z = pos.z / k
    // Extend the pelvis attachment up to the bottom of the belt. Falling
    // off over the whole waist avoids folding a spine twist into one row.
    if (
      y < 1.23 &&
      y > 0.54 &&
      !onArm &&
      regions[i] !== 'Sleeves' &&
      Math.abs(x) < 0.27 + 0.07 * sat((1.07 - y) / 0.1)
    ) {
      const f = sat((y - 1.062) / 0.168)
      const fade = f * f * (3 - 2 * f)
      const weights = new Map([[root, 1 - fade]])
      for (let q = 4 * i; q < 4 * i + 4; q++) weights.set(J[q], (weights.get(J[q]) ?? 0) + W[q] * fade)
      writeWeights(i, [...weights])
    }
    if (y < 0.53 || y > 1.31 || ['Boots', 'Sole', 'Band'].includes(regions[i])) continue
    const side = x > 0 ? 0 : 1,
      { origin, axis, side: across, up } = axes[side]
    const rel = v().subVectors(pos, origin)
    const t = rel.dot(axis) / axis.lengthSq()
    if (
      t > 0.09 &&
      t < 0.79 &&
      rel.addScaledVector(axis, -t).lengthSq() < (0.107 * k) ** 2 &&
      (onArm || Math.abs(x) > 0.247)
    ) {
      if (regions[i] === 'Sleeves')
        samples[1 + side].push({
          i,
          u: ring(Math.atan2(rel.dot(up), rel.dot(across)), 8),
          v: ((t - 0.09) / 0.7) * 4,
        })
    } else if (!onArm && y < 1.065 && Math.abs(x) < 0.345 && regions[i] !== 'Sleeves') {
      const a = Math.atan2(x * 0.8, z - 0.006)
      const rear = w.tails ? 0.5 - 0.5 * Math.cos(a) : 0
      const length = { ranger: 0.18, guild: 0.18, civic: 0.132, rain: 0.156 }[w.preset] + rear * 0.235
      samples[0].push({ i, u: ring(a, 16), v: Math.min(5, ((1.065 - y) / length) * 5) })
    }
  }

  for (const [index, vertices] of samples.entries()) {
    const arm = index !== 0,
      parent = arm ? axes[index - 1].prefix + 'lowarm' : 'root'
    const cols = arm ? 8 : 16,
      rows = arm ? 5 : 6
    const pin = (r) => r === 0 || (arm && r === rows - 1)
    const parentIndex = names.indexOf(parent)
    const inverse = new Matrix4().fromArray(ib, parentIndex * 16)
    const nodes = Array.from({ length: cols * rows }, () => ({ p: v(), weight: 0 }))
    // Project a reduced simulation mesh onto the *actual* fitted, folded panels.
    for (const vert of vertices) {
      const { i, u, v: t } = vert
      const x = Math.floor(u),
        y = Math.min(Math.floor(t), rows - 2)
      pos.fromArray(P, 3 * i)
      vert.weights = []
      for (let r = y; r <= y + 1; r++)
        for (let c = x; c <= x + 1; c++) {
          const point = nodes[r * cols + (c % cols)]
          const weight = (1 - Math.abs(u - c)) * (1 - Math.abs(t - r))
          point.p.addScaledVector(pos, weight)
          point.weight += weight
          if (!pin(r) && weight > 0) vert.weights.push([point, weight])
        }
    }
    const rest = [],
      first = skin.joints.length - start
    for (const [h, pt] of nodes.entries()) {
      if (!(pt.weight > 0)) throw Error('Empty cloth sample on ' + parent + ' at ' + h)
      const local = pt.p.divideScalar(pt.weight).applyMatrix4(inverse).toArray()
      rest.push(local)
      if (pin(Math.floor(h / cols))) continue
      pt.joint = skin.joints.length
      const name = 'cloth_' + (pt.joint - start)
      const id = j.nodes.push({ name, translation: local }) - 1
      ;(j.nodes[skin.joints[parentIndex]].children ??= []).push(id)
      skin.joints.push(id)
      matrices.push(...new Matrix4().makeTranslation(...local.map((x) => -x)).multiply(inverse).elements)
    }
    for (const { i, weights } of vertices) {
      const remaining = Math.max(0, 1 - weights.reduce((a, [, b]) => a + b, 0))
      const influences = weights.map(([pt, a]) => [pt.joint, a])
      for (let q = 4 * i; q < 4 * i + 4; q++)
        if (W[q] * remaining > 1e-6) influences.push([J[q], W[q] * remaining])
      writeWeights(i, influences)
    }
    panels.push({ parent, cols, rows, first, rest })
  }
  skin.inverseBindMatrices =
    j.accessors.push({
      type: 'MAT4',
      componentType: 5126,
      count: skin.joints.length,
      bufferView: view(Float32Array.from(matrices)),
    }) - 1
  const cloth = {
    version: 1,
    preset: w.preset,
    tails: w.tails,
    scale: k,
    panels,
    controls: skin.joints.length - start,
  }
  j.scenes[0].extras.cloth = cloth
  return cloth
}
