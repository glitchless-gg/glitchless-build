import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { bindExpressions, faceWeights } from '../src/expressions.mjs'
import { expressionHeader } from '../src/expression-header.mjs'
import { exportPortrait } from '../src/pack-portrait.mjs'

test('editor expressions combine brow and cheek motion, blinks own their lids', () => {
  const pose = faceWeights({ happy: 2, surprised: .8, blinkLeft: 1, sad: .8, aa: NaN })
  assert.equal(pose.browInnerUp, 1)
  assert.equal(pose.eyeWideLeft, 0)
  assert.equal(pose.eyeWideRight, .8)
  assert.equal(pose.jawOpen, .12)
  assert.equal(pose.cheekSquintLeft, .5)
  assert.ok(Object.values(pose).every(Number.isFinite))
  const photo = faceWeights({ happy: 1, blink: .5, surprised: 1 }, 'photo')
  assert.equal(photo.Squint,.25)
  assert.equal(photo.EyesWide,.5)
  assert.equal(photo.Smile,1)
  assert.ok(!('jawOpen' in photo))
  assert.throws(() => faceWeights({}, 'unknown'))
})

test('photo driver resets split meshes without touching unrelated animation', () => {
  const nodes = ['Smile','Squint','Smile'].map(name => ({
    morphTargetInfluences:[0,.5], morphTargetDictionary:{ [name]:0, Other:1 }
  }))
  const drive = bindExpressions({ traverse:f=>nodes.forEach(f) }, 'photo')
  drive({ happy: 1 })
  assert.deepEqual(nodes.map(n=>n.morphTargetInfluences[0]),[1,.5,1])
  drive({})
  for(const node of nodes) assert.deepEqual(node.morphTargetInfluences,[0,.5])
  assert.throws(()=>bindExpressions({ traverse:f=>nodes.forEach(f) }),/No matching/)
})

test('portrait ships matching browser and Unreal expressions', t=>{
  const tmp=mkdtempSync(join(tmpdir(),'expressions-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const out=exportPortrait(['--out',join(tmp,'finish')])
  assert.equal(readFileSync(join(out.dir,out.expressionHeader),'utf8'),expressionHeader())
  assert.match(expressionHeader(),/eyeWideLeft.*blinkLeft/)
  assert.match(readFileSync(join(out.dir,out.expressions),'utf8'),/bindExpressions/)
})
