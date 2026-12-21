/*! Humanoit eye optics and Nocturne light model adapted for Three.js.
 * Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors. MIT. See Portrait-NOTICE.txt.
 * Input is a textured Y-up, +Z-forward Humanoit export. This code doesn't supply the mesh or maps.
 */

// Only the numerical controls needed at runtime leave the authoring project.
export function portraitSettings(look = {}) {
  const defaults = { skinRoughness: 54, skinScatter: 64, skinSpecular: 50, skinNormal: 65,
    skinOil: 24, skinFuzz: 20, eyeWetness: 75, eyeIrisDepth: 58, eyeIris: 50 }
  if (!look || typeof look !== 'object' || Array.isArray(look)) throw Error('Expected a look object')
  for (const key of Object.keys(defaults)) {
    if (!Object.hasOwn(look, key)) continue
    const n = look[key]
    if (!Number.isFinite(n) || n < 0 || n > 100) throw Error('Expected 0 to 100 for ' + key)
    defaults[key] = n
  }
  return defaults
}

// No filmic contrast in the midtones. Roll high values smoothly into display white.
// For a linear floating point render target, use a spare alpha range [1,2] to mark
// only the opaque portrait fragments. Resolve this just BEFORE colorspace_fragment.
export const portraitResolve = `
vec3 ghDisplay(vec3 linearRGB,vec3 filmRGB,float amount){
  vec3 over=max(linearRGB-vec3(.74),vec3(0.));
  vec3 soft=min(linearRGB,vec3(.74))+.26*over/(over+.26);
  return mix(filmRGB,soft,clamp(amount,0.,1.));
}`

const ghCommon = `
uniform vec3 ghStage;
uniform vec3 ghTissue;
uniform vec3 ghFilm;
uniform vec4 ghOptics;
uniform float ghIOR;
uniform float ghLid;
varying vec3 ghBind;
vec3 ghWrap(float nl){
  vec3 radius=ghTissue.x*vec3(.31,.16,.095);
  vec3 x=max(vec3(0.),nl+radius);
  return x/(1.+radius);
}
vec3 ghStudio(vec3 n,vec3 key,vec3 fill){
  float sky=clamp(.5+.5*n.y,0.,1.);
  vec3 light=mix(vec3(1.,.839,.814),vec3(.839,.855,1.),sky)*1.31;
  light+=ghWrap(dot(n,key))*vec3(2.38,2.15,1.96);
  light+=ghWrap(dot(n,fill))*vec3(.517,.60,.805);
  light+=max(0.,dot(n,normalize(vec3(2.2,1.4,-3.3))))*vec3(1.61,2.8,3.43);
  light+=max(0.,dot(n,normalize(vec3(-2.,2.,-2.9))))*vec3(2.2,1.85,1.75);
  return light*.31831;
}
float ghZone(vec2 p,vec2 mid,vec2 scale){
  vec2 d=(p-mid)/scale;
  return exp(-dot(d,d));
}
`

