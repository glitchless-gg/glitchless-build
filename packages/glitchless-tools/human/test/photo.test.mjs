import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { photoReady, readFaces, sampler } from '../src/photo/detect.mjs'
import { exposedArm } from '../src/photo/surface.mjs'
import { expression } from '../src/photo/sculpt.mjs'
import { landmarkField, register } from '../src/photo/registration.mjs'
import { combine, photoFit, outfit, facialMeasurements } from '../src/photo/measure.mjs'
import { run } from '../src/cli.mjs'

const kit = (f) => fileURLToPath(new URL('../' + f, import.meta.url))
const ready = photoReady() && existsSync(kit('runtime/momentum.fmr'))
const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'two-portraits-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  return dir
}

test('photo options never silently use a template or a single file', async () => {
  for (const args of [
    ['--photo', 'one.jpg'],
    Array.from({ length: 7 }, (_, i) => ['--photo', String(i)]).flat(),
    ['--photo', 'a', '--photo', 'b', '--identity', 'stock'],
    ['--shirt'],
    ['--glasses', 'black'],
  ])
    await assert.rejects(run(['make', '--out', 'never-created', ...args]), /photo/)
  await assert.rejects(
    run(['make', '--photo', 'a', '--photo', 'b', '--glasses', 'silver']),
    /auto, black or off/,
  )
})
test('sleeve and trouser estimates leave skin on wrists and hands', () => {
  const skin = [94, 81, 61],
    linen = [207, 204, 200],
    shirt = [30, 30, 130]
  const view = {
    room: 16,
    chin: [0, 1],
    skin,
    sample: (x, y) => (Math.abs(x) > 2 ? skin : y > 11.5 ? linen : shirt),
  }
  const outfitFit = outfit(view)
  assert.deepEqual(outfitFit, { sleeves: 'short', pants: linen })
  assert.equal(exposedArm(outfitFit, 20, 140, 1, 0), 0)
  assert.equal(exposedArm(outfitFit, 34, 120, 1, 0), 1)
  const long = outfit({ ...view, room: 9, sample: () => shirt })
  assert.deepEqual(long, { sleeves: 'long', pants: null })
  assert.equal(exposedArm(long, 34, 120, 1, 0), 0)
  for (const style of [outfitFit, long]) {
    assert.equal(exposedArm(style, 50, 112, 0.5, 1), 1)
    assert.equal(exposedArm(style, 8, 96, 0, 0), 0)
  }
})
test('fit retains asymmetric eye openings and registers both lip contours independently', () => {
  const pts = Array.from({ length: 478 }, () => [0, 0, 0])
  const set = (i, x, y) => (pts[i] = [x / 64, y / 64, 0])
  set(159, -32, -4)
  set(145, -32, 4)
  set(386, 32, -7)
  set(374, 32, 5)
  set(107, -15, -17)
  set(55, -15, -13)
  set(336, 15, -24)
  set(285, 15, -20)
  set(0, 0, 60)
  set(13, 0, 64)
  set(14, 0, 78)
  set(17, 0, 86)
  const view = { pts, mouth: [0, 71 / 64], skin: [135, 101, 79], sample: () => view.skin, unit: 220, sin: 0 }
  const shape = facialMeasurements(view, view)
  assert.ok(shape.brow[0][0] < shape.brow[1][0] && shape.eyes[0] < shape.eyes[1])
  const map = landmarkField(view, shape)
  assert.ok(Math.abs(map(0, 65.3)[1] * 64 - 64) < 2)
  assert.ok(Math.abs(map(0, 66.6)[1] * 64 - 78) < 2)
  const sample = register(view, shape)
  // Flat illumination and uniform skin should not create new marks.
  assert.deepEqual(sample(0.5, 159), [1, 1, 1, 1])
})

test('a portrait smile leaves the tongue and throat behind the teeth', () => {
  const body = {
    anchor: [0, 0, 0],
    evaluate: () => ({ positions: [0, 0, 0] }),
    jointNames: ['c_head', 'c_jaw'],
  }
  const oral = {
    position: new Float32Array(12),
    joints: new Uint16Array(16),
    uv: [0.0625, 0, 0.4375, 0, 0.1875, 0, 0.5625, 0],
  }
  const fit = { grin: { gap: 0.4, lips: 1 }, report: { expression: 1 } }
  const { teeth } = expression(body, {}, new Float32Array(72), [0, 0, 0], fit, 0.001, oral)
  assert.ok(teeth.slice(0, 6).every((v) => v === 0))
  assert.ok(teeth[8] > teeth[11] && teeth[11] > 0)
})

