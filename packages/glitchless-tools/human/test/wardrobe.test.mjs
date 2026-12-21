import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { recipe, run } from '../src/cli.mjs'

test('wardrobe is optional, typed and independent of identity', () => {
  const limits = { height: { min: 145, max: 210 } }
  const actor = { name: 'Ari', look: 'ren', cut: 'buzz' }
  assert.ok(!Object.hasOwn(recipe(actor, limits), 'wardrobe'))
  const settings = { preset: 'guild', trim: '#a87d56', fit: 'relaxed', wear: 0 }
  const fitted = recipe({ ...actor, wardrobe: settings }, limits)
  for (const [key, value] of Object.entries(actor)) assert.equal(fitted[key], value)
  for (const [key, value] of Object.entries(settings)) assert.equal(fitted.wardrobe[key], value)
  for (const bad of [
    null,
    {},
    'guild',
    { preset: '__proto__' },
    { preset: 'unknown' },
    { preset: 'boxing', strapWidth: 12 },
    { preset: 'athletic', neckDrop: 8 },
    { preset: 'athletic', cloth: true },
    { preset: 'athletic', shortsLength: 99 },
    { preset: 'boxing', stripe: 'paisley' },
    { preset: 'civic', strapWidth: 6 },
    { preset: 'rain', wear: -1 },
    { preset: 'civic', fit: 'x' },
    { preset: 'rain', under: 'red' },
    { preset: 'guild', wear: '1' },
    { preset: 'civic', path: 'other' },
    { preset: 'rain', cloth: 'false' },
    { preset: 'guild', tails: true },
    { preset: 'rain', cloth: true, tails: true },
  ])
    assert.throws(() => recipe({ wardrobe: bad }, limits), /wardrobe/i)
})

const prepared = existsSync(new URL('../runtime/momentum.fmr', import.meta.url))
test(
  'each cut exports separate skinned clothes with unit normals, fitted soles and the original performance',
  { skip: !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'wardrobe-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const { chunks } = await import('../runtime/sparse.js')
    const {
      wardrobe: { presets },
    } = await run(['describe'])
    assert.deepEqual(
      presets.map((p) => p.preset),
      ['ranger', 'guild', 'civic', 'boxing', 'athletic', 'rain'],
    )
    const input = join(root, 'in.json')
    const recipe = JSON.parse(readFileSync(new URL('../examples/imani.json', import.meta.url)))
    recipe.wardrobe = { preset: 'guild', outer: '#163935', wear: 0.5 }
    recipe.dialogue = JSON.parse(readFileSync(new URL('../examples/imani-dialogue.json', import.meta.url)))
    writeFileSync(input, JSON.stringify(recipe))
    const counts = new Set()
    let previous
    for (const preset of presets) {
      const dest = join(root, preset.preset)
      const summary = await run([
        'make',
        '--recipe',
        input,
        '--out',
        dest,
        ...(preset.preset === 'guild' ? [] : ['--wardrobe', preset.preset]),
      ])
      const { json: j, bin } = chunks(readFileSync(join(dest, 'character.glb')))
      assert.equal(j.meshes.length, 2)
      assert.equal(j.skins.length, 1)
      assert.equal(j.skins[0].joints.length, 127)
      assert.equal(j.nodes.find((n) => n.mesh === 1).skin, 0)
      assert.equal(j.scenes[0].extras.wardrobe.preset, preset.preset)
      assert.equal(summary.wardrobeReview, undefined)
      assert.equal(summary.wardrobe.outer, preset.preset === 'guild' ? '#163935' : preset.outer)
      assert.deepEqual(summary.wardrobe, JSON.parse(readFileSync(join(dest, 'recipe.json'))).wardrobe)
      assert.equal(
        summary.triangles,
        j.meshes.flatMap((m) => m.primitives).reduce((s, p) => s + j.accessors[p.indices].count, 0) / 3,
      )
      const channels = j.animations.find((a) => a.name === 'Dialogue')
      const motion = channels.samplers.map(({ output }) => {
        const view = j.bufferViews[j.accessors[output].bufferView]
        return Buffer.from(bin.subarray(view.byteOffset, view.byteOffset + view.byteLength))
      })
      if (previous) assert.deepEqual(motion, previous)
      previous = motion
      assert.ok(j.meshes[0].extras.targetNames.includes('Blink'))
      const outfit = j.meshes[1].primitives
      const mats = outfit.map((p) => j.materials[p.material])
      assert.ok(mats.some((m) => m.name === 'Sole'))
      assert.ok(
        mats.some(
          (m) => m.name === 'Outer' && m.normalTexture && m.pbrMetallicRoughness.metallicRoughnessTexture,
        ),
      )
      const { POSITION, NORMAL, WEIGHTS_0 } = outfit[0].attributes
      counts.add(j.accessors[POSITION].count)
      const floats = (id, width) => {
        const a = j.accessors[id],
          v = j.bufferViews[a.bufferView]
        return new Float32Array(bin.buffer, bin.byteOffset + (v.byteOffset || 0), a.count * width)
      }
      const weights = floats(WEIGHTS_0, 4)
      for (let i = 0; i < weights.length; i += 4)
        assert.ok(Math.abs(weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3] - 1) < 1e-5)
      const normals = floats(NORMAL, 3)
      for (let i = 0; i < normals.length; i += 3)
        assert.ok(Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1) < 1e-5)
    }
    assert.equal(counts.size, presets.length)
  },
)