const ghSkin = `
vec2 ghP=vec2(abs(ghBind.x),ghBind.y-ghStage.x)*(1000./ghStage.y);
float ghOil=ghFilm.x*min(1.,.36+ghZone(ghP,vec2(0.,-16.),vec2(15.,26.))
 +ghZone(ghP,vec2(0.,33.),vec2(42.,21.))+.24*ghZone(ghP,vec2(37.,-15.),vec2(22.,16.)));
float ghSocket=ghZone(ghP,vec2(31.,1.),vec2(21.,9.));
float ghRough=clamp(roughnessFactor*(.58+.76*ghFilm.y)-.28*ghOil,.29,.84);
vec3 ghN=normalize(mix(nonPerturbedNormal,normal,min(1.5,ghTissue.y)));
vec3 ghV=normalize(vViewPosition);
vec3 ghK=normalize(vec3(-2.45,3.2,3.25));
vec3 ghF=normalize(vec3(3.4,.9,2.85));
vec3 ghH=normalize(ghV+ghK),ghH2=normalize(ghV+ghF);
float ghFine=pow(max(.0,dot(ghH,ghN)),mix(250.,25.,ghRough));
float ghBroad=pow(max(.0,dot(ghH,ghN)),mix(57.,8.,ghRough));
float ghFill=pow(max(.0,dot(ghH2,ghN)),mix(180.,22.,ghRough));
float ghFres=pow(1.-clamp(dot(ghV,ghN),0.,1.),4.);
vec3 ghSpec=vec3(1.,.93,.87)*(.073*ghBroad+ghFine*(.18+.98*ghOil))+
            vec3(.76,.85,1.)*(.17+.34*ghOil)*ghFill;
ghSpec*=ghTissue.z*(1.-.53*ghSocket);
vec3 ghDiffuse=ghStudio(normalize(mix(ghN,nonPerturbedNormal,.4*ghTissue.x)),ghK,ghF);
float ghAla=ghZone(ghP,vec2(10.,-32.),vec2(8.,4.));
float ghShadow=.69+.46*clamp(dot(ghN,ghK)+.12,0.,1.);
ghDiffuse*=ghShadow*(1.-.32*ghSocket-.43*ghAla);
ghDiffuse*=1.-.29*smoothstep(43.,65.,ghP.y);
vec3 ghStudioRGB=diffuseColor.rgb*ghDiffuse+ghSpec+ghFilm.z*ghFres*vec3(.20,.16,.135);
outgoingLight=mix(outgoingLight,ghStudioRGB,ghBlend);
`

// The iris and the cornea are two optical surfaces on one animated globe.
// Use the skinned frame for the entering ray. Leave the sclera and outer ring fixed.
const ghIrisMap = paired => `
vec2 ghQ=(vMapUv-.5)*${paired ? 'vec2(31.,-31.)' : '26.18-vec2(ghOptics.w,-1.18)'};
float ghR=length(ghQ)/ghOptics.z;
float ghCornea=1.-smoothstep(.78,1.12,ghR);
vec3 ghV=normalize(vViewPosition);
vec3 ghLocal=ghV*ghFrame;
vec2 ghXY=ghQ/(1.39*ghOptics.z);
vec3 ghDome=normalize(vec3(ghXY,sqrt(max(.01,1.-dot(ghXY,ghXY)))));
vec3 ghRay=refract(-ghLocal,ghDome,1./ghIOR);
vec3 ghFront=refract(vec3(0.,0.,-1.),ghDome,1./ghIOR);
vec2 ghTravel=(ghRay.xy/max(.32,-ghRay.z)-ghFront.xy/max(.32,-ghFront.z))
              *((1.05+3.1*ghOptics.y)*max(0.,1.-ghR*ghR));
vec3 ghStroma=texture2D(map,vMapUv+ghTravel/${paired ? 'vec2(31.,-31.)' : '26.18'}).rgb;
vec2 ghI=(ghQ+ghTravel)/ghOptics.z;
// Analytic lid contact on the Humanoit eye atlas. Shadow and meniscus stay off the refracted ray.
vec2 ghP=${paired ? 'ghQ' : '(vMapUv-.5)*26.18'};
float ghArch=1.-smoothstep(1.7,15.4,abs(ghP.x));
float ghLower=${paired ? '-1.1-3.6' : '-2.95-3.80'}*ghArch;
float ghUpper=mix(-1.45+5.4*ghArch,ghLower+.12,clamp(ghLid,-.18,1.));
float ghTop=ghUpper-ghP.y;
float ghBottom=ghP.y-ghLower;
float ghCover=mix(.25,1.,smoothstep(-.6,5.5,ghTop))*mix(.51,1.,smoothstep(-.9,1.65,ghBottom))
             *(1.-.49*smoothstep(1.12,2.15,abs(ghP.x/ghOptics.z)));
float ghBand=.16+.56*min(1.,fwidth(ghBottom));
float ghMeniscus=exp(-pow(abs(ghBottom-.27)/ghBand,2.))*.16/ghBand*smoothstep(.55,2.5,ghTop)*ghArch;
diffuseColor.rgb*=mix(ghStroma,vec3(dot(ghStroma,vec3(.28,.59,.13))),.23*ghCornea)*ghCover;
`

