import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import png from '../runtime/pngjs/png-sync.js'

// Generated portraits have different proportions from the rest mesh. Match
// landmarks on the canonical MHR head, before skinning or identity sculpting.
const looks = fileURLToPath(new URL('../looks/', import.meta.url))

function sampler(file, folder = join(looks, 'ren')) {
  const source = readFileSync(join(folder, file))
  if (source.length < 32 || source.readUInt32BE(16) * source.readUInt32BE(20) > 16777216)
    throw Error('Use a PNG portrait up to 16 megapixels.')
  const { data, width, height } = png.read(source, {})
  const sample = (u, v) => {
    const idx =
      4 *
      (Math.min(width - 1, Math.max(0, Math.round(u))) +
        Math.min(height - 1, Math.max(0, Math.round(v))) * width)
    return [data[idx], data[idx + 1], data[idx + 2]]
  }
  return Object.assign(sample, { width, height })
}

const ramp = (a, b, v) => Math.max(0, Math.min(1, (v - a) / (b - a)))
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const levels = [
  [148, 1240],
  [150.9, 1160],
  [153, 1078],
  [155, 956],
  [155.62, 913],
  [156.25, 872],
  [158.14, 771],
  [159.05, 736],
  [161.81, 584],
  [162.3, 560],
  [162.78, 535],
  [163.96, 491],
  [165, 406],
  [167.6, 210],
  [171, 52],
  [174, 12],
]

function portrait(face, x, y, z, under) {
  const r = Math.abs(x)
  const w = ramp(7.8, 10.7, z) * ramp(6.47, 5.53, r) * ramp(150.1, 151.65, y)
  if (!w) return under
  const i = levels.findIndex((p) => p[0] >= y)
  const [y1, t1] = levels[i],
    [y0, t0] = levels[i - 1]
  let v = t0 + (t1 - t0) * ramp(y0, y1, y)
  const nose = ramp(2.9, 0.95, r) * ramp(161, 159.7, y) * ramp(156.5, 158, y)
  const u = 633 + x * (51.3 + 5 * nose + 2.4 * ramp(158, 156, y))
  // Keep the portrait's pupils off the moving lids. The eyes have their own mesh.
  if (r > 1.52 && r < 4.96 && Math.abs(y - 162.3) < 0.85) {
    const falloff = Math.sqrt(Math.max(0, 1 - ((r - 3.2) / 1.77) ** 2))
    const upper = y > 162.3 + 0.04 * (r - 3)
    v = upper ? Math.min(v, 549 - 23 * falloff) : Math.max(v, 576 + 13 * falloff)
  }
  let texel = face(u, v)
  // Feather the canthi and limit vertical texture stretch inside the lid.
  const rim = ramp(0.78, 0.34, Math.abs(y - 162.27)) * ramp(1.27, 1.95, r) * ramp(5.1, 4.55, r)
  if (rim) {
    const sample = face(u + (y - 162.3) * 6, y > 162.27 ? 511 : 609)
    texel = mix(texel, sample, 0.52 * rim).map((value, i) => value * (1 - rim * [0.08, 0.16, 0.17][i]))
  }
  return mix(under, texel, w)
}

// Wrap the collar around the neck and let it rise toward the nape.
export function collarHeight(x, z) {
  return 150.65 - 3.1 * ramp(3.2, 9, z) * ramp(7, 1, x) + 0.65 * ramp(0, -6, z)
}

