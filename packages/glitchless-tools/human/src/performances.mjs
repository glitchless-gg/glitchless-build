import {
  readFileSync,
  realpathSync,
  statSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { readAudio } from './audio.mjs'
import { readTags } from './emotion.mjs'
import { analyzeVoice } from './voice.mjs'
import { checkDialogue, performance, performanceShapes } from './dialogue.mjs'

// This manifest is data only. Never import a project's JS, open external files,
// or let an adjacent metadata link escape the same game directory.
export async function bakePerformances(args) {
  const {
    values: { source, out },
  } = parseArgs({ args, options: { source: { type: 'string' }, out: { type: 'string' } } })
  if (!source || !out) throw Error('Use performances --source lines.json --out NEW_DIRECTORY')
  const dest = resolve(out)
  if (existsSync(dest)) throw Error('Choose a new output directory.')
  const file = realpathSync(source)
  if (statSync(file).size > 4 * 1024 * 1024) throw Error('Keep the line list under 4 MiB.')
  const { clips } = JSON.parse(readFileSync(file, 'utf8'))
  if (
    !clips ||
    typeof clips !== 'object' ||
    Array.isArray(clips) ||
    !Object.keys(clips).length ||
    Object.keys(clips).length > 128
  )
    throw Error('Provide a clips object with 1 to 128 named recordings.')
  const root = dirname(file)
  function local(path, ext) {
    if (typeof path !== 'string' || !ext.test(path) || /(^[\\/]|:|(^|[\\/])\.\.([\\/]|$))/.test(path))
      throw Error('Use a relative audio or tag file inside the manifest directory.')
    const abs = realpathSync(join(root, path))
    if (!abs.startsWith(root + sep) || !ext.test(abs) || !statSync(abs).isFile())
      throw Error('Expected a local file inside the manifest directory.')
    return abs
  }
  const bank = Object.create(null)
  const report = Object.create(null)
  let seconds = 0,
    ignoredTags = 0
  for (const [id, row] of Object.entries(clips)) {
    if (!/^[a-zA-Z][\w-]{0,79}$/.test(id)) throw Error('Use short, unique clip IDs.')
    try {
      const audio = local(row.file, /\.(mp3|wav)$/i)
      const track = await readAudio(audio)
      seconds += track.duration
      if (seconds > 600) throw Error('Split dialogue longer than ten minutes into smaller banks.')
      const stem = row.file.slice(0, -4)
      const meta =
        row.tags ??
        [stem + '.tags.json', row.file + '.tags.json', stem + '.tags.txt'].find((p) =>
          existsSync(join(root, p)),
        )
      let tags = meta ? readTags(local(meta, /\.(json|txt)$/i)) : null
      if (tags?.audioSha256 && tags.audioSha256 !== track.sha256)
        throw Error('The tag file belongs to a different recording.')
      if (tags?.text && !/\[[^\]]+\]/.test(tags.text) && !tags.alignment?.characters?.includes('['))
        tags = null
      if (!tags) {
        const cues = row.mood ? [{ start: 0, tag: row.mood, strength: 0.78 }] : []
        for (const w of row.words ?? []) {
          const mark = /^\[([^\]]+)\]$/.exec(w.text)
          if (mark && w.start < track.duration)
            cues.push({ tag: mark[1], start: w.start, end: Math.min(track.duration, w.end) })
        }
        if (cues.length) tags = cues
      }
      const { dialogue, analysis } = await analyzeVoice(track, row.gaze, { tags })
      checkDialogue(dialogue)
      const frames = performance(dialogue).map((f) =>
        [f.jaw, f.x, f.y, f.yaw, f.pitch, f.roll, ...f.weights, f.tongue].map(
          (n) => Math.round(n * 10000) / 10000,
        ),
      )
      if (
        frames.some((frame) => frame.length !== performanceShapes.length + 6 || !frame.every(Number.isFinite))
      )
        throw Error('Invalid performance channels.')
      bank[id] = { duration: track.duration, frames }
      ignoredTags += analysis.ignoredTags ?? 0
      report[id] = {
        sha256: track.sha256,
        duration: track.duration,
        frames: frames.length,
        phones: analysis.phones,
        timing: analysis.emotionTiming,
        ignoredTags: analysis.ignoredTags,
        emotions: dialogue.emotions,
      }
    } catch (error) {
      throw Error('Line ' + id + ': ' + error.message)
    }
  }
  mkdirSync(dest)
  try {
    const data = { shapes: performanceShapes, clips: bank }
    writeFileSync(join(dest, 'lines.mjs'), 'export default ' + JSON.stringify(data) + '\n')
    writeFileSync(join(dest, 'analysis.json'), JSON.stringify(report, null, 2) + '\n')
    for (const name of ['speech-layer.mjs', 'cast-check.mjs'])
      copyFileSync(new URL(name, import.meta.url), join(dest, name))
  } catch (e) {
    rmSync(dest, { recursive: true, force: true })
    throw e
  }
  return {
    count: Object.keys(bank).length,
    seconds: +seconds.toFixed(3),
    ignoredTags,
    data: 'lines.mjs',
    player: 'speech-layer.mjs',
    probe: 'cast-check.mjs',
    report: 'analysis.json',
  }
}
