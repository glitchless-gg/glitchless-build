import { rgb, smooth, mix, scale, bell } from './measure.mjs'
import { png } from '../surface.mjs'

// The border of each socket is shared by the rolled margin and lash roots.
export function lidEdges(body, outer) {
  const edges = new Map()
  const near = (i) => {
    const x = Math.abs(body.anchor[i * 3]),
      y = body.anchor[i * 3 + 1],
      z = body.anchor[i * 3 + 2]
    return x > 0.016 && x < 0.048 && y > 1.613 && y < 1.633 && z > 0.109
  }
  for (let k = 0; k < outer.indices.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = outer.indices[k + j],
        b = outer.indices[k + ((j + 1) % 3)]
      if (!near(a) || !near(b)) continue
      const id = Math.min(a, b) * body.vertexCount + Math.max(a, b)
      if (edges.has(id)) edges.delete(id)
      else edges.set(id, [a, b])
    }
  }
  const next = new Map(edges.values())
  if (next.size !== 118 || ![...next.values()].every((k) => next.has(k)))
    throw Error('Unexpected lid topology')
  return next
}

export function lashRoots(body, outer) {
  const border = [...lidEdges(body, outer).keys()]
  const x = (i) => body.anchor[3 * i] * 1000
  const upper = (i) => body.anchor[3 * i + 1] * 1000 > 1621.25 + 0.03 * (Math.abs(x(i)) - 19)
  return [-1, 1].map((sign) =>
    [true, false].map((top) =>
      border.filter((i) => x(i) * sign > 0 && upper(i) === top).sort((a, b) => sign * (x(a) - x(b))),
    ),
  )
}

// Reuse the actual border vertices so the lid margins share all skin weights
// and expression deltas, even when the head has nonstandard proportions.
export function margins(body, outer, unit, spec) {
  const next = lidEdges(body, outer)
  const position = [],
    normal = [],
    joints = [],
    weights = [],
    uv = [],
    indices = [],
    roots = []
  const start = new Map()
  // Inset, depth, normal tilt and the cross-section coordinate for shading.
  const cross = [
    [-0.085, -0.028, -0.14, 0.03],
    [0.15, 0.085, 0.12, 0.17],
    [0.36, 0.018, 0.38, 0.32],
    [0.57, -0.34, 0.71, 0.51],
    [0.71, -1.28, 0.92, 0.74],
    [0.72, -4.7, 0.99, 0.97],
  ]
  for (const i of next.keys()) {
    const x = body.anchor[i * 3] * 1000
    const r = Math.abs(x),
      y = body.anchor[3 * i + 1] * 1000
    const upper = y > 1621.25 + 0.03 * (r - 19)
    const inner = smooth(23.5, 18.4, r),
      outerTip = smooth(41, 46, r)
    const sx = Math.sign(x) * (inner * 0.95 - outerTip * 0.56)
    const sy = (upper ? -1 : 1) * (1 - inner * 0.68 - outerTip * 0.54)
    const duct = bell((r - 19.8) / 1.83)
    const wet = upper ? 0.83 : 0.92
    start.set(i, roots.length)
    for (const [step, depth, tilt, t] of cross) {
      roots.push(i)
      const roll = bell((t - 0.37) / 0.25)
      const u = step * (wet + inner * 2.2 + outerTip * 0.56) + duct * roll * 0.42
      position.push(
        outer.position[3 * i] + unit * sx * u,
        outer.position[3 * i + 1] + unit * sy * u,
        outer.position[3 * i + 2] + unit * (depth + duct * 0.68 * roll),
      )
      // A soft caruncle rises between both margins at the inner corner.
      const nx = sx * tilt - 0.42 * duct * roll * Math.sign(x)
      const ny = sy * tilt + 0.43 * duct * roll * (upper ? 1 : -1)
      const nz = Math.sqrt(1 - tilt ** 2)
      const mag = Math.hypot(nx, ny, nz)
      normal.push(nx / mag, ny / mag, nz / mag)
      uv.push(0.045 + 0.905 * inner, (upper ? 0 : 0.5) + t * 0.5)
      for (let k = i * 4; k < i * 4 + 4; k++) {
        joints.push(outer.joints[k])
        weights.push(outer.weights[k])
      }
    }
  }
  for (const [i, j] of next)
    for (let k = 1; k < cross.length; k++) {
      const a = start.get(i) + k,
        b = start.get(j) + k
      indices.push(a - 1, a, b - 1, a, b, b - 1)
    }
  const pixels = new Uint8ClampedArray(128 * 128 * 3)
  const skin = rgb(spec.skin)
  for (let j = 0; j < 128; j++)
    for (let i = 0; i < 128; i++) {
      const t = (j % 64) / 63,
        upper = j < 64
      const inner = smooth(0.23, 0.86, i / 127)
      const flush = mix(skin, [153, 63, 66], 0.42 + 0.3 * inner)
      const shadow = mix(scale(flush, 0.55), [54, 28, 26], 0.74)
      const color = upper ? mix(shadow, flush, inner * 0.89) : flush
      const shade = 0.85 + 0.19 * bell((t - 0.27) / 0.09) - 0.32 * smooth(0.4, 0.91, t)
      pixels.set(scale(color, shade), 3 * (j * 128 + i))
    }
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    joints: new Uint16Array(joints),
    weights: new Float32Array(weights),
    uv: new Float32Array(uv),
    indices: new Uint16Array(indices),
    texture: png(pixels, 128),
    follow(delta) {
      const change = new Float32Array(3 * roots.length)
      for (let i = 0; i < change.length; i++) change[i] = delta[3 * roots[Math.floor(i / 3)] + (i % 3)]
      return change
    },
  }
}

