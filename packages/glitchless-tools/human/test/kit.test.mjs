import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, statSync, existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { run, recipe } from '../src/cli.mjs'
import { createSample } from '../unreal/create-sample.mjs'
import { compareBlend } from '../unreal/check-blend.mjs'
import { execFileSync } from 'node:child_process'

import { variantNames } from '../src/variations.mjs'
import {
  strideMix,
  settleTime,
  actionMask,
  motionMask,
  blendCues,
  blendInput,
  chooseArc,
  beginArc,
  queueArc,
  advanceArc,
  handoff,
} from '../src/blend.mjs'

test('side and forward movement share a continuous stride and preserve direction', () => {
  const motion = {
    Walk: { distanceM: 1.5, speedMps: 1.5 },
    Run: { distanceM: 2.5, speedMps: 4 },
    StrafeLeft: { distanceM: 1 },
  }
  const stopped = strideMix(motion, 0.42, 0, 0, 0.02)
  assert.equal(stopped.phase, 0.42)
  assert.equal(stopped.move, 0)
  const dash = strideMix(motion, 0.93, 4, 0, 0.1)
  assert.ok(Math.abs(dash.phase - 0.09) < 1e-8)
  assert.equal(dash.sprint, 1)
  const diagonal = strideMix(motion, 0.2, 1.5, 1, 0.1)
  assert.equal(diagonal.side, 0.5)
  assert.equal(diagonal.phase, 0.4)
  for (const sign of [-1, 1]) {
    const side = strideMix(motion, 0.2, 0, sign, 0.1)
    assert.equal(side.direction, sign > 0 ? 'StrafeRight' : 'StrafeLeft')
    assert.equal(side.side, 1)
    assert.ok(Math.abs(side.phase - 0.3) < 1e-8)
  }
  assert.ok(strideMix(motion, 0.1, -1, 0, 0.01).walking < 0.09)
  assert.equal(blendCues.length, 10)
  assert.ok(blendCues.every(({ name }) => name === 'Arc'))
  assert.equal(blendInput(4.63).right, 1)
  assert.equal(blendInput(5.32).right, -1)
})

test('queued Arc uses current movement, changes at recovery only and never repeats immediately', () => {
  const motion = { Run: { speedMps: 4 }, Walk: { speedMps: 1.5 }, StrafeRight: { speedMps: 1.6 } }
  for (const [name, preferredVelocity] of Object.entries({
    ArcDrive: [1, 0],
    ArcSweep: [0.42, 0.065],
    ArcReturn: [0, 1],
    ArcCross: [0, -1],
    ArcRise: [-0.29, 0],
  }))
    motion[name] = {
      family: 'Arc',
      preferredVelocity,
      events: { chainAt: 0.817 },
      duration: 1.2,
      layer: 'upper',
    }
  assert.equal(chooseArc(motion, 0, 0), 'ArcRise')
  assert.equal(chooseArc(motion, -1.5, 0), 'ArcRise')
  assert.equal(chooseArc(motion, 1.5, 0), 'ArcSweep')
  assert.equal(chooseArc(motion, 4, 0), 'ArcDrive')
  assert.notEqual(chooseArc(motion, 4, 0, ['ArcDrive']), 'ArcDrive')
  for (const fps of [24, 30, 60, 90, 120]) {
    const recent = []
    let g = beginArc(motion, 0, 1.6, recent)
    assert.equal(g.name, 'ArcReturn')
    queueArc(g, motion)
    queueArc(g, motion)
    for (let i = 0; i < fps; i++) {
      g = advanceArc(g, motion, 0, -1.6, recent, 1 / fps)
      if ((i + 1) / fps < 0.817) assert.equal(g.name, 'ArcReturn')
      else {
        assert.equal(g.name, 'ArcCross')
        const h = handoff(motion, g)
        assert.ok(Math.abs(h.total - 1) < 1e-6)
        assert.ok(h.share >= 0 && h.share <= 1)
        assert.equal(actionMask(motion, g, 1.6).lower, 0)
      }
    }
    assert.deepEqual(recent, ['ArcCross', 'ArcReturn'])
    assert.ok(Math.abs(g.time - 0.183) < 1e-6)
    assert.equal(g.queued, undefined)
  }
})

test('a short reversal stays layered, but a stop eases back to a planted pose', () => {
  const motion = { Walk: { speedMps: 1.5 }, ArcRise: { duration: 1.2, layer: 'upper', family: 'Arc' } }
  const g = { name: 'ArcRise', time: 0.6 }
  for (const fps of [24, 30, 60, 90, 120]) {
    let elapsed = settleTime(motion, 0.5, 1.6, 1 / fps)
    assert.equal(elapsed, 0)
    let previous = 0
    for (let i = 1; i <= Math.ceil(fps * 0.55); i++) {
      elapsed = settleTime(motion, elapsed, 0, 1 / fps)
      const { upper, lower } = actionMask(motion, g, 0, elapsed)
      assert.equal(upper, 1)
      if (i / fps < 0.3) assert.equal(lower, 0)
      if (i / fps > 0.5) assert.equal(lower, 1)
      assert.ok(lower >= previous && lower - previous <= 7.5 / fps + 1e-6)
      previous = lower
    }
    assert.equal(settleTime(motion, elapsed, 1.6, 1 / fps), 0)
  }
})