test(
  'cloth bakes portable motion, keeps loops closed and runs independently of the display rate',
  { skip: !prepared },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'drape-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const dest = join(dir, 'hero')
    const input = join(dir, 'recipe.json')
    writeFileSync(
      input,
      JSON.stringify({
        name: 'Ivy',
        wardrobe: { preset: 'guild', outer: '#176152' },
        clips: ['Idle', 'Run', 'Jump'],
      }),
    )
    await assert.rejects(run(['make', '--out', dest, '--cloth']), /wardrobe/)
    const result = await run(['make', '--out', dest, '--recipe', input, '--tails'])
    assert.equal(result.joints, 255)
    assert.equal(result.wardrobe.outer, '#176152')
    assert.equal(result.cloth.controls, 128)
    assert.equal(result.cloth.clips, 3)
    assert.ok(result.cloth.peakMm.hem > 20 && result.cloth.peakMm.hem < 230)
    assert.ok(result.cloth.peakMm.sleeves > 1 && result.cloth.peakMm.sleeves < 28)
    assert.ok(existsSync(join(dest, 'cloth.mjs')))
    const T = await import('../runtime/three.js')
    const { chunks } = await import('../runtime/sparse.js')
    const { createCloth } = await import('../src/cloth.mjs')
    const { json: j, bin } = chunks(readFileSync(join(dest, 'character.glb')))
    const floats = (id) => {
      const a = j.accessors[id],
        view = j.bufferViews[a.bufferView]
      return new Float32Array(bin.buffer, bin.byteOffset + view.byteOffset, view.byteLength / 4)
    }
    const { joints, inverseBindMatrices } = j.skins[0]
    assert.equal(joints.length, 255)
    assert.equal(j.accessors[inverseBindMatrices].count, 255)
    for (const { name, channels, samplers } of j.animations) {
      const extra = channels.filter((c) => j.nodes[c.target.node].name.startsWith('cloth_'))
      assert.equal(extra.length, 208)
      for (const { target, sampler } of extra) {
        const s = samplers[sampler],
          dim = target.path === 'rotation' ? 4 : 3
        const data = floats(s.output)
        assert.equal(data.length, dim * floats(s.input).length)
        assert.ok(data.every(Number.isFinite))
        if (name === 'Run') assert.deepEqual(data.slice(0, dim), data.slice(-dim))
      }
    }
    const model = new T.Group()
    assert.equal(createCloth(T, model), null)
    model.userData = j.scenes[0].extras
    const bones = j.nodes.map((n) => {
      const b = new T.Bone()
      b.name = n.name
      if (n.rotation) b.quaternion.fromArray(n.rotation)
      if (n.translation) b.position.fromArray(n.translation)
      return b
    })
    for (const [id, n] of j.nodes.entries()) for (const child of n.children ?? []) bones[id].add(bones[child])
    model.add(bones[0])
    const sim = createCloth(T, model)
    const hem = model.getObjectByName('cloth_72')
    const rest = hem.position.clone()
    const gust = new T.Vector3(5, 0, 0)
    function sample(hz) {
      sim.reset()
      sim.update(0)
      for (let i = 0; i < hz; i++) sim.update(1 / hz, gust)
      return hem.position.clone()
    }
    const wind = sample(30)
    assert.ok(wind.x > rest.x + 0.025)
    assert.ok(sample(144).distanceTo(wind) < 1e-6)
    sim.update(1 / 60)
    assert.ok(hem.position.distanceTo(rest) > 0.01)
    for (let i = 0; i < 120; i++) sim.update(1 / 60)
    assert.ok(hem.position.distanceTo(rest) < 0.025)
    model.position.set(7, 0, 0)
    sim.update(1 / 60, gust)
    assert.ok(hem.position.distanceTo(rest) < 1e-6)
    sim.update(0.4, gust)
    assert.ok(hem.position.distanceTo(rest) < 1e-6)
    const reduced = await run([
      'make',
      '--recipe',
      join(dest, 'recipe.json'),
      '--no-cloth',
      '--out',
      join(dir, 'regular'),
    ])
    assert.equal(reduced.joints, 127)
    assert.equal(reduced.cloth, undefined)
    assert.equal(reduced.wardrobe.tails, false)
    const rain = join(dir, 'rain')
    await run(['make', '--recipe', input, '--out', rain, '--wardrobe', 'rain', '--cloth'])
    const { json: doc, bin: buf } = chunks(readFileSync(join(rain, 'character.glb')))
    const { JOINTS_0, WEIGHTS_0 } = doc.meshes[1].primitives[0].attributes
    const read = (id, Type) => {
      const view = doc.bufferViews[doc.accessors[id].bufferView]
      return new Type(buf.buffer, buf.byteOffset + view.byteOffset, view.byteLength / Type.BYTES_PER_ELEMENT)
    }
    const bone = read(JOINTS_0, Uint16Array),
      weight = read(WEIGHTS_0, Float32Array)
    assert.ok(weight.every((w, i) => (w > 0 ? bone[i] < 255 : w === 0 && bone[i] === 0)))
  },
)