// Pigment only. Highlights come from the light reflected on the curved cornea.
export function irisMap(hex) {
  const iris = rgb(hex),
    size = 512
  const tex = new Uint8ClampedArray(size * size * 3)
  const luma = iris[0] * 0.28 + iris[1] * 0.55 + iris[2] * 0.17
  // Balance warm light from the reference. Keep the dark limbal boundary
  // irregular and soften the transition between sclera and tear film.
  const dye = mix(iris, [luma, luma, luma], 0.41)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = (i + 0.5) / size - 0.5,
        y = (j + 0.5) / size - 0.5
      const r = Math.hypot(x, y),
        theta = Math.atan2(y, x)
      const ripple = Math.sin(theta * 19 + 13 * r) * 0.004 + Math.sin(theta * 45 - 11 * r) * 0.0032
      const wave = theta + 0.013 * Math.sin(theta * 8 + 46 * r)
      const fine =
        0.105 * Math.sin(147 * wave + 18 * r) +
        0.13 * Math.sin(81 * wave - 52 * r) +
        0.086 * Math.cos(213 * theta + 8 * r)
      const ring = bell((r - 0.102 - ripple) / 0.021)
      const fibers =
        0.125 * Math.sin(53 * wave + 1.7 * Math.cos(7 * theta + 109 * r)) +
        0.09 * Math.sin(35 * theta - 29 * r)
      const f = 1 + 0.19 * ring + 0.085 * Math.sin(331 * r + Math.sin(theta * 26)) + fine + fibers
      const pigment = scale(
        dye,
        f * (0.62 + 0.14 * smooth(-0.03, 0.15, y)) * (1 - 0.59 * smooth(0.135, 0.173, r + ripple)),
      )
      const center = mix([7, 5, 6], pigment, smooth(0.07, 0.084, r + ripple * 0.43))
      const veins = bell((y - 0.068 * Math.sin(theta * 5 + r * 27) - 0.017 * Math.sin(143 * r)) / 0.003)
      const edge = smooth(0.155, 0.206, r + ripple * 0.4)
      const white = mix(
        [168, 156, 151],
        [142, 68, 64],
        0.61 * smooth(0.21, 0.396, r) + 0.22 * veins * smooth(0.21, 0.35, r),
      )
      const falloff = 1 - 0.28 * smooth(0.21, 0.43, r) - 0.54 * smooth(0.05, -0.107, y)
      tex.set(scale(mix(center, white, edge), falloff), 3 * (j * size + i))
    }
  return png(tex, size)
}
