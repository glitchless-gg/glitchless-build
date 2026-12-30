import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSpeechLayer, portraitSpeech } from '../src/speech-layer.mjs'
import { performance, performanceShapes } from '../src/dialogue.mjs'

function frame(phone, blink = false) {
  const sample = performance({duration:1, mouth:[[0,phone]], eyes:[], head:[[0,0,0,0,0,1,0]],
    blinks:blink ? [.5] : [], emotions:[]})[15]
  return portraitSpeech(sample.jaw,sample.weights)
}
test('photo smile releases into a hold and preserves lip seals and rounded sounds', () => {
  assert.equal(frame('M').fitted,0)
  assert.equal(frame('M').weights[4],0)
  assert.equal(frame('U').fitted,0)
  assert.equal(frame('O').fitted,0)
  assert.ok(frame('A').fitted < .2)
  assert.equal(frame('rest').fitted,1)
  assert.equal(frame('rest').weights[4],0)
  assert.equal(frame('rest',true).weights[3],0)
})
test('smile budget stays bounded and speech channels are immutable', () => {
  for (const jaw of [-.4,3,7]) for (let i=0;i<=100;i++) {
    const weights=[.2,0,0,.04,i/100,.2,.12,.24,.21,.1]
    const copy=weights.slice()
    const out=portraitSpeech(jaw,weights)
    assert.deepEqual(weights,copy)
    assert.deepEqual(out.weights.slice(5),weights.slice(5))
    assert.ok(out.fitted+out.weights[4]<=weights[4]+1e-7)
    assert.ok(out.fitted>=0 && out.weights.every(x=>x>=0&&x<=1))
  }
})
test('live speech uses fitted targets across split primitives and leaves stock rigs unchanged', () => {
  const names = performanceShapes
  const rig = more => ({morphTargetDictionary:Object.fromEntries([...names,...more].map((k,i)=>[k,i])),
    morphTargetInfluences:Array(names.length+more.length).fill(0)})
  const shapes=[rig([]),rig(['PhotoSmile']),rig(['PhotoSmile'])]
  const joint={rotateX(){return this},rotateY(){return this},rotateZ(){return this}}
  const row=Array(names.length+6).fill(0)
  row[6+names.indexOf('Smile')]=1
  const speak=createSpeechLayer({getObjectByName:()=>joint,traverse:fn=>shapes.forEach(fn)},
    {shapes:names,clips:{take:{duration:1,frames:[row,row]}}})
  speak('take',.5)
  assert.equal(shapes[0].morphTargetInfluences[names.indexOf('Smile')],1)
  for(const part of shapes.slice(1)){
    assert.equal(part.morphTargetInfluences.at(-1),1)
    assert.equal(part.morphTargetInfluences[names.indexOf('Smile')],0)
  }
  row[6+names.indexOf('Seal')]=1
  speak('take',.5)
  assert.equal(shapes[1].morphTargetInfluences.at(-1),0)
})
