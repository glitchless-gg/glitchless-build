// Original game gestures sampled at the same landmark interface as mocap.
// Targets are relative to the shoulders. Both arm and leg lengths stay fixed.
import { Vector3 as V, Euler } from '../runtime/three.js'
import { capturedArc } from './variations.mjs'
import { actions, variantNames } from './action-presets.mjs'
export { actionNames, lateralNames } from './action-presets.mjs'

const clamp = (x) => Math.max(0, Math.min(1, x))
function ease(a, b, t) {
  const p = clamp((t - a) / (b - a))
  return p * p * (3 - 2 * p)
}
const bell = (t, center, width) => Math.exp(-(((t - center) / width) ** 2))
export function jetLift(t) {
  const up = ease(0.39, 1.32, t) * (1 - ease(2.25, 3.14, t))
  return up * (1.02 + 0.052 * Math.sin((t - 1.05) * 5))
}

// For two equal links the joint lies on the perpendicular bisector of
// the segment between the two ends. The pole selects the bending plane.
function bend(start, end, pole, length) {
  const tangent = end.clone().sub(start)
  const half = Math.min(length, tangent.length() / 2)
  tangent.normalize()
  pole.addScaledVector(tangent, -pole.dot(tangent)).normalize()
  return start
    .clone()
    .lerp(end, 0.5)
    .addScaledVector(pole, Math.sqrt(Math.max(0, length ** 2 - half ** 2)))
}

// Cubic Hermite paths with non-uniform times. The same tangent is used on
// both sides of a key. Stop only axes that actually change direction.
function path(rows, t) {
  const i = Math.max(
    1,
    rows.findIndex((row) => row[0] >= t),
  )
  if (t >= rows.at(-1)[0]) return rows.at(-1).slice(1)
  const a = rows[i - 1],
    b = rows[i],
    dt = b[0] - a[0],
    u = clamp((t - a[0]) / dt)
  const smooth = u * u * (3 - 2 * u)
  return a.slice(1).map((v, j) => {
    const k = j + 1
    function tangent(index) {
      if (!index || index === rows.length - 1) return 0
      const before = rows[index - 1],
        at = rows[index],
        after = rows[index + 1]
      const left = (at[k] - before[k]) / (at[0] - before[0])
      const right = (after[k] - at[k]) / (after[0] - at[0])
      return left * right > 0 ? (2 * left * right) / (left + right) : 0
    }
    return v + (b[k] - v) * smooth + dt * u * (1 - u) * ((1 - u) * tangent(i - 1) - u * tangent(i))
  })
}

// Original dance-like gesture. Lead the silhouette with the rib cage. The
// two shoulder paths, gaze and glow have their own clocks and settle in turn.
// time, yaw, pitch, roll, lateral drift, compression, forward drift
const spinePath = [
  [0, 0, 0, 0, 0, 0, 0],
  [0.14, -0.24, 0.12, -0.08, -0.028, 0.05, -0.018],
  [0.31, -0.86, 0.16, -0.18, -0.085, 0.115, -0.056],
  [0.397, -0.98, 0.07, -0.15, -0.092, 0.1, -0.045],
  [0.53, -0.59, 0.02, -0.04, -0.046, 0.05, 0.005],
  [0.63, 0.27, 0.14, 0.115, 0.025, 0.07, 0.047],
  [0.755, 1.015, 0.34, 0.24, 0.088, 0.14, 0.064],
  [0.83, 1.065, 0.39, 0.21, 0.097, 0.153, 0.055],
  [0.98, 0.77, 0.24, 0.07, 0.063, 0.08, 0.021],
  [1.15, 0.17, 0.08, -0.01, 0.012, 0.031, -0.012],
  [1.29, -0.075, 0.045, -0.032, -0.012, 0.015, -0.007],
  [1.4, 0, 0, 0, 0, 0, 0],
]
const rightPath = [
  [0, -0.07, -0.578, 0.065],
  [0.15, -0.16, -0.39, 0.27],
  [0.29, -0.35, -0.1, 0.25],
  [0.4, -0.406, 0.109, 0.027],
  [0.485, -0.35, 0.235, -0.052],
  [0.556, -0.372, 0.29, 0.178],
  [0.625, -0.185, 0.207, 0.476],
  [0.675, 0.125, 0.045, 0.554],
  [0.746, 0.449, -0.152, 0.297],
  [0.84, 0.482, -0.273, 0.036],
  [0.938, 0.38, -0.342, -0.022],
  [1.055, 0.23, -0.32, 0.151],
  [1.188, -0.012, -0.255, 0.318],
  [1.32, -0.13, -0.426, 0.178],
  [1.4, -0.07, -0.578, 0.065],
]
const leftPath = [
  [0, 0.07, -0.578, 0.065],
  [0.19, 0.21, -0.29, 0.23],
  [0.36, 0.11, -0.145, 0.354],
  [0.515, -0.056, -0.11, 0.321],
  [0.64, 0.193, -0.178, 0.178],
  [0.78, 0.37, -0.273, -0.142],
  [0.9, 0.295, -0.34, -0.268],
  [1.07, 0.125, -0.43, -0.167],
  [1.25, 0.165, -0.415, 0.158],
  [1.4, 0.07, -0.578, 0.065],
]
// A luminous ribbon trails behind the silhouette. Bake the same directions
// for both renderers so differences in their frame rates do not retime it.
const ribbonPath = [
  [0, -0.4, -0.37],
  [0.17, -0.96, 0.04],
  [0.32, -1.56, 0.35],
  [0.49, -2.02, 0.8],
  [0.56, -1.84, 0.95],
  [0.618, -1.305, 0.89],
  [0.66, -0.63, 0.647],
  [0.71, 0.317, 0.213],
  [0.774, 1.083, -0.226],
  [0.853, 1.55, -0.409],
  [0.951, 1.818, -0.54],
  [1.064, 1.64, -0.61],
  [1.21, 0.54, -0.33],
  [1.333, -0.26, -0.45],
  [1.4, -0.47, -0.6],
]

