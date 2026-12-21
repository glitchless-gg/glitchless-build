import { existsSync, readFileSync, statSync } from 'node:fs'
import { voiceFile } from './audio.mjs'

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const round = (x) => Math.round(x * 1000) / 1000
const aliases = {
  neutral: ['neutral', 'normal', 'matter of fact', 'deadpan', 'flat'],
  happy: ['happy', 'smiling', 'cheerful', 'joyful', 'happily', 'excited', 'excitedly', 'delighted'],
  angry: [
    'angry',
    'angrily',
    'frustrated',
    'defensive',
    'furious',
    'yells',
    'yelling',
    'shout',
    'shouts',
    'shouting',
    'annoyed',
  ],
  sad: [
    'sad',
    'sadly',
    'crying',
    'sobbing',
    'tearful',
    'voice breaking',
    'voice cracks',
    'heartbroken',
    'on the verge of tears',
  ],
  surprised: ['surprised', 'gasps', 'gasp', 'alarmed', 'startled', 'incredulous', 'shocked', 'stunned', 'amazed'],
  worried: [
    'fearful',
    'anxious',
    'terrified',
    'nervous',
    'nervously',
    'worried',
    'concerned',
    'afraid',
    'scared',
  ],
  curious: ['curious', 'curiously', 'questioning', 'puzzled', 'confused'],
  soft: [
    'whispers',
    'whisper',
    'whispering',
    'quietly',
    'softly',
    'soft',
    'sigh',
    'sighs',
    'breathes out',
    'calm',
    'calmly',
  ],
  warm: ['warm', 'warmly', 'tenderly', 'relieved', 'lovingly', 'gently', 'reassuring', 'grateful'],
  wry: [
    'sarcastic',
    'sarcastically',
    'teasing',
    'playful',
    'playfully',
    'mischievous',
    'mischievously',
    'wry',
    'smug', 'scoff', 'scoffs',
    'slyly',
    'smirks',
    'skeptical',
  ],
  laugh: [
    'laugh',
    'laughing',
    'laughs',
    'chuckles',
    'chuckle',
    'giggles',
    'giggle',
    'laughs harder',
    'starts laughing',
  ],
}
export const emotions = Object.keys(aliases)
const names = new Map(Object.entries(aliases).flatMap(([name, tags]) => tags.map((tag) => [tag, name])))
const clean = (tag) => tag.toLowerCase().replace(/[-_]+/g, ' ').trim().replace(/\s+/g, ' ')
const label = (tag) => names.get(clean(tag))
const classes = ['neutral', 'happy', 'angry', 'sad']

// None of the returned animation or diagnostics contain the supplied audio
// payload, raw response metadata or transcript.
export function readTags(file) {
  if (!file) return null
  const info = statSync(file)
  if (!info.isFile() || info.size > 16 * 1024 * 1024) throw Error('Use a text or JSON tag file up to 16 MiB.')
  const text = readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim()
  if (!text) throw Error('The tag file is empty.')
  return /\.json$/i.test(file) || text.startsWith('{') ? JSON.parse(text) : text
}

function bracketTags(text, seconds, events, duration) {
  const hits = [...text.matchAll(/\[([^\[\]\r\n]{1,80})\]/g)]
  const units = (t) => t.replace(/\[[^\]]*\]/g, '').replace(/[^\p{L}\p{N}]/gu, '').length
  const total = units(text)
  let offset = 0,
    progress = 0
  if (hits.length > 500) throw Error('Use at most 500 direction tags per take.')
  return hits.map((hit) => {
    progress += units(text.slice(offset, hit.index))
    offset = hit.index + hit[0].length
    let start
    if (seconds) start = seconds[hit.index]
    else if (!progress) start = 0
    else {
      // Estimate location on the voiced part of the recording. Snap to a
      // nearby phrase break when a script lacks provider timing.
      const n = Math.min(events.length - 1, Math.round((progress / total) * events.length))
      let best = n,
        score = 0
      for (let i = Math.max(1, n - 4); i < Math.min(events.length, n + 5); i++) {
        const gap = events[i].t - events[i - 1].t
        const value = Math.min(0.55, gap) - 0.085 * Math.abs(i - n)
        if (gap > 0.22 && value > score) {
          score = value
          best = i
        }
      }
      start = Math.min(duration, Math.max(0, events[best].t - 0.05))
    }
    return { start, tag: hit[1] }
  })
}

