// Bake a one-handed weapon pass on the kit's stock motions before cloth simulation.
// Cuts are actor-space motion data. Custom captures, face tracks and gait stay independent.
import * as T from '../runtime/three.js'
import { chunks, writeGlb } from '../runtime/sparse.js'
import { readFileSync } from 'node:fs'

export const swordDefaults = JSON.parse(readFileSync(new URL('./sword-cuts.json', import.meta.url)))
const V = (...args) => new T.Vector3(...args)
const Q = () => new T.Quaternion()
const pos = (bone) => bone.getWorldPosition(V())
const rot = (bone) => bone.getWorldQuaternion(Q())
const basis = (axis, along) => {
  const inward = V().crossVectors(axis, along).normalize()
  return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(axis, V().crossVectors(inward, axis), inward))
}
function setRotation(bone, q) {
  bone.quaternion.copy(rot(bone.parent).invert().multiply(q)).normalize()
}
function aim(bone, child, target) {
  const from = pos(child).sub(pos(bone)).normalize()
  setRotation(bone, Q().setFromUnitVectors(from, target.normalize()).multiply(rot(bone)))
}
function reach(shoulder, elbow, wrist, target, pole) {
  const a = pos(shoulder),
    b = pos(elbow),
    c = pos(wrist)
  const upper = a.distanceTo(b),
    lower = b.distanceTo(c)
  const line = target.clone().sub(a)
  const length = T.MathUtils.clamp(line.length(), Math.abs(upper - lower) + 0.002, upper + lower - 0.004)
  line.normalize()
  const along = (upper ** 2 - lower ** 2 + length ** 2) / (2 * length)
  const bend = pole
    .projectOnPlane(line)
    .normalize()
    .multiplyScalar(Math.sqrt(Math.max(0, upper ** 2 - along ** 2)))
  aim(shoulder, elbow, bend.addScaledVector(line, along))
  aim(elbow, wrist, a.addScaledVector(line, length).sub(pos(elbow)))
}
function hold(b, target, axis, guide) {
  const wrist = b.r_wrist,
    index = pos(b.r_index1),
    little = pos(b.r_pinky1)
  const offset = index.clone().lerp(little, 0.5).sub(pos(wrist))
  const scale = offset.length() / 0.077
  const long = offset.clone().normalize()
  const palm = basis(index.sub(little).normalize().addScaledVector(long, 0.34).normalize(), long)
  const desired = basis(axis, guide)
  const delta = desired.clone().multiply(palm.invert())
  const inward = V(0, 0, 1).applyQuaternion(desired),
    away = V(0, 1, 0).applyQuaternion(desired)
  offset
    .applyQuaternion(delta)
    .addScaledVector(inward, 0.024 * scale)
    .addScaledVector(away, -0.009 * scale)
  const rotation = delta.multiply(rot(wrist))
  reach(b.r_uparm, b.r_lowarm, wrist, target.sub(offset), V(-0.87, -1, -0.35))
  setRotation(wrist, rotation)
  for (const finger of ['index', 'middle', 'ring', 'pinky']) {
    const joints = [1, 2, 3].map((n) => b['r_' + finger + n])
    aim(joints[0], joints[1], inward.clone().addScaledVector(away, 0.32))
    aim(joints[1], joints[2], away.clone().negate().addScaledVector(inward, 0.63))
    aim(joints[2], b['r_' + finger + '_null'], away.clone().negate().addScaledVector(inward, -0.58))
  }
}
// Keys are [phase, left cm, up cm, forward cm, blade x,y,z, torso yaw degrees].
// Interpolate through contact without easing to a stop there.
function curve(guard, keys) {
  const rows = [[0, ...guard], ...keys, [1, ...guard]]
  for (const [i, row] of rows.entries()) {
    if (
      row.length !== 8 ||
      !row.every(Number.isFinite) ||
      (i && row[0] <= rows[i - 1][0]) ||
      Math.hypot(...row.slice(4, 7)) < 0.1 ||
      Math.abs(row[7]) > 80
    )
      throw Error('Use rising phases between 0 and 1, a blade direction and a torso turn within 80 degrees.')
  }
  const times = rows.map((r) => r[0])
  const values = rows.flatMap((r) => r.slice(1))
  const spline = new T.CubicInterpolant(times, values, 7)
  return (phase) => spline.evaluate(phase)
}

