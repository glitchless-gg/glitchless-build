// Adapted from Humanoit v1.1 app/auto-align/fit-face.js (MIT). The editor's
// controls address a different topology. Evaluate the shared solve on our
// already sculpted Momentum bind pose, in units of 1/64 of the eye spacing.
import { register } from './upstream/register.js'
import { solve } from './upstream/solve.js'
import { folded } from './upstream/step.js'
import { bell, clamp, smooth } from './math.mjs'

const round = (n) => Math.round(n * 100) / 100
const angle = Math.PI / 180
const bound = (hi) => ({ lo: -hi, hi })
const robust = (d, k) => d * Math.sqrt(2 / (1 + Math.hypot(1, d / k)))

// Canonical skin sites [right, down from eyes, forward, detector id(s), confidence].
// Contour sites sit just inside the silhouette. Both sides share one set of
// deformations, so a shadow or a turn cannot make a permanently crooked nose.
const sites = [
  [46, 0, 114, [33, 263], 3],
  [18, 1, 120, [133, 362], 3],
  [0, 30, 155, [4], 1.2],
  [0, 32, 155, [1], 1.4],
  [0, 43, 141, [2], 1.15],
  [19, 37, 134, [98, 327], 1.1],
  [0, 15, 145, [197], 0.6],
  [0, 1, 134, [168], 0.7],
  [50, 32, 116, [50, 280], 0.62],
  [68, 23, 69, [234, 454], 0.48],
  [67, 37, 71, [93, 323], 0.48],
  [56, 80, 73, [172, 397], 0.52],
  [49, 90, 86, [136, 365], 0.48],
  [40, 102, 96, [150, 379], 0.44],
  [0, 104, 136, [175], 0.72],
  [0, 114, 127, [152], 0.81],
  [25, 66, 129, [61, 291], 1.35],
  [0, 65, 141, [13], 0.94],
  [0, 74, 141, [17], 0.46],
]

// Vertical and depth offsets on the nose, lip and chin, plus symmetric widths.
const limits = [4.5, 4, 3, 3.2, 4, 3.6, 3.5, 3.2, 3.6, 3, 3.4]
function field(x, y, z) {
  const r = Math.abs(x),
    s = Math.sign(x)
  const patch = (a, b, w, h) => bell((r - a) / w) * bell((y - b) / h)
  const guard = smooth(18, 80, z) * smooth(145, 112, y) * smooth(-22, -4, y)
  const front = smooth(73, 119, z) * guard
  const nose = patch(0, 34, 26, 16) * front
  const mouth = patch(0, 67, 36, 21) * front
  const chin = patch(0, 106, 43, 24) * front
  const outer = smooth(32, 63, r) * guard
  return [
    [0, nose, 0],
    [0, 0, nose],
    [s * patch(18, 37, 11, 13) * front, 0, 0],
    [s * patch(25, 66, 18, 18) * front, 0, 0],
    [0, mouth, 0],
    [0, 0, mouth],
    [0, chin, 0],
    [0, 0, chin],
    [s * outer * bell((y - 81) / 29), 0, 0],
    [s * outer * bell((y - 28) / 32), 0, 0],
    [0, 0, patch(48, 34, 21, 21) * front],
  ]
}
function moved(base, basis, x) {
  const p = base.slice()
  for (let j = 0; j < basis.length; j++) for (let k = 0; k < 3; k++) p[k] += basis[j][k] * x[j]
  return p
}
function controlsAt(anchor, k) {
  return field(1000 * anchor[k], 1623 - 1000 * anchor[k + 1], 1000 * anchor[k + 2])
}

function correspondences(body, p, scale) {
  const { anchor, landmarks: l } = body
  const eye = [l.left.eyeUpper, l.left.eyeLower, l.right.eyeUpper, l.right.eyeLower]
  const origin = [0, 1, 2].map((k) => eye.reduce((sum, i) => sum + p[3 * i + k] / 4, 0))
  return sites.flatMap(([r, y, z, ids, w]) =>
    ids.map((id, j) => {
      const x = j ? r : -r
      let best = Infinity,
        index = -1
      for (let k = 0; k < anchor.length; k += 3) {
        if (anchor[k + 1] < 1.48 || anchor[k + 2] < 0.04) continue
        const cost =
          (1000 * anchor[k] - x) ** 2 +
          (1623 - 1000 * anchor[k + 1] - y) ** 2 +
          0.26 * (1000 * anchor[k + 2] - z) ** 2
        if (cost < best) {
          best = cost
          index = k
        }
      }
      const base = origin.map((v, k) => (p[index + k] - v) / scale)
      return {
        id,
        base,
        basis: controlsAt(anchor, index),
        weight: w,
        soft: y >= 60 || id === 50 || id === 280,
      }
    }),
  )
}