test('only the spine branch takes a moving action, leaving dialogue and footwork independent', () => {
  const mask = motionMask({
    getObjectByName(name) {
      assert.equal(name, 'c_spine0')
      return {
        traverse(visit) {
          for (const name of ['c_spine0', 'r_wrist', 'l_thumb1', 'c_head']) visit({ name })
        },
      }
    },
  })
  for (const key of ['root.position', 'r_ball.quaternion', 'l_upleg.quaternion'])
    assert.equal(mask({ name: key }), 'lower')
  for (const key of ['c_spine0', 'r_wrist', 'l_thumb1'])
    assert.equal(mask({ name: key + '.quaternion' }), 'upper')
  for (const key of ['c_head.quaternion', 'l_eye.quaternion', 'Face.morphTargetInfluences'])
    assert.equal(mask({ name: key }), 'face')
  const motion = {
    Walk: { speedMps: 1.5 },
    Arc: { layer: 'upper', duration: 1.65 },
    Pulse: { layer: 'upper', duration: 1.8 },
    Dodge: { duration: 1.2 },
  }
  for (const name of ['Arc', 'Pulse']) {
    const g = { name, time: 0.5 }
    assert.deepEqual(actionMask(motion, g, 0), { upper: 1, lower: 1 })
    assert.deepEqual(actionMask(motion, g, 1.5), { upper: 1, lower: 0 })
    assert.deepEqual(actionMask(motion, g, 4), { upper: 1, lower: 0 })
    const slow = actionMask(motion, g, 0.7)
    assert.ok(slow.lower > 0 && slow.lower < 1 && slow.upper === 1)
    for (const time of [0, motion[name].duration])
      assert.equal(actionMask(motion, { name, time }, 1).upper, 0)
  }
  assert.equal(actionMask(motion, { name: 'Dodge', time: 0.5 }, 2).lower, 1)
  assert.deepEqual(actionMask(motion, null, 3), { upper: 0, lower: 0 })
})

const limits = { height: { min: 145, max: 210 }, frame: { min: -100, max: 100 } }
test('recipes fail on unsupported fields, malformed values and duplicate clips', () => {
  for (const bad of [
    null,
    [],
    { age: 18 },
    { skin: 'brown' },
    { features: [] },
    { features: { brow: 0 } },
    { features: { noseDepth: -1.1 } },
    { features: { jaw: '0.4' } },
    { features: { cheeks: Infinity } },
    { cut: 'beanie' },
    { look: 'unknown' },
    { stubble: -1 },
    { clips: ['Idle', 'Idle'] },
    { clips: ['Missing'] },
    { body: null },
    { body: { arms: 1 } },
    { body: { height: 211 } },
    { body: { frame: -101 } },
    { body: { frame: NaN } },
    JSON.parse('{"__proto__":{}}'),
  ])
    assert.throws(() => recipe(bad, limits))
  assert.equal(recipe({ body: { frame: 34 } }, limits).body.height, 178)
  assert.deepEqual(recipe({ clips: [] }, limits).clips, [])
})

const prepared = existsSync(new URL('../runtime/momentum.fmr', import.meta.url))

test('the linked skill launcher resolves its kit from another game folder', { skip: !prepared }, () => {
  const script = fileURLToPath(new URL('../skills/realistic-humans/scripts/human.mjs', import.meta.url))
  const details = JSON.parse(execFileSync(process.execPath, [script, 'describe'], { cwd: tmpdir() }))
  assert.equal(details.ready, true)
  assert.ok(details.photos)
})

