import { isSportswear } from './wardrobe/presets.mjs'
import { capEdge, capLift } from './photo/groom.mjs'
import { crc32, deflateSync } from 'node:zlib'
import { photoSurface, exposedArm, shirtHem } from './photo/surface.mjs'
import { racingSurface, collarHeight } from './ren.mjs'

const clamp = (n) => Math.min(1, Math.max(0, n))
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const bell = (x, y) => Math.exp(-x * x - y * y)
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const tint = (a, t) => [a[0] * t, a[1] * t, a[2] * t]
const rgb = (hex) =>
  hex
    .slice(1)
    .match(/../g)
    .map((v) => parseInt(v, 16))
const noise = (x, y) => {
  let n = Math.imul(x, 73856093) ^ Math.imul(y, 19349663)
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

// All masks use the canonical body in centimetres. They follow the same vertices
// across changes of identity, height, limb length and animation.
export function hairline(signed, y, z, offset = 0, cap) {
  const x = Math.abs(signed)
  const side = smooth(4.8, 6.9, x)
  const nape = smooth(5, -2.3, z) * (12 - 6 * side)
  const temple = side * (3.4 + 2.5 * bell((z - 7.1) / 1.25, 0))
  const ear = smooth(5.8, 7, x) * bell((z - 3) / 3.3, (y - 159) / 4)
  const edge =
    y -
    167.8 -
    offset * smooth(2, 8, z) +
    nape +
    temple +
    (offset ? 0.14 : 0.28) * Math.sin(1.6 * x) -
    14 * ear
  return cap ? capEdge(cap, signed, y, z, edge) : edge
}

// A single continuous outer shell avoids intersections between skin and the suit.
export function fitSurface(body, model, { cut, look, features = {}, outfit, hairlineOffset, cap, wardrobe }) {
  const p = model.positions.slice()
  for (let i = 0; i < body.vertexCount; i++) {
    const k = 3 * i,
      x = Math.abs(body.anchor[k]) * 100,
      y = body.anchor[k + 1] * 100,
      z = body.anchor[k + 2] * 100
    let depth = 0
    const collar = look !== 'sport' ? collarHeight(x, z) : 149
    if (y < collar && isSportswear(wardrobe)) {
      // Leave the upper body at anatomical depth under the separately fitted panels.
      depth = 0.0025 * smooth(100, 94, y) * (1 - body.regions.arms[i])
    } else if (y < collar) {
      const cuff = smooth(collar, collar - 1.2, y)
      const palm = smooth(0, 0.8, body.regions.hands[i])
      depth = (0.006 + 0.006 * bell((y - 103) / 18, x / 31)) * cuff * (1 - 0.9 * palm)
      depth += 0.004 * bell((y - 145.8) / 1.35, x / 9)
      if (look !== 'sport' && y > 92 && x < 53) {
        const hem = smooth(92, 97, y) * smooth(53, 47, x)
        const crease = Math.sin(y * 1.46 + z * 0.48 + 2 * Math.sin(x * 0.61))
        const sleeve = body.regions.arms[i]
        depth += hem * cuff * (0.009 + 0.0045 * crease * (0.27 + 0.73 * sleeve))
        depth += hem * 0.012 * bell((y - collar + 1.65) / 1.08, x / 10)
        depth -= 0.005 * bell((x - 16) / 5, (y - 146) / 3.8)
        depth += 0.008 * bell((y - 98) / 2.7, x / 28)
      }
      depth += 0.003 * Math.cos((y + x * 0.35) * 1.75) * bell((y - 109) / 6, x / 20)
      if (outfit && y < 101) {
        // A casual shirt hangs over the waistband. Shape trouser folds
        // diagonally and widen the ankle below the calf.
        const hem = y - shirtHem(x, z)
        const insideLeg = smooth(2, 9, x)
        const leg = smooth(95, 75, y) * smooth(13, 19, y)
        const ripple = Math.sin(0.79 * y + z * 0.45 + 0.91 * x + Math.sin(x * 0.33))
        depth += 0.013 * smooth(-0.35, 1.38, hem) * smooth(98, 93, y) + 0.0045 * bell((hem - 0.64) / 1.12, 0)
        depth += insideLeg * leg * (0.011 + 0.011 * smooth(46, 23, y) + 0.005 * bell((y - 49) / 7, 0))
        depth +=
          leg *
          (0.0028 * ripple * bell((y - 46) / 11, 0) +
            0.004 * Math.sin(1.38 * y - 0.45 * z + 0.3 * x) * bell((y - 22) / 7, 0))
      } else if (look !== 'sport' && y < 96) {
        const d = x - 9 - 0.095 * (94 - y)
        depth += 0.012 * bell(d / 7, (y - 49.4) / 7) * smooth(-2, 4, z)
        depth += 0.005 * Math.sin(y * 1.1 + z * 0.4) * bell((y - 45) / 12, 0)
        depth += 0.006 * bell((y - 73) / 15, d / 8)
        depth += 0.009 * smooth(22, 19, y) + 0.004 * bell((y - 20) / 1.4, 0)
      }
      if (outfit) depth *= 1 - exposedArm(outfit, x, y, body.regions.arms[i], body.regions.hands[i])
      if (y < 20) {
        // Round the boot over the toe box and keep the sole on the floor.
        depth += 0.006 * smooth(20, 10, y)
        const toe = smooth(1, 9, z)
        p[k + 1] += 0.026 * toe * smooth(0, 3.4, y)
        p[k + 2] += 0.014 * toe
      }
    } else if (cut !== 'shaved' && x < 8.2) {
      const signed = body.anchor[k] * 100
      const scalp = smooth(0, 1.7, hairline(signed, y, z, hairlineOffset, cap)) * smooth(7.95, 7, x)
      const lift = cap
        ? capLift(cap, signed, y, z)
        : cut === 'crop'
          ? 0.003 + 0.012 * smooth(164, 171, y)
          : 0.001
      depth = scalp * (lift + 0.0014 * noise(body.baseIndex[i], 33))
    }
    if (y > 149 && y < 165) {
      // Local sculpt offsets in metres. Leave the eye rims fixed so the
      // fitted globes and moving eyelids still meet across different faces.
      const side = Math.sign(body.anchor[k])
      const front = smooth(6.8, 10.5, z)
      const nose = front * bell((y - 158.6) / 1.61, x / 1.95)
      const lips = front * bell((y - 155.6) / 0.87, x / 2.73)
      const cheek = smooth(5, 9, z) * bell((y - 159.5) / 1.85, (x - 4.55) / 1.84)
      const jaw = smooth(1, 6, z) * bell((y - 153) / 2.96, (x - 5) / 2.8)
      p[k] +=
        side *
        (0.005 * jaw * (features.jaw ?? 0) +
          0.003 * cheek * (features.cheeks ?? 0) +
          0.005 * nose * smooth(0, 0.93, x) * (features.noseWidth ?? 0))
      p[k + 2] +=
        0.0045 * nose * (features.noseDepth ?? 0) +
        0.0032 * cheek * (features.cheeks ?? 0) +
        0.0037 * lips * (features.lips ?? 0)
      p[k + 1] += 0.0017 * lips * Math.tanh((y - 155.62) * 4) * (features.lips ?? 0)
    }
    for (let j = 0; j < 3; j++) p[k + j] += depth * model.normals[k + j]
    p[k + 1] = Math.max(0, p[k + 1])
  }
  // Smooth out individual toes under the leather, using welded neighbours
  // so the UV cuts do not open during smoothing.
  const links = new Map()
  for (let i = 0; i < body.indices.length; i++) {
    const a = body.indices[i],
      b = body.indices[i % 3 === 2 ? i - 2 : i + 1]
    if (body.anchor[a * 3 + 1] > 0.105 || body.anchor[a * 3 + 2] < 0.01) continue
    const id = body.baseIndex[a]
    if (!links.has(id)) links.set(id, { copies: new Set(), neighbours: [] })
    links.get(id).copies.add(a)
    links.get(id).neighbours.push(b)
  }
  const source = p.slice()
  for (let pass = 0; pass < 18; pass++) {
    source.set(p)
    for (const { copies, neighbours } of links.values()) {
      for (const v of copies) {
        const w = 0.86 * smooth(0.01, 0.073, body.anchor[v * 3 + 2])
        for (let k = 0; k < 3; k++) {
          let sum = 0
          for (const n of neighbours) sum += source[3 * n + k]
          p[3 * v + k] += w * (sum / neighbours.length - source[3 * v + k])
        }
      }
    }
  }
  return p
}

function painter(spec) {
  const skin = rgb(spec.skin),
    hair = rgb(spec.hair),
    suit = rgb(spec.suit),
    accent = rgb(spec.accent)
  const trim = [220, 226, 218],
    rubber = [21, 26, 35],
    panel = mix(suit, rubber, 0.63)
  const lip = mix(skin, [149, 55, 55], 0.5)
  return (x, y, z, u, v) => {
    const side = Math.sign(x),
      grain = noise(u, v) - 0.5
    x = Math.abs(x)
    if (y > 148.2) {
      const scalp = hairline(x * side, y, z, spec.hairlineOffset, spec.cap)
      if (spec.cut !== 'shaved' && scalp + grain * 0.38 > 0) {
        const fade = smooth(0, spec.cut === 'buzz' ? 3 : 1.45, scalp) * smooth(7.9, 7.2, x)
        const locks = Math.sin(x * 28 + z * 8 + Math.cos(y * 2) + 6 * Math.sin(z + 0.3 * x)) * 0.13
        const coverage =
          spec.look === 'photo'
            ? smooth(-0.05, spec.cap ? 0.84 + 4.2 * smooth(169.4, 165, y) + 1.15*spec.cap.curl*smooth(4.65,6.66,x) : 0.88, scalp + grain * 0.35) *
              smooth(7.8, 7.1, x)
            : fade * 0.79 + 0.21 * noise(u, v)
        return mix(skin, tint(hair, 1 + grain * 1.1 + locks), coverage)
      }
      let base = tint(skin, 1 + grain * 0.095 - 0.19 * smooth(153, 148, y))
      if (z < 7.5) return tint(base, 1 - 0.19 * smooth(6.8, 8.5, x))
      const cheek = bell((x - 4.3) / 2.6, (y - 159.7) / 1.9)
      const nose = bell(x / 1.1, (y - 159) / 1)
      base = mix(base, [192, 69, 55], 0.19 * cheek + 0.2 * nose)
      if (noise(u >> 1, v >> 1) > 0.968) base = tint(base, 1 - 0.15 * (cheek + nose))
      const socket = bell((x - 3.15) / 2.1, (y - 162.4) / 1.05)
      const eyelid = Math.hypot((x - 3.2) / 1.46, (y - 162.3 - 0.065 * (x - 3.2)) / 0.52)
      const nostril = bell((x - 0.79) / 0.39, (y - 158.16) / 0.24)
      base = tint(base, 1 - 0.24 * socket - 0.5 * smooth(1.18, 0.95, eyelid) - 0.64 * nostril)
      const arch = 164.35 - 0.125 * (x - 3.38) ** 2 + 0.13 * Math.sin(x * 2)
      const brow = smooth(1.1, 0.56, Math.hypot((x - 3.28) / 2.28, (y - arch + grain * 0.18) / 0.36))
      base = mix(base, hair, brow * (0.86 + 0.41 * grain))
      const beard =
        Math.max(
          smooth(157.3, 154.5, y - 0.11 * x * x) * smooth(7.55, 9.75, z),
          bell(x / 2.4, (y - 156.5) / 0.62),
        ) * smooth(149, 151.5, y)
      base = mix(base, hair, beard * spec.stubble * (0.58 + 0.75 * grain))
      const seam = 155.59 + 0.035 * x * x + 0.095 * Math.exp(-((x - 0.67) ** 2) / 0.14)
      const lips = Math.hypot(x / 2.56, (y - seam) / (y > seam ? 0.56 : 0.66))
      if (lips < 1.17 && z > 12.45) {
        const shade = 1 - 0.24 * smooth(seam - 0.2, seam + 0.25, y) - 0.38 * bell((y - seam) / 0.088, 0)
        base = mix(base, tint(lip, shade + grain * 0.08), smooth(1.12, 0.85, lips))
      }
      return base
    }
    // Zipper, shoulder yoke, piping, articulated knees, gauntlets and boot soles.
    let c = suit
    if (x > 46) {
      const band = x - 0.38 * z
      c = band > 48 ? rubber : band > 46 ? accent : panel
    } else if (y > 102) {
      const arm = x > 22 || (x > 16.5 && y < 131)
      const lane = arm ? x - 0.86 * (y - 120) : 139.5 - y + 0.47 * x
      const edge = arm ? 23 : 7.2
      if (lane < edge) c = accent
      if (lane < edge - 8) c = panel
      if (Math.abs(lane - edge - 1.75) < 0.43) c = trim
      if (y > 144.7 && x < 10) c = y > 147.25 ? accent : rubber
      if (arm && (lane > 33 || x > 38)) c = panel
      if (arm && Math.abs(lane - 35) < 1) c = accent
      if (!arm && x > 12 + 0.08 * (y - 103)) c = panel
      if (x < 0.61 && z > 4) c = x < 0.13 ? [118, 127, 131] : rubber
      if (side > 0 && z > 7 && x > 5 && x < 10 && Math.abs(y - 128.4) < 1.4) {
        if ((x + 0.45 * y) % 1.62 < 0.94) c = trim
      }
    } else {
      const outer = x - 0.086 * (90 - y)
      c = outer > 14 ? suit : panel
      if (outer > 15.6 && outer < 16.35 && y > 22) c = accent
      if (y > 97.4) c = y < 98.3 ? accent : rubber
      if (Math.abs(y - 50) < 7 && z > -3) c = rubber
      if (y < 21) c = y > 19 ? accent : rubber
      if (y < 13 && z > 1 && y > 3.2) c = panel
      if (y < 3.35) c = rubber
    }
    return tint(c, 1 + 0.1 * grain + ((u + 2 * v) % 4 === 0 ? 0.035 : -0.01))
  }
}

function uint(n) {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(n)
  return out
}

function chunk(type, payload) {
  const block = Buffer.concat([Buffer.from(type), payload])
  return Buffer.concat([uint(payload.length), block, uint(crc32(block))])
}

// Green-channel roughness for the portrait atlas. Keep melanin independent
// from surface oil. Break up highlights on the cheeks, smooth nose and lips.
function faceFinish(x, y, z, lip, u, v) {
  const r = Math.abs(x)
  const front = smooth(6.4, 11, z)
  const b = (cx, cy, w, h) => bell((r - cx) / w, (y - cy) / h)
  const nose = b(0, 159.84, 1.8, 2.77)
  const brow = b(0, 165.15, 4.82, 2.75)
  const cheek = b(4.09, 160.1, 1.95, 1.44)
  const beard = b(2.85, 152.8, 3.41, 2.88)
  const lids = b(3.14, 162.4, 1.65, 0.85)
  const shine =
    front * (0.134 * nose + 0.069 * brow + 0.023 * cheek + 0.028 * lids + 0.154 * lip - 0.063 * beard)
  return Math.round(
    255 * (0.48 - shine + 0.014 * Math.sin(0.38 * u + 0.7 * Math.cos(0.8 * v)) * Math.sin(0.4 * v)),
  )
}

// Bake the fitted look once into ordinary sRGB, including a gutter for mipmaps.
export function texture(body, spec, ao, identity) {
  const size = spec.look !== 'sport' ? 4096 : 2048
  const pixels = new Uint8ClampedArray(size * size * 3)
  const covered = new Uint8Array(size * size)
  const skin = spec.look !== 'sport' ? new Uint8Array(size * size) : null
  const sports = isSportswear(spec.wardrobe)
  const complexion = rgb(spec.skin)
  const paint =
    spec.look === 'photo'
      ? photoSurface(painter(spec), spec, identity)
      : spec.look !== 'sport'
        ? racingSurface(painter(spec), spec, identity)
        : painter(spec)
  const { indices, anchor } = body
  const tex = body.uv.map((t) => t * size - 0.5)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    const ax = tex[2 * a],
      ay = tex[2 * a + 1],
      bx = tex[2 * b],
      by = tex[2 * b + 1],
      cx = tex[2 * c],
      cy = tex[2 * c + 1]
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    if (Math.abs(det) < 1e-8) continue
    const x0 = Math.ceil(Math.min(ax, bx, cx)),
      x1 = Math.max(ax, bx, cx)
    const y0 = Math.ceil(Math.min(ay, by, cy)),
      y1 = Math.max(ay, by, cy)
    for (let v = y0; v <= y1; v++)
      for (let u = x0; u <= x1; u++) {
        const p = ((by - cy) * (u - cx) + (cx - bx) * (v - cy)) / det
        const q = ((cy - ay) * (u - cx) + (ax - cx) * (v - cy)) / det
        if (p < 0 || q < 0 || p + q > 1) continue
        const pos = (k) =>
          (anchor[a * 3 + k] * p + anchor[b * 3 + k] * q + anchor[c * 3 + k] * (1 - p - q)) * 100
        const j = u + size * v
        const arms = body.regions.arms
        const arm = arms[a] * p + arms[b] * q + arms[c] * (1 - p - q)
        const hands = body.regions.hands
        const hand = spec.outfit ? hands[a] * p + hands[b] * q + hands[c] * (1 - p - q) : 0
        let color
        if (sports && pos(1) <= collarHeight(Math.abs(pos(0)), pos(2))) {
          const x = Math.abs(pos(0)), y = pos(1)
          const throat = bell(x / 6.4, (y-147.8)/4.5)
          const collarbone = bell((x-8)/6, (y-142.4-0.21*x)/0.78)
          const warm = bell((x-35)/4, (y-114)/5)
          const mottling = (noise(u>>2,v>>2)-.5)*.035 + (noise(u>>4,v>>4)-.5)*.018
          const crease = bell(x/1.4,(y-135)/6) + .48*bell((x-8)/6,(y-143.6-.21*x)/.92)
          const shade = .94 - 0.19*throat - .085*crease + 0.055*collarbone + (noise(u,v)-0.5)*0.12 + mottling
          color = tint(mix(complexion, [139,57,41], .13*warm), shade)
        } else color = paint(pos(0), pos(1), pos(2), u, v, arm, hand)
        // The projected face describes closed lips. Inside the parted
        // edges use a darker lining with a glancing, moist highlight.
        let lip = 0
        if (
          (spec.dialogue || spec.look === 'photo') &&
          Math.abs(pos(1) - 155.7) < 1 &&
          Math.abs(pos(0)) < 2.7 &&
          pos(2) > 12.1
        ) {
          const x = pos(0),
            y = pos(1) - 155.71 + 0.022 * x * x
          const inset = 13.96 - 0.202 * x * x - pos(2)
          lip = smooth(1.06, 0.64, Math.hypot(x / 2.6, y / (y < 0 ? 0.71 : 0.47)))
          color = mix(
            color,
            [64, 13, 20],
            (spec.look === 'photo' ? 0.36 : 0.87) * lip * smooth(-0.07, 0.27, inset),
          )
        }
        const visibility = ao ? ao[a] * p + ao[b] * q + ao[c] * (1 - p - q) : 1
        const intensity = spec.look === 'photo' && pos(1) > 150 ? 1 - (1 - visibility) * 0.45 : visibility
        pixels.set(ao ? tint(color, intensity) : color, 3 * j)
        if (skin && (sports || pos(1) > collarHeight(Math.abs(pos(0)), pos(2))))
          skin[j] =
            (spec.look === 'photo' || sports) ?
               (sports && pos(1)>165 ? Math.max(faceFinish(pos(0), pos(1), pos(2), lip, u, v), 224*smooth(166,168,pos(1))) :
               faceFinish(pos(0), pos(1), pos(2), lip, u, v) +
               (identity?.report?.face?.likeness ? 11 + 63*smooth(166,170,pos(1)) : 0)) : 1 + Math.round(lip * 100)
        covered[j] = 1
      }
  }
  for (let pass = 1; pass <= 6; pass++) {
    for (let i = size; i < covered.length - size; i++) {
      if (covered[i]) continue
      for (const n of [i - 1, i + 1, i - size, i + size]) {
        if (!covered[n] || covered[n] > pass) continue
        pixels.copyWithin(i * 3, n * 3, n * 3 + 3)
        if (skin) skin[i] = skin[n]
        covered[i] = pass + 1
        break
      }
    }
  }
  return { color: png(pixels, size), ...(skin && detailMaps(pixels, skin, size, spec.look === 'photo' || sports)) }
}