function frame(view, features, camera, shape) {
  // Register roll, scale and translation separately for each photo.
  const yaw = view.yaw + camera[0] * angle,
    pitch = camera[1] * angle
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(pitch),
    v = Math.sin(pitch)
  const rows = features.map(({ id, base, basis, weight, soft }) => {
    const [x, y, z] = moved(base, basis, shape)
    const d = c * z - s * x
    const [px, py] = view.pts[id]
    return {
      photo: { x: px * 64, y: -py * 64 },
      model: { x: c * x + s * z, y: u * y + v * d },
      weight: weight * (soft ? 1 / (1 + 160 * view.gap ** 2) : 1),
    }
  })
  const { transform } = register(rows, true)
  const residual = []
  for (const { photo, model, weight } of rows) {
    const target = transform(photo),
      gain = Math.sqrt(weight)
    residual.push(robust((model.x - target.x) * gain, 4), robust((model.y - target.y) * gain, 4))
  }
  return residual
}
const norm = (a) => a.reduce((sum, d) => sum + d * d, 0)
const settings = { probe: 0.25, quantum: 0.02, refresh: 2, iterations: 7, change: (x) => x }

// First fit camera angles with the identity locked. Only then let *one*
// identity move. Reusing the calibrated views makes the scores comparable.
export function alignPortrait(body, position, scale, fit, features) {
  const views = fit.cameraViews
    ?.filter((v) => v.unit >= 64 && Math.abs(v.yaw) < 1.05)
    .sort((a, b) => a.digest.localeCompare(b.digest))
  if (
    !views ||
    views.length < 2 ||
    Math.max(...views.map((v) => v.yaw)) - Math.min(...views.map((v) => v.yaw)) < 0.13
  )
    return
  const points = correspondences(body, position, scale)
  const zero = new Float64Array(limits.length)
  const cameras = views.map((view) => {
    const residual = (camera) => frame(view, points, camera, zero)
    return solve({ ...settings, params: [bound(7), bound(16)], penalty: 0.14 }, (x) => ({
      residual: residual(x),
    })).state
  })
  const project = (x) => views.map((view, i) => frame(view, points, cameras[i], x))
  const before = project(zero)
  const score = (rows) => rows.map((r) => Math.sqrt(norm(r) / r.length))
  const prior = score(before)
  const params = limits.map(bound)
  // Do not undo deliberate recipe overrides. Keep a measured side contour.
  for (const [key, ids] of Object.entries({
    noseWidth: [2],
    noseDepth: [1],
    lips: [3, 4, 5],
    jaw: [6, 7, 8],
    cheeks: [9, 10],
  }))
    if (features[key] !== fit.defaults.features[key]) for (const i of ids) params[i] = bound(0)
  if (fit.nose) params[1] = bound(0)
  const result = solve({ ...settings, params, penalty: 0.42 }, (x) => ({ residual: project(x).flat() }))
  const next = position.slice()
  let accepted = zero,
    after = prior
  for (const gain of [1, 0.5, 0.25, 0.125]) {
    const x = result.state.map((v) => v * gain),
      residuals = project(x),
      errors = score(residuals)
    if (norm(residuals.flat()) >= result.start || errors.some((v, i) => v > prior[i] + 0.005)) continue
    for (let k = 0; k < next.length; k += 3) {
      if (body.anchor[k + 1] < 1.478 || body.anchor[k + 2] < 0.018) continue
      const d = moved([0, 0, 0], controlsAt(body.anchor, k), x)
      for (let i = 0; i < 3; i++) next[k + i] = position[k + i] + d[i] * scale
    }
    if (folded(body.indices, position, next, body.vertexCount)) continue
    position.set(next)
    accepted = x
    after = errors
    break
  }
  fit.report.geometry.alignment = {
    method: 'Humanoit auto-align',
    controls: accepted.filter(Boolean).length,
    metric: 'Robust weighted landmark RMS in 1/64 eye spacing, lower is better',
    views: views
      .map((view, i) => ({
        photo: view.id,
        yaw: round(view.yaw / angle + cameras[i][0]),
        pitch: round(cameras[i][1]),
        before: round(prior[i]),
        after: round(after[i]),
      }))
      .sort((a, b) => a.photo - b.photo),
  }
}
