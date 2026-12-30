import { clamp, smooth, bell, mix, scale, rgb } from './measure.mjs'

import { browAt, register } from './registration.mjs'

// Distance along the upper arm in the canonical A pose. Use the same
// boundary for cloth thickness and pigment, even when the arm moves.
export function exposedArm(outfit, x, y, arm, hand) {
  if (!outfit) return 0
  const palm = smooth(0.001, 0.14, hand)
  const along = 0.72 * (Math.abs(x) - 18) + 0.695 * (145 - y)
  const cuff = outfit.sleeves === 'short' ? 18 : 40.5
  return Math.max(palm, smooth(0.08, 0.5, arm) * smooth(cuff - 0.6, cuff + 0.13, along))
}

export const shirtHem = (r, z) => 88.75 + 3.8 * smooth(4, 20, r) + 0.65 * Math.sin(z * 0.37 + r * 0.19)

export function photoSurface(base, spec, fit) {
  const { neutral, second, shape } = fit
  const a = register(neutral, shape),
    b = second === neutral ? null : register(second, shape)
  const evidence = fit.report.face?.likeness?.facialHair
  const density = clamp(spec.stubble / Math.max(.2,fit.defaults.stubble))
  const tuft = (evidence?.chin ?? 0)*density
  const upper = (evidence?.upper ?? 0)*density
  const skin = rgb(spec.skin),
    hair = rgb(spec.hair)
  const lowerTones = fit.lowerLids.map((tint) => skin.map((v, i) => v * (0.968 + 0.4 * tint[i])))
  const lipColor = mix(skin, [149, 55, 67], 0.51)
  const shadow = mix(hair, scale(skin, 0.46), 0.59)
  const lens = (view, eye, nose) => (view.glasses ? Math.max(eye, nose) : 0)
  const orbitTone = (y) => bell((162.3 - y) / 2.2)
  function complexion(x, y, z, u, v) {
    const r = Math.abs(x)
    const under = base(x, y, z, u, v)
    const jaw = smooth(149.6, 151.25, y - 0.067 * r * r)
    const mask = smooth(5.86, 10.03, z) * smooth(7.06, 5.27, r) * jaw * smooth(168.2, 166.63, y)
    if (!mask) return under
    const seed = Math.sin(u * 13.753 + v * 28.743) * 3813.55
    const noise = seed - Math.floor(seed) - 0.5
    const region = (cx, cy, w, h) => bell((r - cx) / w) * bell((y - cy) / h)
    const lid = Math.hypot((r - 3.2) / 1.48, (y - 162.29 - 0.06 * (r - 3.2)) / 0.492)
    const brow =
      bell((y - browAt(shape.brow, x) + noise * 0.13) / 0.35) * smooth(0.9, 1.9, r) * smooth(5.81, 4.07, r)
    const cheek = region(4.45, 159.8, 1.67, 1.92)
    const round = region(0, 159.1, 1.48, 1.17)
    const edge = region(1.18, 158.26, 0.44, 0.235)
    const mouth = region(0, 155.72, 3.15, 1.56)
    const seam = 155.705 + 0.002 * r * r
    const line = y - seam - 0.1 * bell((r - 0.59) / 0.48)
    const lip = smooth(
      1.13,
      0.75,
      Math.hypot(r / 2.58, line / ((line > 0 ? 0.69 : 0.83) * clamp(neutral.lipHeight / 0.246, 0.78, 1.29))),
    )
    const eyeZone = smooth(158.06, 159.65, y - 0.035 * r) * smooth(166.7, 165.31, y)
    const bridge = smooth(159.14, 160.35, y) * smooth(1.92, 0.94, r) * smooth(165.1, 163.1, y)
    const outsideEye = smooth(0.99, 1.52, lid)
    // Very little confidence at the silhouette. In a turned view the
    // far cheek and jaw can map onto hair, clothing or background.
    const inside = smooth(1.02, 0.76, Math.hypot(r / 6.37, Math.max(0, 159.6 - y) / 9.79))
    const stamp =
      inside *
      (1 - 0.74 * region(0, 158.52, 2.72, 1.13)) *
      (1 - 0.6 * smooth(5, 6.5, r)) *
      (1 - 0.42 * smooth(153, 150, y)) *
      (1 - (fit.cameraViews ? 0.65 : 0) * region(2.9, 156.4, 1.1, 1.58))
    const smile = smooth(157.66, 156.55, y) * smooth(153.83, 154.8, y) * smooth(3.6, 2.56, r)
    const primary = a(x, y),
      secondary = b ? b(x, y) : primary
    const weight = (v, c) => c[0] * (1 - lens(v, eyeZone, bridge)) * (1 - smooth(0.032, 0.13, v.gap) * smile)
    const w1 = weight(neutral, primary),
      w2 = b ? weight(second, secondary) * 0.48 : 0
    const total = w1 + w2
    // Keep the registered brow. Suppress the second, displaced shadows that
    // can otherwise get baked into the lid fold and inner socket.
    const shadowBand = region(3.2, 163.75, 2.49, 0.85)
    const orbitMask = 1 - 0.7 * shadowBand * (1 - brow) - 0.41 * region(1.19, 164.1, 0.72, 1.21)
    const lowerLid = region(3.17, 160.98 + 0.073 * (r - 3.14) ** 2, 2.1, 1.11) * smooth(162.24, 161.58, y)
    const fade =
      clamp(total * 1.41) * stamp * outsideEye * (1 - 0.57 * region(4.8, 161.25, 1.55, 0.97)) * orbitMask
    // Suppress hard cast shadows and specular highlights, retaining local variation.
    const c = skin.map((k, i) => {
      const d = (w1 * primary[1 + i] + w2 * secondary[1 + i]) / Math.max(0.0001, total)
      // A lit cheek and the cast shadow just below a lid are only a few
      // pixels apart. Compress isolated extremes while leaving fine color variation.
      const raw = clamp(d, 0.46 - 0.15 * brow, 1.28)
      const residual = raw - 1
      const reflectance = raw + lowerLid * (0.067 * Math.tanh(7.6 * residual) - residual)
      return (
        k *
        (1 +
          fade *
            (reflectance - 1) *
            (0.765 + 0.24 * cheek + 0.11 * brow + 0.19 * mouth + 0.04 * orbitTone(y)))
      )
    })
    const orbit = region(3.16, 162.25, 2.3, 1.15)
    const fold = region(3.18, 163.14 - 0.157 * (r - 3.23) ** 2, 1.49, 0.118)
    const tear = region(3.22, 161.64 + 0.115 * (r - 3.2) ** 2, 1.44, 0.142)
    const inner = region(1.91, 162.12, 0.44, 0.29)
    const trough = region(3.1, 160.96 - 0.05 * (r - 3.1) + 0.14 * (r - 3.1) ** 2, 1.24, 0.275)
    const crease = region(2.15 + 0.42 * (158 - y), 156.94, 0.19, 1.24)
    const beard =
      smooth(154.65, 151.75, y - 0.184 * r * r) * smooth(149.71, 150.89, y) * smooth(6.87, 5.15, r)
    const moustache = region(0.75, 156.98 - 0.065 * r * r, 2.18, 0.46) * smooth(3.34, 1.88, r)
    const goatee = region(0, 154.12, 1.06, 0.47)
    const whiskers = clamp((0.85 * beard + 1.1 * moustache + 0.57 * goatee) * spec.stubble) * (1 - lip)
    let color = scale(
      c,
      1 -
        0.102 * orbit -
        0.13 * region(1.74, 163.35, 0.93, 1.3) -
        0.245 * fold -
        0.048 * trough -
        0.09 * crease -
        0.45 * edge -
        0.065 * region(0, 157.83, 0.52, 0.41),
    )
    color = mix(
      color,
      scale(skin, 0.28),
      brow * clamp((fit.report?.face?.browTrace ? 0.91 : 0.55) + 0.52 * noise),
    )
    const flush =
      0.124 * cheek +
      0.18 * round +
      0.116 * orbit * (1 - 0.64 * lowerLid) +
      0.045 * tear +
      0.17 * inner +
      0.011 * region(3.12, 161.36, 1.47, 0.46)
    color = mix(color, [skin[0] * 1.04, skin[1] * 0.57, skin[2] * 0.51], flush)
    // Keep a low-contrast transition between thinner lower lid skin and cheek.
    color = mix(color, lowerTones[Number(x > 0)], lowerLid * 0.28)
    const goateeWeight =
      region(0, 151.63, 3.35-2.1*tuft, 1.62) * smooth(0.22, 0.58, spec.stubble) * (1 + 1.38 * (fit.chinShade ?? 0))
    color = mix(color, shadow, clamp(whiskers * (0.54 + noise * 1.47) + goateeWeight * (0.93 + noise)))
    // Paint in anchor space so the follicles move with the lip and chin.
    // Concentrate the hair at the chin only for a corroborated small patch.
    if (tuft || upper || evidence?.jaw) {
      const strand = Math.sin(69*x+8*y+3*Math.sin(y*4+x*9))*.095 + noise*.49
      const chin = smooth(153.18,151.73,y-.09*r*r+strand*.9) * smooth(2.3,1.14,r+.26*strand) * smooth(149.8,150.8,y)
      const arch = region(1.08,157.03-.105*r*r,1.8,.33) * smooth(3,1.95,r)
      const edge = smooth(.02,.58,r) * (1-lip)
      const hairMask = (chin*tuft*1.53 + upper*arch*edge*1.35 + density*beard*(evidence?.jaw??0)*.58)
      color = mix(color,hair,clamp(hairMask*(.87+strand)))
    }
    const upperLip = smooth(-0.18, 0.36, line)
    const pigment = fit.lipRatio == null ? lipColor : mix(lipColor, skin, 0.64 * upperLip)
    const tone = 0.95 + 0.084 * smooth(0.12, -0.56, line) + ((fit.lipRatio ?? 1) - 1) * upperLip
    if (fit.lipTint) {
      // Transfer local reflectance, never an open smile or an illumination gradient.
      const relative = mix(fit.lipTint[1],fit.lipTint[0],upperLip)
      const tint = skin.map((k,i)=>k*relative[i])
      const finish = mix(scale(pigment,tone),tint,.83)
      color=mix(color,finish,lip*.76)
    } else color = mix(color, scale(pigment, tone), 0.57 * lip)
    const lipRidge = Math.sin(38 * x + 0.67 * Math.sin(81 * x) + line * Math.sin(21 * x)) * 0.04 * lip
    color = scale(
      color,
      1 + lipRidge - 0.137 * bell((y - seam) / 0.112) * smile - 0.066 * region(0, 154.45, 1.95, 0.29),
    )
    const grain = noise * clamp(skin[0] * 0.137, 12, 29) - 16 * smooth(0.476, 0.5, noise) * (cheek + round)
    return mix(
      under,
      color.map((k) => k + grain * (1 - 0.54 * lowerLid - 0.21 * cheek)),
      mask,
    )
  }
  const fabric = fit.shirt
  return (x, y, z, u, v, arm, hand) => {
    const collar =
      y -
      151.08 +
      3.28 * smooth(6.2, 1, Math.abs(x)) * smooth(3.2, 9, z) -
      0.88 * smooth(5.1, 10.5, Math.abs(x))
    if (collar > 0) return complexion(x, y, z, u, v)
    if (!fabric) return base(x, Math.min(y, 148), z, u, v)
    // Only a central swatch below the neck is sampled, repeated on the
    // back and sleeves. No photograph or head card is stored in the GLB.
    const r = Math.abs(x)
    if (exposedArm(spec.outfit, x, y, arm, hand) > 0.35) return scale(skin, 1 - 0.11 * smooth(9, -3, z))
    if (y < 17) return scale([32, 32, 35], 0.65 + 0.38 * smooth(2, 6, y))
    const woven =
      0.98 + 0.033 * Math.sin(26 * x + 1.4 * z) * Math.cos(31 * y) + 0.02 * Math.cos(9 * z + 32 * x)
    const hem = y - shirtHem(r, z)
    if (hem < 0) {
      return scale(spec.outfit.pants ?? [54, 53, 58], woven * (1 - 0.11 * bell((r - 9) / 1.14)))
    }
    const fold = (x) => 1 - Math.abs(((x + 12) % 2) - 1)
    const tx = 2.86 * fold(0.5 + (x + 0.097 * z) / 42) - 1.43
    const ty = fold((155 - y + 1.6 * Math.sin(x / 9)) / 53)
    let cloth = fabric.sample(
      fabric.chin[0] + tx,
      fabric.chin[1] + 1.92 + ty * Math.min(5.6, fabric.room - 2.18),
    )
    if (r < 1.1 && arm < 0.1 && z > 2) {
      const button = Math.hypot(x, ((y - 90) % 8) - 4)
      cloth = mix(cloth, [191, 145, 73], smooth(0.53, 0.41, button))
      if (r > 0.94) cloth = scale(cloth, 0.58)
    }
    const band = smooth(-4.6, -3.8, collar) * smooth(11.6, 7.2, r)
    return scale(
      cloth,
      woven * (0.965 - 0.146 * band - 0.18 * bell((collar + 3.95) / 0.13) - 0.22 * bell((hem - 0.48) / 0.12)),
    )
  }
}
