import { actingAt, actingShapes } from './acting.mjs'
import { emotions } from './emotion.mjs'

// Seconds from the start of a take. Each key describes the peak of a lip
// gesture, so a closure can anticipate the onset of an audible consonant.
// Values: jaw degrees, rounding, upper lip, lower lip, seal, spread, tongue.
const poses = {
  rest: [-0.34, 0, 0, 0, 0, 0, 0],
  M: [-0.78, 0.05, 0, 0, 0.92, 0, 0],
  F: [1.6, 0.04, 0.23, 0, 0.63, 0.08, 0],
  T: [2.0, 0.02, 0.18, 0.12, 0, 0.1, 0.55],
  S: [1.55, 0.1, 0.24, 0.13, 0, 0.22, 0],
  SH: [2.4, 0.41, 0.17, 0.1, 0, 0.02, 0.09],
  L: [3.25, 0.03, 0.19, 0.13, 0, 0.08, 0.95],
  R: [3.05, 0.36, 0.08, 0.1, 0, 0, 0.17],
  O: [5.6, 0.68, 0.1, 0.12, 0, 0, 0],
  U: [2.8, 0.68, 0.02, 0.05, 0, 0, 0],
  A: [7.15, 0.03, 0.34, 0.25, 0, 0.17, 0.05],
  AH: [4.98, 0.09, 0.14, 0.24, 0, 0.04, 0.05],
  E: [4.65, 0, 0.31, 0.19, 0, 0.38, 0.04],
  I: [2.55, 0, 0.245, 0.15, 0, 0.46, 0.05],
  TH: [2.88, 0.03, 0.18, 0.1, 0, 0.04, 0.75],
}
export const speechShapes = Object.keys(poses)
export function checkDialogue(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Expected a dialogue object.')
  for (const k of Object.keys(data))
    if (!['duration', 'mouth', 'head', 'eyes', 'blinks', 'emotions'].includes(k))
      throw Error('Unknown dialogue field: ' + k)
  const end = data.duration
  if (!Number.isFinite(end) || end < 0.5 || end > 90)
    throw Error('Dialogue duration must be 0.5 to 90 seconds.')
  function track(name, accept) {
    const keys = data[name]
    if (!Array.isArray(keys) || keys.length > 10000) throw Error('Expected a list of ' + name + ' keys.')
    let last = -1
    for (const key of keys) {
      const t = name === 'blinks' ? key : key?.[0]
      if (!Number.isFinite(t) || t < 0 || t > end || t <= last || !accept(key))
        throw Error('Check ' + name + ' values and increasing time in seconds.')
      last = t
    }
  }
  const within = (v, limit) => Number.isFinite(v) && Math.abs(v) <= limit
  track(
    'mouth',
    (k) =>
      Array.isArray(k) &&
      (k.length === 2 || (k.length === 3 && within(k[2], 1.1) && k[2] >= 0)) &&
      typeof k[1] === 'string' &&
      Object.hasOwn(poses, k[1]),
  )
  track(
    'head',
    (k) =>
      Array.isArray(k) &&
      k.length === 7 &&
      [25, 18, 15, 1, 1, 1].every((limit, i) => within(k[i + 1], limit)) &&
      k[5] >= 0 &&
      k[6] >= 0,
  )
  track('eyes', (k) => Array.isArray(k) && k.length === 3 && within(k[1], 18) && within(k[2], 12))
  track('blinks', () => true)
  if (Object.hasOwn(data, 'emotions')) {
    if (!Array.isArray(data.emotions) || data.emotions.length > 1500)
      throw Error('Expected a list of emotion cues.')
    let last = 0
    for (const e of data.emotions) {
      if (
        !e ||
        !Number.isFinite(e.start) ||
        e.start < last ||
        !Number.isFinite(e.end) ||
        e.end <= e.start ||
        e.end > end ||
        !emotions.includes(e.emotion) ||
        !Number.isFinite(e.strength) ||
        e.strength < 0 ||
        e.strength > 1 ||
        Object.keys(e).some((k) => !['start', 'end', 'emotion', 'strength'].includes(k))
      )
        throw Error('Check emotion name, strength from 0 to 1 and non-overlapping start and end times.')
      last = e.end
    }
  }
}

const smooth = (x) => {
  const v = Math.min(1, Math.max(0, x))
  return v * v * (3 - 2 * v)
}
function sample(track, time, fallback) {
  if (!track.length) return fallback
  let lo = 0,
    hi = track.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (track[mid][0] > time) hi = mid
    else lo = mid
  }
  const a = track[lo],
    b = track[hi]
  const f = lo === hi ? 0 : smooth((time - a[0]) / (b[0] - a[0]))
  return a.slice(1).map((v, i) => v + (b[i + 1] - v) * f)
}

