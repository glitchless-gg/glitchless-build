import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { run } from '../src/cli.mjs'
import { createPoseLayer } from '../src/pose-layer.mjs'
import { swordSocket } from '../src/sword-socket.mjs'

const prepared = existsSync(new URL('../runtime/momentum.fmr', import.meta.url))
test(
  'unchanged mixer samples never accumulate gaze, breath or split-mesh blink',
  { skip: !prepared },
  async () => {
    const T = await import('../runtime/three.js')
    const model = new T.Group()
    const add = (name) => {
      const o = new T.Bone()
      o.name = name
      model.add(o)
      return o
    }
    const left = add('l_eye'),
      right = add('r_eye'),
      chest = add('c_spine2')
    const faces = [add('Face'), add('Eyelashes')]
    for (const face of faces) {
      face.morphTargetDictionary = { Blink: 0, Squint: 1 }
      face.morphTargetInfluences = [0, 0]
    }
    const layer = createPoseLayer(T, model)
    const bind = left.quaternion.clone()
    for (let frame = 0; frame < 1800; frame++) {
      layer.restore()
      assert.ok(left.quaternion.angleTo(bind) < 1e-6)
      assert.ok(chest.quaternion.angleTo(bind) < 1e-6)
      const blink = frame % 120 === 0 ? 1 : 0
      assert.equal(layer.apply({ yaw: 0.045, pitch: 0.02, blink, breath: 0.014 }), blink)
      for (const eye of [left, right]) assert.ok(eye.quaternion.angleTo(bind) < 0.05)
      for (const face of faces) assert.equal(face.morphTargetInfluences[0], blink)
    }
    layer.restore()
    left.rotation.y = 0.24
    faces[0].morphTargetInfluences[0] = 0.72
    assert.equal(layer.apply({ blink: 0.5 }), 0.72)
    assert.throws(() => layer.apply(), /restore/)
    layer.restore()
    assert.equal(faces[0].morphTargetInfluences[0], 0.72)
    assert.ok(Math.abs(left.rotation.y - 0.24) < 1e-6)
    assert.throws(() => swordSocket(T, model), /wrist/)
  },
)
test(
  'authored sword clips keep gait, editable timing, smooth grip and UE handoff',
  { skip: !prepared },
  async (t) => {
    const { chunks } = await import('../runtime/sparse.js')
    const { createSample } = await import('../unreal/create-sample.mjs')
    const { bakeSword } = await import('../src/sword.mjs')
    const T = await import('../runtime/three.js')
    const root = mkdtempSync(join(tmpdir(), 'sword-test-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const recipe = join(root, 'input.json'),
      out = join(root, 'actor')
    writeFileSync(
      recipe,
      JSON.stringify({
        name: 'Scout',
        wardrobe: { preset: 'ranger', outer: '#284132', cloth: true, tails: true },
      }),
    )
    const result = await run(['make', '--recipe', recipe, '--out', out, '--wardrobe', 'ranger', '--sword'])
    assert.equal(result.wardrobe.outer, '#284132')
    const bytes = readFileSync(join(out, 'character.glb'))
    const { json: d, bin } = chunks(bytes)
    const motion = (await import(pathToFileURL(join(out, 'motion-data.mjs')))).default
    assert.deepEqual(motion, JSON.parse(readFileSync(join(out, 'motion.json'))))
    assert.equal(motion.Pulse.weapon.type, 'sword')
    assert.equal(motion.ArcDrive.source, 'authored-sword')
    assert.ok(!motion.ArcDrive.capture)
    assert.equal(result.joints, 255)
    for (const path of Object.values(result.sword)) assert.ok(existsSync(join(out, path)))
    const attr = (i) => {
      const a = d.accessors[i],
        v = d.bufferViews[a.bufferView]
      return new Float32Array(bin.buffer, bin.byteOffset + (v.byteOffset || 0), a.count * 4)
    }
    for (const name of ['ArcDrive', 'ArcCross', 'ArcRise', 'ArcSweep', 'ArcReturn', 'Pulse']) {
      const a = d.animations.find((a) => a.name === name)
      const { contact } = motion[name].weapon
      if (name !== 'Pulse')
        assert.ok(contact > motion[name].events.trailOn && contact < motion[name].events.trailOff)
      for (const ch of a.channels) {
        if (ch.target.path !== 'rotation' || !/^r_(wrist|lowarm|uparm)$/.test(d.nodes[ch.target.node].name))
          continue
        const q = new T.Quaternion(),
          values = attr(a.samplers[ch.sampler].output)
        for (let j = 0; j < values.length; j += 4) {
          const next = new T.Quaternion().fromArray(values, j)
          assert.ok(Math.abs(next.length() - 1) < 1e-4)
          if (j) assert.ok(q.angleTo(next) < 0.55, name + ' wrist or elbow snapped')
          q.copy(next)
        }
      }
    }
    const cuts = JSON.parse(readFileSync(join(out, 'sword-cuts.json')))
    cuts.cuts.ArcDrive[1][0] = 0.45
    const custom = bakeSword(bytes, cuts)
    assert.ok(Math.abs(custom.weapons.ArcDrive.contact - 0.54) < 1e-5)
    const next = chunks(custom.glb)
    for (const name of ['Run', 'Walk', 'StrafeLeft', 'StrafeRight']) {
      const a = d.animations.find((a) => a.name === name)
      for (const ch of a.channels)
        if (/^[lr]_(foot|lowleg|upleg)$/.test(d.nodes[ch.target.node].name)) {
          const id = a.samplers[ch.sampler].output
          const v = d.bufferViews[d.accessors[id].bufferView],
            i = v.byteOffset
          assert.ok(bin.subarray(i, i + v.byteLength).equals(next.bin.subarray(i, i + v.byteLength)))
        }
    }
    cuts.cuts.ArcDrive[1][0] = 0
    assert.throws(() => bakeSword(bytes, cuts), /phases/)
    createSample(out, join(root, 'ue'))
    assert.ok(existsSync(join(root, 'ue/Source/PierBlend/SwordSocket.h')))
  },
)
