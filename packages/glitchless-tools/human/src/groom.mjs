/*! Strand optics adapted from Humanoit, Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors.
 * MIT. Keep Portrait-NOTICE.txt with this renderer.
 */
// Three.js WebGLRenderer. The card mesh stays in place underneath the view-facing strands.
export function readGroom(buffer) {
  const v = ArrayBuffer.isView(buffer)
    ? new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new DataView(buffer)
  const version = v.byteLength >= 44 && v.getUint32(0)
  if (version !== 0x47485231 && version !== 0x47485232) throw Error('Expected GHR1 or GHR2 groom data')
  const directional = version === 0x47485232
  const count = v.getUint32(4, true), stations = v.getUint16(8, true), detail = v.getUint16(10, true)
  const min = [12,16,20].map(i => v.getFloat32(i, true))
  const scale = [24,28,32].map(i => v.getFloat32(i, true))
  const base = 44 + 8 * count * stations
  const locks = directional && v.byteLength >= base+4 ? v.getUint16(base, true) : 0
  const start = base + 4 + count * 2
  if (!count || count > 65535 || detail > count || stations < 2 || stations > 256 || count * stations > 2000000 ||
      (directional ? !locks || locks*stations>2000000 || start+locks*stations*17 !== v.byteLength : base !== v.byteLength) || !min.every(Number.isFinite) ||
      !scale.every(x => Number.isFinite(x) && x >= 0)) throw Error('Corrupt groom data')
  if (v.getUint8(42)>100 || v.getUint8(43)>100 ||
      (directional && (v.getUint8(base+2)>100 || v.getUint8(base+3)>100))) throw Error('Corrupt groom finish')
  if (directional) for (let i=0; i<count; i++)
    if (v.getUint16(base+4+2*i,true) >= locks) throw Error('Corrupt groom lock')
  const color = i => (v.getUint8(i) << 16) | v.getUint16(i+1)
  function point(k, target) {
    const start = 44 + k * 8
    for (let a = 0; a < 3; a++) target[a] = min[a] + scale[a] * v.getUint16(start + a * 2, true)
    return target
  }
  return {
    count, stations, detail, point, directional,
    rootDark: directional ? v.getUint8(base+3)/100 : .4,
    tips: directional ? v.getUint8(base+2)/100 : .25,
    optics(i, j) {
      if (!directional) return null
      const lock = v.getUint16(base+4+2*i, true)
      return new DataView(v.buffer, v.byteOffset+start+17*(lock*stations+j), 17)
    },
    color: color(36), roots: color(39),
    fade: v.getUint8(42) * .01, gloss: v.getUint8(43) * .01,
    exposure: k => v.getUint8(50 + 8 * k), shade: k => v.getUint8(51 + 8 * k),
  }
}