export function bakeSword(bytes, config = swordDefaults) {
  const { json: doc, bin } = chunks(bytes)
  const bones = doc.nodes.map((n) => {
    const bone = new T.Bone()
    bone.name = n.name
    if (n.translation) bone.position.fromArray(n.translation)
    if (n.rotation) bone.quaternion.fromArray(n.rotation)
    if (n.scale) bone.scale.fromArray(n.scale)
    return bone
  })
  doc.nodes.forEach((n, i) => n.children?.forEach((c) => bones[i].add(bones[c])))
  const b = Object.fromEntries(bones.map((o) => [o.name, o]))
  const scale = pos(b.c_head).y / 1.543
  const rest = bones.map((o) => o.quaternion.clone())
  const data = new Uint8Array(bin)
  const attr = (i) => {
    const a = doc.accessors[i],
      v = doc.bufferViews[a.bufferView]
    if (v.byteStride || a.componentType !== 5126) throw Error('Expected kit float tracks.')
    return new Float32Array(
      data.buffer,
      data.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0),
      a.count * { VEC3: 3, VEC4: 4, SCALAR: 1 }[a.type],
    )
  }
  const weapons = {}
  for (const clip of doc.animations) {
    const name = clip.name
    const cut = Object.hasOwn(swordDefaults.cuts, name)
    if (!cut && !['Idle', 'Walk', 'Run', 'StrafeLeft', 'StrafeRight', 'Jump', 'Leap'].includes(name)) continue
    if (cut && (!Array.isArray(config.cuts?.[name]) || config.cuts[name].length !== 3))
      throw Error('Missing sword keys for ' + name)
    const sample = curve(config.guard, cut ? config.cuts[name] : [])
    // Compute the sign of the edge just once per stroke. Choosing it anew on
    // each sample flips the wrist 180 degrees when the tangent crosses zero.
    const edgeFrame = (direction) => {
      const guide = V(0, -1, 0).projectOnPlane(direction)
      if (guide.lengthSq() < 0.0001) throw Error('Tilt a vertical blade slightly to define the edge.')
      return guide.normalize()
    }
    let roll = 0
    const contact = cut ? config.cuts[name][1][0] : 0
    if (cut && name !== 'Pulse') {
      const axis = V(...sample(contact).slice(3, 6)).normalize()
      const before = Array.from(sample(Math.max(0, contact - 0.015)))
      const after = sample(Math.min(1, contact + 0.015))
      const tangent = V(...before.slice(0, 3).map((v, j) => after[j] - v))
        .projectOnPlane(axis)
        .normalize()
      const reference = edgeFrame(axis)
      if (tangent.dot(reference) < 0) tangent.negate()
      roll = Math.atan2(V().crossVectors(reference, tangent).dot(axis), reference.dot(tangent))
    }
    const tracks = clip.channels.flatMap(({ target, sampler }) => {
      const node = target.node,
        bone = bones[node]
      if (target.path !== 'rotation' || bone.name.startsWith('cloth_')) return []
      const { input, output } = clip.samplers[sampler]
      return [{ node, bone, times: attr(input), values: attr(output) }]
    })
    const times = tracks.find((x) => x.bone === b.r_wrist).times
    if (
      tracks.some(
        (track) => track.times.length !== times.length || !track.times.every((t, i) => t === times[i]),
      )
    )
      throw Error('Expected aligned kit samples for ' + name)
    for (let i = 0; i < times.length; i++) {
      bones.forEach((bone, j) => bone.quaternion.copy(rest[j]))
      if (!cut) for (const tr of tracks) tr.bone.quaternion.fromArray(tr.values, i * 4)
      const phase = times[i] / times.at(-1)
      const [x, y, z, dx, dy, dz, turn] = sample(phase)
      if (cut) {
        const yaw = (turn * Math.PI) / 180
        const drive = Math.sin(Math.PI * phase) ** 2
        for (const [spine, portion] of [
          [b.c_spine0, 0.33],
          [b.c_spine1, 0.36],
          [b.c_spine2, 0.31],
        ]) {
          const q = Q().setFromEuler(new T.Euler(0.17 * drive * portion, yaw * portion, 0.035 * portion))
          setRotation(spine, q.multiply(rot(spine)))
        }
        for (const bone of [b.c_neck, b.c_head])
          setRotation(
            bone,
            Q()
              .setFromAxisAngle(V(0, 1, 0), -0.42 * yaw)
              .multiply(rot(bone)),
          )
        const free = pos(b.c_spine2).addScaledVector(
          V(0.29 + 0.08 * drive, 0.02 + 0.1 * drive, 0.19 - 0.37 * yaw),
          scale,
        )
        reach(b.l_uparm, b.l_lowarm, b.l_wrist, free, V(0.78, -1, -0.46))
      }
      const axis = V(dx, dy, dz).normalize()
      const swing = cut || name === 'Idle' ? 0 : Math.sin(2 * Math.PI * phase)
      const target = pos(b.c_spine2).addScaledVector(V(x, y + 2 * swing, z + 6 * swing), 0.01 * scale)
      // Follow the projected stroke at contact. Blend back to a relaxed palm for the guard.
      const weight =
        T.MathUtils.smoothstep(phase, contact - 0.24, contact - 0.02) *
        (1 - T.MathUtils.smoothstep(phase, contact + 0.05, contact + 0.3))
      const guide = edgeFrame(axis).applyAxisAngle(axis, roll * weight)
      hold(b, target, axis, guide)
      for (const { bone, values } of tracks) {
        if (!cut && !/^r_(uparm|lowarm|wrist|index|middle|ring|pinky)/.test(bone.name)) continue
        const q = bone.quaternion
        if (i && q.dot(Q().fromArray(values, i * 4 - 4)) < 0) q.set(-q.x, -q.y, -q.z, -q.w)
        q.toArray(values, i * 4)
      }
    }
    if (cut) {
      weapons[name] = { type: 'sword', contact: contact * times.at(-1) }
    }
  }
  doc.scenes[0].extras.sword = { grip: 'right', weapons }
  return { glb: writeGlb(doc, data), weapons }
}
