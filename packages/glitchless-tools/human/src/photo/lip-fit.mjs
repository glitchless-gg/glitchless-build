// The two portrait stages from Humanoit 0f3a4af, adapted to Momentum's
// measured lip loops. Pigment must never be a geometric observation.
import { clamp, robust, smooth, bell } from './math.mjs'
const middle = (a) => a.sort((a, b) => a - b)[a.length >> 1]
const rgbMedian = (a) => [0, 1, 2].map((k) => middle(a.map((c) => c[k])))
const round = (n) => Math.round(n * 100) / 100
const bands = [
  [0, 13, 14, 17],
  [37, 82, 87, 84],
  [267, 312, 317, 314],
  [39, 81, 178, 181],
  [269, 311, 402, 405],
]

function trace(v) {
  if (!v || v.unit < 76 || Math.abs(v.yaw) > 0.68 || v.gap > 0.09) return
  const top = [],
    bottom = [],
    colors = [[], []]
  const sample = (a, b, j) => {
    for (const t of [0.32, 0.46, 0.6, 0.72]) {
      const [x, y] = v.pts[a].map((u, k) => u * (1 - t) + v.pts[b][k] * t)
      const pixel = v.sample(x, y)
      if (pixel.every((n) => n >= 8 && n < 247)) colors[j].push(pixel)
    }
  }
  for (const [a, b, c, d] of bands) {
    const h = (v.pts[b][1] - v.pts[a][1]) * 64
    const l = (v.pts[d][1] - v.pts[c][1]) * 64
    if (h < 2 || l < 2 || h > 19 || l > 22) continue
    top.push(h)
    bottom.push(l)
    sample(a, b, 0)
    sample(c, d, 1)
  }
  const width = 32 * v.span(61, 291)
  if (top.length < 3 || width < 17 || width > 40) return
  const corner = (v.mouth[1] - (v.pts[61][1] + v.pts[291][1]) / 2) * 64
  return {
    width,
    h: middle(top),
    l: middle(bottom),
    corner: clamp(corner, -4, 5),
    color: colors.map((a) =>
      a.length < 6 ? null : rgbMedian(a).map((n, i) => clamp(n / Math.max(v.skin[i], 16), 0.38, 1.58)),
    ),
    id: v.id,
    weight: (Math.min(1, v.unit / 155) * v.cos ** 3) / (1 + 12 * v.gap),
  }
}

export function lipTrace(fit) {
  const observations = (fit.cameraViews ?? [...new Set([fit.neutral, fit.second])])
    .map(trace)
    .filter(Boolean)
    .sort((a, b) => a.id - b.id)
  const info = fit.report.face
  info.lipTint = { photos: [], method: 'fallback' }
  if (!observations.length) return
  const clean = observations.filter((v) => v.color.every(Boolean))
  if (clean.length) {
    fit.lipTint = [0, 1].map((j) => [0, 1, 2].map((k) => round(robust(clean, (s) => s.color[j][k], 0.22))))
    info.lipTint = { photos: clean.map((s) => s.id), method: 'independent upper and lower bands' }
  }
  const value = (k) => robust(observations, (s) => s[k], 2)
  return {
    photos: observations.map((v) => v.id),
    h: value('h'),
    l: value('l'),
    width: value('width'),
    corner: value('corner'),
  }
}

// Use fixed edge samples on the unmodified UV layout and hold the two contact
// loops together. A vertical stretch applied across the seam can open a gap.
export function lipCandidate(body, p, frame, trace) {
  const a = body.anchor,
    scale = frame.scale
  const upper = 9768,
    lower = 9669
  const seam = (q) => (q[upper * 3 + 1] + q[lower * 3 + 1]) * 0.5
  const lt = body.landmarks.left.mouth,
    rt = body.landmarks.right.mouth
  const measure = (q) => [
    (q[6696 * 3 + 1] - seam(q)) / scale,
    (seam(q) - q[7802 * 3 + 1]) / scale,
    (q[lt * 3] - q[rt * 3]) / (2 * scale),
    ((q[lt * 3 + 1] + q[rt * 3 + 1]) / 2 - seam(q)) / scale,
  ]
  const goal = [trace.h, trace.l, trace.width, trace.corner]
  const start = measure(p)
  const [top, bottom, width, lift] = goal.map((v, i) =>
    clamp(v - start[i], -[1.6, 2, 2.7, 2][i], [1.8, 2.45, 2.7, 2][i]),
  )
  const score = (q) => Math.sqrt(measure(q).reduce((s, x, i) => s + (x - goal[i]) ** 2, 0) / goal.length)
  const gap = (q) => (q[upper * 3 + 1] - q[lower * 3 + 1]) / scale
  const next = p.slice()
  for (const i of frame.ids) {
    const j = i * 3,
      x = a[j] * 1000,
      r = Math.abs(x),
      u = a[j + 1] * 1000 - 1557,
      z = a[j + 2] * 1000
    if (z < 101 || Math.abs(u) > 23 || r > 43) continue
    const mask = smooth(101, 132, z) * smooth(42, 26, r) * smooth(23, 13, Math.abs(u))
    const band = smooth(24, 11, r) * smooth(1.15, 6, Math.abs(u)) * bell((Math.abs(u) - 7.4) / 6.7)
    const side = bell((r - 24) / 11) * bell(u / 9)
    const height = u > 0 ? top : -bottom
    next[j] += scale * mask * width * Math.sign(x) * smooth(0, 22, r) * bell(u / 13) * 0.86
    next[j + 1] += scale * mask * (0.8 * band * height + 0.84 * side * lift)
    next[j + 2] += scale * mask * (0.37 * band * (u > 0 ? top : bottom) + 0.1 * side * width)
  }
  return { next, score, gap, goal: goal.map(round), start: start.map(round), measure }
}