test('phone orientation is applied before sampling or measuring', () => {
  const exifBuffer = Buffer.from('0049492a0008000000010012010300010000000600000000000000', 'hex')
  const data = Uint8Array.from({ length: 6 * 4 }, (_, i) => Math.floor(i / 4))
  const img = sampler({ width: 3, height: 2, data, exifBuffer })
  assert.deepEqual([img.width, img.height], [2, 3])
  assert.deepEqual(img.rgb(0, 0), [3, 3, 3])
  assert.deepEqual(img.rgb(0.5, 1), [2.5, 2.5, 2.5])
})
test('choose by pose, resolution and aperture, independent of upload order', () => {
  const view = {
    yaw: 0,
    id: 1,
    quality: 10,
    unit: 120,
    breadth: 2.08,
    chinWidth: 1.6,
    nose: 0.52,
    cos: 1,
    lipHeight: 0.28,
    beard: 0.12,
    skin: [147, 105, 79],
    hair: [45, 25, 23],
    hairline: 1.1,
    tip: [0, 0.61, -0.65],
    gap: 0.27,
    room: 10,
    width: 9,
    glasses: true,
    digest: 'a',
  }
  const close = {
    ...view,
    id: 2,
    yaw: 0.37,
    quality: 14,
    nose: 0.58,
    room: 0.9,
    glasses: false,
    gap: 0.01,
    digest: 'b',
  }
  const a = combine([view, close], { shirt: true })
  const b = combine([close, view], { shirt: true })
  assert.equal(a.neutral, close)
  assert.equal(a.grin, view)
  assert.equal(a.report.front, 1)
  assert.equal(a.shirt, view)
  assert.equal(a.frames, true)
  assert.deepEqual(a.defaults, b.defaults)
  assert.deepEqual(a.report, b.report)
  assert.equal(combine([view, close], { glasses: 'off' }).frames, false)
  assert.throws(
    () =>
      combine([
        { ...view, yaw: 0.8 },
        { ...close, yaw: 0.7 },
      ]),
    /straight-on/,
  )
  assert.throws(() => combine([{ ...view, room: 1 }, close], { shirt: true }), /waist/)
})
test(
  'offline detection rejects ambiguous inputs and exports an animated, skinned portrait without source paths',
  { skip: !ready },
  async (t) => {
    const dir = temp(t)
    const { default: png } = await import('../runtime/pngjs/png-sync.js')
    const first = kit('looks/ren/face.png'),
      second = join(dir, 'test-variant.png')
    const face = png.read(readFileSync(first))
    // Exercise decoding and the similar-angle warning on public kit artwork.
    const blank = join(dir, 'empty.png')
    writeFileSync(blank, png.write({ width: 128, height: 128, data: Buffer.alloc(128 * 128 * 4) }))
    await assert.rejects(readFaces([first, first]), /identical/)
    await assert.rejects(readFaces([blank, first]), /No clear face/)
    const pair = Buffer.alloc(face.data.length * 2)
    const stride = face.width * 4
    for (let j = 0; j < face.height; j++)
      for (const side of [0, 1]) face.data.copy(pair, (j * 2 + side) * stride, j * stride, (j + 1) * stride)
    writeFileSync(second, png.write({ width: face.width * 2, height: face.height, data: pair }))
    await assert.rejects(readFaces([first, second]), /Multiple faces/)
    for (let i = 0; i < face.data.length; i += 4) face.data[i] = Math.floor(face.data[i] * 0.91)
    writeFileSync(second, png.write(face))
    const third = join(dir, 'third.png')
    for (let i = 2; i < face.data.length; i += 4) face.data[i] = Math.floor(face.data[i] * 0.96)
    writeFileSync(third, png.write(face))
    await assert.rejects(readFaces([first, second, first]), /Photos 1 and 3 are identical/)
    const extra = await photoFit([second, first, third])
    assert.equal(extra.report.geometry.inputs.length, 3)
    assert.equal(extra.report.geometry.method, 'two-view fallback')
    assert.equal(JSON.stringify(extra.report).includes(dir), false)
    const fit = await photoFit([second, first])
    assert.equal(fit.report.glasses, false)
    assert.equal(fit.report.expression, null)
    assert.equal(fit.report.face.method, 'landmarks')
    assert.deepEqual(fit.report.face.maskedFrames, [])
    assert.deepEqual(fit.report.face.eyeFit, { method: 'lid contours', photos: [1, 2] })
    assert.ok([null, 1, 2].includes(fit.report.face.irisPhoto))
    assert.match(fit.report.warnings.join(' '), /Similar angles/)
    const out = join(dir, 'Actor')
    const result = await run([
      'make',
      '--photo',
      first,
      '--photo',
      second,
      '--out',
      out,
      '--glasses',
      'black',
    ])
    assert.equal(result.joints, 127)
    assert.deepEqual(result.clips, ['Idle', 'Reach', 'Smile'])
    assert.equal(result.photos.glasses, true)
    const { headReview, detail } = result.photos.geometry
    assert.equal(headReview.orbit.after.measured, 42)
    assert.equal(headReview.reference, 'pre-refinement mesh')
    assert.equal(detail.passes.find((p) => p.mode === 'vault').accepted, false)
    for (const pass of detail.passes.filter((p) => p.accepted)) {
      assert.ok(pass.after < pass.before)
      assert.equal(pass.motion.folds, 0)
      if (pass.validation) assert.ok(pass.validation.after <= pass.validation.before)
    }
    const file = join(out, result.model)
    const check = join(dir, 'review')
    const checkArgs = ['verify-head', '--source', file, '--baseline', file, '--out', check]
    const report = await run(checkArgs)
    assert.equal(report.measured, 42)
    assert.equal(report.depthMm, 0)
    assert.equal(report.reference, 'baseline GLB')
    const heatmap = png.read(readFileSync(join(check, report.map)))
    assert.deepEqual([heatmap.width, heatmap.height], [2240, 1920])
    await assert.rejects(run(checkArgs), /already exists/)
    const contour = result.photos.face.contour
    assert.deepEqual(contour.photos, [1, 2])
    assert.equal(contour.method, 'silhouette bands')
    for (const key of ['cheek', 'jaw', 'chin']) assert.ok(Number.isFinite(contour.change[key]))
    const { chunks } = await import('../runtime/sparse.js')
    const bytes = readFileSync(join(out, result.model))
    const { json, bin } = chunks(bytes)
    const rim = json.meshes[0].primitives.find((p) => json.materials[p.material].name === 'Lid margins')
    assert.ok(rim)
    assert.equal(json.accessors[rim.indices].count, 118 * 5 * 6)
    function values(id, Type = Float32Array) {
      const a = json.accessors[id]
      assert.equal(a.count, 118 * 6)
      const view = json.bufferViews[a.bufferView]
      return new Type(
        bin.buffer,
        bin.byteOffset + (view.byteOffset ?? 0),
        view.byteLength / Type.BYTES_PER_ELEMENT,
      )
    }
    const weights = values(rim.attributes.WEIGHTS_0)
    const joints = values(rim.attributes.JOINTS_0, Uint16Array)
    for (let i = 0; i < weights.length; i += 4) {
      const r = i - (i % 24)
      assert.ok(Math.abs(weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3] - 1) < 0.0001)
      assert.deepEqual(weights.slice(r, r + 4), weights.slice(i, i + 4))
      assert.deepEqual(joints.slice(r, r + 4), joints.slice(i, i + 4))
    }
    for (const [index, target] of rim.targets.entries()) {
      const change = values(target.POSITION)
      assert.ok(change.every(Number.isFinite))
      // Lip and brow motion can leave the lids nearly at rest. Check actual
      // face displacement for every control and rim travel for lid actions.
      const name = json.meshes[0].extras.targetNames[index]
      const skin = json.accessors[json.meshes[0].primitives[0].targets[index].POSITION]
      const view = json.bufferViews[skin.bufferView]
      const delta = new Float32Array(bin.buffer,bin.byteOffset+(view.byteOffset??0)+(skin.byteOffset??0),skin.count*3)
      assert.ok(delta.every(Number.isFinite) && delta.some(v => Math.abs(v) > .0001), name)
      if (['Blink','Smile','Squint','EyesWide'].includes(name))
        assert.ok(change.some(v => Math.abs(v) > .0001), name)
      for (let i = 0; i < change.length; i++) {
        const root = change[i - (i % 18) + (i % 3)]
        // Only the interior wet edge rolls inward during a blink.
        if (name === 'Blink' && i%3 === 2 && i%18 >= 5 && i%18 < 17)
          assert.ok(change[i] < root && change[i] >= root - .0007)
        else assert.equal(change[i], root)
      }
    }
    assert.ok(json.materials.some((m) => m.name === 'Lenses'))
    assert.deepEqual(json.meshes[0].extras.targetNames, ['Blink', 'Smile', 'BrowLift', 'BrowKnit', 'Squint', 'Concern', 'Downturn', 'EyesWide'])
    for (const p of json.meshes[0].primitives) {
      assert.ok(p.attributes.JOINTS_0 != null && p.attributes.WEIGHTS_0 != null)
      assert.equal(p.targets.length, 8)
    }
    assert.ok(
      json.animations.find((a) => a.name === 'Smile').channels.some((c) => c.target.path === 'weights'),
    )
    const clip = json.animations.find(a => a.name === 'Smile')
    const stream = clip.samplers[clip.channels.find(c=>c.target.path==='weights').sampler]
    const a = json.accessors[stream.output]
    const w = new Float32Array(bin.buffer,bin.byteOffset+(json.bufferViews[a.bufferView].byteOffset??0)+(a.byteOffset??0),a.count)
    assert.equal(w[45*8+1], 1)
    assert.equal(w[45*8+4], .5)
    assert.equal(w[54*8+4], 0)
    assert.equal(w[45*8+7], 0)
    assert.ok(json.images.every((i) => i.bufferView != null && i.uri === undefined))
    for (const f of [result.model, 'recipe.json', 'fit.json'])
      assert.ok(!readFileSync(join(out, f)).includes(dir))
    assert.ok(!bytes.includes(readFileSync(first)))
    assert.deepEqual(readdirSync(out).sort(), ['character.glb', 'fit.json', 'notices', 'recipe.json'])
    const recipe = JSON.parse(readFileSync(join(out, 'recipe.json')))
    assert.equal(recipe.look, 'photo')
    assert.deepEqual(fit.defaults.features, recipe.features)
    // Same short-haired subject in two exposures must not trigger long hair.
    assert.notEqual(fit.defaults.cut, 'layers')
    assert.equal(result.photos.hair.selected, recipe.cut)
    const still = join(dir, 'Still')
    const settings = join(dir, 'controls.json')
    writeFileSync(settings, JSON.stringify({ clips: [], cut: 'layers', tips: '#d2bc94' }))
    const output = await run([
      'make',
      '--photo',
      first,
      '--photo',
      second,
      '--recipe',
      settings,
      '--out',
      still,
    ])
    const model = chunks(readFileSync(join(still, 'character.glb'))).json
    assert.equal(model.animations, undefined)
    assert.equal(output.photos.hair.selected, 'layers')
    assert.ok(model.materials.some((m) => m.name === 'Lid margins'))
    assert.equal(model.skins[0].joints.length, 127)
    const cards = model.meshes[0].primitives.find((p) => model.materials[p.material].name === 'Layered hair')
    assert.ok(cards.attributes.JOINTS_0 != null && cards.attributes.WEIGHTS_0 != null)
    assert.equal(cards.targets.length, 8)
    await assert.rejects(
      run(['make', '--recipe', join(out, 'recipe.json'), '--out', join(dir, 'Other')]),
      /Resupply/,
    )
  },
)

