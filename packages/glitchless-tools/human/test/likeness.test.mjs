import {test} from 'node:test'
import assert from 'node:assert/strict'
import {rim,irisSize} from '../src/photo/likeness.mjs'
import {hairEvidence, lowerEvidence} from '../src/photo/upstream/portrait-fit.js'

test('a fitted frame needs consistent upper and lower edges on both sides',()=>{
  const v = {unit:160,glasses:true,sin:0,inside:()=>true,skin:[150,120,100],
    sample(x,y){return Math.abs(Math.abs(y*64)-21)<2?[12,12,12]:this.skin}}
  assert.deepEqual(rim(v),{offset:3,height:.91})
  assert.equal(rim({...v,glasses:false}),undefined)
  assert.equal(rim({...v,sin:.32}),undefined)
  assert.equal(rim({...v,inside:(x)=>x>0}),undefined)
  assert.equal(rim({...v,sample:()=>[24,24,24]}),undefined)
  assert.equal(rim({...v,sample:(_,y)=>y<-.18?[12,12,12]:v.skin}),undefined)
})

test('iris sizing needs two resolved pairs and keeps the pose out of the result',()=>{
  function sample(id,d,gap=10) {
    const pts=Array.from({length:478},()=>[0,0,0])
    for(const [a,b,t,l,c,x] of [[33,133,159,145,468,-32],[362,263,386,374,473,32]]){
      for(const [i,u,y] of [[a,-14,0],[b,14,0],[t,0,-gap/2],[l,0,gap/2],[c,0,0],[c+1,-d/2,0],[c+3,d/2,0]])
        pts[i]=[(x+u)/64,y/64,0]
    }
    return {id,unit:145,pts,span:(a,b)=>pts[b][0]-pts[a][0]}
  }
  const a=sample(1,12)
  assert.equal(irisSize([a]),undefined)
  assert.equal(irisSize([a,sample(2,10)]),undefined)
  assert.equal(irisSize([a,sample(2,12,2)]),undefined)
  assert.deepEqual(irisSize([a,sample(2,11)]),{photos:[1,2],diameter:11.5})
})

test('1.5 follicle analysis rejects plain dark skin and smooth cast shadows',()=>{
  const chart=Array.from({length:384*384},(_,i)=>Array(3).fill(i<384*90?47:93))
  const read=hairEvidence(chart)
  for(const region of ['beard','mustache'])assert.equal(lowerEvidence(read,region,()=>[-54,-69]),undefined)
})