test(
  'custom material panels preserve the rig, with flexible fabric and rigid hardware',
  { skip: !prepared },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'gear-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const file = join(root, 'gear.json')
    const piece = {
      color: '#125577',
      positions: [0.03, 1.4, 0.14, 0.06, 1.4, 0.14, 0.05, 1.42, 0.14],
      indices: [0, 1, 2],
    }
    const clasp = { ...piece, name: 'Clasp', metal: 0.7, bone: 'c_spine2' }
    const panel = { ...piece, name: 'Patch', fiber: 'twill' }
    const { panelCut } = await import('../src/wardrobe/panels.mjs')
    assert.throws(() => panelCut({ names: [] }, { pieces: [clasp] }), /Unknown attachment/)
    assert.throws(() => panelCut({}, { pieces: [{ ...panel, indices: [0, 1, 3] }] }), /triangles/)
    assert.throws(() => panelCut({}, { pieces: [panel, panel] }), /unique/)
    const { chunks } = await import('../runtime/sparse.js')
    for (const pieces of [[clasp], [clasp, panel]]) {
      const dest = join(root, 'Actor' + pieces.length)
      writeFileSync(file, JSON.stringify({ pieces }))
      const info = await run([
        'make',
        '--recipe',
        fileURLToPath(new URL('../examples/rafa.json', import.meta.url)),
        '--out',
        dest,
        '--garment',
        file,
      ])
      assert.deepEqual(
        info.garment,
        pieces.map((p) => p.name),
      )
      const { json: j, bin } = chunks(readFileSync(join(dest, 'character.glb')))
      assert.equal(j.skins.length, 1)
      const gear = j.meshes.find((m) => m.name === 'Custom panels')
      const { WEIGHTS_0, JOINTS_0 } = gear.primitives[0].attributes
      const arr = (index, C) => {
        const acc = j.accessors[index],
          v = j.bufferViews[acc.bufferView]
        return new C(bin.buffer, bin.byteOffset + v.byteOffset, 4 * acc.count)
      }
      const weights = arr(WEIGHTS_0, Float32Array),
        joints = arr(JOINTS_0, Uint16Array)
      assert.equal(j.nodes[j.skins[0].joints[joints[0]]].name, 'c_spine2')
      assert.deepEqual([...weights.slice(0, 4)], [1, 0, 0, 0])
      for (let i = 0; i < weights.length; i += 4)
        assert.ok(Math.abs(weights.slice(i, i + 4).reduce((a, b) => a + b, 0) - 1) < 1e-5)
      assert.equal(
        info.triangles,
        j.meshes.flatMap((m) => m.primitives).reduce((s, p) => s + j.accessors[p.indices].count, 0) / 3,
      )
    }
  },
)
