import { fitAxis } from './upstream/envelope.js'
import { clamp, smooth, bell } from './math.mjs'

const round = (x) => Math.round(x * 10) / 10
const median = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]
const fair = (list, coord, width) => {
  let sum = 0,
    w = 0
  for (const [x, value] of list) {
    const k = bell((x - coord) / width)
    sum += k * value
    w += k
  }
  return w > 0.07 ? sum / w : null
}

// Structure tensor on small interior patches. Low directional coherence
// supports a curlier groom. Ignore the silhouette and low-detail patches.
function curlEstimate(evidence) {
  const scores = []
  for (const { view, columns } of evidence) {
    if (view.unit < 115) continue
    const light = (x, y) => {
      const [r, g, b] = view.sample(x / 64, -y / 64)
      return 0.28 * r + 0.57 * g + 0.15 * b
    }
    for (const [x, base, top] of columns) {
      if (top == null || top - base < 15 || Math.abs(x) > 41) continue
      let xx = 0,
        xy = 0,
        yy = 0
      const h = (top + base) / 2
      for (let i = x - 3; i < x + 3; i += 0.5)
        for (let j = h - 3; j < h + 3; j += 0.5) {
          const a = light(i + 0.35, j) - light(i - 0.35, j),
            b = light(i, j + 0.35) - light(i, j - 0.35)
          xx += a * a
          xy += a * b
          yy += b * b
        }
      if (xx + yy > 144 * 3 ** 2) scores.push(Math.hypot(xx - yy, 2 * xy) / (xx + yy))
    }
  }
  return scores.length < 7 ? 0.25 : round(smooth(0.51, 0.19, median(scores)))
}

// 1/64 of the eye spacing is the same nominal mm scale as the face solve.
// Use both registered hairlines. Only an uncropped, near-frontal mask can
// supply width. Do not mistake the far temple in a turned shot for a fade.
export function measureGroom(masks, views, layered, sides = []) {
  const good = masks
    .flatMap((mask, i) => {
      const view = views[i]
      if (!mask?.columns?.length || view.unit < 64 || Math.abs(view.yaw) > 0.55) return []
      const line = mask.columns.filter(([x, y]) => Math.abs(x) < 27 && y >= 48 && y < 102)
      if (line.length < 8) return []
      return [{ ...mask, view, height: median(line.map((p) => p[1])) }]
    })
    .sort((a, b) => Math.abs(a.view.yaw) - Math.abs(b.view.yaw) || a.view.digest.localeCompare(b.view.digest))
  const hasCrown = (g) => g.columns.filter(([x, , h]) => Math.abs(x) < 21 && h != null).length >= 6
  const best = good.find((g) => Math.abs(g.view.yaw) <= 0.28 && (layered || hasCrown(g)))
  if (!best || Math.abs(best.view.yaw) > 0.28) return
  const rows = best.rows.filter(
    ([h, l, r]) => h < 105 && h > (layered ? -108 : 26) && l < -25 && r > 25 && Math.abs(l + r) < 37,
  )
  if (rows.length < 5) return
  // The near eye lies 93 mm ahead of the head center in the layer rig.
  // Use observed profile widths only, ignoring clipped rear contours.
  const profile = sides
    .map((s) => ({
      ...s,
      rows: (s.rows ?? [])
        .map(([h, l, r]) => [h, l + 93, r + 93])
        .filter(([h, l, r]) => h < 100 && h > (layered ? -100 : 24) && l < -18 && r > 18),
    }))
    .filter((s) => s.rows.length >= 5)
    .sort((a, b) => b.rows.length - a.rows.length || a.digest.localeCompare(b.digest))[0]
  if (layered) return { rows, front: best.view.id, profile }
  const tops = best.columns.filter(([x, , h]) => Math.abs(x) < 21 && h != null).map((c) => c[2])
  if (!profile && !good.some((g) => g !== best && Math.abs(g.height - best.height) <= 14)) return
  const crown = median(tops),
    line = median(good.map((s) => s.height))
  if (crown < 97 || crown > 151 || crown - line < 12 || line < 49 || line > 97) return
  const stations = []
  for (let x = -65; x <= 65; x += 5) {
    const samples = good.flatMap((g) => {
      const h = fair(g.columns, x * g.view.cos + g.view.sin * (6 - 0.37 * Math.abs(x)), 8)
      return h == null ? [] : [clamp(h - g.height, -37, 9)]
    })
    const shift = samples.length ? samples.reduce((a, b) => a + b, 0) / samples.length : 0
    stations.push(round(line + shift))
  }
  const cut = crown >= 108 && crown - line >= 21 ? 'crop' : 'buzz'
  return {
    front: best.view.id,
    profile,
    photos: good.map((g) => g.view.id).sort((a, b) => a - b),
    rows,
    cut,
    curl: curlEstimate(good),
    line: round(line),
    crown: round(crown),
    stations,
  }
}

