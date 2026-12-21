import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chunks, writeGlb } from '../runtime/sparse.js'
import { recordTake } from '../unreal/record-take.mjs'

function rig() {
  const names = ['Body', 'Custom panels', 'Wardrobe • athletic']
  const doc = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 1, 2, 3] }],
    skins: [{ joints: [0] }],
    nodes: [{ name: 'root' }, ...names.map((name, mesh) => ({ mesh, skin: 0, name }))],
    meshes: names.map((name, material) => ({
      name,
      primitives: [{ material, attributes: { POSITION: 0, WEIGHTS_0: 1, JOINTS_0: 2 } }],
    })),
    materials: ['Skin', 'Outer', 'outer'].map((name) => ({ name })),
    images: ['twill dye', 'Twill Dye', 'Twill_dye'].map((name) => ({ name })),
    buffers: [{ byteLength: 12 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'VEC3' }],
    animations: [{ name: 'Idle', channels: [{ target: { node: 0, path: 'translation' }, sampler: 0 }] }],
  }
  Object.assign(doc.meshes[0], { weights: [0, 0], extras: { targetNames: ['Blink', 'Smile'] } })
  return doc
}

function fixture() {
  const joint = {
    isBone: true,
    position: { toArray: () => [0, 0, 0] },
    rotation: {},
    quaternion: { toArray: () => [0, 0, 0, 1] },
    scale: { toArray: () => [1, 1, 1] },
  }
  const face = { morphTargetDictionary: { Smile: 0, Blink: 1 }, morphTargetInfluences: [0, 0] }
  const actor = { getObjectByName: (name) => (name === 'root' ? joint : null), traverse: (fn) => fn(face) }
  return { bytes: writeGlb(rig(), new Uint8Array(12)), joint, face, actor }
}

test('the Unreal recorder keeps bind indices, animation names, morph order and short rotations', () => {
  const { bytes, actor, joint, face } = fixture()
  const t = recordTake(bytes, actor, { fps: 30, name: 'NewTake' })
  t.capture()
  joint.quaternion.toArray = () => [0, -0.6, 0, -0.8]
  face.morphTargetInfluences = [0.25, 0.75]
  t.capture()
  const { json, bin } = chunks(t.finish())
  assert.deepEqual(json.animations[0], rig().animations[0])
  assert.deepEqual(json.nodes, rig().nodes)
  assert.deepEqual(json.meshes, rig().meshes)
  const clip = json.animations[1]
  assert.deepEqual(
    clip.channels.map((c) => c.target),
    [
      { node: 0, path: 'rotation' },
      { node: 1, path: 'weights' },
    ],
  )
  const data = (index) => {
    const a = json.accessors[index],
      v = json.bufferViews[a.bufferView]
    return Array.from(new Float32Array(bin.buffer, bin.byteOffset + v.byteOffset, v.byteLength / 4))
  }
  assert.deepEqual(data(clip.samplers[0].input), [0, Math.fround(1 / 30)])
  assert.ok(data(clip.samplers[0].output)[7] > 0.79)
  assert.deepEqual(data(clip.samplers[1].output), [0, 0, 0.75, 0.25])
  assert.throws(() => t.capture(), /another take/)
  assert.throws(() => recordTake(bytes, actor, { name: 'idle' }), /new animation name/)
  assert.throws(() => recordTake(bytes, actor, { fps: 0 }), /fixed frame/)
  assert.equal(chunks(bytes).json.animations.length, 1)
})

test('reject incomplete takes and nonfinite samples', () => {
  const { bytes, actor, face } = fixture()
  const t = recordTake(bytes, actor)
  t.capture()
  assert.throws(() => t.finish(), /at least two/)
  face.morphTargetInfluences[1] = NaN
  assert.throws(() => t.capture(), /Invalid pose/)
})

test(
  'Interchange staging merges only bound generated layers and separates colliding map and slot names',
  { skip: !process.env.PYTHON && 'Set PYTHON to run importer tests without the Unreal editor' },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), 'ue-layers-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const source = join(root, 'actor.glb')
    const importer = fileURLToPath(new URL('../unreal/import_character.py', import.meta.url))
    const code = `
import runpy,sys,types
from pathlib import Path
sys.modules["unreal"]=types.ModuleType("unreal")
stage=runpy.run_path(sys.argv[1])["wardrobe_source"]
source=Path(sys.argv[2])
print(stage(source,source.parent,"Actor")[0])
`
    const stage = (doc) => {
      writeFileSync(source, writeGlb(doc, new Uint8Array(12)))
      return execFileSync(process.env.PYTHON, ['-B', '-c', code, importer, source], {
        encoding: 'utf8',
        stdio: 'pipe',
      }).trim()
    }
    const staged = stage(rig())
    const { json, bin } = chunks(readFileSync(staged))
    assert.equal(json.meshes.length, 1)
    assert.equal(json.meshes[0].primitives.length, 3)
    assert.deepEqual(json.scenes[0].nodes, [0, 1])
    assert.deepEqual(json.animations, rig().animations)
    assert.deepEqual(json.skins, rig().skins)
    assert.deepEqual(json.meshes[0].primitives[1].targets, [{ POSITION: 1 }, { POSITION: 1 }])
    assert.deepEqual(json.meshes[0].primitives[2].targets, json.meshes[0].primitives[1].targets)
    assert.equal(bin.byteLength, 24)
    assert.ok(bin.slice(12).every((v) => v === 0))
    for (const group of [json.images, json.materials])
      assert.equal(new Set(group.map((o) => o.name.toLowerCase())).size, 3)
    assert.deepEqual(chunks(readFileSync(source)).json, rig())
    assert.equal(stage(rig()), staged)
    for (const mutate of [
      (j) => (j.nodes[2].translation = [0, 1, 0]),
      (j) => (j.nodes[3].skin = 1),
      (j) => (j.animations[0].channels[0].target.node = 2),
      (j) => (j.meshes[1].name = 'Other'),
      (j) => (j.nodes[0].children = [2]),
    ]) {
      const j = rig()
      mutate(j)
      assert.throws(() => stage(j), /ValueError/)
    }
  },
)
