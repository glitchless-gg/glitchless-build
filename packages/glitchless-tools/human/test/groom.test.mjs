import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../src/cli.mjs'
import { packGroom } from '../src/pack-groom.mjs'
import { readGroom, installHairCards } from '../src/groom.mjs'

function sample(t) {
  const src = mkdtempSync(join(tmpdir(), 'groom-'))
  t.after(() => rmSync(src, { recursive: true, force: true }))
  mkdirSync(join(src, 'locks'))
  const file = (name, data) => writeFileSync(join(src, name), ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : JSON.stringify(data))
  file('style.json', { samples: 2, color: '#ab5321', groom: { rootColor: '#341706' } })
  file('locks/manifest.json', {
    schema: 'forma.hair.locks', version: 1, byteOrder: 'little',
    counts: { fibers: 2, stations: 2, locks: 1 },
    space: { origin: 'portrait-local', units: 'm', up: '+Y', front: '+Z' },
  })
  file('fibers.f32', new Float32Array([0,1,0,-.1,.75,0,.1,1,0,.15,.5,0]))
  file('locks/fiberLocks.u16', new Uint16Array(2))
  file('locks/detailOrder.u16', new Uint16Array([1]))
  file('locks/shade.f32', new Float32Array([.6,1.35]))
  for (const name of ['visibility','sheen']) file('locks/' + name + '.u8', new Uint8Array(8).fill(160))
  return { src, file }
}

test('groom carries priority, pigment and exposure through the portable renderer', async t => {
  const { src } = sample(t)
  const out = join(src, 'packed')
  const args = ['groom', '--source', src, '--out', out]
  const result = await run(args)
  assert.equal(result.fibers, 2)
  const raw = readFileSync(join(out, 'strands.bin'))
  const groom = readGroom(raw)
  assert.equal(groom.detail, 1)
  assert.equal(groom.roots, 0x341706)
  assert.equal(groom.color, 0xab5321)
  assert.equal(groom.shade(1), 135)
  assert.equal(groom.exposure(1), 160)
  assert.ok(Math.abs(groom.point(0, [])[0] - .1) < .00001)
  assert.equal(groom.point(1, [])[2], 0)
  assert.match(readFileSync(join(out, 'groom.mjs'), 'utf8'), /export function installGroom/)
  assert.throws(() => readGroom(raw.subarray(0,-1)), /Corrupt/)
  await assert.rejects(run(args), /EEXIST/)
  assert.deepEqual(readFileSync(join(out, 'strands.bin')), raw)
})

test('invalid buffers and bad lock references fail before output', t => {
  const { src, file } = sample(t)
  file('locks/detailOrder.u16', new Uint16Array([5]))
  assert.throws(() => packGroom(src), /detail index/)
  file('locks/detailOrder.u16', new Uint16Array([1]))
  file('locks/fiberLocks.u16', new Uint16Array([2,0]))
  assert.throws(() => packGroom(src), /strand attributes/)
  file('fibers.f32', new Float32Array(11))
  assert.throws(() => packGroom(src), /fibers.f32/)
})

test('lock frames survive priority reordering and unpack with their own finish recipe', async t => {
  const {src,file}=sample(t)
  mkdirSync(join(src,'locks/frames'))
  const meta=JSON.parse(readFileSync(join(src,'locks/manifest.json')))
  meta.counts.locks=2
  file('locks/manifest.json',meta)
  file('locks/fiberLocks.u16',new Uint16Array([0,1]))
  file('locks/visibility.u8',Uint8Array.from({length:16},(_,i)=>20+i))
  file('locks/sheen.u8',Uint8Array.from({length:16},(_,i)=>140+i))
  assert.throws(()=>packGroom(src),/normals/)
  for (const [i,name] of ['normals','binormals','tangents'].entries())
    file('locks/frames/'+name+'.f32',Float32Array.from({length:12},(_,j)=>i===j%3?-1:0))
  const out=join(src,'packed')
  const r=await run(['groom','--source',src,'--out',out])
  assert.equal(r.directional,true)
  const config=JSON.parse(readFileSync(join(out,r.settings)))
  assert.equal(config.rebuild,false)
  assert.equal(config.roots,'#341706')
  assert.match(readFileSync(join(out,r.unreal),'utf8'),/MSM_HAIR/)
  const close=JSON.parse(readFileSync(join(out,r.closeup.recipe)))
  assert.equal(close.finish,'separated')
  assert.equal(close.rootLayout,'off')
  assert.equal(close.fileTint,0)
  assert.equal(close.rebuild,false)
  assert.notEqual(close.material,config.material)
  assert.equal(close.roots,config.roots)
  for(const path of Object.values(r.closeup))
    assert.ok(readFileSync(join(out,path)).length>0, path)
  assert.match(readFileSync(join(out,r.closeup.guide),'utf8'), /groom-timing.mjs/)
  assert.match(readFileSync(join(out,r.closeup.dialogue),'utf8'), /FScopedCVar/)
  assert.match(readFileSync(join(out,r.closeup.timing),'utf8'), /FApp::UseFixedTimeStep/)
  assert.ok(readFileSync(join(out,'Portrait-NOTICE.txt')).length)
  const bytes=readFileSync(join(out,r.data))
  const g=readGroom(bytes)
  assert.equal(g.directional,true)
  assert.equal(g.optics(0,1).getInt8(8),-127)
  assert.equal(g.optics(0,1).getUint8(9),32)
  assert.equal(g.optics(1,0).getUint8(16),143)
  assert.throws(()=>readGroom(bytes.subarray(0,-1)),/Corrupt/)
  bytes.writeUInt16LE(2,44+4*8+4)
  assert.throws(()=>readGroom(bytes),/Corrupt groom lock/)
  file('locks/frames/normals.f32',new Float32Array(12).fill(NaN))
  assert.throws(()=>packGroom(src),/lock axes/)
})

test('card response chains existing hooks, handles missing USE_TANGENT and restores once',()=>{
  const original=s=>s.fragmentShader+='// mask'
  const material={map:{},isMeshStandardMaterial:true,customProgramCacheKey:()=> 'mask',onBeforeCompile:original}
  const cards={material,geometry:{attributes:{tangent:{}}}}
  const undo=installHairCards(cards)
  assert.equal(installHairCards(cards),undo)
  const s={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:'#include <opaque_fragment>'}
  material.onBeforeCompile(s)
  assert.match(s.vertexShader,/#ifndef USE_TANGENT/)
  assert.match(s.fragmentShader,/hairLighting/)
  assert.match(s.fragmentShader,/mask/)
  assert.match(material.customProgramCacheKey(),/^mask\|groom-card/)
  undo()
  assert.equal(material.onBeforeCompile,original)
  assert.throws(()=>installHairCards(cards,{direction:0}),/shading/)
  assert.throws(()=>installHairCards({material}),/tangents/)
})
