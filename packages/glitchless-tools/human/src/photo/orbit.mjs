import { robust, clamp as clip } from './math.mjs'
// Coordinates are expressed in 64 units per eye separation. The laid-out
// template has a small vertical offset between the iris and the canthi.
const bands = [
  [[133, 158, 159, 160, 33], [133, 153, 145, 144, 33], 468],
  [[362, 385, 386, 387, 263], [362, 380, 374, 373, 263], 473],
]

// Use the vertical extent of the iris to avoid foreshortening when the
// subject looks sideways. Ignore near-closed lids and downweight the far eye.
function observation(view, side, brows) {
  const [top, bottom, iris] = bands[side]
  const { pts, unit, sin, cos, gap, yaw } = view
  if (unit < 60 || Math.abs(yaw) > 0.86 || view.glasses) return
  const y = (i) => -64 * pts[i][1]
  const z = (i) => 64 * (sin * pts[i][0] - cos * pts[i][2])
  const pitch = clip((z(152) - z(10) + 30) / Math.max(110, y(10) - y(152)), -0.23, 0.23)
  const aperture = top.slice(1, 4).map((i, j) => y(i) - y(bottom[j + 1]))
  const diameter = Math.hypot(64 * (pts[iris + 2][0] - pts[iris + 4][0]), y(iris + 2) - y(iris + 4))
  if (!(aperture[1] > 5.6 && aperture[1] < 16 && diameter >= 8.4 && diameter <= 16)) return
  const tilt = y(top[4]) - y(top[0])
  const far = Math.max(0, (2 * side - 1) * sin)
  const weight = (clip(unit / 142, 0.4, 1) * cos * (1 - 0.8 * far)) / (1 + 4 * gap + 1.2 * Math.abs(pitch))
  const arch = brows[side].map(([a, b]) => (y(a) + y(b)) / 2 - 24 * pitch)
  return { arch, weight, aperture, tilt, diameter, id: view.id }
}

export function fitOrbits(views, shape, brows) {
  const samples = bands.map((_, i) => views.map((v) => observation(v, i, brows)).filter(Boolean))
  // Frames and heavy occlusion can mimic a high-contrast brow and a false
  // pupil. Keep the original landmarks if either eye lacks a usable view.
  if (samples.some((side) => !side.length)) return
  const mean = samples.map((set) => {
    const get = (field, limit) => robust(set, field, limit)
    return {
      arch: set[0].arch.map((_, j) => get((s) => s.arch[j], 3.6)),
      aperture: [0, 1, 2].map((i) => get((s) => s.aperture[i], 1.65)),
      tilt: get((s) => s.tilt, 1.25),
    }
  })
  const iris = clip(
    robust(samples.flat(), (s) => s.diameter, 1.15),
    10.6,
    13.25,
  )
  const brow = [],
    lids = []
  for (const [i, near] of mean.entries()) {
    const other = mean[1 - i]
    // Keep asymmetry but limit offsets that are visible in only one view.
    brow.push(
      near.arch.map((h, j) => {
        const blended = h + clip(other.arch[j] - h, -3, 3) * 0.26
        const target = blended * 1.025 - 0.65 - 0.86 * j
        return clip(target, Math.max(7.8, shape.brow[i][j] - 2.8), Math.min(24, shape.brow[i][j] + 7.4))
      }),
    )
    const h = near.aperture.map((a, j) => 0.8 * a + 0.2 * other.aperture[j])
    const lift = clip(0.51 * (near.tilt * 0.78 + other.tilt * 0.22) - 0.3, -1.3, 2.65)
    const opening = clip(h[1], 8.1, 12.6)
    const inset = clip(h[0] - 0.86 * h[1], -1.4, 1.4)
    const outset = clip(h[2] - 0.85 * h[1], -1.4, 1.4)
    lids.push({ lift, opening, inset, outset })
  }
  return { brow, lids, iris, photos: [...new Set(samples.flat().map((s) => s.id))].sort((a, b) => a - b) }
}
