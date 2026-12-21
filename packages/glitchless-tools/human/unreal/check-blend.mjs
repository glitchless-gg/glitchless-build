// Compare paired PierBlend -BlendTest runs at the same fixed frame rate.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { variantNames } from '../src/variations.mjs'

function trace(text) {
  const frames = [],
    attacks = []
  let stride
  for (const line of text.split(/\r?\n/)) {
    const attack = line.match(/MOTION (\w+) started at /)
    if (attack) attacks.push(attack[1])
    if (line.includes('STRIDE ')) {
      if (stride) throw Error('Missing JOINTS line after STRIDE')
      stride = line.split('STRIDE ').pop().trim().split(/\s+/).map(Number)
    }
    if (!line.includes('JOINTS ')) continue
    const pose = Array.from(line.matchAll(/[XYZ]=\s*(-?[\d.]+)/g), (m) => Number(m[1]))
    if (stride?.length !== 11 || pose.length !== 12 || ![...pose, ...stride].every(Number.isFinite))
      throw Error('Incomplete or invalid STRIDE / JOINTS pair')
    frames.push({ stride, pose })
    stride = undefined
  }
  if (stride || frames.length < 2 || frames.at(-1).stride[0] < 12.5)
    throw Error('Expected one complete -BlendTrace -BlendTest pass')
  return { frames: frames.slice(1), attacks } // Discard the initial setup pose.
}

export function compareBlend(overlay, baseline) {
  const { frames, attacks } = trace(overlay)
  const base = trace(baseline)
  if (frames.length !== base.frames.length || base.attacks.length)
    throw Error('Record the second log with -NoOverlay at the same frame rate')
  if (attacks.length !== 10 || variantNames.some((name) => !attacks.includes(name)))
    throw Error('Expected ten Arc attacks spanning all five takes')
  let moving = 0,
    wrist = 0
  for (const [i, { stride, pose }] of frames.entries()) {
    const other = base.frames[i]
    if (stride.slice(0, 6).some((v, j) => v !== other.stride[j]))
      throw Error(`Movement or clock mismatch at frame ${i + 1}`)
    if (stride[10] !== 0) continue
    if (pose.slice(0, 9).some((v, j) => v !== other.pose[j]))
      throw Error(`Pelvis or forefoot mismatch at frame ${i + 1}`)
    if (stride[9] > 0) {
      moving++
      if (pose.slice(9).some((v, j) => v !== other.pose[j + 9])) wrist++
    }
  }
  if (!moving) throw Error('No upper-body attack frames detected')
  if (!wrist) throw Error('No right wrist motion during upper-body attacks')
  return { frames: frames.length, attacks, moving, wrist }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 4) throw Error('Usage: node unreal/check-blend.mjs attack.log baseline.log')
  console.log(JSON.stringify(compareBlend(...process.argv.slice(2).map((f) => readFileSync(f, 'utf8')))))
}
