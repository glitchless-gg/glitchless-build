import { existsSync, readFileSync } from 'node:fs'
import { inferEmotion } from './emotion.mjs'
import { voiceFile } from './audio.mjs'

// HuBERT ARPAbet indices. 39..42 are special tokens (including CTC blank).
const vocabulary =
  'AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(
    ' ',
  )
const shapes = 'A A AH O A A M SH T TH E R E F AH AH I I SH T L M T T O O M R S SH T TH U U F U I S SH'.split(
  ' ',
)
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
const round = (x) => Math.round(10000 * x) / 10000
const quantile = (list, t) =>
  list.length ? [...list].sort((a, b) => a - b)[Math.floor(t * (list.length - 1))] : 0

// Bound the attention matrix for long takes. The two neighbours hear the
// same context on either side of a cut, but only emit their central frames.
async function phones(samples) {
  if (!existsSync(voiceFile('phones.onnx')))
    throw Error('Missing voice runtime. Run prepare_voice.py or use the offline kit.')
  const ort = await import(voiceFile('ort.wasm.min.mjs'))
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = readFileSync(voiceFile('ort-wasm-simd-threaded.wasm'))
  const session = await ort.InferenceSession.create(readFileSync(voiceFile('phones.onnx')), {
    executionProviders: ['wasm'],
  })
  const tokens = []
  const step = 8 * 16000,
    pad = 9600
  try {
    for (let start = 0; start < samples.length; start += step) {
      const lo = Math.max(0, start - pad),
        hi = Math.min(samples.length, start + step + pad)
      const buf = samples.slice(lo, hi)
      const mean = buf.reduce((a, x) => a + x, 0) / buf.length
      const rms = Math.sqrt(buf.reduce((a, x) => a + (x - mean) ** 2, 0) / buf.length)
      if (rms < 1e-5) continue
      for (let i = 0; i < buf.length; i++) buf[i] = (buf[i] - mean) / rms
      const { logits } = await session.run({ input_values: new ort.Tensor('float32', buf, [1, buf.length]) })
      const [_, n, width] = logits.dims
      let previous = -1
      for (let i = 0; i < n; i++) {
        const offset = lo + i * 320
        if (offset < start || offset >= start + step) continue
        const row = logits.data.subarray(i * width, (i + 1) * width)
        const id = row.indexOf(Math.max(...row))
        const t = offset / 16000 + 0.0125
        if (id >= 0 && id < vocabulary.length) {
          if (id === previous && tokens.at(-1)?.symbol === vocabulary[id]) tokens.at(-1).last = t
          else tokens.push({ symbol: vocabulary[id], shape: shapes[id], first: t, last: t })
        }
        previous = id
      }
      logits.dispose()
    }
  } finally {
    await session.release()
  }
  return tokens.map(({ first, last, ...p }) => ({ ...p, t: (first + last) / 2 }))
}

// Measure the relative loudness of each 10 ms interval. Long silent tails
// should not set the scale of either a whisper or a loud line.
function loudness(samples) {
  const levels = []
  for (let i = 0; i < samples.length; i += 160) {
    let e = 0
    for (let j = i; j < Math.min(i + 160, samples.length); j++) e += samples[j] ** 2
    levels.push(Math.sqrt(e / 160))
  }
  const peak = Math.max(...levels)
  const high = Math.max(
    peak * 0.12,
    quantile(
      levels.filter((v) => v > peak * 0.018),
      0.85,
    ),
    0.00001,
  )
  const floor = Math.min(high * 0.15, quantile(levels, 0.12) * 2.3)
  return (t, r = 0.04) => {
    let v = 0
    for (
      let i = Math.max(0, Math.floor((t - r) * 100)), end = Math.min(levels.length, Math.ceil((t + r) * 100));
      i < end;
      i++
    )
      v = Math.max(v, levels[i])
    return clamp((v - floor) / high, 0, 1.25)
  }
}