test('Unreal comparison catches foot drift, no wrist motion and truncated runs', () => {
  const sample = (t, weight, wrist) =>
    `STRIDE ${t} 0 0 0 200 0 0 0 1 ${weight} 0\nJOINTS X=0 Y=0 Z=95 X=2 Y=1 Z=2 X=-2 Y=0 Z=3 X=8 Y=7 Z=${wrist}\n`
  const setup = sample(0, 0, 4)
  const baseline = setup + sample(12.58, 0, 4)
  const starts = [...variantNames, ...variantNames].map((n) => `MOTION ${n} started at 1.0\n`).join('')
  const attack = setup + starts + sample(12.58, 1, 6)
  assert.equal(compareBlend(attack, baseline).wrist, 1)
  assert.throws(() => compareBlend(attack, baseline.replaceAll('X=-2', 'X=1')), /forefoot/)
  assert.throws(() => compareBlend(attack, baseline.replaceAll('Z=4', 'Z=6')), /wrist/)
  assert.throws(() => compareBlend(attack, setup), /complete/)
})
test(
  'a fresh directory receives a skinned model, animation, notices and portable viewer',
  { skip: !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'human-check-'))
    t.after(() => rmSync(root, { force: true, recursive: true }))
    const dir = join(root, 'char')
    const file = new URL('../examples/pilot.json', import.meta.url)
    const args = ['make', '--recipe', fileURLToPath(file), '--out', dir, '--web']
    const { body } = await run(['describe'])
    assert.equal(Object.keys(body).length, 29)
    const summary = await run(args)
    await assert.rejects(run(args), /already exists/)
    assert.equal(summary.joints, 127)
    assert.match(summary.wardrobeReview, /default racing suit.*wardrobe\.md/)
    assert.ok(summary.triangles > 150000)
    const glb = readFileSync(join(dir, summary.model))
    const { chunks } = await import('../runtime/sparse.js')
    const { json, bin } = chunks(glb)
    assert.equal(json.skins[0].joints.length, 127)
    assert.deepEqual(json.meshes[0].extras.targetNames, ['Blink'])
    const primitives = json.meshes[0].primitives
    assert.ok(primitives.every((p) => p.attributes.JOINTS_0 != null && p.attributes.WEIGHTS_0 != null))
    assert.equal(primitives.length, 3)
    const delta = json.accessors[primitives[0].targets[0].POSITION]
    assert.ok(delta.min.some((x) => x < -0.001) || delta.max.some((x) => x > 0.001))
    assert.deepEqual(
      json.animations.map((a) => a.name),
      ['Idle', 'Reach'],
    )
    assert.ok(json.animations.every((a) => a.channels.some((c) => c.target.path === 'weights')))
    assert.ok(json.materials[0].normalTexture)
    assert.ok(json.materials[0].pbrMetallicRoughness.metallicRoughnessTexture)
    for (const v of json.bufferViews) assert.ok(v.byteOffset + v.byteLength <= bin.byteLength)
    for (const f of ['NOTICE.txt', 'LICENSE.txt', 'CHANGES.txt'])
      assert.ok(existsSync(join(dir, summary.notices, f)))
    const html = readFileSync(join(dir, summary.preview), 'utf8')
    assert.ok(html.includes(glb.toString('base64')))
    assert.ok(!html.includes('/* imports */'))
    assert.ok(!html.includes('/* marina */'))
  },
)

test(
  'sport can export a static rig without the portrait assets or web page',
  { skip: !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'human-static-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const dir = join(root, 'static')
    const file = join(root, 'input.json')
    writeFileSync(file, JSON.stringify({ clips: [], body: { height: 169, frame: -47 }, cut: 'shaved' }))
    const result = await run(['make', '--recipe', file, '--out', dir])
    assert.equal(result.preview, null)
    assert.equal(result.heightCm, 169)
    assert.ok(!existsSync(join(dir, 'index.html')))
    const { chunks } = await import('../runtime/sparse.js')
    const { json } = chunks(readFileSync(join(dir, result.model)))
    assert.equal(json.animations, undefined)
    assert.equal(json.meshes[0].primitives.length, 2)
    assert.equal(json.skins[0].joints.length, 127)
  },
)

const imani = fileURLToPath(new URL('../looks/imani', import.meta.url))
const example = fileURLToPath(new URL('../examples/imani.json', import.meta.url))

test('a custom face requires a measured front and side sheet', { skip: !prepared }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'human-landmarks-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const { identityMaps } = await import('../src/ren.mjs')
  const sheet = identityMaps(imani)
  for (const sample of [sheet.face(630, 550), sheet.profile(500, 650)])
    assert.ok(sample.length === 3 && sample.every((n) => n >= 0 && n <= 255))
  const file = join(root, 'custom.json')
  writeFileSync(file, JSON.stringify({ look: 'custom' }))
  const out = join(root, 'out')
  await assert.rejects(run(['make', '--recipe', file, '--out', out]), /--identity/)
  assert.ok(!existsSync(out))
  copyFileSync(join(imani, 'portrait.png'), join(root, 'portrait.png'))
  const points = JSON.parse(readFileSync(join(imani, 'landmarks.json')))
  for (const error of [
    { eyesY: -15 },
    { profileEarX: points.profileEyeX },
    { mouthWidth: undefined },
    { chinY: 99999 },
  ]) {
    writeFileSync(join(root, 'landmarks.json'), JSON.stringify({ ...points, ...error }))
    assert.throws(() => identityMaps(root), /pixel coordinates/)
  }
})

test('a requested Blender pass never silently falls back', { skip: !prepared }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'human-unavailable-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const old = process.env.GLITCHLESS_BLENDER
  try {
    process.env.GLITCHLESS_BLENDER = join(root, 'missing')
    const out = join(root, 'character')
    await assert.rejects(run(['make', '--recipe', example, '--out', out, '--blender']), /GLITCHLESS_BLENDER/)
    assert.ok(!existsSync(out))
  } finally {
    if (old === undefined) delete process.env.GLITCHLESS_BLENDER
    else process.env.GLITCHLESS_BLENDER = old
  }
})