test(
  'joint head fit improves both calibrated cameras without changing the skeleton',
  { skip: !ready },
  async () => {
    const { loadBody } = await import('../runtime/body/index.js')
    const { alignPortrait } = await import('../src/photo/align.mjs')
    const body = await loadBody({ bytes: readFileSync(kit('runtime/momentum.fmr')) })
    const model = body.evaluate({}, 'a', { expressions: new Float32Array(72) })
    // Simulate photos with different crops, a turned neutral mouth and a
    // smiling front. No real landmarks, photos or image fixtures are needed.
    function camera(id, yaw, offset) {
      const pts = Array.from({ length: 478 }, () => [0, 0, 0])
      for (const [a, b, x, y, z] of [
        [33, 263, 46, 0, -6],
        [133, 362, 18, 1, -2],
        [4, 4, 0, 31, 43],
        [1, 1, 0, 34, 41],
        [2, 2, 0, 45, 23],
        [98, 327, 22, 38, 18],
        [197, 197, 0, 15, 26],
        [168, 168, 0, 0, 16],
        [50, 280, 50, 33, 2],
        [234, 454, 71, 23, -48],
        [93, 323, 70, 38, -48],
        [172, 397, 58, 80, -46],
        [136, 365, 51, 90, -35],
        [150, 379, 42, 101, -19],
        [175, 175, 0, 105, 17],
        [152, 152, 0, 114, 6],
        [61, 291, 28, 66, 10],
        [13, 13, 0, 65, 23],
        [17, 17, 0, 76, 22],
      ]) {
        for (const [side, i] of [
          [-1, a],
          [1, b],
        ])
          pts[i] = [(side * x * Math.cos(yaw) + z * Math.sin(yaw) + offset) / 64, y / 64, 0]
      }
      return { id, pts, unit: 160, digest: String(id), yaw, gap: id === 1 ? 0.32 : 0.02 }
    }
    const a = camera(1, 0, 3),
      b = camera(2, -0.44, -4)
    const pose = model.positions.slice(),
      joints = model.joints.slice()
    const runFit = (views) => {
      const fit = { cameraViews: views, defaults: { features: {} }, report: { geometry: {} } }
      const p = pose.slice()
      alignPortrait(body, p, 0.001, fit, {})
      return { p, alignment: fit.report.geometry.alignment }
    }
    const { p, alignment } = runFit([a, b])
    assert.ok(alignment.controls > 0)
    assert.ok(alignment.views.every((v) => v.after <= v.before))
    assert.ok(alignment.views.some((v) => v.after < v.before))
    assert.ok(p.every((x, i) => Number.isFinite(x) && Math.abs(x - pose[i]) < 0.009))
    assert.deepEqual(p, runFit([b, a]).p)
    assert.deepEqual(pose, runFit([a, camera(2, 0.02, 0)]).p)
    assert.deepEqual(model.joints, joints)
  },
)