// Reuse the same anatomical projection on a calibrated front/profile sheet.
// Caller supplies pixels and measurements only. No filenames come from JSON.
export function identityMaps(folder) {
  const sheet = sampler('portrait.png', folder)
  const m = JSON.parse(readFileSync(join(folder, 'landmarks.json'), 'utf8'))
  const front = [m.hairlineY, m.browY, m.eyesY, m.noseBaseY, m.mouthY, m.chinY]
  const ordered = (values, max) =>
    values.every((v, i) => Number.isFinite(v) && v > 0 && v < max && (!i || v > values[i - 1]))
  if (
    !ordered(front, sheet.height) ||
    !ordered([m.profileEyeY, m.profileChinY], sheet.height) ||
    !ordered([m.pupilLeftX, m.pupilRightX, m.profileEyeX, m.profileEarX], sheet.width) ||
    !ordered([m.mouthWidth], sheet.width / 2)
  )
    throw Error('Check the front/profile pixel coordinates in landmarks.json.')
  const span = m.pupilRightX - m.pupilLeftX
  const center = (m.pupilRightX + m.pupilLeftX) * 0.5
  const rows = [0, 210, 480, 560, 771, 913, 1160, 1300]
  const dest = [0, ...front, m.chinY + 0.11 * sheet.height]
  return {
    face(u, v) {
      const i = Math.max(
        1,
        rows.findIndex((y) => y >= v),
      )
      const row = dest[i - 1] + (dest[i] - dest[i - 1]) * ramp(rows[i - 1], rows[i], v)
      const mouth = ramp(830, 913, v) * ramp(1015, 913, v)
      const scale = ((1 - mouth) * span) / 329 + (mouth * m.mouthWidth) / 278
      // Taper sampling to the jaw silhouette so background pixels never
      // project down the side of the chin.
      const taper = ramp(878, 1175, v) ** 1.4
      const offset = (u - 633) * scale * (1 - 0.42 * taper)
      const rowLift = span * 0.21 * taper * (offset / (span * 0.58)) ** 2
      return sheet(center + offset, row - rowLift)
    },
    profile(u, v) {
      const x = m.profileEyeX + ((u - 298) * (m.profileEarX - m.profileEyeX)) / 432
      const y = m.profileEyeY + ((v - 547) * (m.profileChinY - m.profileEyeY)) / 547
      // Use a second skin sample at the neck instead of dragging one
      // border texel down the jaw. Profile shadows follow the sloping jaw.
      const h = m.profileChinY - m.profileEyeY
      const jaw = m.profileChinY - h * 0.36 * ramp(322, 635, u)
      const neck = sheet(m.profileEarX + (x - m.profileEarX) * 0.25, m.profileChinY + (y - jaw) * 0.3)
      return mix(sheet(x, y), neck, ramp(jaw - h * 0.17, jaw - h * 0.02, y))
    },
  }
}

// Move a portrait to another complexion. The portrait's own tone maps exactly to
// the target. Only brightness is remapped, along the target hue. Scaling each
// channel on its own clipped red first and turned light faces green or grey.
// The leftover colour keeps lips and freckles. Brows and lashes stay dark.
export function skinTint(source, target) {
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  const lit = luma(source),
    goal = luma(target)
  const lighter = goal > lit
  const neutral = Math.min(1.15, goal / lit)
  return (c) => {
    const l = luma(c),
      shade = l / lit
    const level =
      lighter && l > lit ? (255 - ((255 - l) * (255 - goal)) / (255 - lit)) / goal : lighter ? shade ** 0.85 : shade
    const detail = ramp(0.16, 0.58, shade)
    return c.map((v, i) => {
      const skin = target[i] * level + (v - source[i] * shade) * 0.8
      return Math.max(0, Math.min(255, v * neutral * (1 - detail) + skin * detail))
    })
  }
}