test(
  'headless Blender creates the editable scene, portrait and skinned lashes for a new face',
  { skip: !prepared || process.env.GLITCHLESS_TEST_BLENDER !== '1' },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'human-studio-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const out = join(root, 'Imani study')
    const summary = await run([
      'make',
      '--blender',
      '--web',
      '--recipe',
      example,
      '--identity',
      imani,
      '--out',
      out,
    ])
    const { groom, blender } = summary
    assert.ok(groom.scalp > 10000 && groom.brows > 500 && groom.lashes > 100)
    assert.equal(blender.curves, groom.scalp * 3)
    assert.equal(blender.joints, 127)
    assert.deepEqual(blender.clips, { Idle: 4.2, Reach: 2.6 })
    assert.deepEqual(blender.morphs, ['Blink'])
    assert.ok(statSync(join(out, blender.blend)).size > 1000000)
    assert.equal(readFileSync(join(out, blender.portrait)).subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    const saved = readFileSync(join(out, summary.recipe), 'utf8')
    assert.equal(JSON.parse(saved).look, 'custom')
    assert.ok(!saved.includes(imani))
    const { chunks } = await import('../runtime/sparse.js')
    const { json } = chunks(readFileSync(join(out, summary.model)))
    const hair = json.meshes[0].primitives[2]
    for (const attrib of ['JOINTS_0', 'WEIGHTS_0', 'POSITION'])
      assert.equal(json.accessors[hair.attributes[attrib]].count, groom.vertices)
    assert.equal(json.accessors[hair.indices].count, 3 * groom.triangles)
    const delta = json.accessors[hair.targets[0].POSITION]
    assert.ok(delta.min.some((n) => n < -0.001) || delta.max.some((n) => n > 0.001))
  },
)

import { performance, checkDialogue } from '../src/dialogue.mjs'
const lines = new URL('../examples/ren-dialogue.json', import.meta.url)
const sound = new URL('../examples/mirror.wav', import.meta.url)

test('dialogue cues are ordered, bounded and share the take clock', () => {
  const data = JSON.parse(readFileSync(lines))
  checkDialogue(data)
  const frames = performance(data)
  assert.equal(frames.length, 313)
  assert.equal(frames.at(-1).t, 10.4)
  assert.ok(frames[11].weights[0] > 0.95)
  assert.ok(frames[47].jaw > 6)
  assert.ok(frames[57].jaw < 0)
  assert.ok(frames.some((f) => f.x > 10) && frames.some((f) => f.x < -8))
  assert.ok(frames.every((f) => f.weights.every((n) => n >= 0 && n <= 1)))
  assert.deepEqual(recipe({ dialogue: data, clips: [] }, limits).clips, ['Dialogue'])
  assert.throws(() => recipe({ clips: ['Dialogue'] }, limits))
  for (const invalid of [
    null,
    [],
    { other: 0 },
    { duration: 0 },
    { mouth: [[0.2, 'oops']] },
    { mouth: [[0.2, 'AH', -1]] },
    { mouth: [[0.2, 'M', 1.2]] },
    { eyes: [[4, 30, 0]] },
    {
      eyes: [
        [3, 2, 0],
        [1, -4, 0],
      ],
    },
    { head: [[0.5, 0, 0, 0, false, 0, 0]] },
    { blinks: [11] },
    { blinks: [3, 3] },
  ]) {
    assert.throws(() =>
      checkDialogue(invalid === null || Array.isArray(invalid) ? invalid : { ...data, ...invalid }),
    )
  }
})

test(
  'the spoken take keeps idle playback, animated eye and jaw joints, and a separate oral mesh',
  { skip: !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'spoken-take-'))
    t.after(() => rmSync(root, { force: true, recursive: true }))
    const out = join(root, 'take')
    const args = ['make', '--out', out, '--audio', fileURLToPath(sound)]
    await assert.rejects(run([...args, '--dialogue', fileURLToPath(lines), '--gaze', 'left']), /gaze/)
    const result = await run([...args, '--dialogue', fileURLToPath(lines), '--web'])
    assert.deepEqual(readFileSync(join(out, result.audio)), readFileSync(sound))
    const saved = JSON.parse(readFileSync(join(out, 'recipe.json')))
    assert.deepEqual(recipe(saved, (await run(['describe'])).body), saved)
    const { chunks } = await import('../runtime/sparse.js')
    const { json } = chunks(readFileSync(join(out, result.model)))
    const mesh = json.meshes[0]
    assert.equal(mesh.extras.targetNames.length, 11)
    assert.deepEqual(mesh.extras.targetNames, result.morphs)
    assert.ok(mesh.primitives.every((p) => p.targets.length === mesh.weights.length))
    const mouth = mesh.primitives.at(-1)
    assert.equal(json.materials[mouth.material].name, 'Mouth')
    const { min, max } = json.accessors[mouth.attributes.POSITION]
    assert.ok(max[0] - min[0] > 0.045 && max[0] - min[0] < 0.09)
    assert.ok(json.accessors[mouth.targets.at(-1).POSITION].max[1] > 0.002)
    assert.deepEqual(
      json.animations.map((a) => a.name),
      ['Dialogue', 'Idle', 'Reach'],
    )
    for (const a of json.animations) {
      const { sampler } = a.channels.find((c) => c.target.path === 'weights')
      const { input, output } = a.samplers[sampler]
      assert.equal(json.accessors[output].count, json.accessors[input].count * mesh.weights.length)
    }
    const dialogue = json.animations[0]
    for (const name of ['c_jaw', 'l_eye', 'r_eye', 'c_head']) {
      const { sampler } = dialogue.channels.find(
        ({ target }) => target.path === 'rotation' && json.nodes[target.node].name === name,
      )
      const { input, output } = dialogue.samplers[sampler]
      assert.equal(json.accessors[input].count, 313)
      assert.equal(json.accessors[output].count, 313)
    }
    const html = readFileSync(join(out, 'index.html'), 'utf8')
    assert.ok(html.includes(readFileSync(sound).toString('base64')))
  },
)