function articulation(events, energy, duration) {
  const keys = []
  function put(t, shape, strength = 1) {
    t = Math.min(duration, round(clamp(t, 0, duration)))
    const end = keys.at(-1)
    if (end && t <= end[0] + 0.009) return
    keys.push([t, shape, round(strength)])
  }
  if (events[0].t > 0.125) put(0, 'rest')
  for (let i = 0; i < events.length; i++) {
    const { t, symbol, shape } = events[i]
    const prev = events[i - 1]?.t ?? 0,
      next = events[i + 1]?.t ?? duration
    // Lips anticipate a release. Hold full contact across an M/B/P, and
    // approach the vowel through the neighbouring consonant.
    const closure = shape === 'M',
      vowel = /^[AEIOU]/.test(symbol)
    const at = t - (closure ? 0.046 : vowel ? 0.036 : 0.022)
    const stress = energy(t, 0.055)
    const strength = closure ? 1 : clamp(0.57 + 0.43 * Math.sqrt(stress), 0.58, 1.06)
    // Always bracket a pause with a second rest. A soft onset can
    // already be audible 100 ms before the first detected phone.
    if (t - prev > 0.24 && (keys.at(-1)?.[1] === 'rest' || energy(at - 0.105, 0.033) < 0.095))
      put(at - 0.105, 'rest')
    if (closure) put(Math.max(prev + 0.008, at - 0.035), shape)
    put(at, shape, strength)
    const span = next - t
    if (closure && span > 0.065) put(at + 0.04, shape)
    const offglide = { AW: 'U', AY: 'I', EY: 'I', OY: 'I', OW: 'U' }[symbol]
    if (offglide && span > 0.083) put(at + Math.min(0.127, span * 0.65), offglide, strength * 0.92)
    else if (span > 0.13 && span < 0.235 && vowel) put(at + span * 0.43, shape, strength * 0.9)
    if (span >= 0.235 || i === events.length - 1) {
      let stop = t + 0.038
      while (stop < Math.min(next - 0.12, t + 0.52) && energy(stop, 0.017) > 0.064) stop += 0.02
      if (stop >= next - 0.12 && i !== events.length - 1 && energy(stop, 0.025) > 0.09) {
        // An unlabelled sustained sound between consonants still opens
        // the jaw. Avoid an artificial closure in the middle of a word.
        if (!vowel && !closure) put(t + span * 0.46, 'AH', strength)
        continue
      }
      if (stop > t + 0.082 && !offglide) put(stop - 0.038, shape, strength * 0.82)
      put(Math.min(next - 0.01, stop + 0.084), 'rest')
    }
  }
  put(duration, 'rest')
  return keys
}

