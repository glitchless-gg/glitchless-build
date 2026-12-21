// Offsets in the projected image relative to the tip of the nose, in
// approximate mm. This broad corridor keeps the search off the far background.
const prior = [
  [-61, -21],
  [-46, -19],
  [-37, -21],
  [-28, -17],
  [-15, -9],
  [-5, -2],
  [0, 0],
  [5, -2],
  [11, -15],
  [17, -16],
  [24, -14],
  [31, -18],
  [37, -15],
  [45, -22],
  [54, -23],
  [65, -21],
  [74, -26],
  [81, -38],
]
function curve(row, y) {
  let k = 1
  while (k < row.length - 1 && row[k][0] < y) k++
  const a = row[k - 1],
    b = row[k]
  return a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (y - a[0]) / (b[0] - a[0])))
}

export function profile(img, box) {
  const [left, right, nose, mouth] = box.marks
  const side = Math.sign(nose[0] - box.x)
  const near = side > 0 ? left : right
  const gap = Math.hypot(left[0] - right[0], left[1] - right[1])
  if (
    box.confidence < 0.64 ||
    box.size < 112 ||
    gap > 0.306 * box.size ||
    Math.abs(nose[0] - box.x) < 0.275 * box.size
  )
    return
  const scale = (0.54 * box.size) / 145 + (0.46 * (mouth[1] - near[1])) / 71
  if (!(scale > 0.7 && Math.abs(mouth[1] - near[1] - 72 * scale) < 24 * scale)) return
  const [ox, oy] = nose
  const sample = (x, y) => {
    const col = ox + side * scale * x,
      row = oy + scale * y
    return col < 0 || row < 0 || col >= img.width - 1 || row >= img.height - 1 ? null : img.rgb(col, row)
  }
  const edge = (x, y) => {
    const d = (r) => {
      const a = sample(x - r, y),
        b = sample(x + r, y)
      if (!a || !b) return 0
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 1.73
    }
    return Math.min(1, (d(0.85) * 0.65 + d(2.1) * 0.35) / 38)
  }
  // Trace one continuous, strong edge in the photograph. Costs are soft
  // enough for a projected chin, a shallow bridge or a tilted head.
  const underside = (x, y) => {
    const a = sample(x, y - 1.55),
      b = sample(x, y + 1.55)
    if (!a || !b) return 0
    return Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 98)
  }
  const grid = Array.from({ length: 164 }, (_, j) =>
    Array.from({ length: 101 }, (_, i) => edge(i - 75, j - 70)),
  )
  const sampleGrid = (x, y) => grid[Math.round(y) + 70]?.[Math.round(x) + 75] ?? 0
  let pose = { score: -Infinity }
  // Match translation and in-plane rotation before tracing. Local contrasts
  // are evaluated on a fixed image grid so the search stays inexpensive.
  for (let k = -6; k <= 6; k++) {
    const a = k * 0.06,
      c = Math.cos(a),
      s = Math.sin(a)
    const base = []
    for (let y = -50; y <= 74; y += 2) {
      const x = curve(prior, y)
      base.push([x * c - y * s, x * s + y * c])
    }
    for (let u = -12; u <= 12; u++)
      for (let v = -10; v <= 10; v++) {
        let score = -0.00021 * (u * u + v * v) - 0.0008 * k * k
        for (const [x, y] of base) {
          const f = sampleGrid(x + u, y + v)
          score +=
            (f * 0.6 + 0.2 * (sampleGrid(x + u - 2, y + v) + sampleGrid(x + u + 2, y + v))) / base.length
        }
        // A real nose has a short underside, including in flat light.
        for (const x of [-3, -6, -9, -12]) score += 0.045 * underside(u + x * c - 6 * s, v + x * s + 6 * c)
        if (score > pose.score) pose = { c, s, u, v, score }
      }
  }
  const { c, s, u, v } = pose
  const rows = []
  for (let y = -55; y <= 77; y++) {
    const expected = curve(prior, y)
    const costs = []
    for (let j = 0; j < 60; j++) {
      const x = j - 44,
        strength = sampleGrid(u + c * x - s * y, v + s * x + c * y)
      let prev = 0,
        cost = Infinity
      if (!rows.length) cost = 0
      else
        for (let i = Math.max(0, j - 4); i <= Math.min(59, j + 4); i++) {
          const v = rows.at(-1)[i].cost + 0.061 * (i - j) ** 2
          if (v < cost) {
            cost = v
            prev = i
          }
        }
      costs.push({ x, y, strength, cost: cost + 0.0061 * (x - expected) ** 2 - strength, prev })
    }
    rows.push(costs)
  }
  let step = rows.at(-1).reduce((a, b) => (a.cost < b.cost ? a : b))
  const path = []
  for (let i = rows.length - 1; i >= 0; i--) {
    path.unshift(step)
    if (i) step = rows[i - 1][step.prev]
  }
  const tip = path.filter((p) => Math.abs(p.y) < 14).sort((a, b) => b.x - a.x || b.strength - a.strength)[0]
  const conf = path.reduce((s, p) => s + p.strength, 0) / path.length
  // Do not mistake a flat patch, clipped contour or long straight edge
  // for a profile. Only return depths with support on that part of the path.
  const band = (lo, hi) => {
    const points = path.filter((p) => p.y - tip.y >= lo && p.y - tip.y <= hi)
    const weight = points.reduce((a, p) => a + p.strength, 0)
    if (!points.length || weight < points.length * 0.27) return null
    return points.reduce((a, p) => a + p.strength * p.x, 0) / weight
  }
  const brow = band(-49, -35),
    lip = band(18, 28),
    base = band(9, 17)
  if (
    conf < 0.36 ||
    pose.score < 0.285 ||
    Math.abs(tip.y) > 8 ||
    tip.x <= -10 ||
    tip.x >= 10 ||
    brow === null ||
    base === null ||
    tip.x - brow < 10 ||
    tip.x - base < 6 ||
    band(-5, 6) === null
  )
    return
  const eyeX = ((ox - near[0]) * side) / scale + u
  const eyeY = (oy - near[1]) / scale + v
  const depth = c * eyeX + s * eyeY + tip.x
  const height = -s * eyeX + c * eyeY + tip.y
  if (depth < 22 || depth > 63 || height < 17 || height > 64) return
  const project = (x) => (x === null ? null : depth + x - tip.x)
  // Distances relative to the tip are less sensitive to where the
  // detector put the near eye. Ignore weak portions of the traced edge.
  const ridge = []
  for (const dy of [-39, -31, -24, -17, -11, -6, 0, 4, 8, 12]) {
    const x = band(dy - 2, dy + 2)
    if (x != null) ridge.push({ dy, depth: dy === 0 ? 0 : x - tip.x })
  }
  const hairView = {
    sin: 0,
    profile: true,
    inside: (x, y) => {
      const u = near[0] + side * scale * 64 * (x * c - y * s)
      const v = near[1] + scale * 64 * (x * s + y * c)
      return u >= 0 && u < img.width - 1 && v >= 0 && v < img.height - 1
    },
    sample: (x, y) =>
      img.rgb(near[0] + side * scale * 64 * (x * c - y * s), near[1] + scale * 64 * (x * s + y * c)),
  }
  return {
    side,
    hairView,
    tipHeight: height,
    nose: ridge,
    depths: {
      root: project(brow),
      bridge: project(band(-27, -16)),
      tip: depth,
      lip: project(lip),
      chin: project(band(47, 66)),
    },
    weight: Math.min(1, conf * 1.44),
  }
}