// Use the same bind space and bones as the card export. fit() may modify p and weights in place.
export function installGroom(T, cards, data, options = {}) {
  if (!cards?.isSkinnedMesh || !cards.skeleton) throw Error('Pass the skinned hair card mesh')
  const g = readGroom(data)
  const { bones = ['c_head'], fit, maxFibers = g.count, radius = .00012, gain = 1, distance = 2 } = options
  if (!Number.isInteger(maxFibers) || maxFibers < 1 || !bones.length || bones.length > 4)
    throw Error('Check groom budget and bones')
  const center = options.center ?? [0,1.61,.01]
  if (!Array.isArray(center) || center.length!==3 || !center.every(Number.isFinite) ||
      ![gain,radius,distance].every(x=>Number.isFinite(x) && x>0)) throw Error('Invalid groom shading')
  if (options.key && (!options.key.isVector3 || !Number.isFinite(options.key.lengthSq()) ||
      !options.key.lengthSq())) throw Error('Invalid groom light direction')
  const ids = bones.map(name => cards.skeleton.bones.findIndex(b => b.name === name))
  if (ids.includes(-1)) throw Error('Groom bones must exist on the card skeleton')
  const n = Math.min(g.count, maxFibers), steps = g.stations, size = 2 * n * steps
  const position = new Float32Array(size * 3), tangent = new Int16Array(size * 3)
  const joint = new Uint16Array(size * 4), weight = new Uint16Array(size * 4)
  const attrs = new Uint8Array(size * 4), uv = new Uint8Array(size * 2)
  const major=new Int8Array(size*3), minor=new Int8Array(size*3)
  const silk=new Int8Array(size*4), reach=new Uint8Array(size*4)
  const perFiber = 6 * (steps - 1), index = new Uint32Array(n * perFiber)
  const p = [0,0,0], weights = [1,0,0,0]
  for (let i = 0; i < n; i++) {
    const seed = (Math.imul(i + 1, 2654435761) >>> 24)
    for (let j = 0; j < steps; j++) {
      const k = i * steps + j, a = 2 * k
      g.point(k, p)
      weights.fill(0)
      weights[0] = 1
      if (fit) fit(p, weights)
      const total = weights[0] + weights[1] + weights[2] + weights[3]
      if (!p.every(Number.isFinite) || !Number.isFinite(total) || total <= 0 ||
          weights.some((w,b) => w < 0 || (w && b >= ids.length))) throw Error('Invalid groom binding')
      for (let v = a; v < a + 2; v++) {
        position.set(p, v * 3)
        joint.set(ids, v * 4)
        for (let b = 0; b < ids.length; b++) weight[v*4+b] = Math.round(65535 * weights[b] / total)
        attrs[v*4] = g.shade(k)
        attrs[v*4+1] = g.exposure(k)
        attrs[v*4+2] = seed
        attrs[v*4+3] = Math.round(255 * j / (steps - 1))
        uv[v*2] = (v-a) * 255
      }
      const optical = g.optics(i,j)
      for(let v=a; v<=a+1; v++) {
        for(let b=0; b<4; b++) reach[4*v+b]=optical?optical.getUint8(9+b):attrs[v*4+1]
        if (!optical) continue
        const sx=(optical.getUint8(13)-128)/255, sy=(optical.getUint8(14)-128)/255
        const sz=Math.sqrt(Math.max(0,1-sx*sx-sy*sy))
        for(let b=0;b<3;b++){
          const n=optical.getInt8(b), d=optical.getInt8(3+b)
          major[v*3+b]=n
          minor[v*3+b]=d
          silk[v*4+b]=Math.max(-127,Math.min(127,Math.round(n*sx+d*sy+optical.getInt8(6+b)*sz)))
        }
        silk[v*4+3]=Math.round(optical.getUint8(15)*127/255)
        attrs[v*4+1]=optical.getUint8(16)
      }
      if (j < steps-1) {
        const o = (i * (steps-1) + j) * 6
        index[o]=a; index[o+1]=a+1; index[o+2]=a+2
        index[o+3]=a+2; index[o+4]=a+1; index[o+5]=a+3
      }
    }
    for (let j = 0; j < steps; j++) {
      const k = (i * steps + j) * 6
      const l = j ? k-6 : k, r = j < steps-1 ? k+6 : k
      const x = position[r]-position[l], y = position[r+1]-position[l+1], z = position[r+2]-position[l+2]
      const len = Math.hypot(x,y,z) || 1
      for (let v = k; v <= k+3; v+=3) {
        tangent[v]=Math.round(32767*x/len)
        tangent[v+1]=Math.round(32767*y/len)
        tangent[v+2]=Math.round(32767*z/len)
      }
    }
  }
  const geom = new T.BufferGeometry()
  geom.setIndex(new T.BufferAttribute(index,1))
  for (const [name,array,dims,norm] of [
    ['position',position,3,false], ['normal',tangent,3,true], ['uv',uv,2,true],
    ['lockN',major,3,true], ['lockB',minor,3,true], ['silk',silk,4,true], ['reach',reach,4,true],
    ['fiber',attrs,4,true], ['skinIndex',joint,4,false], ['skinWeight',weight,4,true],
  ]) geom.setAttribute(name, new T.BufferAttribute(array,dims,norm))
  const material = new T.ShaderMaterial({
    name: 'GroomStrands', transparent: true, depthWrite: false, side: T.DoubleSide,
    uniforms: {
      scalp:{value:new T.Vector3(...center)}, finish:{value:new T.Vector2(g.rootDark,g.tips)},
      keyVS:{value:new T.Vector3(-2.45,3.2,3.25).normalize()},
      pixels: {value: 900}, radius: {value: radius}, gain: {value: gain},
      tint: {value: new T.Color(options.color ?? g.color)}, roots: {value: new T.Color(options.roots ?? g.roots)},
      gloss: {value: g.gloss}, fade: {value: g.fade}, fraction: {value: 1},
    },
    vertexShader: strandVertex, fragmentShader: strandFragment,
  })
  material.forceSinglePass = true
  const strands = new T.SkinnedMesh(geom, material)
  strands.name = 'GroomStrands'
  strands.frustumCulled = false
  strands.bindMode = cards.bindMode
  strands.bind(cards.skeleton, cards.bindMatrix)
  const viewport = new T.Vector4(), eye = new T.Vector3(), head = new T.Vector3()
  strands.onBeforeRender = (renderer, scene, camera) => {
    renderer.getCurrentViewport(viewport)
    material.uniforms.pixels.value = viewport.w
    camera.getWorldPosition(eye)
    cards.skeleton.bones[ids[0]].getWorldPosition(head)
    if (options.key) material.uniforms.keyVS.value.copy(options.key).transformDirection(camera.matrixWorldInverse)
    const range = eye.distanceTo(head) / distance
    const f = 1 - T.MathUtils.smoothstep(range, .8, 1.8)
    geom.setDrawRange(0, perFiber * Math.ceil(n * f))
    material.uniforms.fraction.value = T.MathUtils.smoothstep(f, 0, .08)
  }
  cards.add(strands)
  return strands
}