import { readAudio } from '../src/audio.mjs'
const preparedVoice = existsSync(new URL('../runtime/voice/phones.onnx', import.meta.url))
const mp3 = fileURLToPath(new URL('../examples/ren.mp3', import.meta.url))
test(
  'a single MP3 drives an editable, synchronized take including breaks and lip seals',
  { skip: !preparedVoice || !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'voice-test-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const capture = await readAudio(mp3)
    assert.equal(capture.format, 'mp3')
    assert.equal(capture.duration, 11.2)
    assert.equal(capture.samples.length, 179200)
    const out = join(root, 'character')
    const old = join(root, 'old.json')
    writeFileSync(old, JSON.stringify({ clips: ['Dialogue'], dialogue: JSON.parse(readFileSync(lines)) }))
    const result = await run([
      'make',
      '--out',
      out,
      '--recipe',
      old,
      '--audio',
      mp3,
      '--gaze',
      'right',
      '--web',
    ])
    assert.equal(result.analysis.source, 'mp3')
    assert.ok(result.analysis.phones > 10)
    assert.equal(result.analysis.emotionTiming, 'audio')
    assert.ok(result.analysis.predictions.length >= 2)
    assert.ok(result.analysis.predictions.every((p) => p.score > 0 && p.score <= 1 && p.strength <= 0.8))
    assert.equal(result.morphs.length, 16)
    assert.ok(
      ['Concern', 'Downturn', 'Smirk', 'NoseWrinkle', 'EyesWide'].every((s) => result.morphs.includes(s)),
    )
    const data = JSON.parse(readFileSync(join(out, result.cues)))
    checkDialogue(data)
    assert.deepEqual(data, JSON.parse(readFileSync(join(out, result.recipe))).dialogue)
    assert.equal(data.duration, 11.2)
    assert.ok(data.emotions.length > 1)
    assert.equal(
      data.emotions.some((e) => e.start < 7.4 && e.end > 5.5),
      false,
    )
    assert.deepEqual(readFileSync(join(out, result.audio)), capture.audio)
    assert.ok(readFileSync(join(out, result.preview), 'utf8').includes(capture.audio.toString('base64')))
    assert.ok(data.mouth.some(([time, shape]) => time > 2.9 && time < 3.12 && shape === 'M'))
    const frames = performance(data)
    assert.equal(frames.length, 337)
    assert.ok(frames.slice(0, 85).every((f) => f.jaw <= 0))
    assert.ok(frames.slice(89, 94).some((f) => f.weights[8] > 0.8))
    assert.ok(frames.slice(120, 154).some((f) => f.jaw > 4.2))
    assert.ok(frames.slice(170, 220).every((f) => f.jaw <= 0))
    assert.ok(frames.some((f) => f.x > 5) && frames.some((f) => f.weights[0] > 0.8))
    assert.ok(frames.every((f) => f.weights.every((x) => x >= 0 && x <= 1)))
    const saved = await readAudio(join(out, result.audio))
    assert.deepEqual(saved.samples, capture.samples)
    assert.equal(saved.duration, data.duration)
  },
)
test(
  'analysis handles a second speaker, including the last window and shared mix',
  { skip: !preparedVoice },
  async () => {
    const take = fileURLToPath(new URL('../examples/imani.mp3', import.meta.url))
    const mix = fileURLToPath(new URL('../examples/boat.wav', import.meta.url))
    const data = await run([
      'analyze',
      '--audio',
      take,
      '--gaze',
      'left',
      '--tags',
      fileURLToPath(new URL('../examples/imani.tags.json', import.meta.url)),
    ])
    assert.ok(data.emotions.some((e) => e.emotion === 'happy'))
    assert.ok(data.emotions.some((e) => e.emotion === 'wry' && e.start > 8))
    assert.ok(data.emotions.every((e) => e.strength === 1))
    checkDialogue(data)
    assert.equal(data.duration, (await readAudio(mix)).duration)
    assert.ok(data.mouth.some(([t, p]) => t > 9 && p !== 'rest'))
    assert.ok(data.mouth.some(([t, p]) => t > 5.8 && t < 6.4 && p === 'M'))
    assert.ok(data.eyes[0][1] < 0)
    assert.ok(data.blinks.length >= 2)
  },
)
test('automatic recognition rejects invalid inputs before exporting', { skip: !preparedVoice }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'voice-check-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const file = join(root, 'silent.wav'),
    out = join(root, 'take')
  const wav = readFileSync(sound)
  wav.fill(0, wav.indexOf('data') + 8)
  writeFileSync(file, wav)
  await assert.rejects(run(['analyze']), /audio/)
  await assert.rejects(run(['analyze', '--audio', file, '--gaze', 'away']), /gaze/)
  await assert.rejects(run(['analyze', '--audio', file]), /No speech/)
  await assert.rejects(
    run(['make', '--audio', mp3, '--dialogue', fileURLToPath(lines), '--out', out]),
    /duration/,
  )
  assert.ok(!existsSync(out))
  writeFileSync(file, wav.subarray(0, 200))
  await assert.rejects(readAudio(file), /Truncated/)
})

