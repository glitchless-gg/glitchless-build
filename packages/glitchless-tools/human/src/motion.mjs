// Landmark retargeting leaves the target's inverse bind, scale, segment lengths,
// twist helpers and facial rig intact. World coordinates are Y up, +Z forward.
import { Matrix4, Quaternion as Q, Vector3 as V } from '../runtime/three.js'
import { actionTake, jetLift, lateralNames, sideTake } from './actions.mjs'
import stock from './gaits.json' with { type: 'json' }

const X = new V(1, 0, 0),
  Y = new V(0, 1, 0),
  Z = new V(0, 0, 1)
const vec = (a) => new V().fromArray(a)
const sub = (a, b) => a.clone().sub(b)
const mid = (a, b) => a.clone().lerp(b, 0.5)
const rounded = (x) => Math.round(1e5 * x) / 1e5
const sides = ['l', 'r']
function basis(x, y) {
  const z = new V().crossVectors(x, y).normalize()
  if (z.lengthSq() < 0.1) throw Error('Degenerate pose. Check shoulder and hip landmarks.')
  y = y.clone().normalize()
  return new Q().setFromRotationMatrix(new Matrix4().makeBasis(new V().crossVectors(y, z), y, z))
}
function globalPose(frame, parents) {
  const world = []
  for (const [i, node] of frame.entries()) {
    const matrix = new Matrix4().compose(
      vec(node.translation),
      new Q().fromArray(node.rotation),
      vec(node.scale),
    )
    if (parents[i] >= 0) matrix.premultiply(world[parents[i]].matrix)
    const q = new Q(),
      p = new V()
    matrix.decompose(p, q, new V())
    world.push({ matrix, q, p })
  }
  return world
}

// Measure the actual fitted soles, including boots that extend below the foot bones.
function groundProbe(outer, inverse) {
  const probes = []
  for (let j = 0; j < outer.position.length / 3; j++) {
    if (outer.position[3 * j + 1] > 0.12) continue
    const v = new V().fromArray(outer.position, 3 * j)
    const parts = []
    for (let k = j * 4; k < j * 4 + 4; k++) {
      const w = outer.weights[k],
        id = outer.joints[k]
      if (w) parts.push({ id, w, p: v.clone().applyMatrix4(inverse[id]) })
    }
    probes.push(parts)
  }
  return (world) => {
    let floor = Infinity
    for (const parts of probes) {
      let y = 0
      for (const { id, w, p } of parts) {
        const m = world[id].matrix.elements
        y += w * (p.x * m[1] + p.y * m[5] + p.z * m[9] + m[13])
      }
      floor = Math.min(floor, y)
    }
    return floor
  }
}

function landmarks(rows, builtin) {
  // Some BVH conversions prepend a single calibration pose.
  const spread = (r) => vec(r.lhand).distanceTo(vec(r.rhand)) / vec(r.lshoulder).distanceTo(vec(r.rshoulder))
  if (!builtin && rows.length > 3 && spread(rows[0]) > 3 && spread(rows[1]) < 2.2) rows = rows.slice(1)
  const axis = sub(vec(rows[0].lhip), vec(rows[0].rhip))
  const angle = builtin ? 0 : Math.atan2(axis.z, axis.x)
  return rows.map((row) => {
    const f = Object.fromEntries(Object.entries(row).map(([k, a]) => [k, vec(a).applyAxisAngle(Y, angle)]))
    f.center = mid(f.lhip, f.rhip)
    f.chest = mid(f.lshoulder, f.rshoulder)
    return f
  })
}

// A toe should stay planted during stance, even when the target has slightly
// longer legs. Integrate the horizontal error, returning to the origin while
// the feet are light so repeating a cycle cannot accumulate drift.
function plantFeet(feet, direction, kernel, index, frames, root) {
  const end = frames.length - 1
  const low = sides.map((s) => Math.min(...feet.map((f) => f[s].y)))
  const corrections = []
  const total = new V()
  let release = 0
  for (let i = 1; i <= end; i++) {
    const shift = new V()
    let weight = 0
    for (const [j, s] of sides.entries()) {
      const a = feet[i - 1][s],
        b = feet[i][s]
      const lift = Math.max(a.y, b.y) - low[j]
      const w = Math.max(0, Math.min(1, (0.031 - lift) / 0.015))
      const error = sub(a, b)
      error.y = 0
      error.addScaledVector(direction, -1 / end)
      shift.addScaledVector(error, w)
      weight += w
    }
    if (weight > 1) shift.divideScalar(weight)
    const free = 1 - Math.min(1, weight)
    release += free
    total.add(shift)
    corrections.push({ shift, free })
  }
  if (release < 1) return
  const offsets = [new V()]
  for (const { shift, free } of corrections)
    offsets.push(
      offsets
        .at(-1)
        .clone()
        .add(shift)
        .addScaledVector(total, -free / release),
    )
  for (const [i, f] of frames.entries()) {
    const offset = new V()
    for (const [k, w] of kernel) offset.addScaledVector(offsets[index(i + k)], w)
    f[root].translation = vec(f[root].translation).add(offset).toArray()
  }
}

