// Cut a fitted second surface in the template's canonical centimetres. Splitting
// edges interpolates the rest positions and skin influences together, including
// at the armpits where simply attaching the garment to the chest would tear.
export function sportswear(frame, body) {
  const { p, normal, joint, weight, spec, triangles } = frame
  const {
    outer,
    trim,
    under,
    fit,
    preset,
    neckDrop,
    strapWidth,
    shortsLength,
    stripe: design,
  } = spec.wardrobe
  const boxing = preset === 'boxing'
  const ease = fit === 'relaxed' ? 0.006 : fit === 'regular' ? 0.003 : 0
  const palette = {
    Outer: [outer, boxing ? 0.58 : 0.74, 0, 'twill'],
    Facing: [under, 0.69, 0, 'rib'],
    Tape: [trim, 0.51, 0.06, 'rib'],
    Sole: ['#171619', 0.88],
  }
  const { min, max, abs, sin, exp, hypot } = Math
  const positions = [],
    normals = [],
    uv = [],
    regions = [],
    ao = [],
    weights = [],
    exposed = []
  const parts = new Map(Object.keys(palette).map((name) => [name, []]))
  const uvMap = frame.attr(frame.primitive.attributes.TEXCOORD_0)
  const source = new Map()
  function vertex(i) {
    if (source.has(i)) return source.get(i)
    const k = i * 3
    const x = abs(body.anchor[k]) * 100,
      y = body.anchor[k + 1] * 100,
      z = body.anchor[k + 2] * 100
    const arm = max(body.regions.arms[i], body.regions.hands[i])
    // Scoop at the front, shorter at the nape. A high neck and wider straps
    // distinguish the training shell from the narrower competition singlet.
    const radius = boxing ? 9.4 : 8.5
    const front = min(1, max(0, (z + 3) / 6))
    const neck = (hypot(x / radius, (y - 149.8) / (6 + front * (neckDrop - 6))) - 1) * 9
    const shoulder = radius + strapWidth - x + max(0, 137 - y) * 0.54
    const edge = min(neck, max(shoulder, 126 - y), (0.54 - arm) * 15, 150.2 - y)
    const waist = 104 - y
    const stripe = y - (boxing ? 120 : 128) - x * (boxing ? 0.4 : 0.32)
    const panel = min(x - (boxing ? 12 : 14) - 0.1 * (y - 125), (x - 10) * 0.57 - z)
    const w = new Map()
    for (let j = 4 * i; j < 4 * i + 4; j++) if (weight[j]) w.set(joint[j], (w.get(joint[j]) || 0) + weight[j])
    const val = {
      key: String(i),
      a: [
        ...p.subarray(k, k + 3),
        ...normal.subarray(k, k + 3),
        uvMap[i * 2],
        uvMap[i * 2 + 1],
        x,
        y,
        z,
        edge,
        waist,
        stripe,
        panel,
      ],
      w,
    }
    source.set(i, val)
    return val
  }
  function split(poly, field, level) {
    const below = [],
      above = []
    for (let i = 0; i < poly.length; i++) {
      const u = poly[i],
        v = poly[(i + 1) % poly.length]
      const a = u.a[field] - level,
        b = v.a[field] - level
      if (a < 0 || (a === 0 && poly.some((pt) => pt.a[field] < level))) below.push(u)
      if (a >= 0) above.push(u)
      if (a * b >= 0) continue
      const t = a / (a - b),
        w = new Map()
      for (const [id, n] of u.w) w.set(id, n * (1 - t))
      for (const [id, n] of v.w) w.set(id, (w.get(id) || 0) + n * t)
      const pt = {
        key: [u.key, v.key].sort().join(':') + '@' + field + '=' + level,
        w,
        a: u.a.map((s, j) => s + (v.a[j] - s) * t),
      }
      below.push(pt)
      above.push(pt)
    }
    return [below, above]
  }
  const indices = new Map()
  function emit(poly, slot) {
    if (poly.length < 3) return
    const ids = poly.map(({ key, a, w }) => {
      if (indices.has(key)) return indices.get(key)
      const [px, py, pz, nx, ny, nz, u, v, x, y, z, edge, waist] = a
      const n = hypot(nx, ny, nz) || 1
      const trunk = y < 96 && y > 103 - shortsLength
      const seam = exp(-(((edge - 0.52) / 0.54) ** 2))
      const fold = sin(1.54 * y + 0.51 * x + 0.3 * z + sin(x * 0.61))
      const gather = exp(-(((y - 109) / 9) ** 2))
      const depth =
        (0.0048 + ease) * (1 - 0.65 * min(1, max(0, (y - 143) / 4))) +
        0.001 * seam +
        0.0021 * gather * fold +
        (trunk ? 0.009 + 0.0035 * sin(x * 1.37 + z * 0.59 + y * 0.16) : waist > 0 && waist < 8 ? 0.005 : 0)
      positions.push(px + (nx / n) * depth, max(0, py + (ny / n) * depth), pz + (nz / n) * depth)
      normals.push(nx / n, ny / n, nz / n)
      uv.push(u * 2.3, v * 2.3)
      weights.push(w)
      ao.push(0.045 * (1 - fold) * gather + 0.13 * exp(-(((edge - 1.18) / 0.29) ** 2)))
      const id = regions.push(slot) - 1
      indices.set(key, id)
      return id
    })
    for (let i = 2; i < ids.length; i++) parts.get(slot).push(ids[0], ids[i - 1], ids[i])
  }
  function bands(poly, field, levels, slots) {
    for (const [i, level] of levels.entries()) {
      const [low, high] = split(poly, field, level)
      emit(low, slots[i])
      poly = high
      if (poly.length < 3) return
    }
    emit(poly, slots.at(-1))
  }
  for (let t = 0; t < triangles.length; t += 3) {
    const ids = triangles.subarray(t, t + 3)
    if (
      ids.every(
        (i) => body.anchor[3 * i + 1] > 1.5 || body.regions.arms[i] > 0.65 || body.regions.hands[i] > 0.65,
      )
    ) {
      exposed.push(...ids)
      continue
    }
    const tri = Array.from(ids, vertex)
    if (tri.some((v) => v.a[11] < 1.8)) exposed.push(...ids)
    const [, cloth] = split(tri, 11, 0)
    if (cloth.length < 3) continue
    const [top, lower] = split(cloth, 12, 0)
    bands(
      lower,
      12,
      [0.7, 7.4, 8.3, shortsLength, shortsLength + 1, 85, 101],
      ['Tape', 'Facing', 'Tape', 'Outer', 'Tape', 'Facing', 'Outer', 'Sole'],
    )
    const [binding, bodyPanel] = split(top, 11, boxing ? 1.45 : 1.08)
    bands(binding, 11, [0.25, boxing ? 1.16 : 0.81], ['Facing', 'Tape', 'Facing'])
    const [front, side] = split(bodyPanel, 14, 0)
    emit(side, 'Facing')
    if (design === 'plain') emit(front, 'Outer')
    else if (design === 'chevron')
      bands(front, 13, [-1.1, -0.72, 0.2, 1.9], ['Outer', 'Tape', 'Facing', 'Tape', 'Outer'])
    else bands(front, 13, [-1, -0.65, -0.24, 0.17], ['Facing', 'Tape', 'Outer', 'Tape', 'Outer'])
  }
  const groups = [],
    ix = []
  for (const [name, part] of parts) {
    if (!part.length) continue
    groups.push({ name, start: ix.length, count: part.length })
    for (const i of part) ix.push(i)
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(ix),
    uv: Float32Array.from(uv),
    regions,
    groups,
    ao,
    weights,
    palette,
    exposed,
  }
}