test('a speaking portrait exports the fitted smile and sheds it on a closed M',
  { skip: !ready }, async (t) => {
    const dir = temp(t)
    const { default: png } = await import('../runtime/pngjs/png-sync.js')
    const { chunks } = await import('../runtime/sparse.js')
    const first = kit('looks/ren/face.png'), second = join(dir, 'alternate.png')
    const face = png.read(readFileSync(first))
    for (let i=0;i<face.data.length;i+=4) face.data[i]=Math.floor(face.data[i]*.91)
    writeFileSync(second,png.write(face))
    const track = join(dir, 'dialogue.json')
    writeFileSync(track, JSON.stringify({
      duration:1, mouth:[[0,'rest'],[.5,'M'],[1,'rest']],
      head:[[0,0,0,0,0,1,0]], eyes:[], blinks:[.8]
    }))
    const out=join(dir,'Actor')
    const result=await run(['make','--photo',first,'--photo',second,'--dialogue',track,'--out',out])
    const { gain, steps }=result.photos.face.lidClosure
    assert.equal(steps,101)
    assert.equal(result.photos.face.lidClosure.smileLevels,3)
    assert.ok(gain>0 && gain<=1)
    const { json, bin }=chunks(readFileSync(join(out,result.model)))
    const names=json.meshes[0].extras.targetNames
    const anim=json.animations.find(clip=>clip.name==='Dialogue')
    const sampler=anim.samplers[anim.channels.find(c=>c.target.path==='weights').sampler]
    const a=json.accessors[sampler.output]
    const offset=bin.byteOffset+(json.bufferViews[a.bufferView].byteOffset??0)+(a.byteOffset??0)
    const w=new Float32Array(bin.buffer,offset,a.count)
    assert.equal(w.length,names.length*31)
    assert.equal(w[names.indexOf('PhotoSmile')],1)
    assert.equal(w[15*names.length+names.indexOf('PhotoSmile')],0)
    assert.equal(w[15*names.length+names.indexOf('Smile')],0)
    assert.ok(w[15*names.length+names.indexOf('Seal')]>.9)
    assert.equal(w[24*names.length+names.indexOf('Blink')],1)
  })