export function retarget(name, custom, relaxed, body, outer, inverse, travel) {
  const source = custom ?? stock[name] ?? (lateralNames.includes(name) ? sideTake(name) : actionTake(name))
  const { loop = false, duration } = source
  const samples = landmarks(source.frames, !custom)
  const { parents, jointNames } = body
  const ids = Object.fromEntries(jointNames.map((n, i) => [n, i]))
  const rest = globalPose(relaxed, parents)
  const at = (n) => rest[ids[n]]
  const segment = (a, b) => sub(at(b).p, at(a).p)
  const f0 = samples[0]
  const distance = (a, b) => f0[a].distanceTo(f0[b])
  const scale =
    (segment('l_upleg', 'l_lowleg').length() + segment('l_lowleg', 'l_foot').length()) /
    (distance('lhip', 'lknee') + distance('lknee', 'lankle'))
  if (!Number.isFinite(scale) || scale <= 0) throw Error('Check source leg lengths.')
  const travelDelta = sub(samples.at(-1).center, f0.center).multiplyScalar(scale)
  travelDelta.y = 0
  const sole = groundProbe(outer, inverse)
  const frames = samples.map((f, i) => {
    const t = i / (samples.length - 1)
    const rotations = new Map()
    const set = (n, q) => rotations.set(n, q.clone().multiply(at(n).q).normalize())
    const hips = sub(f.lhip, f.rhip)
    const pelvis = basis(hips, new V(-hips.y / hips.length(), 1, 0))
    set('root', pelvis)
    const shoulders = sub(f.lshoulder, f.rshoulder)
    const up = sub(f.chest, f.center).normalize()
    const torso = basis(shoulders, up)
    // The capture's shoulder midpoint sits farther back than the fitted
    // character's spine. Restore forward carriage without tipping the gaze.
    if (loop && !source.lateral)
      torso.premultiply(new Q().setFromAxisAngle(X, name === 'Walk' ? 0.115 : 0.15))
    for (let k = 0; k < 4; k++) set('c_spine' + k, pelvis.clone().slerp(torso, [0.48, 0.84, 1, 1][k]))
    const head = f.headForward
    const headUp = sub(f.head, f.chest).normalize()
    const gaze = basis(new V().crossVectors(Y, head), Y).multiply(
      new Q().setFromAxisAngle(X, -Math.asin(Math.max(-1, Math.min(1, head.y)))),
    )
    const neck = torso.clone().slerp(gaze, 0.53)
    if (headUp.y > 0.4)
      neck.premultiply(
        new Q().setFromUnitVectors(Y.clone().applyQuaternion(neck), headUp).slerp(new Q(), 0.77),
      )
    set('c_neck', neck)
    set('c_head', gaze)
    for (const side of sides) {
      const n = (k) => side + '_' + k
      const aim = (from, to, dir, base) => {
        const a = segment(n(from), n(to)).normalize().applyQuaternion(base)
        const swing = new Q().setFromUnitVectors(a, dir.normalize())
        const q = swing.multiply(base)
        set(n(from), q)
        return q
      }
      const leg = aim('upleg', 'lowleg', sub(f[side + 'knee'], f[side + 'hip']), pelvis)
      aim('lowleg', 'foot', sub(f[side + 'ankle'], f[side + 'knee']), leg)
      const foot = f[side + 'toe']
        ? sub(f[side + 'toe'], f[side + 'ankle']).normalize()
        : f[side + 'ankleForward'].clone().applyAxisAngle(X, 0.36)
      const rotation = new Q().setFromUnitVectors(segment(n('foot'), n('ball')).normalize(), foot)
      set(n('foot'), rotation)
      const upper = sub(f[side + 'elbow'], f[side + 'shoulder'])
      const fore = sub(f[side + 'hand'], f[side + 'elbow'])
      const arm = aim('uparm', 'lowarm', upper, torso)
      const low = aim('lowarm', 'wrist', fore, arm)
      if (source.ribbon) {
        // Shoulder elevation leads the arm. The wrist continues after the
        // elbow changes direction, with a smaller echo in the free hand.
        const seconds = t * duration
        const accent = (at, width) => Math.exp(-(((seconds - at) / width) ** 2))
        const right = side === 'r'
        const lift = right
          ? -0.17 * accent(0.413, 0.172) + 0.075 * accent(0.821, 0.127)
          : 0.085 * accent(0.35, 0.182) - 0.09 * accent(0.75, 0.183)
        const reach = (right ? 0.18 : -0.11) * accent(right ? 0.649 : 0.411, 0.135)
        const shrug = new Q().setFromAxisAngle(Z, lift).multiply(new Q().setFromAxisAngle(Y, reach))
        set(n('clavicle'), torso.clone().multiply(shrug))
        const roll = right
          ? -0.25 * accent(0.429, 0.19) + 0.37 * accent(0.798, 0.169) - 0.14 * accent(1.16, 0.173)
          : 0.22 * accent(0.524, 0.21) - 0.127 * accent(0.925, 0.204)
        const curve = right
          ? -0.182 * accent(0.564, 0.158) + 0.245 * accent(0.831, 0.159) - 0.132 * accent(1.172, 0.149)
          : 0.1 * accent(0.427, 0.211) - 0.143 * accent(0.867, 0.205)
        const flex = new Q().setFromAxisAngle(fore, roll).multiply(new Q().setFromAxisAngle(X, curve))
        set(n('wrist'), flex.multiply(low))
      }
    }
    const frame = relaxed.map((n) => ({ ...n }))
    const worldRot = []
    for (const [j, node] of frame.entries()) {
      const parent = worldRot[parents[j]] ?? new Q()
      const target = rotations.get(node.name)
      if (target) node.rotation = parent.clone().invert().multiply(target).normalize().toArray()
      worldRot.push(target ?? parent.clone().multiply(new Q().fromArray(node.rotation)))
    }
    const displacement = sub(f.center, f0.center).multiplyScalar(scale).addScaledVector(travelDelta, -t)
    const origin = vec(frame[ids.root].translation)
    origin.x += displacement.x
    origin.z += displacement.z
    frame[ids.root].translation = origin.toArray()
    return frame
  })
  // Distribute the small residual error across the seam, including hip sway.
  if (loop) {
    const last = frames.at(-1)
    for (const [i, node] of frames[0].entries()) {
      if (frames.every((f) => f[i].rotation === node.rotation && f[i].translation === node.translation))
        continue
      const start = new Q().fromArray(node.rotation),
        end = new Q().fromArray(last[i].rotation)
      const middle = start.clone().slerp(end, 0.5)
      const dp = sub(vec(last[i].translation), vec(node.translation)).multiplyScalar(0.5)
      for (const [j, frame] of frames.entries()) {
        const t = j / (frames.length - 1)
        if (t >= 0.22 && t <= 0.78) continue
        const weight = 0.5 + 0.5 * Math.cos((Math.PI * Math.min(t, 1 - t)) / 0.22)
        const delta = middle.clone().multiply((t < 0.5 ? start : end).clone().invert())
        frame[i].rotation = new Q()
          .fromArray(frame[i].rotation)
          .premultiply(new Q().slerp(delta, weight))
          .normalize()
          .toArray()
        if (i !== 0)
          frame[i].translation = vec(frame[i].translation)
            .addScaledVector(dp, t < 0.5 ? weight : -weight)
            .toArray()
      }
    }
  }
  // Filter on both sides of the current pose so contacts stay on beat. Loop
  // over the distinct samples only, since the last key repeats the first.
  const dt = duration / (frames.length - 1)
  const end = frames.length - 1
  const index = (i) => (loop ? ((i % end) + end) % end : Math.max(0, Math.min(end, i)))
  function window(sigma) {
    const radius = Math.ceil((3 * sigma) / dt)
    const offsets = Array.from({ length: 2 * radius + 1 }, (_, i) => i - radius)
    const weights = offsets.map((k) => Math.exp(-0.5 * ((k * dt) / sigma) ** 2))
    const sum = weights.reduce((a, b) => a + b, 0)
    return offsets.map((k, i) => [k, weights[i] / sum])
  }
  const kernel = window(0.025)
  const root = ids.root
  const roots = frames.map((frame) => vec(frame[root].translation))
  // Keep the recorded rise of the pelvis in flight, independent of which
  // knee is tucked. Remove the small height drift at the loop boundary.
  const drift = loop ? samples.at(-1).center.y - f0.center.y : 0
  roots.forEach((p, i) => {
    p.y = (samples[i].center.y - (drift * i) / end) * scale
  })
  for (const [j, node] of frames[0].entries()) {
    if (frames.every((f) => f[j].rotation === node.rotation)) continue
    const keys = frames.map((f) => new Q().fromArray(f[j].rotation))
    for (const [i, f] of frames.entries()) {
      const q = [0, 0, 0, 0]
      for (const [k, w] of kernel) {
        const r = keys[index(i + k)]
        const amount = keys[i].dot(r) < 0 ? -w : w
        q[0] += amount * r.x
        q[1] += amount * r.y
        q[2] += amount * r.z
        q[3] += amount * r.w
      }
      f[j].rotation = new Q(...q).normalize().toArray()
    }
  }
  const feet = []
  const clearance = frames.map((frame, i) => {
    const position = new V()
    for (const [k, w] of kernel) position.addScaledVector(roots[index(i + k)], w)
    frame[root].translation = position.toArray()
    const world = globalPose(frame, parents)
    if (loop) feet.push({ l: world[ids.l_ball].p, r: world[ids.r_ball].p })
    return 0.001 - sole(world)
  })
  // A smooth upper envelope of the required shoe clearance. A nearby contact
  // can lift this pose, with influence falling off quadratically over time.
  // Adding back the kernel's variance keeps the filtered bound above the sole.
  const curve = 2.4
  const envelope = clearance.map((min, i) => {
    for (let k = 1; k * dt < 0.36; k++) {
      min = Math.max(min, Math.max(clearance[index(i - k)], clearance[index(i + k)]) - curve * (k * dt) ** 2)
    }
    return min
  })
  const contacts = window(0.036)
  for (const [i, frame] of frames.entries()) {
    let correction = 0
    for (const [k, w] of contacts) correction += w * (envelope[index(i + k)] + curve * (k * dt) ** 2)
    frame[root].translation[1] += Math.max(clearance[i], correction)
    if (travel)
      frame[0].translation = vec(frame[0].translation)
        .addScaledVector(travelDelta, i / end)
        .toArray()
  }
  if (loop)
    plantFeet(
      feet,
      source.lateral ? travelDelta : new V(0, 0, travelDelta.length()),
      kernel,
      index,
      frames,
      root,
    )
  // Preserve the captured takeoff and landing. Between those contacts the
  // centre of mass follows a ballistic arc even when the knees change height.
  if (source.flight) {
    const [a, b] = source.flight
    const height = frames.map((f) => f[root].translation[1])
    const arc = height.map((y, i) =>
      i <= a || i >= b
        ? y
        : height[a] +
          ((height[b] - height[a]) * (i - a)) / (b - a) +
          0.5 * 9.81 * (i - a) * (b - i) * dt * dt,
    )
    const lift = arc.map((y, i) => Math.max(0, y - height[i]))
    const blend = window(0.045)
    for (const [i, f] of frames.entries()) {
      for (const [k, w] of blend) f[root].translation[1] += w * lift[index(i + k)]
    }
  }
  if (name === 'Jetpack') for (const [i, f] of frames.entries()) f[root].translation[1] += jetLift(i * dt)
  // q and -q represent the same rotation. Keep adjacent keys in one hemisphere.
  for (let i = 1; i < frames.length; i++)
    for (const [j, node] of frames[i].entries()) {
      if (node.rotation.reduce((d, x, k) => d + x * frames[i - 1][j].rotation[k], 0) < 0)
        node.rotation = node.rotation.map((x) => -x)
    }
  const times = frames.map((_, i) => (i * duration) / (frames.length - 1))
  const report = {
    duration: rounded(duration),
    loop,
    travel: travel ? 'root' : 'in-place',
    distanceM: rounded(travelDelta.length()),
    speedMps: rounded(travelDelta.length() / duration),
    ...(source.ribbon ? { ribbon: source.ribbon } : {}),
    ...(source.flight ? { flightSeconds: source.flight.map((i) => rounded(i * dt)) } : {}),
    ...(source.ribbon || name === 'Pulse' ? { layer: 'upper', branch: 'c_spine0' } : {}),
    ...(source.lateral
      ? { source: 'authored', lateral: source.lateral }
      : source.events
        ? { events: source.events, source: source.variation ? 'mocap' : 'authored', ...source.variation }
        : custom
          ? { action: source.sourceAction, joints: source.joints }
          : { capture: 'CMU ' + source.id }),
  }
  return { frames, times, report }
}
