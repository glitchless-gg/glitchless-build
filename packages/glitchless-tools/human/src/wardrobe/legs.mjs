import { grid, mix, bell, smooth } from './upstream/sand-finish.js'
import { Vector3 } from '../../runtime/three.js'
const { abs, sin, cos, PI, min, max } = Math
export const shaftHeight = (preset) => (preset === 'ranger' ? 311 : preset === 'guild' ? 345 : preset === 'rain' ? 242 : 176)

// Use actual calf sections, including the extra space over the instep. At
// each side seam a turned edge and the overlap hide the end of the boot.
export function boots({ b, p, k, addTube, addBall, settings }) {
  const top = shaftHeight(settings.preset)
  const civic = settings.preset === 'civic',
    guild = settings.preset === 'guild'
  for (const sign of [-1, 1]) {
    function section(h) {
      let left = Infinity,
        right = -Infinity,
        front = -Infinity,
        back = Infinity
      for (let i = 0; i < p.length; i += 3) {
        const x = (p[i] / k) * sign
        if (x <= 0 || abs(p[i + 1] / k - h) > 18) continue
        left = min(left, x)
        right = max(right, x)
        front = max(front, p[i + 2] / k)
        back = min(back, p[i + 2] / k)
      }
      if (!Number.isFinite(left)) throw Error('Missing calf section in fitting pose.')
      return [(right + left) * 0.5, (front + back) * 0.5, (right - left) * 0.5, (front - back) * 0.5]
    }
    const slices = Array.from({ length: 11 }, (_, j) => section(mix(139, top + 12, j / 10)))
    function surface(a, y, h) {
      const v = min(10, (10 * max(0, y - 139)) / (top + 12 - 139)),
        i = min(9, Math.floor(v))
      const [x, z, w, d] = slices[i].map((val, n) => mix(val, slices[i + 1][n], v - i))
      const r = h + 2.2 * sin(a * 3 + y * 0.143) * bell((y - 174) / 59)
      return new Vector3(sign * k * (x + (w + r) * sin(a)), k * y, k * (z + (d + r) * cos(a)))
    }
    function line(name, fn, rad, n = 48) {
      addTube(
        name,
        Array.from({ length: n + 1 }, (_, i) => fn(i / n)),
        k * rad,
        5,
      )
    }
    // The vamp bridges the toes with a rounded last. All rings share the
    // same section at the welt. The outsole curves up under the front.
    const [cx, cz, rx, rz] = slices[0]
    const length = civic ? 148 : 154
    const curve = (w, p) => Math.sign(w) * Math.pow(abs(w), p)
    function last(a, h, expand = 0) {
      const t = smooth((h - 53) / 82),
        toe = cos(a),
        side = sin(a)
      const depth = length + expand
      const x0 = cx + 6 + curve(side, 0.77) * (rx + 13 + expand + 3 * toe)
      const z0 = 55 + curve(toe, 0.765) * depth
      const x = mix(x0, cx + side * (rx + 3.5), t)
      const z = mix(z0, cz + toe * (rz + 4), t)
      return new Vector3(sign * x * k, k * (h + smooth((toe - 0.61) / 0.39) * 9 * (1 - t)), k * z)
    }
    grid(b, 'Sole', 64, 6, (u, v) => last(u * 2 * PI, 21 * v, 2 + 2 * sin(v * PI)), sign < 0)
    grid(
      b,
      'Sole',
      64,
      1,
      (u, v) => last(u * 2 * PI, 0, 2).lerp(new Vector3(sign * cx * k, 0, 0.048 * k), v * 0.999),
      sign > 0,
    )
    grid(b, 'Boots', 64, 29, (u, v) => last(2 * PI * u, 21 + 126 * v, 1.5 * sin(v * PI * 2)), sign < 0)
    for (const h of [18, 23]) line(h === 23 ? 'Band' : 'Sole', (u) => last(u * 2 * PI, h, 3), 1.9, 64)
    line('Band', (u) => last((u - 0.5) * PI, 70, 1.74), 1.5, 36)
    const turn = (a) => top + 12 + (guild ? 10 : 3) * cos(a)
    grid(
      b,
      'Boots',
      64,
      32,
      (u, v) => {
        const a = 2 * PI * u
        return surface(a, mix(128, turn(a), v), mix(4, 6, smooth(v * 6)) + 3 * bell((v - 0.95) / 0.048))
      },
      sign < 0,
    )
    for (const d of [1, 5, 22])
      line(
        d === 5 ? 'Stitch' : 'Band',
        (u) => surface(u * 2 * PI, turn(u * 2 * PI) - d, 9),
        d === 5 ? 0.91 : 2.2,
        64,
      )
    for (const a of [-1.68, 1.68]) line('Band', (t) => surface(a, mix(149, turn(a) - 22, t), 7), 1.9, 20)
    if (!civic) {
      const bandHeight = guild ? 197 : 174
      grid(
        b,
        'Band',
        64,
        5,
        (u, v) => surface(u * 2 * PI, bandHeight + 9 * sin(u * PI * 2) + v * 23, 12 + sin(PI * v)),
        sign < 0,
      )
      for (let i of [0, 1]) {
        const a = i ? 1.34 : 0.91
        addBall('Brass', surface(a, bandHeight + 20, 13), [0.004, 0.004, 0.004])
      }
      if (guild) {
        for (const a of [-0.26, 0.26])
          line('Band', (t) => surface(a, mix(bandHeight + 33, top - 8, t), 7), 2, 20)
        for (let i = 0; i < 5; i++)
          for (const d of [-1, 1])
            line('Binding', (u) => surface(d * (u - 0.5) * 0.52, bandHeight + 37 + (i + u) * 19, 10), 1.52, 9)
      }
    }
  }
}

// Put folds into the trousers themselves so the silhouette changes at the
// knee. Leave the cloth under the jacket, ankle and inside leg seam intact.
export function trouserFold(frame) {
  const { p, normal, bone, spec } = frame
  const k = bone('c_head').y / 1543,
    top = shaftHeight(spec.wardrobe.preset)
  const civic = spec.wardrobe.preset === 'civic'
  for (let i = 0; i < p.length; i += 3) {
    const x = abs(p[i] / k),
      y = p[i + 1] / k,
      z = p[i + 2] / k
    if (y < top || y > 885 || x > 255) continue
    const a = Math.atan2(x - 117, z + 13),
      knee = bell((y - 496) / 92)
    const ease = smooth((y - top) / 55) * smooth((885 - y) / 142) * smooth((x - 16) / 32)
    const width = (civic ? 5 : 10) + 4.5 * knee + 2.7 * cos(7 * a + 0.47 * sin(y * 0.03))
    const fold =
      (civic ? 2.35 : 3.75) *
      sin(y * 0.107 + sin(a * 3) + 1.7 * cos(a)) *
      (knee + 0.9 * bell((y - top - 42) / 60))
    const push = k * ease * (width + fold + 1.6 * sin(y * 0.082 - a * 3))
    p[i] += normal[i] * push
    p[i + 2] += normal[i + 2] * push
  }
}
