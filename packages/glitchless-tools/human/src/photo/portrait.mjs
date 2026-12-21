import { browFrame, traceBrow } from './upstream/brow-trace.js'
import { clamp, robust, smooth } from './math.mjs'

const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]
const luma = ([r, g, b]) => r * 0.28 + g * 0.57 + b * 0.15
const round = (x) => Math.round(x * 100) / 100

// Feed the v1.1 ridge tracer a small, roll-corrected eye strip. Keep all
// pixel buffers local. The original scene and image paths never enter a rig.
function trace(view) {
  const n = Math.min(230, Math.round(view.unit)),
    width = 3 * n,
    height = n
  const data = new Uint8ClampedArray(4 * width * height)
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      data.set(view.sample((i + 0.5) / n - 1.5, (j + 0.5) / n - 0.85), 4 * (j * width + i))
    }
  const photo = { data, width, height, ratio: 3 }
  const frame = browFrame({ photo, points: view.pts.map(([x, y]) => ({ x, y: -y - 0.35 })) })
  return [0, 1].map((side) =>
    traceBrow(photo, frame, side)
      .map((r) => ({
        height: (-r.y * 64) / n,
        station: r.i / 8,
        weight: r.weight * view.cos ** 4,
        id: view.id,
      }))
      .filter((r) => r.height > 10 && r.height < 31),
  )
}

// A frame may pass very close to the brow. Require a dark upper rim on
// both sides and discard brow candidates within the acetate band.
function rim(view) {
  if (!view.glasses) return
  const threshold = 0.48 * luma(view.skin)
  const sides = [-1, 1].map((s) => {
    const hits = []
    for (let x = 17; x <= 50; x += 3) {
      const u = (s * x * view.cos + view.sin * 22) / 64
      let run = 0
      for (let y = 6; y <= 26; y++) {
        run = luma(view.sample(u, -y / 64)) < threshold ? run + 1 : 0
        if (run === 3) {
          hits.push(y - 1)
          break
        }
      }
    }
    if (hits.length >= 4) return median(hits)
  })
  if (sides.some((v) => v == null) || Math.abs(sides[0] - sides[1]) > 6) return
  return (sides[0] + sides[1]) / 2
}

export function portraitDetails(fit, views) {
  const traces = [[], []],
    frames = []
  for (const v of views) {
    if (v.unit < 85 || Math.abs(v.yaw) > 0.5) continue
    const band = rim(v)
    if (band) frames.push({ id: v.id, center: band, weight: v.cos ** 2 * clamp(v.unit / 165) })
    const lines = trace(v)
    for (const side of [0, 1]) {
      const clean = lines[side].filter((p) => !v.glasses || p.height > Math.max(16, (band ?? 15) + 3.5))
      if (clean.length >= 6) traces[side].push(...clean)
    }
  }
  if (frames.length && fit.frames) {
    const center = robust(frames, (f) => f.center, 4)
    fit.frameOffset = round(clamp(center - 17.5, -6.5, 2))
    fit.report.face.frames = {
      photos: frames.map((f) => f.id).sort((a, b) => a - b),
      heightOffset: fit.frameOffset,
    }
  }
  const ids = new Set()
  fit.shape.brow = fit.shape.brow.map((row, side) =>
    row.map((value, k) => {
      const samples = traces[side].filter((r) => Math.abs(k - r.station) < 0.9)
      if (samples.length < 3) return value
      for (const r of samples) ids.add(r.id)
      const h = robust(samples, (r) => r.height, 2.3)
      return value + 0.83 * clamp(h - value, -3.5, 5)
    }),
  )
  if (ids.size) fit.report.face.browTrace = { photos: [...ids].sort((a, b) => a - b) }
  const calm = views.filter((v) => v.gap < 0.105 && Math.abs(v.yaw) < 0.63 && v.unit >= 86)
  const tones = [],
    beards = []
  for (const v of calm) {
    const color = (a, b) =>
      [-0.078, 0, 0.078].map((dx) => v.sample(dx + (a[0] + b[0]) / 2, (a[1] + b[1]) / 2))
    const upper = median(color(v.pts[0], v.pts[13]).map(luma))
    const lower = median(color(v.pts[17], v.pts[14]).map(luma))
    if (upper > 16 && lower > 20) tones.push(upper / lower)
    // Measure a band on the chin itself, away from the neck shadow.
    const strip = (d) =>
      median([-0.18, -0.1, 0, 0.1, 0.18].map((x) => luma(v.sample(v.chin[0] + x, v.chin[1] - d))))
    const above = strip(0.185)
    if (above > 25) beards.push(clamp((1 - strip(0.048) / above) * 1.55))
  }
  if (tones.length) fit.lipRatio = round(clamp(median(tones), 0.58, 1.07))
  if (beards.length) fit.chinShade = round(smooth(0.22, 0.76, median(beards)))
}
