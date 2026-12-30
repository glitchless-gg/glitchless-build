import test from 'node:test'
import assert from 'node:assert/strict'
import { eyeFront, lidContact } from '../src/photo/eyes.mjs'
import { upperIncisors, incisorLayout } from '../src/photo/dentition.mjs'
import { expressionFit } from '../src/photo/expression-fit.mjs'
import { expressionHeader } from '../src/expression-header.mjs'

test('paired incisor boundaries reject missing contacts, glare, soft bands and oblique views', () => {
  const pts = Array.from({length:478},()=>[0,0])
  const view = {
    unit: 162, yaw: 0, gap:.33, lips:1.1, mouth:[0,.165], pts, inside:()=>true,
    sample:(x,y) => {
      const contact = [-16,-9,0,8,15].some(center=>Math.abs(x*64-center)<.5)
      const c = contact || y>.18 ? 95 : 200
      return [c,c,c]
    }
  }
  const result = upperIncisors(view)
  assert.equal(result.center,0)
  const expected = [[9,7],[8,7]]
  result.sides.forEach((row,i) => row.forEach((c,k) =>
    assert.ok(Math.abs(c.width - expected[i][k]) <= .25)))
  const left = incisorLayout(result,-1), right = incisorLayout(result,1)
  assert.ok(left.widths[0] > right.widths[0])
  for (const arch of [left,right])
    assert.ok(Math.abs(arch.widths.reduce((a,b)=>a+b)-34.75) < 1e-6)
  for(const v of [{...view,unit:90},{...view,yaw:.5},{...view,inside:()=>false},
    {...view,sample:()=>[255,255,255]}, {...view,sample:()=>[170,170,170]},
    {...view,sample:(x,y)=>x<0 ? [200,200,200] : view.sample(x,y)}])
    assert.equal(upperIncisors(v),undefined)
  assert.equal(incisorLayout(undefined,1).widths[0],8.15)
})

test('lid clearance accounts for the middle of a blink and preserves vertices outside the orbit', () => {
  const anchor = [.032,1.623,.123, 0,1.539,.13]
  const socket = { center: {x:.032,y:1.623,z:.107}, radius:.016, sizeOnly:true }
  const position = [.032,1.627,.123, 0,1.539,.13]
  const delta = [0,-.008,0, .002,0,0]
  const stats = lidContact(anchor,position,delta,[null,socket],.001)
  assert.equal(stats.moved,1)
  for (let step=0; step<=100; step++) {
    const t=step/100
    const z = .107 + .016*eyeFront(0,(position[1]+t*delta[1]-1.623)/.016,true)
    assert.ok(position[2]+delta[2]*t > z+.0003)
  }
  assert.deepEqual(position.slice(3),[0,1.539,.13])
  assert.deepEqual(delta.slice(3),[.002,0,0])
})

test('a tapered moving jaw needs a near frontal grin and a supported opening', () => {
  const neutral={unit:80,gap:.03,chin:[0,1.7]}
  const smile={...neutral,yaw:0,gap:.35,chin:[0,1.84],chinWidth:1.71}
  const run=(view,taper=3)=>{
    const e={smile:.85,taper}
    expressionFit(neutral,view,e)
    return e.jawArc
  }
  assert.ok(run(smile)>1 && run(smile)<=2.6)
  assert.equal(run(smile,0),undefined)
  assert.equal(run({...smile,yaw:.45}),undefined)
  assert.equal(run({...smile,gap:.15}),undefined)
})

test('Unreal portrait camera matches vertical lens using viewport aspect without forcing a crop', () => {
  const header=expressionHeader()
  assert.match(header,/MatchHumanPortraitCamera/)
  assert.match(header,/AspectRatio_MaintainXFOV/)
  assert.match(header,/SetConstraintAspectRatio\(false\)/)
  assert.match(header,/Viewport.Y <= 0/)
})