export function actionTake(name) {
  if (variantNames.includes(name)) return capturedArc(name, actionTake('Arc'), path)
  const { duration, events } = actions[name]
  const count = Math.round(duration * 60)
  const ribbon = []
  const frames = Array.from({ length: count + 1 }, (_, i) => {
    const t = i / 60,
      active = ease(0, 0.26, t) * (1 - ease(duration - 0.37, duration, t))
    let sway = 0,
      lean = 0,
      twist = 0,
      roll = 0,
      dip = 0,
      forward = 0,
      hover = 0
    const right = new V(-0.07, -0.578, 0.065)
    const left = new V(0.07, -0.578, 0.065)
    if (name === 'Arc') {
      ;[twist, lean, roll, sway, dip, forward] = path(spinePath, t)
      right.fromArray(path(rightPath, t))
      left.fromArray(path(leftPath, t))
      const [angle, rise] = path(ribbonPath, t)
      ribbon.push(
        [Math.sin(angle) * Math.cos(rise), Math.sin(rise), Math.cos(angle) * Math.cos(rise)].map(
          (n) => Math.round(n * 1e5) / 1e5,
        ),
      )
    } else if (name === 'Pulse') {
      const flare = ease(0.49, 0.81, t) * (1 - ease(1.16, 1.58, t))
      const recoil = bell(t, 0.94, 0.072)
      twist = 0.36 * active + 0.23 * flare
      dip = 0.07 * active + 0.04 * recoil
      sway = 0.058 * active
      forward = flare * 0.045 - recoil * 0.071
      lean = 0.11 * active + 0.12 * flare - 0.19 * recoil
      right
        .lerp(new V(-0.17, -0.23, 0.32), active)
        .lerp(new V(0.054, 0.015 + 0.1 * recoil, 0.595 - 0.09 * recoil), flare)
      left.lerp(new V(0.26, -0.41, 0.16 - 0.34 * flare), active)
    } else if (name === 'Jetpack') {
      hover = ease(0.36, 1.16, t) * (1 - ease(2.34, 3.17, t))
      const crouch = bell(t, 0.32, 0.14) + bell(t, 3.21, 0.15)
      dip = 0.164 * crouch
      lean = 0.36 * crouch + 0.19 * hover
      roll = 0.055 * hover * Math.sin(t * 4)
      twist = 0.1 * hover * Math.sin(t * 3)
      forward = -0.055 * crouch
      for (const [hand, side] of [
        [right, -1],
        [left, 1],
      ]) {
        hand.lerp(
          new V(
            side * (0.245 + 0.15 * hover),
            -0.37 + 0.065 * Math.sin(t * 5 + side),
            0.12 * side * hover - 0.19 * crouch,
          ),
          active,
        )
      }
    } else {
      const duck = bell(t, 0.47, 0.25) * active
      sway = 0.215 * duck
      dip = 0.246 * duck
      twist = -0.51 * duck
      roll = -0.4 * duck
      lean = 0.45 * duck
      right.lerp(new V(-0.31, -0.25, 0.14), active)
      left.lerp(new V(0.17, -0.21, 0.36), active)
    }
    const flow = name === 'Arc'
    const f = {}
    const pelvis = new V(sway, 0.984 - dip, forward)
    const upper = new Euler(lean, twist, roll, 'YXZ')
    const chest = pelvis.clone().add(new V(0, 0.56, 0).applyEuler(upper))
    f.head = chest
      .clone()
      .add(new V(0, 0.195, 0.018))
      .toArray()
    const look = flow
      ? -0.12 * bell(t, 0.252, 0.127) + 0.185 * bell(t, 0.615, 0.183) - 0.04 * bell(t, 1.09, 0.152)
      : 0.26 * twist
    f.headForward = new V(0, 0, 1).applyEuler(new Euler(0.18 * lean, look, 0, 'YXZ')).toArray()
    for (const [s, side, hand] of [
      ['r', -1, right],
      ['l', 1, left],
    ]) {
      const hip = pelvis
        .clone()
        .add(new V(side * 0.094, 0, 0).applyEuler(new Euler(0, twist * (flow ? 0.238 : 0.39), 0)))
      const ankle = new V(
        side * (0.125 + 0.07 * active),
        0.085 + hover * (side > 0 ? 0.15 : 0.075),
        side * 0.084 * active - hover * (0.32 + side * 0.035),
      )
      ankle.sub(hip).clampLength(0.28, 0.919).add(hip)
      const toe = ankle
        .clone()
        .add(new V(0, -0.054, 0.154).applyEuler(new Euler(hover * 0.58, side * 0.1, 0)))
      const shoulder = chest.clone().add(new V(side * 0.19, 0, 0).applyEuler(upper))
      const wrist = hand.clampLength(0.12, 0.597).add(shoulder)
      const wing = flow ? bell(t, side < 0 ? 0.495 : 0.734, 0.206) : 0
      const elbow = bend(
        shoulder,
        wrist,
        new V(side * (0.36 + 0.54 * wing), -0.87 + 0.61 * wing, -0.65 - 0.19 * wing),
        0.3,
      )
      const knee = bend(hip, ankle, new V(side * 0.16, 0, 1), 0.46)
      for (const [k, p] of Object.entries({ hip, knee, ankle, toe, shoulder, elbow, hand: wrist }))
        f[s + k] = p.toArray()
    }
    return f
  })
  return { duration, events, frames, ...(ribbon.length ? { ribbon } : {}) }
}

