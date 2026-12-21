import { existsSync, readFileSync } from 'node:fs'
import { voiceFile } from '../audio.mjs'

const model = new URL('../../runtime/photo/selfie.onnx', import.meta.url)
export const segmentReady = () => existsSync(model)
const percentile = (items, t) => items.sort((a, b) => a - b)[Math.floor((items.length - 1) * t)]
const color = (items, t) =>
  [0, 1, 2].map((k) =>
    percentile(
      items.map((c) => c[k]),
      t,
    ),
  )

// Hair-mask columns are centered on the eyes, five units apart.
// One unit is 1/64 of the eye spacing in a roll-corrected photo.
export function parting(columns, sin) {
  const profile = columns.flatMap((col, i) => {
    if (col.length < 11) return []
    const edge = percentile(
      col.map((p) => p[0]),
      0.06,
    )
    const roots = col.filter((p) => p[0] > edge + 7 && p[0] < edge + 39)
    if (roots.length < 5 || edge < 49 || edge > 105) return []
    return [
      {
        x: (i - 7) * 5,
        edge,
        shade: percentile(
          roots.map((p) => p[1]),
          0.48,
        ),
      },
    ]
  })
  if (profile.length < 9 || Math.abs(sin) > 0.54) return
  const height = percentile(
    profile.map((p) => p.edge),
    0.5,
  )
  const dark = percentile(
    profile.map((p) => p.shade),
    0.17,
  )
  const light = percentile(
    profile.map((p) => p.shade),
    0.82,
  )
  // A coherent dark seam against lighter neighboring locks gives the
  // part position. A uniform cap supplies height only.
  const line = profile.filter((p) => p.shade <= dark + 6)
  const center = line.reduce((s, p) => s + p.x, 0) / line.length
  const clear = light - dark > 32 && line.every((p) => Math.abs(p.x - center) < 16)
  return { height, part: clear ? Math.max(-26, Math.min(26, center - 12 * sin)) : null }
}

// The selfie model expects interleaved RGB in [0,1]. Use the same
// roll-corrected coordinates in both photos, in units of eye separation.
async function segment(view, ort, session) {
  const size = 256
  const input = new Float32Array(size * size * 3)
  const u = (i) => (i + 0.5) * (5.7 / size) - 2.85
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const pixel = view.sample(u(i), u(j) + 0.41)
      for (let k = 0; k < 3; k++) input[(size * j + i) * 3 + k] = pixel[k] / 255
    }
  const { Identity: result } = await session.run({
    input_29: new ort.Tensor('float32', input, [1, size, size, 3]),
  })
  const logits = result.data
  const bands = new Map(),
    fringe = new Map()
  function record(map, at, value) {
    const row = 5 * Math.round(at / 5)
    if (!map.has(row)) map.set(row, [])
    map.get(row).push(value)
  }
  const columns = Array.from({ length: 15 }, () => [])
  const sides = [[], []],
    ends = [],
    crown = [],
    top = [],
    temple = [],
    lower = []
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = u(i) + view.sin * 0.48,
        y = u(j) + 0.41
      if (Math.abs(x) > (view.profile ? 2.82 : 2.48) || y < -2.45) continue
      const k = j * size + i
      const q = 6 * k
      let sum = 0
      for (let a = 0; a < 6; a++) sum += Math.exp(logits[q + a] - logits[q + 1])
      if (!(sum <= 1 / 0.82)) continue
      const rgb = Array.from(input.subarray(3 * k, 3 * k + 3), (v) => v * 255)
      if (Math.max(...rgb) < 3) continue
      if (y < 1.6 && Math.abs(u(i)) < (view.profile ? 2.81 : 2.1)) {
        record(bands, -64 * y, 64 * u(i))
        if (!view.profile && y < -0.6) record(fringe, 64 * u(i), -64 * y)
      }
      if (view.profile && y > 0.22 && y < 1.68 && x < -0.14 && x > -1.76) lower.push(y)
      if (view.profile && y > -0.17 && y < 0.21 && x < 0.19 && x > -1.68) temple.push(-x)
      if (!view.profile && y < -0.53 && y > -2.19) {
        const col = columns[7 + Math.round((u(i) * 64) / 5)]
        if (col) col.push([-64 * y, 0.28 * rgb[0] + 0.58 * rgb[1] + 0.14 * rgb[2]])
      }
      if (y < -0.7) top.push(rgb)
      if (y < -0.76 && Math.abs(x) < 0.55) crown.push(rgb)
      if (Math.abs(x) > 0.84 && y > -0.65) {
        sides[Number(x > 0)].push(y)
        if (y > -0.42) ends.push(rgb)
      }
    }
  if (top.length < 260) return null
  // Keep signed edges in camera coordinates. A crop boundary isn't a hair tip.
  const rows = [...bands].flatMap(([h, xs]) => {
    if (xs.length < 10) return []
    const l = percentile(xs, 0.012),
      r = percentile(xs, 0.988)
    if (!view.inside((l - 4) / 64, -h / 64) || !view.inside((r + 4) / 64, -h / 64)) return []
    return [[h, l, r]]
  })
  if (view.profile)
    return temple.length > 76
      ? {
          rows,
          clearance: percentile(temple, 0.075),
          long: lower.length > 186 && percentile(lower, 0.86) > 0.43,
        }
      : rows.length >= 5
        ? { rows }
        : null
  return {
    rows,
    columns: [...fringe].flatMap(([x, ys]) => {
      if (ys.length < 14) return []
      const base = percentile(ys, 0.03),
        top = percentile(ys, 0.98)
      const visible = view.inside(x / 64, -(top + 4) / 64)
      return [[x, base, visible ? top : null]]
    }),
    parting: parting(columns, view.sin),
    extent: sides.map((a) => (a.length > 85 ? percentile(a, 0.94) : -0.7)),
    sampleCount: sides.map((a) => a.length),
    fringe: ends.length > 160 ? color(ends, 0.56) : null,
    color: color(top, 0.5),
    root: crown.length > 96 ? color(crown, 0.12) : null,
  }
}
export async function measureHair(views) {
  if (!segmentReady()) return []
  const ort = await import(voiceFile('ort.wasm.min.mjs'))
  // readFaces initializes the kit's shared WASM runtime before this pass.
  const session = await ort.InferenceSession.create(readFileSync(model), { executionProviders: ['wasm'] })
  try {
    const masks = []
    for (const view of views) masks.push(await segment(view, ort, session))
    return masks
  } finally {
    await session.release()
  }
}

// Require two independent observations. When only one color source is
// available the side silhouette must also show hair below the temple.
export function layeredCut(masks, sideEvidence = false) {
  if (
    (masks.length !== 2 && !(sideEvidence && masks.length === 1)) ||
    masks.some(
      (m) =>
        !m?.fringe ||
        Math.max(...m.extent) < 0.38 ||
        Math.max(...m.sampleCount) < 420 ||
        m.sampleCount[0] + m.sampleCount[1] < 820,
    )
  )
    return null
  const average = ([a, b]) => (b ? a.map((v, i) => (v + b[i]) / 2) : a.slice())
  const tone = average(masks.map((m) => m.fringe))
  const lengths = average(masks.map((m) => m.extent))
  return {
    tone,
    roots: average(masks.map((m) => m.root ?? m.color)),
    drop: Math.max(0.4, Math.min(1.75, Math.max(...lengths))),
    sweep: lengths[0] - lengths[1] < -0.19 ? -1 : 1,
  }
}
