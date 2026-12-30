import test from 'node:test'
import assert from 'node:assert/strict'
import { expressionFit, enamelEvidence, lidOpening } from '../src/photo/expression-fit.mjs'

function reference(height, gap, enamel = [219,197,181]) {
  const pts = Array.from({length:478}, () => [0,0])
  for (const [a,b] of [[159,145],[386,374]]) {
    pts[a][1] = -height / 128
    pts[b][1] = height / 128
  }
  pts[13][1] = .86
  pts[14][1] = .86 + gap
  pts[17][1] = 1.38
  return { unit: 155, id: 1, yaw: 0, pts, gap, mouth: [0,1], lips: 1, skin: [144,119,93],
    span: () => .41, inside: () => true, chin: [0,1.7+gap*.4],
    sample: (_,y) => y < pts[14][1] ? enamel : [150,73,63] }
}

test('fit two open lids separately from the smile and reject a wink or missing iris', () => {
  const neutral = reference(10, .02), grin = reference(6, .32)
  const evidence = {smile:.85}
  expressionFit(neutral,grin,evidence)
  assert.equal(evidence.lids.rest,10)
  assert.equal(evidence.lids.smile,6)
  assert.ok(evidence.lids.squeeze > 0 && evidence.lids.squeeze <= 1.3)
  assert.ok(evidence.chinDrop > 0 && evidence.chinDrop <= 3.6)
  assert.equal(lidOpening(reference(2,0)),undefined)
  neutral.pts[145][1] = 0
  assert.equal(lidOpening(neutral),undefined)
  grin.pts.length=460
  assert.equal(lidOpening(grin),undefined)
})

test('dental evidence requires a resolved smile with a broad bright band', () => {
  const grin = reference(6,.34)
  assert.equal(enamelEvidence(grin).columns,13)
  for (const v of [reference(9,.01), reference(9,.29,[140,74,71]), reference(9,.29,[255,255,255]),
     {...grin,unit:65}, {...grin,yaw:.65}, {...grin,inside:()=>false},
     {...grin,sample:(x,y)=>Math.abs(x)<.06 ? [234,221,210] : [91,70,68]}])
    assert.equal(enamelEvidence(v),undefined)
  const onlySmile = {}
  expressionFit(grin,grin,onlySmile)
  assert.deepEqual(onlySmile,{})
})

test('GNM jaw correction requires corroboration and respects manual jaw settings', async () => {
  const { jawGuide } = await import('../src/gnm/local.mjs')
  const neutral = reference(10,0)
  neutral.pts[172][1]=1.2
  neutral.pts[397][1]=1.3
  const fit = { neutral, contour:{angle:54}, report:{face:{likeness:{taper:3.6}}}, defaults:{features:{jaw:.1}} }
  assert.deepEqual(jawGuide(fit,{jaw:.1}),{height:80,half:54,confidence:1})
  assert.equal(jawGuide(fit,{jaw:.2}),undefined)
  fit.report.face.likeness.taper = 0
  assert.equal(jawGuide(fit,{jaw:.1}),undefined)
})