import { directions, emotions } from '../src/emotion.mjs'
test('ElevenLabs character timing preserves tag boundaries and discards payloads', () => {
  const text = 'Hi! [WHISPERS] Hey. [laughs] A [door shuts]'
  const input = {
    audio_base64: 'unused',
    alignment: { characters: [...text], character_start_times_seconds: [...text].map((_, i) => i / 50) },
  }
  const parsed = directions(input, [{ t: 0.2 }], 1.5)
  assert.equal(parsed.timing, 'alignment')
  assert.equal(parsed.ignored, 1)
  assert.deepEqual(
    parsed.tags.map((t) => t.emotion),
    ['soft', 'laugh'],
  )
  assert.equal(parsed.tags[0].start, text.indexOf('[') / 50)
  assert.equal(parsed.tags[1].start, text.indexOf('[laughs]') / 50)
  assert.ok(!JSON.stringify(parsed).includes('unused'))
  assert.throws(() => directions({ ...input.alignment, character_start_times_seconds: [0] }, [], 1), /timing/)
})
test('plain scripts snap to nearby breaks and timed tags reject bad clocks', () => {
  const parsed = directions(
    '[angry] Get back! [voice breaking] Please.',
    [0.12, 0.3, 0.45, 1.37, 1.55, 1.64].map((t) => ({ t })),
    2,
  )
  assert.equal(parsed.timing, 'estimated')
  assert.equal(parsed.tags[0].emotion, 'angry')
  assert.equal(parsed.tags[1].emotion, 'sad')
  assert.ok(Math.abs(parsed.tags[1].start - 1.32) < 0.01)
  for (const tags of [
    [{ tag: 'sad', start: -1 }],
    [{ tag: 'happy', start: 0.6, end: 0.1 }],
    [{ tag: 'warm', start: 0.1, strength: 4 }],
    [{ tag: 'sad', start: 4 }],
  ])
    assert.throws(() => directions(tags, [], 2), /seconds/)
})
test('direction changes emotional movement but preserves closure and keeps all weights bounded', () => {
  const take = {
    duration: 1.8,
    head: [],
    eyes: [],
    blinks: [0.77],
    mouth: [
      [0, 'M'],
      [1.8, 'M'],
    ],
  }
  const emote = (emotion) => ({ ...take, emotions: [{ start: 0.25, end: 1.26, emotion, strength: 1 }] })
  const snapshots = {}
  for (const emotion of emotions) {
    const data = emote(emotion)
    checkDialogue(data)
    const keys = performance(data)
    snapshots[emotion] = keys[15]
    assert.ok(
      keys.every(
        (f) =>
          f.weights.length === 15 &&
          f.weights.every((w) => w >= 0 && w <= 1) &&
          f.jaw < 0 &&
          f.weights[8] > 0.9,
      ),
    )
    assert.ok(keys[23].weights[12] < 0.03)
  }
  assert.ok(snapshots.angry.weights[2] > 0.75)
  assert.ok(snapshots.sad.weights[10] > 0.6 && snapshots.sad.y < 0)
  assert.ok(snapshots.happy.weights[4] > snapshots.angry.weights[4])
  assert.ok(snapshots.surprised.weights[12] > 0.52)
  const open = performance({ ...emote('wry'), mouth: [] })[15]
  assert.ok(open.weights[14] > 0.8)
  // Pull back the smirk during a full M to preserve lip contact.
  assert.ok(snapshots.wry.weights[14] > 0.3 && snapshots.wry.weights[14] < open.weights[14] / 2)
  assert.throws(() => checkDialogue(emote('invalid')), /emotion/)
  assert.throws(
    () => checkDialogue({ ...take, emotions: [...emote('angry').emotions, ...emote('sad').emotions] }),
    /non-overlapping/,
  )
})
test('an expression override cannot quietly discard user cues', async () => {
  await assert.rejects(run(['analyze', '--audio', 'x', '--emotion', 'off', '--tags', 'x']), /single/)
  await assert.rejects(run(['analyze', '--audio', 'x', '--emotion', 'unknown']), /Unknown emotion/)
  await assert.rejects(run(['make', '--dialogue', 'x', '--audio', 'x', '--tags', 'y']), /manual/)
})

