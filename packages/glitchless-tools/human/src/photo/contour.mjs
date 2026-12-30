import { robust, clamp, smooth, bell } from './math.mjs'

// Use paired spans in the eye frame. Side outlines help with depth but
// cannot tell us the width of the hidden half of the face.
export function fitContour(views) {
  const samples = []
  for (const v of views) {
    if (Math.abs(v.yaw) > 0.67 || v.unit < 64 || v.gap > 0.16) continue
    const half = (a, b) => 32 * v.span(a, b)
    const arch = (half(234, 454) + half(93, 323)) / 2
    const angle = half(172, 397)
    const chin = half(150, 379)
    const weight = (Math.min(1, v.unit / 160) * v.cos ** 6) / (1 + 10 * v.gap)
    if (
      !(
        arch > 54 &&
        arch < 93 &&
        angle > 0.61 * arch &&
        angle < 0.98 * arch &&
        chin > 0.47 * angle &&
        chin < 0.9 * angle
      )
    )
      continue
    samples.push({ id: v.id, weight, arch, angle, chin, yaw: v.yaw })
  }
  if (!samples.some((s) => Math.abs(s.yaw) < 0.48)) return
  const mean = (name, radius) => robust(samples, (s) => s[name], radius)
  const arch = mean('arch', 2.8)
  const angle = mean('angle', 2.6)
  const chin = mean('chin', 2.2)
  const confidence = clamp(Math.max(...samples.map((s) => s.weight)) * 1.4, 0.33, 1)
  return { arch, angle, chin, confidence, photos: samples.map((s) => s.id).sort((a, b) => a - b) }
}

// Measure the already fitted mesh, including body and face controls. Compare
// the silhouette in a portrait projection with the photo spans. The anchor
// bands exclude ears, neck and the underside of the jaw.
export function refineContour(body, position, scale, target) {
  if (!target) return
  const { anchor, landmarks } = body
  const mid = (position[3 * landmarks.left.eyeUpper] + position[3 * landmarks.right.eyeUpper]) / 2
  const front = position[3 * landmarks.left.eyeUpper + 2]
  let arch = 0,
    angle = 0,
    chin = 0
  for (let i = 0; i < position.length; i += 3) {
    const y = anchor[i + 1] * 1000
    if (y < 1516 || y > 1606) continue
    const z = anchor[i + 2] * 1000
    if (z < 49) continue
    const width = Math.abs(position[i] - mid) / scale / (1 + (front - position[i + 2]) / (1000 * scale))
    if (y > 1594 && z > 55) arch = Math.max(arch, width)
    if (y > 1535 && y < 1545) angle = Math.max(angle, width)
    if (y > 1516 && y < 1525 && z > 103) chin = Math.max(chin, width)
  }
  if (!arch || !angle || !chin) return
  // Landmark pairs sit just inside the actual outline. Compensate for
  // this on the template and limit the influence of inconsistent views.
  const gain = target.confidence
  const taper = smooth(.15, 3.2, target.taperEvidence ?? 0)
  const cheek = gain * clamp(target.arch * (1.043 - .031 * taper) - arch, -5, 6.4)
  const jaw = gain * clamp(target.angle * (1.041 - .067 * taper) - angle, -4.6, 5)
  const tip = gain * clamp(target.chin * 1.016 - chin, -2.4, 2.4)
  const relief = gain * clamp((target.arch - target.angle - 9) * 0.34, 0.25, 2.15)
  // Preserve soft contours on a wider jaw. Increase definition when
  // the jaw is visibly narrower than the upper cheek.
  const definition = gain * clamp((target.arch - target.angle - 6) / 7, 0.18, 1)
  for (let i = 0; i < position.length; i += 3) {
    const x = anchor[i] * 1000,
      y = anchor[i + 1] * 1000,
      z = anchor[i + 2] * 1000
    if (y < 1478 || y > 1664 || z < 15) continue
    const r = Math.abs(x)
    const side = smooth(29, 65, r) * smooth(15, 51, z)
    const high = bell((y - 1601) / 46) * smooth(1664, 1630, y)
    const rim = y - 1539 + 0.27 * (z - 66)
    const low = bell(rim / 24) * smooth(1497, 1516, y)
    const cheekbone = bell((r - 47) / 20) * bell((y - 1596 - 0.29 * (r - 47)) / 17)
    const hollow = bell((r - 53) / 15) * bell((y - 1571 - 0.44 * (r - 53)) / 16)
    const lower = smooth(0, 13, r) * bell((r - 36) / 16) * bell((y - 1519) / 13) * smooth(69, 106, z)
    const under = bell((r - 21) / 18) * bell((y - 1511) / 10) * smooth(85, 115, z)
    // Let the lower edge turn toward the chin. The surface under the
    // jaw curves up into the neck behind it, with no hard crease.
    const edge =
      smooth(0, 16, r) *
      bell((r - 45 + 0.35 * (z - 90)) / 12) *
      bell((y - 1519 + 0.25 * (z - 90)) / 12) *
      smooth(26, 63, z)
    const throat = smooth(1478, 1499, y) * bell((y - 1501) / 14) * bell((z - 89) / 23) * bell(r / 32)
    const point = bell((y - 1521) / 15) * bell(r / 28) * smooth(103, 132, z)
    const depth = smooth(59, 103, z)
    const socket = smooth(1607, 1617, y) * smooth(60, 48, r)
    const lips = smooth(39, 29, r) * smooth(19, 11, Math.abs(y - 1557))
    const guard =
      (1 - socket) * (1 - lips) * smooth(1478, 1497, y) * smooth(1664, 1647, y) * smooth(15, 27, z)
    // Blend the mandibular angle into the neck. Include the back of
    // the jaw that falls outside the frontal silhouette measurement.
    const rounding = taper * smooth(32,56,r) * bell((y - 1544) / 42) *
      smooth(15,44,z) * smooth(124,92,z)
    position[i] +=
      scale *
      guard *
      Math.sign(x) *
      (-2.8 * rounding + side * (cheek * high + jaw * low - 0.42 * relief * hollow) + tip * lower + 1.14 * definition * edge)
    position[i + 1] -=
      scale * guard * (definition * (2.1 * low * side + 1.8 * under + 2.36 * edge - 4.3 * throat) +
        2.6 * taper * bell((y-1516)/22) * smooth(77,110,z) * bell(r/36))
    position[i + 2] +=
      scale *
      guard *
      (relief * depth * (0.81 * cheekbone - 0.46 * hollow) +
        definition * (under + 2.94 * point - 4.8 * throat))
  }
  return { cheek, jaw, chin: tip }
}