export function directions(input, events, duration) {
  if (input == null) return { tags: [], timing: 'audio', ignored: 0 }
  let rows,
    timing = 'explicit'
  if (Array.isArray(input)) rows = input
  else {
    const a =
      [input.alignment, input.normalized_alignment, input].find(
        (a) =>
          Array.isArray(a?.characters) && a.characters.some((c) => typeof c === 'string' && c.includes('[')),
      ) ??
      input.alignment ??
      input.normalized_alignment ??
      input
    const chars = a.characters,
      starts = a.character_start_times_seconds
    if (Array.isArray(chars) && chars.some((s) => typeof s === 'string' && s.includes('['))) {
      if (!Array.isArray(starts) || starts.length !== chars.length || chars.length > 100000)
        throw Error('Invalid ElevenLabs character timing.')
      const times = []
      for (const [i, ch] of chars.entries()) {
        if (
          typeof ch !== 'string' ||
          ch.length > 256 ||
          !Number.isFinite(starts[i]) ||
          starts[i] < 0 ||
          (i && starts[i] < starts[i - 1])
        )
          throw Error('Expected ordered character start times in seconds.')
        for (let j = 0; j < ch.length; j++) times.push(starts[i])
      }
      rows = bracketTags(chars.join(''), times, events, duration)
      timing = 'alignment'
    } else {
      const text = typeof input === 'string' ? input : input.text
      if (typeof text !== 'string' || text.length > 100000)
        throw Error('Use a tagged script, ElevenLabs timing JSON or a list of timed tags.')
      // Some endpoints return the spoken characters with all directions
      // removed. Only reuse those times when the spoken text matches.
      const compact = (s) => s.replace(/\s/gu, '')
      const spoken = compact(text.replace(/\[[^\[\]\r\n]{1,80}\]/g, ''))
      if (
        Array.isArray(chars) &&
        chars.length &&
        chars.length <= 100000 &&
        chars.every((s) => typeof s === 'string' && s.length <= 256) &&
        Array.isArray(starts) &&
        starts.length === chars.length &&
        starts.every((v, i) => Number.isFinite(v) && v >= 0 && (!i || v >= starts[i - 1])) &&
        spoken.length &&
        compact(chars.join('')) === spoken
      ) {
        const clock = chars.flatMap((s, i) => Array(compact(s).length).fill(starts[i]))
        let pos = 0
        const times = []
        for (const match of text.matchAll(/\[[^\[\]\r\n]{1,80}\]|[\s\S]/g)) {
          times[match.index] = clock[Math.min(pos, clock.length - 1)]
          if (match[0].length === 1 && !/\s/.test(match[0])) pos++
        }
        rows = bracketTags(text, times, events, duration)
        timing = 'alignment'
      } else {
        rows = bracketTags(text, null, events, duration)
        timing = 'estimated'
      }
    }
  }
  if (!rows.length || rows.length > 500)
    throw Error('Expected 1 to 500 tags. Check bracketed directions or timed JSON.')
  let last = -1,
    ignored = 0
  const tags = []
  for (const row of rows) {
    if (
      !row ||
      typeof row.tag !== 'string' ||
      !Number.isFinite(row.start) ||
      row.start < 0 ||
      row.start < last ||
      row.start >= duration ||
      (row.end !== undefined && (!Number.isFinite(row.end) || row.end <= row.start || row.end > duration)) ||
      (row.strength !== undefined && (!Number.isFinite(row.strength) || row.strength < 0 || row.strength > 1))
    )
      throw Error('Check ordered tag start and end in seconds and strength from 0 to 1.')
    last = row.start
    const emotion = label(row.tag)
    if (!emotion) {
      ignored++
      continue
    }
    const tag = { start: row.start, end: row.end, emotion, strength: row.strength ?? 1 }
    if (tags.at(-1)?.start === tag.start) tags.pop()
    tags.push(tag)
  }
  return { tags, timing, ignored }
}

// Group detected speech into phrases. In a monologue use low-energy
// boundaries so the classifier never needs to hear the entire clip at once.
export function phrases(events, energy, duration) {
  const out = []
  let start = Math.max(0, events[0].t - 0.115)
  const close = (end) => {
    if (end > start) out.push({ start: round(start), end: Math.min(duration, round(end)) })
  }
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1].t,
      b = events[i].t
    if (b - a > 0.28 && (b - a > 0.5 || energy((a + b) / 2, 0.036) < 0.12)) {
      close(a + 0.15)
      start = b - 0.11
    } else if (b - start > 3.15) {
      let cut = b - 0.45
      for (let s = b - 0.97; s < b - 0.16; s += 0.02) if (energy(s, 0.025) < energy(cut, 0.025)) cut = s
      close(cut)
      start = cut
    }
  }
  close(Math.min(duration, events.at(-1).t + 0.17))
  return out
}

// Normalized autocorrelation over voiced pitch periods. Attenuate
// high-arousal guesses for breathy, quiet lines and short fragments.
function acoustics(samples) {
  const levels = []
  let periodic = 0,
    active = 0
  for (let i = 0; i + 640 <= samples.length; i += 320) {
    let power = 0
    for (let j = 0; j < 640; j += 2) power += samples[i + j] ** 2
    const volume = Math.sqrt(power / 320)
    levels.push(volume)
    if (volume < 0.003) continue
    active++
    for (let d = 40; d <= 240; d += 2) {
      let aa = 0,
        bb = 0,
        ab = 0
      for (let j = i; j < i + 640 - d; j += 2) {
        const a = samples[j],
          b = samples[j + d]
        aa += a * a
        bb += b * b
        ab += a * b
      }
      if (ab > 0.62 * Math.sqrt(aa * bb)) {
        periodic++
        break
      }
    }
  }
  levels.sort((a, b) => a - b)
  return { level: levels[Math.floor(0.86 * levels.length)] ?? 0, voicing: periodic / Math.max(1, active) }
}