test('a renamed recording keeps provider directions only if the original audio matches', async (t) => {
  const { voiceOptions } = await import('../src/cli.mjs')
  const root = mkdtempSync(join(tmpdir(), 'human-directions-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const audio = join(root, 'saved.mp3')
  const sidecar = join(root, 'saved.tags.json')
  const alignment = {
    characters: [...'Yes. No!'],
    character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.74, 0.8, 0.95],
  }
  const info = { audioSha256: 'test', text: '[whispers] Yes. [angry] No!', alignment }
  writeFileSync(sidecar, JSON.stringify(info))
  const track = { sha256: 'test' }
  const options = voiceOptions({ audio }, track)
  const result = directions(options.tags, [], 1.4)
  assert.equal(result.timing, 'alignment')
  assert.deepEqual(
    result.tags.map((t) => [t.emotion, t.start]),
    [
      ['soft', 0],
      ['angry', 0.74],
    ],
  )
  assert.throws(() => voiceOptions({ audio }, { sha256: 'another' }), /different recording/)
  assert.equal(voiceOptions({ audio, 'no-sidecar': true }, track).tags, null)
  assert.equal(voiceOptions({ audio, emotion: 'off' }, track).tags, null)
  writeFileSync(sidecar, JSON.stringify({ ...info, text: 'Yes. No!' }))
  assert.equal(voiceOptions({ audio }, track).tags, null)
  const changed = directions({ ...info, text: '[whispers] Yes! [angry] No!' }, [{ t: 0.1 }, { t: 0.7 }], 1.4)
  assert.equal(changed.timing, 'estimated')
})

test(
  'third-person glTF has smooth closed strides, in-place and root motion, and separate leaps',
  { skip: !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'human-locomotion-'))
    t.after(() => rmSync(root, { force: true, recursive: true }))
    const { chunks } = await import('../runtime/sparse.js')
    for (const travel of [false, true]) {
      const dir = join(root, travel ? 'travel' : 'game')
      const summary = await run([
        'make',
        travel ? '--locomotion' : '--actions',
        '--out',
        dir,
        ...(travel ? ['--travel'] : ['--web']),
      ])
      const clips = JSON.parse(readFileSync(join(dir, 'motion.json'), 'utf8'))
      const powers = travel ? [] : ['Arc', 'Pulse', 'Jetpack', 'Dodge', ...variantNames]
      assert.deepEqual(Object.keys(clips), [
        'Walk',
        'Run',
        'Jump',
        'Leap',
        'StrafeLeft',
        'StrafeRight',
        ...powers,
      ])
      assert.equal(clips.StrafeLeft.lateral, 1)
      assert.equal(clips.StrafeRight.lateral, -1)
      assert.equal(clips.StrafeLeft.distanceM, clips.StrafeRight.distanceM)
      assert.ok(clips.StrafeLeft.loop && clips.StrafeLeft.distanceM > 1)
      if (!travel)
        for (const key of ['Arc', 'Pulse']) {
          assert.equal(clips[key].layer, 'upper')
          assert.equal(clips[key].branch, 'c_spine0')
        }
      for (const power of powers) {
        const clip = clips[power]
        assert.equal(clip.loop, false)
        const events = Object.values(clip.events)
        assert.deepEqual(
          events,
          [...events].sort((a, b) => a - b),
        )
        assert.ok(events[0] > 0 && events.at(-1) < clip.duration)
        assert.ok(clip.distanceM < 0.001)
      }
      if (!travel) {
        assert.equal(variantNames.length, 5)
        for (const name of variantNames) {
          const item = clips[name]
          assert.equal(item.source, 'mocap')
          assert.match(item.capture, /^CMU \d+_\d+$/)
          assert.equal(item.family, 'Arc')
          assert.equal(item.branch, 'c_spine0')
          assert.equal(item.ribbon.length, 73)
          const [f, s] = item.preferredVelocity
          assert.equal(chooseArc(clips, clips.Run.speedMps * f, clips.StrafeRight.speedMps * s), name)
          assert.ok(item.events.chainAt + 0.26 < item.duration)
        }
        const { ribbon, duration } = clips.Arc
        assert.equal(ribbon.length, Math.round(duration * 60) + 1)
        for (const axis of ribbon) assert.ok(Math.abs(Math.hypot(...axis) - 1) < 0.00002)
      }
      const projectDir = join(root, 'gameSample')
      if (travel) assert.throws(() => createSample(dir, projectDir), /without --travel/)
      else {
        const sample = createSample(dir, projectDir)
        assert.ok(existsSync(sample.project) && existsSync(sample.setup))
        assert.ok(existsSync(join(projectDir, 'Source', 'PierBlend', 'PierBlendMode.cpp')))
        assert.ok(existsSync(join(projectDir, 'SourceArt', 'notices', 'Motion-NOTICE.txt')))
        assert.equal(
          statSync(join(projectDir, 'SourceArt', 'character.glb')).size,
          statSync(join(dir, summary.model)).size,
        )
        assert.throws(() => createSample(dir, projectDir), /EEXIST/)
      }
      assert.ok(clips.Leap.distanceM > clips.Jump.distanceM + 2)
      assert.ok(clips.Leap.flightSeconds[1] > clips.Leap.flightSeconds[0])
      assert.ok(existsSync(join(dir, 'notices', 'Motion-NOTICE.txt')))
      if (!travel) {
        const html = readFileSync(join(dir, summary.play), 'utf8')
        assert.ok(html.includes('AnimationMixer') && !html.includes('/* movement */'))
        assert.ok(html.includes('function strideMix(') && !html.includes('/* blending */'))
        assert.ok(html.includes('function gameEffects(') && !html.includes('/* effects */'))
      }
      const { json, bin } = chunks(readFileSync(join(dir, summary.model)))
      const read = (id) => {
        const a = json.accessors[id],
          v = json.bufferViews[a.bufferView]
        return new Float32Array(
          bin.buffer,
          bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0),
          a.count * { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type],
        )
      }
      for (const clip of json.animations.filter((a) => clips[a.name])) {
        const report = clips[clip.name]
        assert.equal(report.travel, travel ? 'root' : 'in-place')
        const world = clip.channels.find((c) => c.target.node === 0 && c.target.path === 'translation')
        assert.equal(!!world, travel)
        if (clip.name === 'Jetpack') {
          const root = clip.channels.find(
            (c) => json.nodes[c.target.node].name === 'root' && c.target.path === 'translation',
          )
          const y = read(clip.samplers[root.sampler].output).filter((_, i) => i % 3 === 1)
          assert.ok(Math.max(...y) > y[0] + 0.82 && Math.abs(y.at(-1) - y[0]) < 0.01)
        }
        if (world) {
          const path = read(clip.samplers[world.sampler].output)
          assert.ok(
            Math.abs(Math.hypot(path.at(-3) - path[0], path.at(-1) - path[2]) - report.distanceM) < 0.0001,
          )
        }
        for (const c of clip.channels) {
          const s = clip.samplers[c.sampler],
            times = read(s.input),
            values = read(s.output)
          assert.ok(Math.abs(times.at(-1) - report.duration) < 0.0001)
          const n = values.length / times.length
          if (c.target.path === 'rotation') {
            for (let i = 0; i < values.length; i += 4) {
              assert.ok(Math.abs(Math.hypot(...values.slice(i, i + 4)) - 1) < 0.00001)
              if (i > 0)
                assert.ok(values.slice(i, i + 4).reduce((dot, x, j) => dot + x * values[i + j - 4], 0) >= 0)
            }
          }
          if (
            clip.name === 'Arc' &&
            ['r_wrist', 'r_lowarm', 'c_spine0'].includes(json.nodes[c.target.node].name) &&
            c.target.path === 'rotation'
          ) {
            // Inspect the same part of the gesture at 60 Hz on every export.
            // Only flags sustained holds, so a natural reversal can pass.
            let still = 0
            for (let j = 15; j < 66; j++) {
              const q = values.subarray(4 * j, 4 * j + 4)
              const dot = q.reduce((sum, v, k) => sum + v * values[4 * j + 4 + k], 0)
              const angle = (2 * Math.acos(Math.min(1, Math.abs(dot))) * 180) / Math.PI
              still = angle < 0.1 ? still + 1 : 0
              assert.ok(still < 5, 'Arc holds ' + json.nodes[c.target.node].name + ' for too long')
            }
          }
          if (!report.loop || !c.target.node) continue
          for (let i = 0; i < n; i++) assert.ok(Math.abs(values[i] - values[values.length - n + i]) < 0.00001)
          if (json.nodes[c.target.node].name === 'root' && c.target.path === 'translation') {
            const dt = times[1] - times[0]
            for (let k = 0; k < times.length - 1; k++) {
              const prev = (k || times.length - 1) - 1
              const acc = (values[prev * 3 + 1] - 2 * values[k * 3 + 1] + values[k * 3 + 4]) / (dt * dt)
              assert.ok(Math.abs(acc) < 25, clip.name + ' vertical acceleration ' + acc)
            }
          }
        }
      }
    }
  },
)