// Coordinates in actor space. Left is +X on the Momentum rig. Each stance
// moves against the lateral velocity while its partner clears the floor.
export function sideTake(name) {
  const direction = name === 'StrafeLeft' ? 1 : -1
  const samples = 42,
    distance = 1.14,
    tau = Math.PI * 2,
    stance = 0.15
  const frames = Array.from({ length: samples + 1 }, (_, i) => {
    const phase = i / samples,
      cycle = tau * phase,
      travel = direction * distance * phase
    const bob = (1 - Math.cos(2 * cycle)) * 0.5
    const tilt = 0.044 * Math.cos(cycle)
    const center = new V(travel + 0.032 * Math.cos(cycle), 0.828 + 0.057 * bob, 0.018 * Math.sin(2 * cycle))
    const torso = new Euler(0.137, 0.12 * Math.sin(cycle), 0.036 * Math.cos(cycle) - direction * 0.054, 'YXZ')
    const chest = center.clone().add(new V(0, 0.56, 0).applyEuler(torso))
    const row = {
      head: chest
        .clone()
        .add(new V(0, 0.195, 0.025))
        .toArray(),
      headForward: new V(direction * 0.048, -0.018, 1).normalize().toArray(),
    }
    for (const [s, sign] of [
      ['l', 1],
      ['r', -1],
    ]) {
      const t = ((phase + (sign === 1 ? 0.5 : 1)) % 1) - 0.5
      const u = clamp((Math.abs(t) - stance) / (0.5 - stance))
      const arc = Math.sin(u * Math.PI * 0.5)
      const displacement = -t * distance + Math.sign(t) * distance * 0.5 * u * u * (1.5 - 0.5 * u)
      // The recovery foot passes inside and behind the lead foot. Stagger
      // the stance in depth, keeping a visible gap between the ankles.
      const ankle = new V(
        travel + sign * 0.294 + direction * displacement,
        0.084 + 0.137 * arc * arc,
        sign * 0.061 - 0.079 * arc * arc,
      )
      const hip = center.clone().add(new V(sign * 0.093, -sign * tilt * 0.093, 0))
      ankle.sub(hip).clampLength(0.27, 0.919).add(hip)
      const knee = bend(hip, ankle, new V(sign * 0.32 + direction * 0.11, 0, 1), 0.46)
      const toe = ankle
        .clone()
        .add(new V(0, -0.054, 0.154).applyEuler(new Euler(0.19 * arc, sign * 0.18 + direction * 0.09, 0)))
      const shoulder = chest.clone().add(new V(sign * 0.19, 0, 0).applyEuler(torso))
      const hand = shoulder
        .clone()
        .add(
          new V(
            sign * 0.107 - 0.114 * Math.cos(cycle),
            -0.32 + 0.045 * bob,
            0.256 - sign * 0.106 * Math.sin(cycle),
          ),
        )
      const elbow = bend(shoulder, hand, new V(sign * 0.52, -1, -0.91), 0.3)
      for (const [key, value] of Object.entries({ hip, knee, ankle, toe, shoulder, elbow, hand }))
        row[s + key] = value.toArray()
    }
    return row
  })
  return { frames, duration: samples / 60, loop: true, lateral: direction }
}
