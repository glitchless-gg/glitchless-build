import { bell, clamp, robust, smooth } from './math.mjs'

// Keep absolute placement separate from the shape relative to the tip.
// A side view needs support above and below the tip to influence either.
export function noseProfile(profiles) {
  const usable = profiles.filter((p) => {
    const rows = p.outline.nose
    return (
      Number.isFinite(p.outline.tipHeight) &&
      Number.isFinite(p.outline.depths?.tip) &&
      rows &&
      rows.some((r) => r.dy <= -30) &&
      rows.some((r) => r.dy >= 6) &&
      rows.some((r) => r.dy === 0)
    )
  })
  if (!usable.length) return
  const byHeight = new Map()
  for (const { outline } of usable) {
    for (const { dy, depth } of outline.nose) {
      if (!byHeight.has(dy)) byHeight.set(dy, [])
      byHeight.get(dy).push({ weight: outline.weight, depth })
    }
  }
  const rows = Array.from(byHeight, ([dy, obs]) => ({ dy, depth: robust(obs, (p) => p.depth, 2.5) })).sort(
    (a, b) => a.dy - b.dy,
  )
  const outlines = usable.map((p) => p.outline)
  return {
    rows,
    photos: usable.map((p) => p.id).sort((a, b) => a - b),
    height: robust(outlines, (p) => p.tipHeight, 3),
    depth: robust(outlines, (p) => p.depths.tip, 3),
  }
}

// Sample the actual fitted nose along the center line in units of
// 1/64 eye spacing. Interpolate across sparse rings of the template.
export function refineNose(body, p, scale, nose) {
  if (!nose) return
  const points = []
  for (let k = 0; k < p.length; k += 3) {
    const x = Math.abs(body.anchor[k]) * 1000,
      y = body.anchor[k + 1] * 1000,
      z = body.anchor[k + 2] * 1000
    if (x > 30 || y < 1559 || y > 1644 || z < 103) continue
    points.push({ k, x, y, z, h: -p[k + 1] / scale, d: p[k + 2] / scale })
  }
  const line = points
    .filter((a) => a.x < 2 && a.z > 128 && a.y >= 1570 && a.y <= 1638)
    .sort((a, b) => a.h - b.h)
  if (line.length < 3) return
  const peak = line.reduce((a, b) => (a.d > b.d ? a : b))
  // Move a broad region first. Measuring the bridge afterwards keeps
  // the change in tip height from undoing the slope fit.
  const eye = (axis) =>
    ['left', 'right'].reduce((sum, side) => {
      const { eyeUpper, eyeLower } = body.landmarks[side]
      return sum + (p[eyeUpper * 3 + axis] + p[eyeLower * 3 + axis]) / (scale * 4)
    }, 0)
  const rise = clamp(0.86 * (peak.h + eye(1) - nose.height), -3.6, 5.2)
  const reach = clamp(0.22 * (nose.depth - (peak.d - eye(2))), -1.4, 1.4)
  const origin = peak.h
  for (const a of points) {
    const { k, x, y, z, h } = a
    const v = h - origin
    const mask = smooth(30, 10, x) * smooth(103, 130, z) * smooth(1559, 1578, y) * smooth(1644, 1623, y)
    const shift = mask * smooth(-60, -24, v) * smooth(28, 12, v)
    p[k + 2] += scale * reach * shift
    p[k + 1] += scale * rise * shift
    a.h -= rise * shift
    a.d += reach * shift
  }
  line.sort((a, b) => a.h - b.h)
  const changes = []
  for (const { dy, depth } of nose.rows) {
    const h = peak.h + dy
    const j = line.findIndex((a) => a.h > h)
    if (j < 1) continue
    const a = line[j - 1],
      b = line[j]
    const at = a.d + ((b.d - a.d) * (h - a.h)) / (b.h - a.h)
    const change = clamp(depth - (at - peak.d), -4.9, 5.3)
    changes.push({ dy, change })
  }
  const base = changes.find((q) => q.dy === 8)
  const angle = clamp(-(base?.change ?? 0) * 0.36, -1, 1.65)
  for (const { k, x, y, z, h } of points) {
    const v = h - peak.h
    let sum = 0,
      total = 0.2
    for (const { dy, change } of changes) {
      const w = bell((v - dy) / (dy > 0 ? 3.04 : 6.3))
      sum += w * change
      total += w
    }
    const guard = smooth(111, 136, z) * smooth(22, 14, x) * smooth(1570, 1579, y) * smooth(1638, 1624, y)
    const mid = guard * bell(x / 10)
    const tip = bell(v / 6.7)
    const wing = bell((x - 13) / 6) * bell((v - 3) / 7)
    p[k + 2] += scale * mid * ((0.9 * sum) / total + 0.69 * angle * tip)
    p[k + 1] -= scale * angle * (0.94 * mid * tip - 0.6 * guard * wing)
    p[k] -= scale * mid * Math.sign(body.anchor[k]) * smooth(0, 6, x) * angle * bell((v + 2) / 12)
  }
}