const vary = `
varying vec4 strand;
varying vec3 axis, sight, radial;
varying vec2 optical;
varying float side, coverage;
`
const strandVertex = `
#include <common>
#include <skinning_pars_vertex>
attribute vec4 fiber, reach, silk;
attribute vec3 lockN, lockB;
uniform vec3 scalp,keyVS;
uniform float pixels, radius;
${vary}
void main() {
  vec3 transformed = position, objectNormal = normal;
  #include <skinbase_vertex>
  #include <skinning_vertex>
  #include <skinnormal_vertex>
  vec4 center = modelViewMatrix * vec4(transformed,1.);
  axis = normalize(normalMatrix * objectNormal + vec3(0.,1.e-6,0.));
  sight = -center.xyz;
  mat3 basis=normalMatrix;
  #ifdef USE_SKINNING
    basis=basis*mat3(skinMatrix);
  #endif
  vec3 relative=position-scalp;
  radial=normalize(basis*vec3(relative.x,max(0.,relative.y),relative.z)+vec3(0.,0.,.000001));
  vec3 lockAxis=normalize(basis*silk.xyz+vec3(.000001));
  float coherence=silk.w;
  if(dot(silk.xyz,silk.xyz)>.04) {
    float wt=(.4+.33*smoothstep(.4,.94,coherence))*smoothstep(.0,.65,dot(lockAxis,axis));
    axis=normalize(mix(axis,lockAxis,wt));
  }
  vec2 sideLight=vec2(dot(keyVS,basis*lockN),dot(keyVS,basis*lockB));
  vec2 lit=mix(reach.yw,reach.xz,step(vec2(0.),sideLight));
  vec2 fractionSide=sideLight*sideLight;
  float response=dot(fractionSide,lit)+(1.-dot(fractionSide,vec2(1.)))*dot(reach,vec4(.25));
  optical=vec2(mix(clamp(response,0.,1.),fiber.y,.24),coherence);
  vec2 slope = axis.xy + axis.z * center.xy / max(-center.z,.001);
  vec2 across = normalize(vec2(-slope.y,slope.x) + vec2(1.e-6,0.));
  float pixel = max(.000001, -2. * center.z / (pixels * projectionMatrix[1][1]));
  float taper = 1. - .93 * smoothstep(.68,1.,fiber.w);
  float w = radius * (.75 + .48*fiber.z) * taper;
  float edge = max(.81 * pixel, w + .36 * pixel);
  coverage = min(1., 1.85*w / edge);
  side = 2.*uv.x - 1.;
  center.xy += side * edge * across;
  strand = fiber;
  gl_Position = projectionMatrix * center;
}
`
const groomOptics = `vec3 hairLighting(vec3 tint,vec3 tangentVS,vec3 normalVS,vec3 viewVS,vec3 lightVS,
                  float gloss,float rootDark,float tipLight,float t,float seed,
                  float coherence,float depth,float visibility){
  float l=clamp(dot(tangentVS,lightVS),-1.,1.);
  float v=clamp(dot(tangentVS,viewVS),-1.,1.);
  float cosL=sqrt(max(.0,1.-l*l));
  float cosV=sqrt(max(.0,1.-v*v));
  float azimuth=clamp((dot(viewVS,lightVS)-v*l)/max(.14,cosL*cosV),-1.,1.);
  float front=.5+.5*azimuth;
  float facing=clamp(.52+.56*dot(normalVS,lightVS),.07,1.);
  float nv=dot(normalVS,viewVS);
  float outer=smoothstep(-.29,.62,nv);
  float root=1.-min(.88,1.02*rootDark)*(1.-smoothstep(.0,.22,t));
  float lengthGain=(1.+2.5*tipLight*t)*mix(1.,mix(.23,.35,outer),smoothstep(.32,.73,t));
  vec3 dye=max(tint,vec3(0.));
  vec3 color=dye*root*lengthGain*(1.+.07*(seed-.5));
  float pale=smoothstep(.02,.55,dot(dye,vec3(.2126,.7152,.0722)));
  float light=mix(.55,1.,visibility)*mix(.90,1.,depth);
  // Diffuse return in the interior is dyed twice. Light hair passes
  // more of this secondary light, while dark dyes retain deep shadows.
  float local=.215+.25*visibility+.14*outer;
  float incident=cosL*light*1.08*facing;
  vec3 bounce=color*sqrt(dye)*(.065+.18*(1.-visibility))*(.68+.32*cosL);
  vec3 body=color*(local+incident)+bounce;
  float h=.5*(v+l);
  float width=.245-.095*gloss+.16*(1.-coherence);
  float r=(h-.042)/width;
  float trt=(h+.109)/(width+.095);
  float tt=h/(width+.072);
  // Keep the primary glint neutral. Internal reflection picks up the
  // pigment and trails the glint as a broader, softer band.
  float sheen=gloss*light*cosL*(.64+.36*coherence)*(.23+.77*facing);
  vec3 reflection=.231*exp2(-r*r)*vec3(1.,.988,.966);
  vec3 internal=.285*exp2(-trt*trt)*sqrt(color);
  float forward=(1.-front)*(1.-front);
  float escape=mix(.11,.54,visibility)*(1.-.68*abs(nv));
  vec3 transmission=color*(.26+.72*exp2(-tt*tt))*forward*escape*cosL*(.68+.45*pale);
  body*=1.-.29*forward;
  // Extended studio source. Its broad, lower-energy band stays legible on
  // black hair and shares the same tangent on cards and individual fibers.
  float sky=dot(tangentVS,normalize(viewVS+vec3(.32,.58,.30)));
  vec3 softbox=vec3(.192,.174,.159)*exp2(-20.*sky*sky);
  // The lightly covered ends transmit more of the base hue.
  vec3 tipMask=mix(vec3(1.),vec3(.46,.28,.20),smoothstep(.29,.76,t));
  return .86*(body+transmission+tipMask*((reflection+internal)*(.22+.78*front)*sheen+
      softbox*gloss*light*(.22+.78*outer)*(.4+.6*front)));
}
`
const strandFragment = `
uniform vec3 tint, roots, keyVS;
uniform vec2 finish;
${groomOptics}
uniform float gain, gloss, fade, fraction;
${vary}
void main() {
  float t=strand.w, seed=strand.z;
  float a=coverage * (1.-smoothstep(.05,1.,abs(side))) * fraction;
  a *= (1.-smoothstep(.88+.075*seed,1.,t));
  if (a<.004) discard;
  vec3 T=normalize(axis), V=normalize(sight);
  vec3 N=normalize(radial);
  float outer=dot(N,V);
  a*=mix(.27,1.,smoothstep(-.36,.22,outer));
  float grow=smoothstep(.0,max(.045,fade),t+.043*(seed-.5));
  vec3 pigment=mix(roots,tint,grow)*strand.x*2.55;
  vec3 color=hairLighting(pigment,T,N,V,keyVS,gloss,finish.x,finish.y*1.35,t,seed,optical.y,.76,optical.x);
  gl_FragColor=vec4(color*gain,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

// Use the same cuticle response for the strips visible between strands and at lower LOD.
// Cards must carry tangents along U, with root to tip along increasing V.
const cardHooks=new WeakMap()
export function installHairCards(cards, options = {}) {
  const material=cards?.material
  if (!material?.isMeshStandardMaterial || !material.map || !cards.geometry?.attributes?.tangent)
    throw Error('Expected hair cards with a color map and UV tangents')
  const { center=[0,1.61,.01], gloss=.33, gain=1, direction=1 }=options
  if (!Array.isArray(center) || center.length!==3 || !center.every(Number.isFinite) ||
    ![1,-1].includes(direction) || !Number.isFinite(gloss) || gloss<0 || gloss>1 || !Number.isFinite(gain) || gain<=0)
    throw Error('Invalid card shading')
  const id=JSON.stringify([center,gloss,gain,direction])
  if (cardHooks.has(material)) {
    const current=cardHooks.get(material)
    if (current.id!==id) throw Error('Restore the previous card shading before changing settings')
    return current.restore
  }
  const hook=material.onBeforeCompile, key=material.customProgramCacheKey
  const prefix=key.call(material)
  material.customProgramCacheKey=()=>prefix+'|groom-card-1'
  material.onBeforeCompile=function(shader,renderer){
    hook.call(this,shader,renderer)
    const v=shader.vertexShader,f=shader.fragmentShader
    if (!v.includes('#include <begin_vertex>') || !f.includes('#include <opaque_fragment>'))
      throw Error('Missing Three.js card shader chunks')
    shader.uniforms.hairCenter={value:center}
    shader.uniforms.hairOptics={value:[gloss,gain,direction]}
    const vary='varying vec3 hairT, hairN;\n'
    shader.vertexShader=vary+'#ifndef USE_TANGENT\nattribute vec4 tangent;\n#endif\nuniform vec3 hairCenter;\n'+v.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      mat3 hairAxes=normalMatrix;
      #ifdef USE_SKINNING
        hairAxes=hairAxes*mat3(skinMatrix);
      #endif
      hairT=hairAxes*cross(normal,tangent.xyz)*tangent.w;
      vec3 delta=position-hairCenter;
      hairN=hairAxes*vec3(delta.x,max(0.,delta.y),delta.z);
    `)
    shader.fragmentShader=vary+groomOptics+'uniform vec3 hairOptics;\n'+f.replace('#include <opaque_fragment>',`
      vec3 hv=normalize(vViewPosition);
      vec3 ht=normalize(hairT+vec3(.000001))*hairOptics.z;
      vec3 hn=normalize(hairN+vec3(.000001));
      vec3 key=normalize(vec3(-2.45,3.2,3.25));
      float hVisibility=.25+.52*max(0.,dot(hn,key));
      vec3 hp=diffuseColor.rgb;
      vec3 response=hairLighting(hp,ht,hn,hv,key,hairOptics.x,0.,0.,.29,.5,.78,.74,hVisibility);
      float detail=1.-smoothstep(1.9,3.8,length(vViewPosition));
      outgoingLight=mix(outgoingLight,response*hairOptics.y,.49+.45*detail);
      #include <opaque_fragment>
    `)
  }
  material.needsUpdate=true
  cardHooks.set(material,{id,restore})
  return restore
  function restore(){
    if (cardHooks.get(material)?.restore!==restore) return
    cardHooks.delete(material)
    material.onBeforeCompile=hook
    material.customProgramCacheKey=key
    material.needsUpdate=true
  }
}
