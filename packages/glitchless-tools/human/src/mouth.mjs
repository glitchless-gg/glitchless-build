import { png } from './surface.mjs'

// The pinned MHR head closes the mouth with an internal strip. Open only
// the joined lip loops, where jaw skinning switches abruptly to the skull.
export function openMouth(body, indices) {
  const weight = new Float32Array(body.vertexCount)
  const jaw = body.jointNames.indexOf('c_jaw')
  for (let j = 0; j < body.skinIndices.length; j++)
    if (body.skinIndices[j] === jaw) weight[j >> 2] += body.skinWeights[j]
  const keep = []
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    if (
      Math.abs(body.anchor[3 * a]) < 0.021 &&
      Math.abs(body.anchor[3 * a + 1] - 1.557) < 0.005 &&
      body.anchor[3 * a + 2] > 0.126
    ) {
      const high = Math.max(weight[a], weight[b], weight[c]),
        low = Math.min(weight[a], weight[b], weight[c])
      if (high > 0.5 && low < 0.5 && high - low > 0.16) continue
    }
    keep.push(a, b, c)
  }
  return Uint32Array.from(keep)
}

const pow = (v, k) => Math.sign(v) * Math.pow(Math.abs(v), k)
export function mouth(body, outer, portrait = false) {
  const jaw = body.jointNames.indexOf('c_jaw')
  const skull = body.jointNames.indexOf('c_head')
  // Inner midline of the lower and upper lip on the fitted character.
  const p = outer.position
  const origin = [0, 1, 2].map((k) => (p[9768 * 3 + k] + p[9669 * 3 + k]) * 0.5)
  const unit = Math.abs(p[body.landmarks.left.mouth * 3] - p[body.landmarks.right.mouth * 3]) / 51
  const position = [],
    normal = [],
    uv = [],
    indices = [],
    joints = [],
    weights = [],
    tongue = []
  // Each column holds one dental or soft tissue material. Use local
  // coordinates on each individual crown, with +V towards the gingiva.
  const res = 512
  const colors = [
    [32, 7, 11], // pharynx
    [163, 149, 133], // incisors
    [99, 78, 66], // premolars
    [136, 57, 62], // tongue
    [84, 29, 36], // gums
    [110, 94, 83], // lower teeth
    [149, 132, 116], // lateral incisors
    [128, 109, 93], // canines
  ]
  if (portrait) {
    colors[1] = [173, 163, 152]
    colors[2] = [138, 118, 107]
    colors[4] = [139, 53, 62]
    colors[5] = [148, 135, 120]
    colors[6] = [169, 154, 137]
    colors[7] = [159, 142, 125]
  }
  const rgb = new Uint8ClampedArray(res * res * 3)
  for (let col = 0; col < res; col++) {
    const id = col >> 6
    const x = ((col % 64) - 31.5) / 28
    for (let row = 0; row < res; row++) {
      const y = (row / res - 0.5) / 0.46
      const v = Math.min(1, Math.max(0, (y + 1) * 0.5))
      const grain = Math.sin(col * 37.18 + row * 23.52) * Math.cos(row * 0.65 + col * 0.83)
      let shade = 0.93 - 0.31 * x * x - 0.07 * y * y,
        warmth = 0
      if (id === 3) shade += 0.14 * y - 0.2 * Math.exp(-x * x * 78) + 0.056 * grain
      else if (id !== 0 && id !== 4) {
        const edge = Math.exp(-v * 15)
        shade = 1.05 - 0.43 * v ** 1.5 - 0.26 * Math.min(1, x ** 6) - 0.14 * edge
        shade += 0.014 * Math.sin(18 * x + 2 * y) + 0.006 * grain
        warmth = 13 * v - 9 * edge
      }
      const off = (row * res + col) * 3
      for (let k = 0; k < 3; k++) rgb[off + k] = colors[id][k] * shade + warmth * (1 - k)
    }
  }
  // Rounded, tapered crowns. Colour softens toward the sides of the arch.
  function surface(bone, pos, radii, angle, exponent, color, moving = false, dir = 0, inclination = 0) {
    const rings = 18,
      sides = 28,
      start = position.length / 3
    const sin = Math.sin(angle),
      cos = Math.cos(angle)
    for (let i = 0; i <= rings; i++) {
      const a = (i / rings - 0.5) * Math.PI
      for (let j = 0; j < sides; j++) {
        const b = (j / sides) * 2 * Math.PI
        const at = (k) => [
          pow(Math.cos(a) * Math.cos(b), k),
          pow(Math.sin(a), k),
          pow(Math.cos(a) * Math.sin(b), k),
        ]
        const [u, v, w] = at(exponent)
        let [x, y, z] = [u * radii[0], v * radii[1], w * radii[2]]
        let [nx, ny, nz] = at(2 - exponent).map((d, k) => d / radii[k])
        if (dir) {
          // Narrow the neck and gently curve the cutting edge. Transform
          // normals with the inverse transpose of each local deformation.
          const neck = (1 + dir * v) * 0.5
          const taper = 1 - 0.17 * neck * neck
          nx /= taper
          ny += (nx * x * 0.17 * neck * dir) / radii[1]
          x *= taper
          const bow = color === 7 ? 0.83 : portrait ? 0.31 : 0.19
          const slope = inclination + (2 * dir * bow * x) / (radii[0] * radii[0])
          y += dir * bow * (x / radii[0]) ** 2 + inclination * x
          nx -= ny * slope
          z -= 0.46 * v * v + 0.27 * v * dir
          ny += (nz * (0.92 * v + 0.27 * dir)) / radii[1]
        } else if (moving) {
          const groove = 0.62 * Math.exp(-u * u * 39)
          y -= groove + 0.62 * w * w
          nx -= (ny * groove * 78 * u) / radii[0]
          nz += (ny * 1.24 * w) / radii[2]
        }
        const xyz = [x * cos + z * sin, y, z * cos - x * sin]
        for (let k = 0; k < 3; k++) position.push(origin[k] + unit * (pos[k] + xyz[k]))
        const m = Math.hypot(nx, ny, nz)
        normal.push((nx * cos + nz * sin) / m, ny / m, (nz * cos - nx * sin) / m)
        uv.push((color * 64 + 32 + 28 * u) / res, 0.5 + 0.46 * v * (dir || 1))
        joints.push(bone, 0, 0, 0)
        weights.push(1, 0, 0, 0)
        tongue.push(0, moving ? unit * 4.4 * Math.max(0, z / radii[2]) : 0, moving ? unit * 2.4 : 0)
        const vertex = start + i * sides + j,
          next = start + i * sides + ((j + 1) % sides)
        if (i < rings - 1) indices.push(vertex, vertex + sides, next + sides)
        if (i > 0 && i < rings) indices.push(vertex, next + sides, next)
      }
    }
  }
  // Photo fits move the jaw and cheek independently of the oral cavity.
  // Leave clearance at the sides, including on narrow, long faces.
  surface(skull, [0, -6, -40], portrait ? [27, 24, 17] : [32, 29, 19], 0, 0.64, 0)
  surface(jaw, [0, -5.55, -22], [16.6, 6.6, 12.1], 0, 0.9, 3, true)
  for (const sign of [-1, 1]) {
    for (const top of [true, false]) {
      const bone = top ? skull : jaw
      let offset = 0
      for (const [i, w] of (top ? [8.15, 6.6, 7, 6.7, 6.3] : [5.35, 5.8, 6.1, 6.6, 6.6]).entries()) {
        const a = (sign * (offset + w / 2)) / (top ? 24 : 22.5)
        const x = (top ? 24 : 22.5) * Math.sin(a)
        const z = (top ? -9.3 : -11.8) - 23 * (1 - Math.cos(a)) + 0.12 * Math.sin(i * 2.7 + sign)
        const base =
          (top ? -2.32 + [0, 0.82, 0.31, 0.68, 0.94][i] : -3.73 + i * 0.17) + sign * 0.115 * Math.cos(4 * i)
        const size = top ? (portrait ? 4.79 : 5.1) : 4.35
        const stagger = portrait ? 0.17 * Math.sin(3.7 * i + sign) : 0
        const dir = top ? 1 : -1
        surface(
          bone,
          [x, base + dir * size + stagger, z],
          [w * (portrait ? 0.566 : 0.533), size, i >= 2 ? 3.04 : 2.39],
          a + 0.021 * Math.sin(i * 2 + sign),
          i === 2 ? 0.57 : i === 0 ? 0.365 : 0.43,
          i > 2 ? 2 : top ? [1, 6, 7][i] : 5,
          false,
          dir,
          0.046 * Math.sin(i * 3.71 + sign * 1.3),
        )
        surface(bone, [x, base + dir * size * 2.1, z - 0.5], [w * 0.7, 3.4, 2.5], a, 0.69, 4)
        offset += w
      }
    }
  }
  return {
    position: Float32Array.from(position),
    normal: Float32Array.from(normal),
    uv: Float32Array.from(uv),
    indices: Uint16Array.from(indices),
    joints: Uint16Array.from(joints),
    weights: Float32Array.from(weights),
    tongue: Float32Array.from(tongue),
    texture: png(rgb, res),
  }
}
