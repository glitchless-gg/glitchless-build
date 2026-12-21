// Work in the same 64-unit eye spacing as the bind-pose sculpt. Use image
// coordinates for depth. The detector's relative z only initializes pose.
const clip = (v, a, b) => Math.max(a, Math.min(b, v))
const order = (a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0)
const round = (v) => Math.round(v * 100) / 100

// Keep two clear color sources. A profile can constrain depth without
// contributing pixels from an occluded eye, an open mouth or a background.
export function selectViews(views) {
  const sorted = [...views].sort(order)
  const frontals = sorted.filter((v) => Math.abs(v.yaw) <= 0.57)
  if (!frontals.length) throw Error('Include one straight-on photo with both eyes visible.')
  if (views.length === 1) return [views[0], views[0]]
  const choose = (list, score) => list.reduce((a, b) => (score(a) >= score(b) ? a : b))
  const quality = (v) => v.quality / (1 + 8 * v.gap)
  const front = choose(frontals, (v) => quality(v) / (1 + 1.6 * Math.abs(v.yaw)))
  const second = choose(
    sorted.filter((v) => v !== front),
    (v) => quality(v) * (0.73 + Math.min(0.57, Math.abs(v.yaw - front.yaw))),
  )
  return [front, second]
}

function camera(view) {
  const { sin, cos, pts, unit, gap } = view
  // Correct for pitch from forehead to chin. Without this, a downward
  // gaze on a side view produces a receding jaw in the neutral pose.
  const z = (i) => 64 * (sin * pts[i][0] - cos * pts[i][2])
  const pitch = clip((z(152) - z(10) + 30) / Math.max(110, 64 * (pts[152][1] - pts[10][1])), -0.32, 0.32)
  const quality = clip(unit / 155, 0.27, 1)
  const span = 64 * (pts[152][1] - pts[10][1])
  return { sin, cos, pitch, pts, quality, gap, scale: clip(182 / span, 0.91, 1.07) }
}

// The average horizontal projection of a symmetric pair is sin(yaw)*depth.
// Solve for a shared depth and a small horizontal offset between the midline
// and the eye centers. Bound outlier influence and regularize toward the
// two-view fit when poses cluster near frontal.
function depth(cameras, profiles, name, ids, rest, limit, soft) {
  const obs = []
  for (const { sin, cos, pts, quality, pitch, gap, scale } of cameras) {
    const mean = (k) => (ids.reduce((sum, i) => sum + pts[i][k], 0) * 64) / ids.length
    const x = mean(0) * scale - pitch * sin * mean(1)
    obs.push({ a: sin, b: cos, x: x - sin * rest, weight: quality / (1 + (soft ? 12 * gap : 0)) })
  }
  for (const { outline } of profiles) {
    const d = outline.depths[name]
    if (d == null) continue
    obs.push({ a: 1, b: 0, x: d - rest, weight: outline.weight * (soft ? 0.57 : 1.14) })
  }
  let change = 0,
    offset = 0
  for (let pass = 0; pass < 4; pass++) {
    let aa = 0.168,
      bb = 1.1,
      ab = 0,
      ax = 0,
      bx = 0
    for (const { a, b, x, weight } of obs) {
      const w = weight / Math.max(1, Math.abs(x - a * change - b * offset) / 3.8)
      aa += w * a * a
      bb += w * b * b
      ab += w * a * b
      ax += w * a * x
      bx += w * b * x
    }
    const det = aa * bb - ab * ab
    change = (ax * bb - bx * ab) / det
    offset = (bx * aa - ax * ab) / det
  }
  return clip(change, -limit, limit) * 0.72
}

// Reference distances from the eye line to the front surface at each
// anatomical site. Bounded corrections are applied smoothly in sculpt.mjs.
const zones = [
  ['root', [168], 22, 2.6, false],
  ['bridge', [197], 33, 4.3, false],
  ['tip', [4], 41, 4.9, false],
  ['lip', [0], 28, 5.5, true],
  ['chin', [175], 20, 7.2, true],
  ['cheek', [50, 280], 4, 3.8, false],
  ['jaw', [187, 411], -3, 4.2, true],
]
export function multiView(views, profiles, fit) {
  const ordered = [...views].sort(order)
  const sides = [...profiles].sort(order)
  const cameras = ordered.map(camera)
  const turns = ordered.map((v) => v.yaw)
  const spread = Math.max(...turns) - Math.min(...turns)
  const coverage = clip((spread - 0.13) / 0.42, 0, 1)
  const correction = {}
  for (const [name, ids, rest, limit, soft] of zones) {
    const hasOutline = sides.some((v) => v.outline.depths[name] != null)
    const gain = hasOutline ? 1 : coverage
    correction[name] = round(gain * depth(cameras, sides, name, ids, rest, limit, soft))
  }
  const info = [
    ...ordered.map((v) => ({
      photo: v.id,
      role: v === fit.neutral || v === fit.second ? 'surface and landmarks' : 'landmarks',
      yawDegrees: Math.round((v.yaw * 180) / Math.PI),
    })),
    ...sides.map((v) => ({
      photo: v.id,
      role: 'profile outline',
      facing: v.outline.side > 0 ? 'right' : 'left',
      regions: Object.keys(v.outline.depths).filter((k) => v.outline.depths[k] != null),
    })),
  ]
  return {
    correction,
    report: {
      method: sides.length || coverage ? 'multi-view' : 'two-view fallback',
      inputs: info.sort((a, b) => a.photo - b.photo),
      depthChange: correction,
    },
  }
}