test('baked dialogue banks map exact recordings to playable finite speech frames',
  { skip: !preparedVoice }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'line-bank-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    copyFileSync(mp3, join(dir, 'intro.mp3'))
    const file = join(dir, 'lines.json')
    const out = join(dir, 'acting')
    writeFileSync(file, JSON.stringify({ clips: { intro: { file: 'intro.mp3', mood: 'smug' } } }))
    const args = ['performances', '--source', file, '--out', out]
    const result = await run(args)
    assert.equal(result.count, 1)
    assert.equal(result.ignoredTags, 0)
    const { pathToFileURL } = await import('node:url')
    const { default: data } = await import(pathToFileURL(join(out, result.data)))
    const { createSpeechLayer } = await import(pathToFileURL(join(out, result.player)))
    const { observeActor } = await import(pathToFileURL(join(out, result.probe)))
    assert.equal(typeof observeActor, 'function')
    const { duration, frames } = data.clips.intro
    assert.equal(duration, 11.2)
    assert.ok(frames.every(f => f.length === data.shapes.length + 6 && f.every(Number.isFinite)))
    const face = {
      morphTargetDictionary: Object.fromEntries(data.shapes.map((k, i) => [k, i])),
      morphTargetInfluences: data.shapes.map(() => 0),
    }
    const joint = { rotateX() { return this }, rotateY() { return this }, rotateZ() { return this } }
    const speak = createSpeechLayer({ getObjectByName: () => joint, traverse: fn => fn(face) }, data)
    assert.throws(() => speak('missing', 1), /Missing performance/)
    assert.equal(speak('intro', duration + 1), false)
    assert.ok(frames.some((f, i) =>
      speak('intro', i * duration / (frames.length - 1)) &&
      face.morphTargetInfluences[face.morphTargetDictionary.Round] > 0.02))
    await assert.rejects(run(args), /new output directory/)
  })