// Project the outer scalp on both sides. Fit the thickness of the groom,
// never the skull, then blend the edit across adjacent rows to hide seams.
export function fitCap(body, model, groom, report) {
  const p = model.positions,
    eyes = body.landmarks
  const scale = (p[3 * eyes.left.eyeUpper] - p[3 * eyes.right.eyeUpper]) / 64
  const level = (p[3 * eyes.left.eyeUpper + 1] + p[3 * eyes.left.eyeLower + 1]) * 0.5
  const eyeZ = p[3 * eyes.left.eyeUpper + 2]
  const bands = new Map()
  let top = 0
  for (let k = 0; k < p.length; k += 3) {
    const h = (p[k + 1] - level) / scale
    if (h < 17) continue
    const row = 5 * Math.round(h / 5)
    const pair = bands.get(row) ?? [0, 0, 0, 0]
    top = Math.max(top, h)
    pair[0] = Math.min(pair[0], p[k] / scale)
    pair[1] = Math.max(pair[1], p[k] / scale)
    const depth = (p[k + 2] - eyeZ) / scale + 93
    pair[2] = Math.min(pair[2], depth)
    pair[3] = Math.max(pair[3], depth)
    bands.set(row, pair)
  }
  const levels = [...bands.keys()].sort((a, b) => b - a)
  function shape(reference, axis, key) {
    const paths = [-1, 1].map((s, i) => ({
      name: String(i),
      width: 3,
      depth: 3,
      points: levels.map((h) => [bands.get(h)[i] + s * 2, h, bands.get(h)[i + 2] + s * 2]),
    }))
    const rows = reference.filter(([h]) => h <= top - 6)
    const { before, after } = fitAxis(paths, rows, axis, new Set())
    report[key] = { rows: rows.length, before: before.meanMm, after: after.meanMm }
    return paths.map(({ points }, i) =>
      points.map((p) => [p[1], clamp(Math.abs(p[axis]) - Math.abs(bands.get(p[1])[i + axis]), 0.2, 6)]),
    )
  }
  const sides = shape(groom.rows, 0, 'envelope')
  const depth = groom.profile && shape(groom.profile.rows, 2, 'profileEnvelope')
  const rise = clamp(groom.crown - top, 2, 22)
  return { sides, depth, rise, stations: groom.stations, curl: (groom.curl ?? 0) }
}

export function capEdge(groom, x, y, z, fallback) {
  const u = clamp(x * 2 + 13, 0, 25.999),
    i = Math.floor(u)
  const line = groom.stations[i] + (groom.stations[i + 1] - groom.stations[i]) * (u - i)
  const t = smooth(4.6, 9.4, z) * smooth(7.2, 5.2, Math.abs(x))
  // The mask recedes a few pixels from a real hairline. Soften, then merge
  // into the existing sideburn and behind-ear masks.
  const target = y - 162.3 - clamp(line - 5 - 3*(groom.curl ?? 0), 40, 83) * 0.1 + 0.057 * Math.sin(3 * x)
  // Blend the sideburn into a soft taper above the ear. Preserve the
  // original behind-ear mask and avoid a triangular patch at the hinge.
  const side = smooth(5.6, 6.85, Math.abs(x)) * smooth(1.9, 5.2, z) * smooth(10.2, 7.6, z)
  const temple = y - 164.1 - 1.35*(groom.curl ?? 0) - 1.15 * smooth(6.3, 9.1, z)
  const edge = fallback + (target - fallback) * t
  const blend = edge + (temple - edge) * side
  // The front and temple masks intersect at the hinge. Blend their
  // heights over the transition so short textured crops taper into skin.
  const turn = smooth(4.4,6.6,Math.abs(x))*smooth(2.5,6,z)*smooth(11.5,8,z)
  return blend + turn*(groom.curl ?? 0)*(y-167.85-blend)
}

export function capLift(groom, x, y, z) {
  const h = (y - 162.3) * 10
  let side = fair(groom.sides[Number(x > 0)], h, 16) ?? 1
  if (groom.depth) {
    const end = fair(groom.depth[Number(z > 3.4)], h, 16) ?? 1
    side += (end - side) * smooth(6.5, 2, Math.abs(x))
  }
  const crown = smooth(47, 98, h)
  return 0.001 * (side * (1 - crown) + crown * (groom.rise * .61 + 2.7*(groom.curl ?? 0)))
}

// Locks are in scalp-relative mm, [lateral, up, forward]. Run the upstream
// signed-envelope solver on the actual guide paths before tessellation.
export function fitLocks(locks, groom, report) {
  const { before, after } = fitAxis(locks, groom.rows, 0, new Set())
  report.envelope = { rows: groom.rows.length, before: before.meanMm, after: after.meanMm }
  if (groom.profile) {
    const rows = groom.profile.rows
    const result = fitAxis(locks, rows, 2, new Set())
    report.profileEnvelope = { rows: rows.length, before: result.before.meanMm, after: result.after.meanMm }
  }
}