export function eyeTexture(hex, detailed, dynamic = false) {
  const iris = rgb(hex),
    size = 256,
    pixels = new Uint8ClampedArray(size * size * 3)
  for (let i = 0; i < size * size; i++) {
    const x = ((i % size) + 0.5) / size - 0.5,
      y = (Math.floor(i / size) + 0.5) / size - 0.5
    const r = Math.hypot(x, y)
    const streak = 0.12 * Math.sin(Math.atan2(y, x) * 85) + 0.2 * noise(i, 67)
    const color = tint(iris, 0.72 + streak + 0.13 * Math.cos(r * 50))
    const sclera = tint([181, 166, 156], 1 - 0.4 * smooth(0.18, 0.43, r) - 0.28 * smooth(0.02, -0.18, y))
    const ring = mix(color, [25, 18, 16], smooth(0.147, 0.172, r))
    const eye = mix(mix([12, 9, 8], ring, smooth(0.069, 0.077, r)), sclera, smooth(0.169, 0.18, r))
    if (detailed) {
      const angle = Math.atan2(y, x)
      const fibers = 0.14 * Math.sin(angle * 127 + 31 * r) + 0.08 * Math.sin(angle * 198 - 21 * r)
      const rim = 1 - 0.5 * smooth(0.133, 0.175, r)
      const pigment = tint(color, (1.25 + fibers + 0.26 * bell((r - 0.092) / 0.034, 0)) * rim)
      const irisColor = mix([9, 6, 5], pigment, smooth(0.066, 0.074, r))
      const white = mix(sclera, [143, 83, 69], 0.47 * smooth(0.25, 0.44, r))
      const surface = mix(irisColor, tint(white, 0.9), smooth(0.173, 0.192, r))
      const highlight = smooth(0.02, 0.009, Math.hypot(x - 0.044, y + 0.032))
      pixels.set(
        mix(tint(surface, 1 - 0.37 * smooth(0.055, -0.1, y)), [209, 222, 227], dynamic ? 0 : 0.78 * highlight),
        i * 3,
      )
    } else
      pixels.set(mix(eye, [255, 253, 238], smooth(0.028, 0.012, Math.hypot(x - 0.057, y + 0.034))), i * 3)
  }
  return png(pixels, size)
}

