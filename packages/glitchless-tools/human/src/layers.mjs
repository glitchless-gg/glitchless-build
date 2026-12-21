import { fitLocks } from './photo/groom.mjs'
import { Vector3 } from '../runtime/three.js'
import { png } from './surface.mjs'
import { rgb, smooth, mix } from './photo/measure.mjs'

// Catmull-Rom interpolation. Use the same centerlines for the realtime
// skinned ribbons and the close-up curves in Blender.
function sample(path, t) {
  const q = t * (path.length - 1),
    i = Math.min(Math.floor(q), path.length - 2),
    w = q - i
  const a = path[Math.max(0, i - 1)],
    b = path[i],
    c = path[i + 1],
    d = path[Math.min(path.length - 1, i + 2)]
  return b.map(
    (n, j) =>
      n +
      0.5 * w * (c[j] - a[j] + w * (2 * a[j] - 5 * n + 4 * c[j] - d[j] + w * (3 * (n - c[j]) + d[j] - a[j]))),
  )
}

export function layers(body, shell, spec, templeClearance, fringe, groom, report) {
  const locks = []
  const position = [],
    normal = [],
    uv = [],
    joints = [],
    weights = [],
    indices = []
  const head = body.jointNames.indexOf('c_head')
  if (head < 0) throw Error('Layered hair needs the c_head joint.')
  const p = shell.position
  const eye = (side, k) =>
    (p[body.landmarks[side].eyeUpper * 3 + k] + p[body.landmarks[side].eyeLower * 3 + k]) * 0.5
  const level = (eye('left', 1) + eye('right', 1)) / 2
  let top = level
  for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i])
  const scale = (top - level) / 111
  const front = (eye('left', 2) + eye('right', 2)) / 2 - 127 * scale
  const reach = (spec.drop ?? 0.9) * 67
  const sweep = spec.sweep ?? 1
  let state = 4387
  const U = (a, b) => a + (b - a) * ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296)
  const steps = 25 // Keep the guide stride in blender/studio.py in sync.
  // Guide coordinates are millimetres from the eye line, ordered right, forward, up.
  function ribbon(path, width, loose = 0) {
    const noise = U(0, Math.PI * 2)
    const anchor = U(0.02, 0.97)
    const centers = Array.from({ length: steps }, (_, i) => {
      const t = i / (steps - 1)
      let [x, d, h] = sample(path, t)
      // Curl past the brow, then tuck behind the visible eye in profile.
      const tuck = smooth(68, 3, h) * smooth(51, 135, d) * (1 - loose)
      const turn = smooth(31, 66, Math.abs(x))
      d -= tuck * turn * (20 + 0.85 * clearance + 5 * Math.cos(noise + 4 * t))
      x += Math.sign(x) * turn * tuck * (Math.max(0, 79 - Math.abs(x)) + 3 * Math.sin(10 * t + noise))
      const kick = smooth(36, -47, h)
      x += Math.sign(x) * kick * (6.6 * Math.cos(13 * t + noise) - 2.7)
      d += kick * (9 * Math.sin(noise + 8 * t) + 5.2 * Math.sin(14 * t))
      h += kick * (8.7 * Math.cos(noise + 6 * t) - 3.4)
      // Check the side silhouette too. A loose lock outside the iris
      // in front view can still hide the eye when seen in profile.
      const stop = 121 - clearance + 2 * Math.cos(noise)
      const overflow = 8 * Math.log1p(Math.exp((d - stop) / 8))
      d -= smooth(54 - 11 * loose, 9, h) * overflow
      return new Vector3(
        scale * (x + sweep * 1.22 * t * Math.sin(noise + t * 14)),
        level + scale * h,
        front + scale * (d + 1.63 * t * Math.cos(noise + t * 9)),
      )
    })
    if (groom && !groom.cut) {
      locks.push({
        width,
        anchor,
        name: String(locks.length),
        depth: width,
        points: centers.map((p) => [p.x / scale, (p.y - level) / scale, (p.z - front) / scale - 34]),
      })
    } else emit(centers, width, anchor)
  }
  function emit(centers, width, anchor) {
    let prev = null
    for (let i = 0; i < steps; i++) {
      const pt = centers[i],
        t = i / (steps - 1)
      const tangent = centers[Math.min(i + 1, steps - 1)]
        .clone()
        .sub(centers[Math.max(i - 1, 0)])
        .normalize()
      const n = new Vector3(pt.x, Math.max(-15 * scale, pt.y - level), pt.z - front - 34 * scale).normalize()
      if (n.lengthSq() < 0.1) n.set(0, 1, 0)
      let across = tangent.clone().cross(n).normalize()
      if (prev && prev.dot(across) < 0) across.negate()
      if (prev) across.lerp(prev, 0.28).normalize()
      if (across.lengthSq() < 0.1) across.set(1, 0, 0)
      prev = across
      const w = width * scale * (0.64 + 0.46 * Math.sin(3.6 * t) + 0.18 * t) * (1 - 0.94 * t ** 4)
      const k = position.length / 3
      for (const side of [-1, 1]) {
        position.push(
          ...pt
            .clone()
            .addScaledVector(across, side * w)
            .toArray(),
        )
        normal.push(
          ...n
            .clone()
            .addScaledVector(across, 0.18 * side)
            .normalize()
            .toArray(),
        )
        uv.push(anchor + side * 0.009, 0.02 + 0.96 * t)
        joints.push(head, 0, 0, 0)
        weights.push(1, 0, 0, 0)
      }
      if (i) {
        if (tangent.clone().cross(across).dot(n) > 0) indices.push(k - 2, k, k - 1, k - 1, k, k + 1)
        else indices.push(k - 2, k - 1, k, k - 1, k + 1, k)
      }
    }
  }
  // A lock shares one bend and one main length. Its smaller ribbons
  // separate at the roots, gather on the bend and fan out at the tips.
  const part = fringe?.part != null ? Math.abs(fringe.part) : 14
  const line = 70 + 0.43 * ((fringe?.height ?? 76) - 76)
  const clearance = Math.min(40, templeClearance ?? 14)
  function lock(path, count, spread, width, loose = 0) {
    const phase = U(0, 6.28)
    for (let j = 0; j < count; j++) {
      const cross = spread * ((j + U(0.04, 0.96)) / count - 0.5)
      const up = U(-1, 1) * spread * 0.27
      const wave = U(0.3, 1.2),
        end = U(-1, 1) * spread
      const child = path.map(([x, d, h], i) => {
        const t = i / (path.length - 1),
          fork = t * t
        const width = 0.72 + 0.53 * Math.sin(t * 4.1) ** 2
        return [
          x +
            sweep *
              (up * (0.28 + 0.63 * t) +
                cross * 0.26 +
                wave * Math.sin(phase + 7 * t) * t +
                end * 0.36 * fork),
          d + cross * width + 1.7 * wave * Math.sin(phase + 5 * t) * t,
          h + up * width + cross * 0.24 + end * fork * 0.75,
        ]
      })
      ribbon(child, width * U(0.65, 1.21), loose)
    }
  }
  for (const sign of [-1, 1]) {
    const pt = (x, d, h) => [sign * x * sweep, d, h]
    // Crown. Stagger where the seam meets the hairline and let the
    // longer side pass over the upper forehead.
    for (let j = 0; j < 41; j++) {
      const d = -53 + (j + U(0.05, 0.95)) * 4
      const fore = smooth(48, 109, d),
        back = smooth(15, -48, d)
      const root = sign * part * (0.41 + 0.59 * fore) + U(-1, 4) + 2 * Math.sin(d * 0.12)
      const arch = 112 * Math.sqrt(Math.max(0.18, 1 - ((d - 37) / 105) ** 2))
      const loft = U(13, 17) + 2.0 * Math.sin(d * 0.12)
      const w = U(-5, 8),
        swing = U(-10, 11)
      const reachSide = 1 - 0.18 * back - 0.04 * fore
      const drop = reach + U(-20, 12) - sign * 2 - fore * 4 + back * 6
      const flick = U(-18, 18)
      lock(
        [
          pt(root, d - 11 * fore, arch - 5),
          pt(root + 6, d - 4 * fore, arch + 0.7 * loft),
          pt(38 + sign * 9 + w * 0.6, d + 8 * fore - back * 9 + U(-5, 5), arch + loft),
          pt((62 + sign * 7 + w * 0.46) * reachSide, d + 9 * fore - back * 8, arch * 0.86 + loft),
          pt((84 + w) * reachSide, d + 2 * fore - back * 6, arch * 0.58 + loft * 0.61),
          pt((91 + w) * reachSide, d + 3 - 8 * back + swing, arch * 0.28),
          pt((91 + w + swing * 0.43) * reachSide, d - 7 + swing, -drop * 0.08),
          pt((93 + w + flick * 0.26) * reachSide, d - 18 + swing, -drop * 0.5),
          pt((94 + w + flick * 0.63) * reachSide, d - 24 + swing, -drop * 0.8),
          pt((94 + w + flick) * reachSide, d - 19 + swing, -drop),
        ],
        8,
        12,
        U(1.55, 2.86),
      )
    }
    // Soft underlayer. Let some ear show through between longer locks.
    for (let j = 0; j < 16; j++) {
      const d = U(-55, 79),
        back = smooth(13, -68, d)
      const x = U(72, 81) - 20 * back,
        h = U(40, 77),
        w = U(-10, 9)
      const end = -reach + U(-19, 16)
      lock(
        [
          pt(x - 22, d + back * 15, h - 14),
          pt(x + 2, d - 4, h - 9),
          pt(x + 10, d - 10, 12),
          pt(x + 13 + w * 0.4, d - 11, -9),
          pt(x + 15 + w, d - 22, end * 0.69),
          pt(x + 11 + w, d - 31, end),
        ],
        8,
        11,
        U(1.5, 3.7),
      )
    }
    for (let j = 0; j < 10; j++) {
      const x = U(0, 64),
        d = U(-63, -46),
        w = U(-7, 9)
      lock(
        [
          pt(0.4 * x, d + 27, 53),
          pt(0.78 * x, d - 9, 55),
          pt(x * 1.12, -78 + w, 18),
          pt(x * 1.17, -76 + w, -18),
          pt(x * 1.13, -73 + w, -reach * 0.83),
          pt(x * 1.17, -56 + w, -reach - U(9, 33)),
        ],
        8,
        10,
        U(1.9, 3.5),
      )
    }
    // Sweep the sides from behind the part to the temple. The edge
    // changes direction as it meets the hairline, exposing short roots.
    for (let j = 0; j < 20; j++) {
      const f = (j + U(0, 1)) / 20,
        d = 90 + 38 * f
      const x = sign * part + U(-6, 6) + 2 * Math.sin(d * 0.36)
      const h = 98 - 22 * f + U(-4, 6),
        w = U(-7, 8)
      const curl = U(-8, 13),
        lift = U(6, 17),
        fling = U(-12, 11)
      const end = -reach * U(0.28, 1.05) + sign * 3
      const edge = d + fling
      lock(
        [
          pt(x, d - 19, h - 11),
          pt(x + 4, d + 3, h + lift * 0.5),
          pt(x + 19, d + 9, h + lift * 0.94),
          pt(40 + sign * 10 + w * 0.68, d + 8, h * 0.85 + lift),
          pt(60 + sign * 6 + w, d + 7, h * 0.71 + lift * 0.32),
          pt(74 + sign * 4 + w, d + 2, 36 + curl * 0.6),
          pt(84 + w, edge + 5, 10 + curl * 0.25),
          pt(84 + curl, edge - 3, end * 0.32),
          pt(93 + curl, edge - 13, end * 0.74),
          pt(95 + curl + w * 0.31, edge - 21, end),
        ],
        8,
        8.7,
        U(1.18, 2.14),
      )
    }
    // Individual shorter turns at the roots, then longer separated
    // wisps at the edge. Lift before turning away from the part.
    for (let j = 0; j < 13; j++) {
      const f = j / 12,
        x = sign * part + U(-12, 7),
        d = 110 + 23 * f
      const h = line + U(-3, 3) + 5 * (1 - f)
      const lift = U(6, 17),
        w = U(-6, 7),
        curl = U(-8, 11)
      const edge = 126 + U(-9, 8)
      const end = -reach * U(0.13, 1.05) + sign * 2
      lock(
        [
          pt(x, d - 20, h - 4),
          pt(x + 7, d + 2, h + 6),
          pt(x + 16, d + 10, h + lift),
          pt(35 + sign * 10 + w * 0.5, d + 13, h + lift * 0.44),
          pt(51 + sign * 5 + w, d + 13, 54 + w),
          pt(58 + sign * 4 + w, d + 8, 34 + curl),
          pt(67 + w, edge + 8, 11 + curl * 0.47),
          pt(71 + w + curl, edge, end * 0.39),
          pt(85 + curl, edge - 13, end * 0.84),
          pt(92 + curl + w, edge - 25, end),
        ],
        6,
        3.5,
        U(0.38, 1.04),
      )
    }
  }
  // Short, irregular hairs fill the edge and soften the turn into
  // the longer curtains. Each root starts inside the forehead surface.
  for (const sign of [-1, 1]) {
    const pt = (x, d, h) => [sign * x * sweep, d, h]
    for (let j = 0; j < 80; j++) {
      const f = j / 80,
        x = sign * part + (46 - sign * part) * f + U(-6, 3)
      const h = line + 1.7 * Math.sin(x * 0.28) + U(-4, 5) - 8 * f * f
      const d = 123 - 0.46 * (h - 70) - 0.006 * x * x
      const w = U(5, 15),
        bend = U(5, 14)
      ribbon(
        [
          pt(x - 2, d - 9, h - 6),
          pt(x, d - 1.4, h),
          pt(x + w * 0.48, d + 1, h + 3.6 + w * 0.1),
          pt(x + w, d - 2, h + bend),
          pt(x + w * 1.4, d - 13, h + bend - 2),
          pt(x + 1.7 * w, d - 28, h + bend - 6),
        ],
        U(0.08, 0.21),
      )
    }
  }
  // A broken outer layer crosses the main locks at a shallower angle.
  // Keep a few tapered ends near the temple instead of tucking them all
  // behind the cheek. Clear the eye even when the part is mirrored.
  for (const sign of [-1, 1]) {
    const pt = (x, d, h) => [sign * x * sweep, d, h]
    for (let j = 0; j < 11; j++) {
      const w = U(-5, 8)
      const h = line + U(3, 12),
        d = U(115, 130)
      const start = sign * part + U(-5, 13)
      const drop = U(-9, 0.67 * reach),
        x = 62 + sign * 4 + w
      const spread = U(3, 8),
        bend = U(-8, 8)
      lock(
        [
          pt(start, d - 24, h - 4),
          pt(start + 7, d, h + 4),
          pt(start + 17, d + 9, h + 11),
          pt(41 + sign * 9 + w, d + 16, h - 5),
          pt(x - 7, d + 17, 47 + w),
          pt(x, d + 15, 27 + w),
          pt(x + 5, d + 5, 12 + w),
          pt(x + 7 + bend, d - 8, 2 - drop * 0.28),
          pt(x + 13 + bend, d - 16, -drop * 0.67),
          pt(x + 22 + bend, d - 23, -drop),
        ],
        j % 3 ? 3 : 5,
        spread,
        U(0.5, 1.16),
        U(0.48, 0.93),
      )
    }
    for (let j = 0; j < 13; j++) {
      const d = U(7, 91),
        w = U(-7, 5),
        fork = U(-17, 14)
      const arch = 121 - 0.004 * (d - 40) ** 2
      lock(
        [
          pt(sign * part + U(-7, 6), d, arch - 23),
          pt(21 + sign * 9, d + 5, arch + 6),
          pt(43 + sign * 7, d + 18, arch + 2),
          pt(69 + w, d + 21, arch - 17),
          pt(84 + w, d + 18, arch - 36),
          pt(96 + w, d + 15, 49 + w),
          pt(100 + w, d + 1, 17 + w),
          pt(96 + w + fork * 0.37, d - 17, 2 + w),
          pt(102 + w + fork, d - 27, -reach * U(0.14, 0.74)),
        ],
        4,
        9,
        U(1, 2),
      )
    }
  }
  // Wisps over the brow originate at different points along the seam.
  // End some above the eye and let others follow the cheek.
  for (const sign of [-1, 1]) {
    const pt = (x, d, h) => [sign * x * sweep, d, h]
    for (let i = 0; i < 16; i++) {
      const f = i / 15,
        x = sign * part + U(-6, 8),
        d = 125 - 37 * f + U(-4, 2)
      const h = line + 23 * f + U(-4, 4),
        y = U(-5, 7)
      const side = U(55, 62) + sign * 5 + f * 24,
        arc = U(4, 12)
      const cut = U(-12, 1) * f + U(4, 20)
      lock(
        [
          pt(x, d - 25, h - 7),
          pt(x + 4, d - 4, h + 5),
          pt(x + 13, d + 7, h + arc),
          pt(27 + sign * 11, d + 15, h + arc * 0.86 + y),
          pt(40 + sign * 10, d + 21, h - 2 + y),
          pt(side - 9, d + 23, 49 + y + 9 * f),
          pt(side - 4, d + 23, 33 + y),
          pt(side - 2, d + 20, 22 + y),
          pt(side, d + 12, cut + 2),
          pt(side + 4, d + 6, cut),
        ],
        4,
        5.6,
        U(0.34, 0.81),
        U(0.76, 0.98),
      )
    }
  }
  if (locks.length) {
    fitLocks(locks, groom, report)
    for (const { points, width, anchor } of locks) {
      emit(
        points.map(([x, h, d]) => new Vector3(scale * x, level + scale * h, front + scale * (d + 34))),
        width,
        anchor,
      )
    }
  }
  const roots = rgb(spec.hair),
    ends = rgb(spec.tips ?? spec.hair)
  const pixels = new Uint8ClampedArray(256 * 256 * 3)
  for (let x = 0; x < 256; x++) {
    const tint = U(0.83, 1.05),
      boundary = U(0.18, 0.47)
    for (let y = 0; y < 256; y++) {
      const color = mix(roots, ends, smooth(0.018, boundary, y / 256))
      pixels.set(
        color.map((v) => v * tint),
        3 * (y * 256 + x),
      )
    }
  }
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    uv: new Float32Array(uv),
    joints: new Uint16Array(joints),
    weights: new Float32Array(weights),
    indices: new Uint32Array(indices),
    texture: png(pixels, 256),
  }
}
