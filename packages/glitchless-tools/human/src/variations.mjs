import { Vector3 as V } from '../runtime/three.js'
import takes from './sports.json' with { type: 'json' }
import { arcSettings } from './action-presets.mjs'

export { variantNames } from './action-presets.mjs'
const Y = new V(0, 1, 0)
const pulse = (x, width) => Math.exp(-((x / width) ** 2))
const rounded = (x) => Math.round(x * 1e5) / 1e5
export function capturedArc(name, foundation, path) {
  const { rows, start, center, id, end } = takes[name]
  const [preferredVelocity, [a, b, c, d, e, f, g, h]] = arcSettings[name]
  const ribbon = [],
    frames = []
  const duration = 1.2
  // Map the captured wrist-speed peak to the middle of each gesture. The
  // source windows have different lengths. Keep their internal timing intact.
  const pivot = center - start
  const track = [
    [0, -0.54, -0.27],
    [0.24, a, b],
    [0.435, c, d],
    [0.572, e, f],
    [0.739, g, h],
    [0.925, g * 0.77, h * 0.87],
    [1.2, -0.54, -0.27],
  ]
  for (let k = 0; k <= 72; k++) {
    const t = k / 60
    const index = t <= 0.5 ? (pivot * t) / 0.5 : pivot + ((rows.length - 1 - pivot) * (t - 0.5)) / 0.7
    const j = Math.min(rows.length - 2, Math.floor(index))
    const axis = (offset) =>
      new V()
        .fromArray(rows[j], offset)
        .lerp(new V().fromArray(rows[j + 1], offset), index - j)
        .normalize()
    const across = axis(0),
      up = axis(3)
    // Keep recorded shoulder rotation when the hips are replaced by a gait.
    // Limit large headings from the original sports turn to the spine range.
    const turn = Math.atan2(-across.z, across.x)
    const heading = 1.19 * Math.tanh(turn / 1.19)
    const adjust = heading - turn
    across.applyAxisAngle(Y, adjust)
    up.applyAxisAngle(Y, adjust)
    up.y = Math.max(0.84, up.y)
    up.normalize()
    const forward = across.clone().cross(up).normalize()
    across.copy(up).cross(forward).normalize()
    const v = foundation.frames[Math.round((k / 72) * (foundation.frames.length - 1))]
    const row = { ...v }
    const hips = new V(...v.lhip).lerp(new V(...v.rhip), 0.5)
    const chest = hips.clone().addScaledVector(up, 0.56)
    row.head = chest.clone().addScaledVector(Y, 0.192).toArray()
    row.headForward = new V(0, -0.068 * pulse(t - 0.62, 0.18), 1)
      .applyAxisAngle(Y, 0.21 * heading)
      .normalize()
      .toArray()
    for (const [s, sign, n] of [
      ['r', -1, 6],
      ['l', 1, 12],
    ]) {
      const shoulder = chest.clone().addScaledVector(across, sign * 0.19)
      const elbow = shoulder.clone().addScaledVector(axis(n).applyAxisAngle(Y, adjust), 0.3)
      const hand = elbow.clone().addScaledVector(axis(n + 3).applyAxisAngle(Y, adjust), 0.3)
      row[s + 'shoulder'] = shoulder.toArray()
      row[s + 'elbow'] = elbow.toArray()
      row[s + 'hand'] = hand.toArray()
    }
    frames.push(row)
    const [yaw, rise] = path(track, t)
    ribbon.push([Math.sin(yaw) * Math.cos(rise), Math.sin(rise), Math.cos(yaw) * Math.cos(rise)].map(rounded))
  }
  return {
    frames,
    duration,
    ribbon,
    events: { windup: 0.12, trailOn: 0.35, crest: 0.51, trailOff: 0.702, chainAt: 0.817, recovery: 0.945 },
    variation: { family: 'Arc', capture: 'CMU ' + id, captureFrames: [start, end], preferredVelocity },
  }
}