// Ordered to match the weight track below. The calibrated MHR coefficients
// are local to the pinned body pack. Bake once, before building the clip.
const expressions = {
  BrowLift: [
    [22, 0.74],
    [23, 0.59],
    [66, 0.42],
    [67, 0.58],
    [68, 0.15],
    [69, 0.15],
  ],
  BrowKnit: [
    [0, 0.55],
    [1, 0.63],
  ],
  Squint: [
    [28, 0.42],
    [29, 0.5],
    [16, 0.22],
    [17, 0.22],
  ],
  Smile: [
    [32, 0.72],
    [33, 0.55],
    [4, 0.22],
    [5, 0.17],
  ],
  Round: [
    [40, 0.59],
    [41, 0.59],
    [34, 0.09],
    [35, 0.08],
    [36, 0.09],
    [37, 0.08],
  ],
  UpperLip: [
    [70, 0.84],
    [71, 0.78],
  ],
  LowerLip: [
    [54, 0.9],
    [55, 0.86],
  ],
  Seal: [
    [44, 0.25],
    [46, 0.25],
    [50, 0.063],
    [52, 0.063],
    [51, 0.04],
    [53, 0.04],
  ],
  Spread: [
    [10, 0.34],
    [11, 0.34],
    [32, 0.23],
    [33, 0.23],
  ],
}
export const performanceShapes = ['Blink', ...Object.keys(expressions), ...Object.keys(actingShapes), 'Tongue']
// Keep the calibrated photo smile separate from independent upper-face poses.
export const photoControls = ['BrowLift', 'BrowKnit', 'Squint', 'Concern', 'Downturn', 'EyesWide']
export function facialShapes(body, spec, base, rest) {
  const shapes = !spec.dialogue ? Object.fromEntries(photoControls.map(k => [k, expressions[k] ?? actingShapes[k]])) : spec.dialogue.emotions ? { ...expressions, ...actingShapes } : expressions
  return Object.entries(shapes).map(([name, terms]) => {
    const coefficients = base.slice()
    for (const [i, v] of terms) coefficients[i] += v
    const frame = body.evaluate(spec.body, 'a', { expressions: coefficients, computeNormals: false })
    const delta = frame.positions.map((v, i) => (body.anchor[i - (i % 3) + 1] > 1.485 ? v - rest[i] : 0))
    return { name, delta }
  })
}

export function performance(data) {
  const weighted = data.mouth.some((k) => k.length === 3)
  const lips = data.mouth.map(([s, p, strength = 1]) => [
    s,
    ...poses[p].map((v, k) => poses.rest[k] + (v - poses.rest[k]) * strength),
  ])
  function gesture(t) {
    const peak = sample(lips, t, poses.rest)
    if (!weighted) return peak
    // Cheeks and jaw lag briefly. Rounding anticipates a vowel, but a
    // tight lip seal must survive even a single frame consonant.
    const past = sample(lips, t - 0.032, poses.rest)
    const next = sample(lips, t + 0.032, poses.rest)
    const seal = peak[4]
    return peak.map((v, k) => {
      if (k === 4) return Math.max(v, 0.54 * v + 0.23 * (past[k] + next[k]))
      const a = k === 0 ? 0.26 : 0.16,
        b = k === 1 ? 0.31 : 0.16
      const blend = a * (past[k] - v) + b * (next[k] - v)
      return v + blend * (1 - seal)
    })
  }
  const count = Math.round(30 * data.duration)
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = (i * data.duration) / count
    let [yaw, pitch, roll, brow, smile, squint] = sample(data.head, t, [0, 0, 0, 0, 0, 0])
    let [x, y] = sample(data.eyes, t, [0, 0])
    let [jaw, round, up, down, seal, spread, tongue] = gesture(t)
    let blink = 0
    for (const center of data.blinks) {
      const d = t - center
      if (d < -0.09) break
      if (d < 0.17) blink = Math.max(blink, smooth((d + 0.09) / 0.082) * smooth((0.17 - d) / 0.147))
    }
    const clamp = (v) => Math.min(1, Math.max(0, v))
    const a = data.emotions ? actingAt(data.emotions, t) : null
    const sign = Math.sign(yaw) || 1
    if (a) {
      const free = 1 - seal
      const baseline = 1 - 0.94 * a.amount
      brow = Math.max(-1, Math.min(1, brow * (1 - 0.49 * a.amount) + a.brow))
      smile = clamp(smile * baseline + a.smile)
      squint = clamp(squint * baseline + a.squint)
      pitch += a.pitch
      roll += a.roll * sign
      yaw += a.turn * sign
      x -= sign * (0.39 * a.turn + a.drop * 4.1)
      y += a.gaze
      jaw += free * (a.laugh * 0.84 + a.pulse * 2.3 + a.tremor * 0.135)
      up = clamp(up + free * a.laugh * 0.15)
      down = clamp(down + free * (0.058 * a.laugh + 0.022 * a.tremor))
    }
    const breath = Math.sin((2 * Math.PI * t) / 4.1) + (a?.pulse ?? 0) * 1.55
    const lid = Math.max(blink, Math.max(0, -y) * 0.023)
    return {
      t,
      breath,
      lean: a?.lean ?? 0,
      yaw,
      pitch,
      roll,
      jaw,
      x,
      y,
      tongue,
      weights: [
        lid,
        Math.max(0, brow),
        Math.max(0, -brow),
        squint * (1 - lid),
        smile * (1 - 0.55 * round) * (1 - 0.58 * seal),
        round,
        up,
        down,
        seal,
        spread,
        ...(a
          ? [
              a.concern,
              a.downturn * (1 - 0.65 * seal),
              a.wide * (1 - lid),
              a.nose * (1 - 0.78 * seal),
              a.smirk * (1 - 0.62 * seal),
            ]
          : []),
      ],
    }
  })
}