function expression(events, energy, duration, gaze) {
  const sign = gaze === 'left' ? -1 : gaze === 'right' ? 1 : 0
  // Independent movements during listening pauses. Fixed seeds also make
  // the generated tracks editable and reproducible across repeated builds.
  let seed = (events.length * 12347 + 731 + sign * 71) >>> 0
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const accents = [],
    phrases = []
  for (const [i, p] of events.entries()) {
    if (!i || p.t - events[i - 1].t > 0.29) phrases.push(p.t)
    if (!/^[AEIOU]/.test(p.symbol)) continue
    const strength = energy(p.t, 0.05)
    if (strength < 0.31) continue
    const prev = accents.at(-1)
    if (prev && p.t - prev.t < 0.34) {
      if (strength < prev.strength) continue
      accents.pop()
    }
    accents.push({ t: p.t, strength, tilt: rand() - 0.5 })
  }
  const head = [],
    eyes = [],
    blinks = []
  const neutral = sign * 6
  const count = Math.ceil(duration / 0.12)
  for (let i = 0; i <= count; i++) {
    const t = (i * duration) / count
    let nod = 0,
      lift = 0,
      turn = 0,
      tilt = 0,
      smile = 0
    for (const a of accents) {
      const d = t - a.t
      if (Math.abs(d) > 0.65) continue
      const w = a.strength
      const bell = (s, r) => Math.exp(-(((d - s) / r) ** 2))
      nod += w * (1.35 * bell(-0.12, 0.15) - 2.4 * bell(0.076, 0.155))
      lift += w * 0.29 * bell(-0.091, 0.2)
      turn += w * a.tilt * 3.8 * bell(0.045, 0.245)
      tilt += 2 * w * a.tilt * bell(0.12, 0.31)
      smile += 0.11 * w * bell(0.16, 0.22)
    }
    const speaking = energy(t, 0.23)
    const phase = (t * 2 * Math.PI) / Math.max(8, duration)
    const yaw = neutral + 2.4 * Math.sin(phase * 2 + 0.45 * sign) + 1.5 * Math.sin(phase * 3) + turn
    const pitch = (sign === 0 ? 0 : -sign * 0.8) + 1.25 * Math.sin(phase * 2 - 0.6) + nod
    const brow = clamp(0.09 * Math.sin(phase * 4) + lift - 0.065, -0.4, 0.69)
    head.push(
      [
        t,
        yaw,
        pitch,
        tilt + 2.2 * Math.sin(phase * 2 + sign),
        brow,
        clamp(0.09 + smile + 0.11 * Math.sin(phase * 3 + 0.3 * sign), 0, 0.4),
        clamp(0.16 - 0.073 * speaking + 0.091 * Math.cos(phase * 3) - lift * 0.16, 0, 0.38),
      ].map((v, k) => (k === 0 && i === count ? duration : round(v))),
    )
  }
  const aim = sign * 6.8
  const add = (t, x, y) => {
    if (t >= 0 && t <= duration && (!eyes.length || t > eyes.at(-1)[0] + 0.01))
      eyes.push([Math.min(duration, round(t)), round(x), round(y)])
  }
  const shifts = []
  for (let t = 0.55 + rand() * 0.7; t < duration - 0.42; t += 0.7 + rand() * 1.25) shifts.push(t)
  for (const start of phrases) {
    if (start > 0.23 && start < duration - 0.26) shifts.push(start - 0.19)
  }
  shifts.sort((a, b) => a - b)
  let px = aim,
    py = -0.28 * sign
  add(0, px, py)
  for (const t of shifts) {
    if (t - eyes.at(-1)[0] < 0.27) continue
    const phrase = phrases.some((s) => Math.abs(s - 0.19 - t) < 0.07)
    const away = !phrase && energy(t, 0.18) < 0.11
    add(t - 0.067, px, py)
    px = away ? (sign === 0 ? rand() * 14 - 7 : -sign * (3 + rand() * 4)) : aim + rand() * 3.8 - 1.9
    py = away ? -5.2 + rand() * 2 : -0.28 * sign + rand() * 2 - 1
    add(t, px, py)
    if (away && t < duration - 0.65) {
      add(t + 0.32, px, py)
      px = aim
      py = 0
      add(t + 0.403, px, py)
    }
  }
  add(duration, aim, -0.28 * sign)
  for (let t = 0.83 + rand() * 1.1; t < duration - 0.28; t += 1.98 + rand() * 1.99) {
    let at = t
    for (let i = 0; i < 10; i++) {
      const v = t + i * 0.055
      if (v < duration - 0.235 && energy(v, 0.052) < energy(at, 0.052)) at = v
    }
    blinks.push(round(at))
  }
  return { head, eyes, blinks }
}

export async function analyzeVoice(track, gaze = 'camera', options = {}) {
  if (!['left', 'right', 'camera'].includes(gaze)) throw Error('Choose camera, left or right for --gaze.')
  const { samples, duration } = track
  const energy = loudness(samples)
  const raw = await phones(samples)
  const events = raw.filter((p) => energy(p.t, 0.095) > 0.023)
  if (!events.length) throw Error('No speech detected. Use an isolated, audible voice take.')
  const acting = await inferEmotion(track, events, energy, options)
  const dialogue = {
    ...(acting && { emotions: acting.keys }),
    duration,
    mouth: articulation(events, energy, duration),
    ...expression(events, energy, duration, gaze),
  }
  return {
    dialogue,
    analysis: {
      source: track.format,
      gaze,
      model: 'HuBERT English phones',
      phones: events.length,
      ...(acting && {
        emotionTiming: acting.timing,
        ignoredTags: acting.ignored,
        ...(acting.marks?.length && { directions: acting.marks }),
        predictions: acting.predictions,
      }),
    },
  }
}