export function png(pixels, size, height = size) {
  const stride = size * 3
  const rows = Buffer.alloc((stride + 1) * height)
  for (let v = 0; v < height; v++) {
    const start = v * (stride + 1)
    rows[start] = 1 // PNG Sub filter
    for (let x = 0; x < stride; x++) {
      const j = v * stride + x
      rows[start + x + 1] = pixels[j] - (x >= 3 ? pixels[j - 3] : 0)
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(size), uint(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(rows, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// Infer fine grain and stitches from local color changes. Avoid imprinting
// large lighting gradients. Normals use glTF's +Y tangent space convention.
function detailMaps(color, skin, width, photo) {
  const size = width / 2,
    n = size * size
  const height = new Uint8Array(n)
  const normal = new Uint8ClampedArray(3 * n),
    roughness = new Uint8ClampedArray(3 * n)
  for (let i = 0; i < n; i++) {
    const source = 2 * (i % size) + 2 * width * Math.floor(i / size)
    let luma = 0
    for (const j of [source, source + 1, source + width, source + width + 1]) {
      luma += color[j * 3] + 2 * color[j * 3 + 1] + color[j * 3 + 2]
    }
    height[i] = luma / 16
    if (!luma) continue
    const grain = noise(i, 717) - 0.5
    const value = skin[source]
      ? photo
        ? skin[source]
        : 211 - height[i] * 0.37 - (skin[source] - 1) * 0.68
      : 215 - height[i] * 0.53
    roughness[i * 3 + 1] = value + grain * (photo && skin[source] ? 34 : 22)
  }
  for (let i = 0; i < n; i++) {
    const base = height[i]
    const slope = (a, b) =>
      Math.max(-0.24, Math.min(0.24, ((height[a] || base) - (height[b] || base)) * 0.003))
    const x = slope(i - 1, i + 1),
      y = slope(i + size, i - size)
    const factor = 127.5 / Math.hypot(x, y, 1)
    normal[3 * i] = 127.5 + x * factor
    normal[3 * i + 1] = 127.5 + y * factor
    normal[3 * i + 2] = 127.5 + factor
  }
  return { normal: png(normal, size), roughness: png(roughness, size) }
}
