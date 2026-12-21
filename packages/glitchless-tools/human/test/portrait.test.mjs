import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { run } from '../src/cli.mjs'
import { installPortrait, portraitSettings, portraitResolve } from '../src/portrait.mjs'

test('portrait exports only the nine supported settings into a fresh folder', async t => {
  const root=mkdtempSync(join(tmpdir(),'finish-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const source=join(root,'look.json'), out=join(root,'Finish')
  const request=['portrait','--source',source,'--out',out]
  for (const bad of [null, [], {eyeIris:-1},{skinOil:101},{skinOil:'10'},{foo:1}]) {
    writeFileSync(source,JSON.stringify(bad))
    await assert.rejects(run(request))
    assert.equal(existsSync(out),false)
  }
  writeFileSync(source,JSON.stringify({look:{eyeWetness:0,skinScatter:78,faceMap:'private',bind:true},mesh:'private'}))
  const result=await run(request)
  const config=JSON.parse(readFileSync(join(out,result.settings),'utf8'))
  assert.equal(config.look.eyeWetness,0)
  assert.equal(config.look.skinScatter,78)
  assert.equal(Object.keys(config.look).length,9)
  assert.equal(JSON.stringify(config).includes('private'),false)
  assert.equal(config.bind,false)
  assert.equal(config.corneaIOR,1.41)
  for(const file of [result.renderer,result.unreal,result.instructions,'Portrait-NOTICE.txt'])
    assert.ok(readFileSync(join(out,file),'utf8').length>500)
  await assert.rejects(run(request), /EEXIST/)
  const defaults=await run(['portrait','--out',join(root,'Defaults')])
  assert.equal(defaults.source,'defaults')
  assert.throws(()=>portraitSettings({skinFuzz:NaN}),/skinFuzz/)
})

test('material hooks preserve original shading, separate eye offsets, cache keys and undo', () => {
  const hook=shader=>{shader.uniforms.original={value:1}}
  const cache=()=> 'previous'
  const material={isMeshStandardMaterial:true, map:{}, onBeforeCompile:hook, customProgramCacheKey:cache}
  const draw=()=>{
    const shader={uniforms:{},vertexShader:'#include <begin_vertex>',
      fragmentShader:'#define STANDARD\n#include <map_fragment>\n#include <opaque_fragment>\n#include <tonemapping_fragment>'}
    material.onBeforeCompile(shader)
    assert.equal(shader.uniforms.original.value,1)
    assert.doesNotMatch(shader.fragmentShader,/}#define/)
    return shader
  }
  const keys=new Set()
  for(const part of ['skin','left','right','paired']){
    const restore=installPortrait(material,part)
    assert.equal(installPortrait(material,part),restore)
    assert.throws(()=>installPortrait(material,part,{studio:0}),/Restore/)
    keys.add(material.customProgramCacheKey())
    const {uniforms,fragmentShader}=draw()
    if(part==='skin')assert.match(fragmentShader,/ghSocket/)
    else {
      if(part==='paired'){
        assert.match(fragmentShader,/ghQ=\(vMapUv-\.5\)\*vec2\(31\.,-31\.\)/)
        assert.match(fragmentShader,/ghTravel\/vec2\(31\.,-31\.\)/)
      } else assert.equal(uniforms.ghOptics.value[3],part==='left'?-.37:.37)
      assert.match(fragmentShader,/refract\(/)
    }
    assert.match(fragmentShader,/ghDisplay\(ghLinear/)
    restore()
    assert.equal(material.onBeforeCompile,hook)
    assert.equal(material.customProgramCacheKey,cache)
  }
  assert.equal(keys.size,4)
  const off=installPortrait(material,'skin',{resolve:'float-alpha'})
  assert.match(draw().fragmentShader,/gl_FragColor.a=1.\+ghBlend/)
  assert.match(portraitResolve,/ghDisplay/)
  off()
  const scene=installPortrait(material,'skin',{resolve:'scene'})
  assert.doesNotMatch(draw().fragmentShader,/ghDisplay\(ghLinear|gl_FragColor.a=1./)
  assert.throws(()=>material.onBeforeCompile({uniforms:{},vertexShader:'',fragmentShader:''}),/Unsupported/)
  scene()
  assert.throws(()=>installPortrait(material,'eye'),/skin, left, right or paired/)
  assert.throws(()=>installPortrait({...material,transparent:true},'left'),/opaque/)
  assert.throws(()=>installPortrait(material,'skin',{studio:1.3}),/Invalid/)
})

test('cornea optics validate the IOR and track a moving lid without reinstalling',()=>{
  const m={map:{},isMeshStandardMaterial:true,customProgramCacheKey:()=>'',onBeforeCompile(){}}
  let blink=0
  const options={corneaIOR:1.39,lidClosure:()=>blink}
  for(const corneaIOR of [1.19,NaN,1.61,'1.4'])assert.throws(()=>installPortrait(m,'right',{corneaIOR}),/optics/)
  const undo=installPortrait(m,'right',options)
  const s={uniforms:{},vertexShader:'#include <begin_vertex>',
    fragmentShader:'#include <map_fragment>\n#include <opaque_fragment>\n#include <tonemapping_fragment>'}
  m.onBeforeCompile(s)
  assert.equal(s.uniforms.ghIOR.value,1.39)
  for (const [a,b] of [[0,0],[.75,.75],[2,1],[-1,-.18],[NaN,0]]) {
    blink=a
    assert.equal(s.uniforms.ghLid.value,b)
  }
  assert.match(s.fragmentShader,/ghMeniscus/)
  assert.match(s.fragmentShader,/ghGlint/)
  undo()
})
