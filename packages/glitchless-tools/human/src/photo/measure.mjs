import { likeness } from './likeness.mjs'
import { portraitDetails } from './portrait.mjs'
import { measureGroom } from './groom.mjs'
import { noseProfile } from './nose.mjs'
import { fitContour } from './contour.mjs'
import { fitOrbits } from './orbit.mjs'
import { multiView, selectViews } from './multiview.mjs'
import { layeredCut, measureHair } from './segment.mjs'
import { readFaces, landmarkFrame } from './detect.mjs'

import { clamp, smooth, bell } from './math.mjs'
export { clamp, smooth, bell }
export const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t)
export const scale = (a, f) => a.map((v) => v * f)
export const rgb = (hex) =>
  hex
    .slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16))
const hex = (a) =>
  '#' +
  a
    .map((v) =>
      Math.round(clamp(v, 0, 255))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
const light = ([r, g, b]) => 0.28 * r + 0.58 * g + 0.14 * b
const median = (a) => a.sort((u, v) => u - v)[a.length >> 1]
function patch(view, x, y, r = 0.04) {
  const colors = []
  for (let i = -2; i <= 2; i++)
    for (let j = -2; j <= 2; j++) colors.push(view.sample(x + (i * r) / 2, y + (j * r) / 2))
  return [0, 1, 2].map((k) => median(colors.map((c) => c[k])))
}

// Work in units of interocular distance. Remove roll in the sampler and
// foreshortening in measurements. Mesh Z has no absolute metric scale.
export function measure(face) {
  const { p, id, width, height } = face
  const frame = landmarkFrame(p, width, height)
  if (!frame) throw Error('Photo ' + id + ' needs a closer view with both eyes visible.')
  const { cx, cy, cz, a, b, distance, yaw, cos, sin, unit } = frame
  const pts = p.map(([x, y, z]) => [
    ((x - cx) * a + (y - cy) * b) / unit,
    ((y - cy) * a - (x - cx) * b) / unit,
    (z - cz) / unit,
  ])
  const sample = (x, y) => face.rgb(cx + unit * (a * x - b * y), cy + unit * (b * x + a * y))
  const span = (i, j) => (pts[j][0] - pts[i][0]) * cos + (pts[j][2] - pts[i][2]) * sin
  const mouth = mix(pts[13], pts[14], 0.5)
  const gap = Math.max(0, pts[14][1] - pts[13][1])
  const tip = pts[1],
    base = pts[2],
    chin = pts[152]
  if (!(tip[1] > 0.08 && tip[1] < 1.1 && mouth[1] > tip[1] && chin[1] > mouth[1] && chin[1] < 2.55))
    throw Error('Check the crop in photo ' + id + '. Include forehead, eyes, lips and chin.')
  const view = {
    id,
    pts,
    unit,
    cos,
    sin,
    sample,
    inside: (x, y) => {
      const u = cx + unit * (a * x - b * y),
        v = cy + unit * (b * x + a * y)
      return u >= 0 && v >= 0 && u < width - 1 && v < height - 1
    },
    yaw,
    tip,
    base,
    chin,
    mouth,
    gap,
    span,
    room: (height - cy) / unit - chin[1],
    width: width / unit,
    quality: Math.sqrt(Math.min(distance, 330)) * cos ** 2,
    nose: span(98, 327),
    lips: span(61, 291),
    lipHeight: pts[17][1] - pts[0][1] - gap,
    chinWidth: span(172, 397),
    breadth: span(234, 454),
  }
  // Skin patches avoid brows, eyes and the mouth. Shade is normalized between views.
  const colors = [10, 151, 9, 50, 280, 101, 330, 123, 352]
    .map((i) => {
      const [x, y] = pts[i]
      return patch(view, x, y, 0.046)
    })
    .filter((c) => light(c) > 14)
  if (colors.length < 4) throw Error('More even light is needed in photo ' + id + '.')
  view.skin = [0, 1, 2].map((k) => median(colors.map((c) => c[k])))
  const middle = light(view.skin)
  // A frame crosses both the bridge and the temples. Ignore a lone
  // dark brow, eyelash, or shadow under the eyes.
  function dark(x, y, range) {
    for (let j = -range; j <= range; j += 0.018) if (light(sample(x, y + j)) < middle * 0.46) return true
    return false
  }
  const noseX = pts[168][0]
  const bridge = dark(noseX, -0.052, 0.08)
  const rims = [-1, 1].map(
    (side) =>
      [0.22, 0.36, 0.5, 0.64, 0.78].filter((x) => dark(noseX * 0.55 + x * side * cos, -0.166, 0.09)).length,
  )
  view.glasses = bridge && Math.min(...rims) >= 2 && rims[0] + rims[1] >= 6
  const hair = []
  for (let i = -2; i <= 2; i++) {
    const x = pts[10][0] + i * 0.115
    for (let v = 0.69; v < 1.5; v += 0.03) {
      const c = patch(view, x, -v)
      if (light(c) < middle * 0.54 && light(c) > 2) {
        hair.push([v, c])
        break
      }
    }
  }
  view.hairline = hair.length >= 3 ? median(hair.map((z) => z[0])) : null
  view.hair = view.hairline
    ? scale(patch(view, pts[10][0], -view.hairline - 0.09), 0.86)
    : scale(view.skin, 0.25)
  if (light(view.hair) < 6) view.hair = scale(view.skin, 0.21)
  const under = patch(view, chin[0], chin[1] - 0.074, 0.052)
  const moust = patch(view, ...mix(base, pts[0], 0.58).slice(0, 2))
  view.beard = clamp((0.93 - (light(under) * 0.64 + light(moust) * 0.36) / middle) * 1.5)
  return view
}

export function combine(views, { glasses = 'auto', shirt = false } = {}, all = views, hasProfiles = false) {
  const compare = (a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0)
  const [front, other] = [...views].sort((a, b) => Math.abs(a.yaw) - Math.abs(b.yaw) || compare(a, b))
  if (Math.abs(front.yaw) > 0.57) throw Error('Include one straight-on photo with both eyes visible.')
  const value = (v) => v.quality / (1 + v.gap * 8)
  const [neutral, second] = [...views].sort((a, b) => value(b) - value(a) || compare(a, b))
  const grin =
    all.length === 2
      ? neutral.gap > second.gap
        ? neutral
        : second
      : [...all].sort((a, b) => b.gap - a.gap || compare(a, b))[0]
  const bodyView = all
    .filter((v) => Math.abs(v.yaw) <= 0.57)
    .sort((a, b) => b.room - a.room || compare(a, b))[0]
  if (shirt && (bodyView.room < 4.5 || bodyView.width < 3.5))
    throw Error('For --shirt include a front view down to the waist or omit --shirt.')
  const frac = clamp(other.quality / (front.quality + other.quality), 0.23, 0.58)
  const pair = (k) => front[k] * (1 - frac) + other[k] * frac
  const width = pair('breadth'),
    jaw = pair('chinWidth'),
    nose = pair('nose')
  const unit = (x) => Math.round(clamp(x, -1, 1) * 1000) / 1000
  const features = {
    jaw: unit((jaw - 1.63) * 2.9),
    cheeks: unit((width - 2.05) * 3 + 0.14),
    noseWidth: unit((nose - 0.53) * 7),
    noseDepth: unit((pairDepth(views) - 0.69) * 3.2),
    lips: unit((neutral.lipHeight - 0.282) * 4.1),
  }
  const side = views.some((v) => v.glasses)
  const frames = glasses === 'auto' ? side : glasses === 'black'
  const hairline = neutral.hairline ?? second.hairline ?? 0.99
  const skin = mix(neutral.skin, second.skin, 0.31)
  // Reduce a strong color cast only when the second view corroborates it.
  // Match chromaticity at the original luminance so the shirt stays unchanged.
  if (Math.abs(neutral.yaw - second.yaw) > 0.13 && light(second.skin) > 22) {
    const relative = scale(second.skin, light(skin) / light(second.skin))
    for (let k = 0; k < 3; k++) skin[k] += clamp(relative[k] - skin[k], -12, 12) * 0.53
  }
  const trim = (n, a, b) => Math.round(clamp(n, a, b))
  const defaults = {
    name: 'Portrait',
    look: 'photo',
    features,
    body: {
      height: 178,
      headSize: 12,
      frame: trim((jaw - 1.59) * 154, -48, 55),
      neckWidth: trim((jaw - 1.59) * 88, -24, 25),
    },
    skin: hex(scale(skin, 0.9 - 0.112 * smooth(143, 231, light(skin)))),
    hair: hex(mix(neutral.hair, second.hair, 0.5)),
    cut: hairline > 1.03 ? 'buzz' : 'crop',
    stubble: Math.round(clamp(neutral.beard * 0.98 + second.beard * 0.5) * 100) / 100,
    iris: hex(scale(skin, 0.325)),
    suit: '#272d39',
    accent: '#4d565d',
  }
  const warnings = ['Profile, hair and body measurements are approximate.']
  if (!hasProfiles && all.length === 2 && Math.abs(neutral.yaw - second.yaw) < 0.13)
    warnings.push('Similar angles. Add a three-quarter view for depth.')
  if (neutral.gap > 0.14) warnings.push('A relaxed mouth was unavailable. Resting lips are estimated.')
  if (Math.min(front.unit, other.unit) < 68) warnings.push('One face is small. Try a closer crop.')
  const report = {
    front: front.id,
    rest: neutral.id,
    expression: grin.gap > 0.105 ? grin.id : null,
    glasses: frames,
    shirt: shirt ? bodyView.id : null,
    warnings,
  }
  return { defaults, neutral, second, grin, frames, hairline, report, shirt: shirt ? bodyView : null }
}
function pairDepth(views) {
  return views.reduce((s, v) => s - (v.tip[2] * v.cos) / 2, 0)
}
// Use patches on both sides. A single point at the waist can land on a
// hanging shirt tail, belt, hand or the gap between the legs.
export function outfit(view) {
  const { chin, room, skin } = view
  const patches = (side, widths, heights) =>
    heights
      .filter((y) => room > y + 0.32)
      .flatMap((y) => widths.map((x) => patch(view, chin[0] + side * x, chin[1] + y, 0.22)))
      .filter((c) => light(c) > 3)
  const legs = [-1, 1].flatMap((s) => patches(s, [0.95, 1.38], [11.05, 11.7, 12.45, 13.25]))
  const pants =
    legs.length >= 4 ? [0, 1, 2].map((i) => Math.round(clamp(median(legs.map((c) => c[i])), 20, 223))) : null
  const resemblesSkin = (c) => {
    const exposure = light(c) / light(skin)
    return (
      exposure > 0.44 &&
      exposure < 1.36 &&
      c.every((n, i) => Math.abs(n - exposure * skin[i]) < Math.max(11, light(c) * 0.152))
    )
  }
  const bare = [-1, 1].every((s) => {
    const samples = patches(s, [2.86, 3.16, 3.46], [5.3, 5.95, 6.6, 7.25, 7.9])
    return samples.filter(resemblesSkin).length >= Math.max(4, samples.length * 0.35)
  })
  return { sleeves: bare ? 'short' : 'long', pants }
}

// Five pairs of brow landmarks per eye, ordered from the nose to the temple.
export const brows = [
  [
    [107, 55],
    [66, 65],
    [105, 52],
    [63, 53],
    [70, 46],
  ],
  [
    [336, 285],
    [296, 295],
    [334, 282],
    [293, 283],
    [300, 276],
  ],
]
export const browX = [15, 26.5, 38, 47, 53]
export function facialMeasurements(a, b, views = []) {
  // A tilted front photo can lower the brows and compress the lower lip.
  // Use the median across clear landmarks to limit the influence of any
  // one pose. Leave eyelid opening and mouth corners with the resting pair.
  const clear = views.filter((v) => v.unit >= 72 && Math.abs(v.yaw) < 0.87)
  const consensus = (values, base, limit) => {
    const mid = Math.floor(values.length / 2)
    values.sort((x, y) => x - y)
    const estimate = (values[mid] + values[values.length - 1 - mid]) / 2
    return base + clamp(estimate - base, -limit, limit) * 0.82
  }
  const visible = clear.filter((v) => !v.glasses)
  const sample = (v, i, k) => v.pts[i][k] * 64
  const lids = (v, top, bottom) => sample(v, bottom, 1) - sample(v, top, 1)
  const brow = brows.map((side) =>
    side.map(([i, j], k) => {
      const height = (v) => -32 * (v.pts[i][1] + v.pts[j][1])
      const pair = 0.73 * height(a) + 0.27 * height(b)
      const h = visible.length < 3 ? pair : consensus(visible.map(height), pair, 3.6)
      return clamp(h * 1.08 - 5.62, [7, 8.5, 9.3, 8.5, 7][k], [22, 24, 25, 24, 22][k])
    }),
  )
  const eyes = [
    [159, 145],
    [386, 374],
  ].map(([i, j]) => clamp((0.76 * lids(a, i, j) + 0.24 * lids(b, i, j)) / 10.1, 0.82, 1.23))
  const corners = [61, 291].map((i) => clamp((a.mouth[1] - a.pts[i][1]) * 64, -3, 6))
  const shape = { brow, eyes, corners }
  if (clear.length >= 3) {
    const width = a.breadth * 0.53 + b.breadth * 0.47
    shape.breadth = consensus(
      clear.map((v) => v.breadth),
      width,
      0.13,
    )
    // lipHeight already excludes the gap. Ignore broad smiles and speech.
    const lips = clear.filter((v) => v.gap < 0.12 && v.lips <= a.lips * 1.14)
    if (lips.length >= 3)
      shape.lipHeight = consensus(
        lips.map((v) => v.lipHeight),
        a.lipHeight,
        0.06,
      )
  }
  return shape
}

// Sample both iris annuli, avoiding the pupil, outer sclera and specular reflections.
function iris(view) {
  const colors = []
  for (const i of [468, 473]) {
    const [u, v] = view.pts[i]
    for (const sign of [-1, 1])
      for (const dx of [0.043, 0.059, 0.07])
        for (const dy of [0.005, 0.02, 0.032]) {
          const c = view.sample(u + sign * dx, v + dy)
          if (light(c) > 8 && light(c) < Math.max(60, light(view.skin) * 0.66)) colors.push(c)
        }
  }
  if (colors.length < 8) return null
  const tone = [0, 1, 2].map((k) => median(colors.map((c) => c[k])))
  const gain = clamp(145 / light(view.skin), 0.53, 1.48)
  return tone.map((c) => clamp(c * gain, 18, 128))
}

// Estimate color relative to nearby skin, independently on each side.
// Reject glare, deep cast shadows and lenses. Let lighting supply the rest.
export function lowerLidTone(views, index) {
  let weight = 0
  const tint = [0, 0, 0]
  for (const v of views) {
    if (v.glasses || v.unit < 80 || Math.abs(v.yaw) > 0.69) continue
    const [x, y] = v.pts[index]
    const under = patch(v, x, y + 0.103, 0.043)
    const cheek = patch(v, x, y + 0.29, 0.063)
    const ratio = light(under) / Math.max(1, light(cheek))
    if (!(ratio > 0.57 && ratio < 1.16) || Math.min(...cheek) < 12) continue
    const w = Math.min(v.unit / 170, 1) * (1 - smooth(0.04, 0.6, x * v.sin))
    for (let k = 0; k < 3; k++) tint[k] += w * clamp(under[k] / cheek[k] - ratio, -0.08, 0.08)
    weight += w
  }
  return tint.map((c) => c / Math.max(1, weight))
}

export async function photoFit(paths, options) {
  const faces = await readFaces(paths)
  const profiles = faces.filter((f) => f.outline)
  const views = faces.filter((f) => !f.outline).map((f) => ({ ...measure(f), digest: f.digest }))
  const fit = combine(views.length === 2 ? views : selectViews(views), options, views, profiles.length > 0)
  if (options?.gnm) fit.gnmViews = views
  const single = views.length === 1
  const surfaces = single ? [fit.neutral] : [fit.neutral, fit.second]
  fit.lowerLids = [145, 374].map((i) => lowerLidTone(surfaces, i))
  const firstIris = iris(fit.neutral)
  const pupil = firstIris ?? iris(fit.second)
  fit.report.face = {
    method: 'landmarks',
    irisPhoto: firstIris ? fit.neutral.id : pupil ? fit.second.id : null,
    maskedFrames: surfaces.filter((v) => v.glasses).map((v) => v.id),
  }
  const result = multiView(views, profiles, fit)
  fit.depth = result.correction
  if (result.report.method === 'multi-view') fit.cameraViews = views
  fit.report.geometry = result.report
  if (single)
    fit.report.warnings.push(
      'Only one view can supply facial color. The profile guides depth. An additional three-quarter view helps with cheek detail.',
    )
  if (paths.length > 2 && result.report.method === 'two-view fallback')
    fit.report.warnings.push(
      'Similar angles. Depth uses the two-view fit. Add a three-quarter view or a clear side profile.',
    )
  fit.shape = facialMeasurements(
    fit.neutral,
    fit.second,
    fit.report.geometry?.method === 'multi-view' ? views : [],
  )
  fit.nose = noseProfile(profiles)
  if (fit.nose) fit.report.face.noseProfile = { photos: fit.nose.photos, samples: fit.nose.rows.length }
  fit.contour = fitContour(views)
  fit.report.face.contour = {
    method: fit.contour ? 'silhouette bands' : 'landmark fallback',
    photos: fit.contour?.photos ?? [],
  }
  const orbit = fitOrbits(views, fit.shape, brows)
  if (orbit) {
    fit.shape.brow = orbit.brow
    fit.shape.lids = orbit.lids
    fit.shape.iris = orbit.iris
  }
  if (fit.cameraViews) portraitDetails(fit, views)
  fit.report.face.likeness = likeness(fit,views)
  fit.report.face.eyeFit = {
    method: orbit ? 'lid contours' : 'landmark fallback',
    photos: orbit?.photos ?? [],
  }
  if (!orbit)
    fit.report.warnings.push(
      'Eye contours are estimated. Include a sharp front view with open eyes, clear brows and no glasses if available.',
    )
  if (!pupil) fit.report.warnings.push('Iris color could not be sampled. Check the estimated eye color.')
  if (fit.report.face.maskedFrames.length === surfaces.length)
    fit.report.warnings.push('The skin behind the glasses is estimated in every color view.')
  if (pupil) fit.defaults.iris = hex(pupil)
  const hairViews = [...surfaces, ...views.filter((v) => !surfaces.includes(v))]
  const segments = await measureHair([...hairViews, ...profiles.map((v) => v.outline.hairView)])
  const masks = segments.slice(0, surfaces.length)
  const sides = segments.slice(hairViews.length)
  // With only one color view, require independent evidence of long hair in
  // the side silhouette. Only the color view supplies root and tip colors.
  const layers = layeredCut(
    masks,
    sides.some((s) => s?.long),
  )
  if (layers) {
    const clearances = sides.flatMap((s) => (s?.clearance != null ? [s.clearance] : []))
    if (clearances.length) {
      fit.templeClearance = clamp(median(clearances) * 64, 0, 49)
    }
    const lines = masks.flatMap((m, i) => (m?.parting ? [{ ...m.parting, view: surfaces[i] }] : []))
    if (lines.length) {
      const best = lines.sort((a, b) => Math.abs(a.view.yaw) - Math.abs(b.view.yaw))[0]
      const parts = lines.flatMap((m) => (m.part == null ? [] : [m.part]))
      const center = parts.length ? parts.reduce((s, v) => s + v, 0) / parts.length : null
      fit.fringe = {
        height: clamp(best.height, 56, 92),
        part: center != null && parts.every((v) => Math.abs(v - center) < 10) ? center : null,
      }
    }
    fit.defaults.cut = 'layers'
    fit.defaults.hair = hex(layers.roots)
    fit.defaults.tips = hex(layers.tone)
    fit.defaults.drop = Math.round(layers.drop * 100) / 100
    fit.defaults.sweep = Math.abs(fit.fringe?.part) > 6 ? Math.sign(fit.fringe.part) : layers.sweep
    fit.report.warnings.push(
      'Layered hair approximates the silhouette. Check the part and ends against the photos.',
    )
  } else if (!masks.length) {
    fit.report.warnings.push('Hair segmentation is unavailable. Using the short hair estimate.')
  }
  fit.groom = measureGroom(
    segments.slice(0, hairViews.length),
    hairViews,
    !!layers,
    sides.map((s, i) => ({ rows: s?.rows, id: profiles[i].id, digest: profiles[i].digest })),
  )
  if (fit.groom?.cut) fit.defaults.cut = fit.groom.cut
  fit.report.hair = {
    method: fit.groom ? 'signed silhouette' : layers ? 'segmentation' : 'hairline',
    ...(fit.groom && { front: fit.groom.front, profile: fit.groom.profile?.id ?? null }),
    ...(fit.groom?.cut && {
      photos: fit.groom.photos,
      curl: fit.groom.curl,
      crown: Math.round((100 * fit.groom.crown) / 64) / 100,
      hairline: Math.round((100 * fit.groom.line) / 64) / 100,
    }),
    suggested: fit.defaults.cut,
    ...(fit.fringe
      ? {
          hairline: Math.round((100 * fit.fringe.height) / 64) / 100,
          part: fit.fringe.part == null ? null : Math.round((100 * fit.fringe.part) / 64) / 100,
        }
      : {}),
    ...(fit.templeClearance != null
      ? { templeClearance: Math.round((100 * fit.templeClearance) / 64) / 100 }
      : {}),
    // Left and right as seen in each photo. Heights are relative to eye level.
    views: masks.map((m, i) => ({
      photo: surfaces[i].id,
      belowEyes: m?.extent.map((n) => Math.round(n * 100) / 100) ?? null,
    })),
  }
  if (fit.shirt) {
    fit.outfit = outfit(fit.shirt)
    fit.report.sleeves = fit.outfit.sleeves
    fit.report.trouserColor = fit.outfit.pants ? hex(fit.outfit.pants) : null
    fit.report.warnings.push('Sleeves and trouser color are estimates. Fabric repeats over a fitted outfit.')
  }
  return fit
}