const ghEyes = `
vec3 ghWet=normalize(mix(normal,ghFrame*ghDome,.68*ghCornea));
vec3 ghIrisN=normalize(mix(normal,ghFrame*normalize(vec3(-ghQ*.049,1.)),ghCornea));
vec3 ghK=normalize(vec3(-2.45,3.2,3.25)),ghF=normalize(vec3(3.4,.9,2.85));
vec3 ghRfl=reflect(-ghV,ghWet);
float ghF0=pow((ghIOR-1.)/(ghIOR+1.),2.);
float ghFr=ghF0+(1.-ghF0)*pow(1.-clamp(dot(ghWet,ghV),0.,1.),5.);
float ghArc=smoothstep(.05,.49,-dot(ghI,ghK.xy))*exp(-22.*(ghR-.68)*(ghR-.68));
float ghSky=smoothstep(-.22,.75,ghRfl.y);
vec2 ghPane=(ghRfl.xy-vec2(-.39,.457))/vec2(.131,.108);
float ghBlur=clamp(.31*length(fwidth(ghPane)),.08,2.8);
float ghVariance=1.+ghBlur*ghBlur;
float ghD2=dot(ghPane,ghPane);
float ghGlint=exp(-1.2*ghD2/ghVariance)/ghVariance+.10*exp(-.135*ghD2);
vec2 ghBounce=(ghRfl.xy-vec2(.61,.18))/vec2(.092,.099);
float ghSoft=exp(-dot(ghBounce,ghBounce)/ghVariance)/ghVariance;
float ghShow=smoothstep(.30,.83,ghRfl.z)*smoothstep(-.5,1.95,ghTop)*ghArch*mix(.22,1.,ghCornea);
vec3 ghPanel=vec3(1.,.94,.91)*ghGlint+vec3(.66,.83,1.)*(.18*ghSoft+.021*ghSky);
vec3 ghRim=vec3(.067,.086,.10)*ghMeniscus;
vec3 ghDye=mix(totalDiffuse,diffuseColor.rgb*ghStudio(ghIrisN,ghK,ghF),ghBlend);
outgoingLight=totalSpecular*(1.-smoothstep(.0,.55,ghBlend))+ghDye*(mix(.84,.96,ghCornea)+.78*ghArc*ghCornea)+totalEmissiveRadiance;
outgoingLight+=ghOptics.x*ghBlend*54.*(ghShow*min(.075,ghFr)*ghPanel+.029*ghRim);
`

const ghBound = new WeakMap()