export function racingSurface(base, spec, identity) {
  const { face, profile } =
    spec.look === 'ren'
      ? { face: sampler('face.png'), profile: sampler('profile.png') }
      : identityMaps(identity ?? join(looks, spec.look === 'mack' ? 'mack' : 'imani'))
  // Scale only the projected colour. The procedural scalp, neck and arms
  // are already painted in the target tone and must not be tinted twice.
  const source = { ren: [188,131,94], imani: [153,83,51], mack: [136,81,55] }[spec.look]
  const recolor = source && skinTint(source, spec.skin.slice(1).match(/../g).map((v) => parseInt(v, 16)))
  const project = sample => !recolor ? sample : (u,v)=>recolor(sample(u,v))
  const front = project(face), sideMap = project(profile)
  const leather = sampler('jacket.png')
  const accent = spec.accent
    .slice(1)
    .match(/../g)
    .map((s) => parseInt(s, 16))
  const cloth = (x, y) => {
    const rgb = leather(x, y)
    if (spec.look === 'ren') return rgb
    const t = ramp(24, 79, rgb[0] - rgb[1])
    return t
      ? mix(
          rgb,
          accent.map((k) => (k * rgb[0]) / 201),
          t,
        )
      : rgb
  }
  return (x, y, z, u, v, arm) => {
    const r = Math.abs(x)
    const collar = collarHeight(r, z) - y
    if (collar < 0) {
      const under = base(x, y, z, u, v)
      const sideU = Math.min(1060, Math.max(351, 841 - z * 46.8))
      const sideV = Math.min(1110, 547 + (162.3 - y) * 47.4)
      const side = sideMap(sideU, sideV)
      const sideWeight =
        Math.max(ramp(4.1, 6.2, r), ramp(9, 6, z)) *
        ramp(-4.5, -1, z) *
        ramp(147.5, 151.5, y) *
        (1 - ramp(163.2, 166.25, y) * ramp(6.3, 7.2, r))
      const temple = ramp(162.7, 165.8, y) * ramp(4.8, 6.45, r) * ramp(2.5, 6, z)
      return mix(portrait(front, x, y, z, mix(under, side, sideWeight)), [38, 28, 23], temple * 0.77)
    }
    if (r > 52) {
      const glove = cloth(370 + (((y + 20) * 6) % 130), 755 + (z + 7) * 10)
      return mix(glove, [19, 16, 18], r < 53 ? 0.83 : 0.46)
    }
    if (y < 96) {
      // Wrap the jacket's lower leather panels onto the legs. Articulate the
      // padded knees and boot straps separately so they read from a distance.
      const center = 9 + 0.095 * (94 - y)
      const a = r - center,
        track = a + 0.12 * z
      const thigh = cloth(450 + Math.min(126, Math.abs(70 + a * 12)), 626 + (96 - y) * 10)
      const calf = cloth(443 + Math.min(143, Math.abs(65 + a * 13)), 715 + (48 - y) * 10)
      let fabric = mix(y > 52 ? thigh : calf, [11, 17, 27], 0.33)
      if (track > 4.38 && track < 5.06) fabric = cloth(411, 426 + y * 0.55)
      if (Math.abs(track - 4) < 0.05) fabric = [160, 131, 109]
      const knee = Math.hypot(a / 6.4, (y - 49.4) / 7.7)
      if (knee < 1 && z > -2) {
        const panel = cloth(412 + 10 * a, 172 + (49 - y) * 6)
        fabric = knee > 0.9 ? [25, 22, 22] : mix(panel, [25, 22, 22], 0.25)
      }
      if (y > 69 && y < 84 && a > -0.7 && z > 0) {
        const seam = a - 0.08 * (y - 75)
        if (seam < 5.3) fabric = cloth(424 - 16 * seam, 756 + (84 - y) * 17)
      }
      if (y < 22) {
        const boot = cloth(344 + Math.min(199, Math.abs(66 + a * 13)), 1080 + Math.min(78, (23 - y) * 4.5))
        fabric = mix(boot, [12, 11, 12], 0.53)
        if (y > 18 && y < 20.8) fabric = cloth(401 + a * 7, 458)
        if (Math.abs(y - 13) < 1.18 || Math.abs(y - 16.3) < 1.18) {
          fabric = cloth(23 + Math.min(92, Math.abs(a * 14)), 1162 + 24 * (y - Math.round(y / 3.25) * 3.25))
        }
        if (y < 3.8) fabric = y > 3.5 ? [85, 76, 62] : [19, 17, 16]
      }
      return fabric
    }
    // Separate the sleeve and torso at the shoulder weights. Compress the
    // fabric to the collar and let the sides wrap away from the front seam.
    const side = Math.sign(x)
    const edge = Math.max(0, r - 10)
    const a = Math.min(302, Math.abs(x) * 15.3 + Math.min(43, edge * 3.4))
    const b = Math.min(1174, Math.max(112 + edge * 13, 124 + (148 - y) * 20.25))
    let body = cloth(627 + side * a, b)
    const back = cloth(413 + ((r * 11 + y * 0.55) % 121), 611 + (149 - y) * 7.7)
    if (z < 4) body = mix(back, body, ramp(-0.6, 4, z))
    if (collar < 4.75 && r < 12) {
      const arc = Math.atan2(x, z + 0.8) * 8
      const stripe = cloth(627 + Math.max(-102, Math.min(102, arc * 10)), 83 + collar * 14)
      const stitch = Math.abs(collar - 0.68) < 0.087 && Math.cos(arc * 10) > -0.75
      const edge = stitch ? [185, 146, 114] : collar < 0.28 ? [23, 21, 24] : stripe
      body = mix(body, edge, ramp(4.75, 3.7, collar) * ramp(12, 9, r))
    }
    const dist = Math.max(0, (r - 18) * 0.72 + (144 - y) * 0.72 + z * 0.17)
    const along = Math.min(1, dist / 49)
    const across = Math.max(-1, Math.min(1, (z + 3 - dist * 0.24) / 6.2))
    const sx = 327 - 277 * along + 46 * across
    const sleeve = cloth(side > 0 ? 1254 - sx : sx, 205 + along * 952)
    const weight = Math.max(ramp(0.2, 0.79, arm), ramp(17, 22, r) * ramp(117, 123, y))
    return mix(body, sleeve, weight)
  }
}
