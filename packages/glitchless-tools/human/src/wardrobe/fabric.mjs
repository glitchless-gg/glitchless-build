import { png } from '../surface.mjs'
import { mix, smooth } from './upstream/sand-finish.js'

// Seamless 16.7 cm fabric samples shared by all panels of the same fibre.
// The green glTF ORM channel varies the finish independently of the dye.
function sample(fiber, wear) {
  let seed = 229087
  const rnd = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const n = 512,
    L = n * n,
    h = new Float32Array(L),
    rgb = Buffer.alloc(3 * L),
    nm = Buffer.alloc(3 * L),
    orm = Buffer.alloc(3 * L)
  const idx = (x, y) => (x & (n - 1)) + n * (y & (n - 1)),
    tau = 2 * Math.PI
  const nodes = Float32Array.from({ length: L }, () => rnd() - 0.5)
  function noise(x, y, scale) {
    const a = Math.floor(x / scale),
      b = Math.floor(y / scale),
      u = smooth(x / scale - a),
      v = smooth(y / scale - b)
    const p = (x, y) => nodes[idx(x * scale, y * scale)]
    return mix(mix(p(a, b), p(a + 1, b), u), mix(p(a, b + 1), p(a + 1, b + 1), u), v)
  }
  const byte = (x) => Math.min(255, Math.max(0, Math.round(x)))
  const { cos, sin, abs } = Math
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = idx(x, y),
        fleck = nodes[i],
        warp = cos((x * tau) / 4 + 0.36 * nodes[y]),
        weft = cos((y * tau) / 4 + 0.45 * nodes[x])
      const tooth = noise(x, y, 4),
        shade = noise(x, y, 64) + 0.6 * noise(x, y, 16)
      let value, rough
      if (fiber === 'hide') {
        const grain = 1 - abs(tooth) * 3
        const cracks = Math.exp(-38 * abs(noise(x + tooth * 2, y, 32) + 0.25 * noise(x, y, 8)))
        h[i] = 0.23 * grain + 0.21 * fleck - 0.23 * cracks + 0.15 * shade
        value = 210 + wear * (42 * shade + 12 * grain + 47 * fleck + 23 * cracks)
        rough = 0.7 + wear * (0.14 * grain + 0.23 * shade - 0.15 * cracks) + 0.16 * fleck
      } else {
        const strand = ((x >> 2) + (y >> 2)) % 3 ? warp : weft
        const rib = fiber === 'rib' ? cos((x * tau) / 16 + sin((y * tau) / 32) * 0.32) : 0.25 * noise(x, y, 8)
        const slub = nodes[x] + nodes[y]
        h[i] = strand * 0.21 + 0.22 * fleck + 0.12 * slub + 0.46 * rib
        value = 226 + wear * 27 * shade + strand * 15 + slub * 21 + 53 * fleck + rib * 22
        rough = 0.938 + 0.11 * fleck + 0.06 * rib
      }
      rgb.fill(byte(value), 3 * i, 3 * i + 3)
      orm[3 * i] = orm[3 * i + 2] = 255
      orm[3 * i + 1] = byte(255 * rough)
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = idx(x, y),
        dx = h[idx(x - 1, y)] - h[idx(x + 1, y)],
        dy = h[idx(x, y - 1)] - h[idx(x, y + 1)]
      const scale = 127.5 / Math.hypot(dx, dy, 1.32)
      nm[3 * i] = byte(127.5 + dx * scale)
      nm[3 * i + 1] = byte(127.5 + dy * scale)
      nm[3 * i + 2] = byte(127.5 + 1.32 * scale)
    }
  return [png(rgb, n), png(nm, n), png(orm, n)]
}
export function swatches(palette, wear) {
  const fibers = new Set(
    Object.values(palette)
      .map((v) => v[3])
      .filter(Boolean),
  )
  return Object.fromEntries(Array.from(fibers, (f) => [f, sample(f, wear)]))
}