// Pass a unique standard/physical material per slot. Does not replace textures, skinning or morphs.
export function installPortrait(material, part, options = {}) {
  if (!['skin','left','right','paired'].includes(part)) throw Error('Choose skin, left, right or paired')
  if (!material?.isMeshStandardMaterial || !material.map || material.transparent)
    throw Error('Expected an opaque textured Three.js standard material')
  const {eyeHeight = 1.5845, faceScale = 1, studio = .77, resolve = 'direct'} = options
  if (![eyeHeight,faceScale,studio].every(Number.isFinite) || eyeHeight<=0 || faceScale<=0 || studio<0 || studio>1 ||
      !['direct','float-alpha','scene'].includes(resolve)) throw Error('Invalid portrait settings')
  const l=portraitSettings(options.look)
  const eye=part!=='skin'
  const { corneaIOR=1.41, lidClosure } = options
  if (!Number.isFinite(corneaIOR) || corneaIOR<1.2 || corneaIOR>1.6 ||
      (lidClosure!==undefined && typeof lidClosure!=='function')) throw Error('Invalid eye optics')
  const key=JSON.stringify([part,eyeHeight,faceScale,studio,resolve,l,corneaIOR])
  if (ghBound.has(material)) {
    if (ghBound.get(material).key!==key || ghBound.get(material).lidClosure!==lidClosure) throw Error('Restore the previous portrait before changing its settings')
    return ghBound.get(material).restore
  }
  const hook=material.onBeforeCompile, cache=material.customProgramCacheKey
  const baseKey=cache.call(material)
  const inject=(src,chunk,code)=>{
    if (!src.includes(chunk)) throw Error('Unsupported Three.js shader. Missing '+chunk)
    return src.replace(chunk,()=>code)
  }
  material.customProgramCacheKey=()=>baseKey+'|portrait-2|'+part+'|'+resolve
  material.onBeforeCompile=function(shader,renderer){
    hook.call(this,shader,renderer)
    shader.uniforms.ghStage={value:[eyeHeight,faceScale,studio]}
    shader.uniforms.ghTissue={value:[l.skinScatter/100,l.skinNormal/65,l.skinSpecular/100]}
    shader.uniforms.ghFilm={value:[l.skinOil/100,l.skinRoughness/100,l.skinFuzz/100]}
    if (eye) {
      shader.uniforms.ghIOR={value:corneaIOR}
      shader.uniforms.ghLid={get value(){
        const n=lidClosure?.()
        return Number.isFinite(n)?Math.min(1,Math.max(-.18,n)):0
      }}
    }
    shader.uniforms.ghOptics={value:[l.eyeWetness/100,l.eyeIrisDepth/100,
      6.04*(.774+.00452*l.eyeIris),part==='left'?-.37:.37]}
    const frame=eye?'varying mat3 ghFrame;\n':''
    shader.vertexShader='varying vec3 ghBind;\n'+frame+inject(shader.vertexShader,'#include <begin_vertex>',`
      #include <begin_vertex>
      ghBind=position;
      ${eye?`
        mat3 axes=normalMatrix;
        #ifdef USE_SKINNING
        axes=axes*mat3(skinMatrix);
        #endif
        ghFrame=mat3(normalize(axes[0]),normalize(axes[1]),normalize(axes[2]));`:''}`)
    let f=frame+ghCommon+portraitResolve+'\n'+shader.fragmentShader
    // Momentum combines two globes on a centred atlas with V pointing down.
    if(eye)f=inject(f,'#include <map_fragment>',ghIrisMap(part==='paired'))
    f=inject(f,'#include <opaque_fragment>',`
      // Avoid a self-lit portrait when entering an unlit room.
      float ghEnergy=dot(totalDiffuse,vec3(.24,.64,.12))/max(.001,dot(diffuseColor.rgb,vec3(.24,.64,.12)));
      float ghBlend=ghStage.z*smoothstep(.015,.20,ghEnergy)*(1.-smoothstep(1.85,3.3,length(vViewPosition)));
      ${eye?ghEyes:ghSkin}
      #include <opaque_fragment>
      ${resolve==='float-alpha'?'gl_FragColor.a=1.+ghBlend;':''}`)
    if(resolve==='direct') f=inject(f,'#include <tonemapping_fragment>',`
      vec3 ghLinear=gl_FragColor.rgb;
      #include <tonemapping_fragment>
      gl_FragColor.rgb=ghDisplay(ghLinear,gl_FragColor.rgb,ghBlend);`)
    shader.fragmentShader=f
  }
  material.needsUpdate=true
  function restore(){
    if(ghBound.get(material)?.restore!==restore)return
    material.onBeforeCompile=hook
    material.customProgramCacheKey=cache
    material.needsUpdate=true
    ghBound.delete(material)
  }
  ghBound.set(material,{key,restore,lidClosure})
  return restore
}