async function recognize(track, segments) {
  if (!existsSync(voiceFile('emotion.onnx')))
    throw Error('Missing the emotion model. Run prepare_emotion.py or pass --emotion off.')
  const ort = await import(voiceFile('ort.wasm.min.mjs'))
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = readFileSync(voiceFile('ort-wasm-simd-threaded.wasm'))
  const session = await ort.InferenceSession.create(readFileSync(voiceFile('emotion.onnx')), {
    executionProviders: ['wasm'],
  })
  const parts = segments.map(({ start, end }) => {
    const wave = track.samples.slice(Math.round(start * 16000), Math.round(end * 16000))
    return { start, end, wave, ...acoustics(wave) }
  })
  const loudest = Math.max(0.0001, ...parts.map((p) => p.level))
  const results = []
  try {
    for (const { start, end, wave, level, voicing } of parts) {
      if (wave.length < 3200 || level < 0.0001) continue
      const mean = wave.reduce((a, x) => a + x, 0) / wave.length
      const std = Math.sqrt(wave.reduce((a, x) => a + (x - mean) ** 2, 0) / wave.length + 1e-7)
      for (let i = 0; i < wave.length; i++) wave[i] = (wave[i] - mean) / std
      const { logits } = await session.run({
        input_values: new ort.Tensor('float32', wave, [1, wave.length]),
      })
      const peak = Math.max(...logits.data)
      const guess = classes[logits.data.indexOf(peak)]
      const score = 1 / Array.from(logits.data, (x) => Math.exp((x - peak) / 1.35)).reduce((a, x) => a + x)
      logits.dispose()
      const intensity = Math.sqrt(level / loudest)
      let emotion = score < 0.42 ? 'neutral' : guess
      if ((intensity < 0.58 && emotion !== 'sad') || (voicing < 0.13 && emotion === 'angry')) emotion = 'soft'
      else if (emotion === 'angry' && end - start < 0.76) emotion = 'surprised'
      const strength = round(
        clamp(0.13 + 0.65 * score, 0.2, 0.79) *
          clamp((end - start) * 1.4, 0.36, 1) *
          (0.66 + 0.34 * intensity),
      )
      results.push({ start, end, emotion, strength, guess, score: round(score) })
    }
  } finally {
    await session.release()
  }
  return results
}

export async function inferEmotion(track, events, energy, { emotion = 'auto', tags = null } = {}) {
  if (emotion === 'off') return null
  const { duration } = track
  const spans = phrases(events, energy, duration)
  const input = directions(tags, events, duration)
  if (emotion !== 'auto') {
    if (!emotions.includes(emotion)) throw Error('Unknown emotion. Use auto, off or a style from describe.')
    return {
      keys: spans.map((s) => ({ ...s, emotion, strength: 1 })),
      timing: 'override',
      ignored: 0,
      predictions: [],
    }
  }
  const predictions = await recognize(track, spans)
  const { tags: marks, timing, ignored } = input
  const keys = []
  // Split utterances at tag boundaries. A tag continues over subsequent
  // speech, never across a pause as a newly spoken line.
  for (const { start, end } of spans) {
    // Providers often put the bracket a few hundredths after a
    // plosive onset. Absorb that short lead-in into the new gesture.
    const near = marks.find((m) => m.start >= start && m.start < Math.min(end, start + 0.095))
    const cuts = new Set([start, end])
    for (const m of marks)
      for (const t of [m === near ? start : m.start, m.end]) if (t > start && t < end) cuts.add(t)
    const times = [...cuts].sort((a, b) => a - b)
    const automatic = predictions.find((p) => p.start === start)
    for (let i = 0; i < times.length - 1; i++) {
      const time = times[i],
        until = times[i + 1]
      const mark = (time === start && near) || marks.findLast((m) => m.start <= time)
      const pick = mark && (mark.end === undefined || time < mark.end) ? mark : automatic
      if (!pick || until - time < 0.036) continue
      let onset = time
      if (mark === pick && pick.emotion === 'laugh' && time - mark.start < 0.7)
        onset = Math.max(mark.start, keys.at(-1)?.end ?? 0)
      const prev = keys.at(-1)
      if (prev && prev.emotion === pick.emotion && prev.strength === pick.strength && onset - prev.end < 0.16)
        prev.end = until
      else keys.push({ start: onset, end: until, emotion: pick.emotion, strength: pick.strength })
    }
  }
  return { keys, marks, timing: marks.length ? timing : 'audio', ignored, predictions }
}
