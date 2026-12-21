import test from 'node:test'
import assert from 'node:assert/strict'
import { readFrames, summarize, compare } from '../unreal/groom-timing.mjs'

const head = 'frame,view,settled,ms\n'
const sample = head+'1,play,0,80\n2,play,1,10\n3,play,1,30\n4,dialogue,0,50\n5,dialogue,1,25\n'
test('groom timing pools elapsed intervals and retains slow camera cuts', () => {
  const a=readFrames(sample)
  const b=readFrames(sample.replace('1,25','1,20'))
  const {before, after, change} = compare([a,a],[b,b])
  assert.equal(before.all.frames,10)
  assert.equal(before.all.worstMs,80)
  assert.equal(before.cuts.frames,4)
  assert.equal(before.play.fps,50)
  assert.equal(before.play.p95Ms,30)
  assert.equal(before.dialogue.fps,40)
  assert.equal(after.dialogue.fps,50)
  assert.equal(change.dialogue.percentFps,25)
  assert.equal(change.dialogue.meanMs,-5)
  assert.equal(summarize([]),null)
  assert.equal(compare([a],[a.slice(0,3)]).change.dialogue,null)
})

test('groom timing rejects dropped or invalid CSV rows', () => {
  for(const row of ['1,play,1,0','2,play,1,15','1,cut,1,24','1,play,1,Infinity','1,dialogue,2,12','1,play,1,12,2']) {
    assert.throws(()=>readFrames(head+row), /Invalid timing/)
  }
  assert.throws(()=>readFrames('frame,fps\n1,60'), /CSV/)
})


test('groom comparison preserves each trial and flags inconsistent matched pairs', () => {
  const baseline=readFrames(sample)
  const faster=readFrames(sample.replace('1,25','1,20'))
  const slower=readFrames(sample.replace('1,25','1,125'))
  const mixed=compare([baseline,baseline],[faster,slower])
  assert.equal(mixed.trials.after[1].dialogue.worstMs,125)
  assert.equal(mixed.after.dialogue.frames,2)
  assert.ok(mixed.warnings.some(s=>s.startsWith('Route durations')))
  assert.ok(mixed.warnings.some(s=>s.startsWith('dialogue FPS')))
  assert.ok(!mixed.warnings.some(s=>s.startsWith('play FPS')))
  assert.deepEqual(compare([baseline,baseline],[faster,faster]).warnings,[])
  assert.match(compare([baseline],[baseline,baseline]).warnings[0],/Unequal/)
})
