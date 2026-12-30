import { hairEvidence, lowerEvidence, irisPositions, quantile, clamp } from './upstream/portrait-fit.js'
import { expressionFit } from './expression-fit.mjs'
import { landmarkField } from './registration.mjs'
import { smooth } from './math.mjs'
const median = xs => quantile(xs,.5)
const light = ([r,g,b]) => .24*r+.61*g+.15*b
const round = x => Math.round(x*100)/100

// Resample in Humanoit's frontal follicle chart. The kit mouth and chin sit
// lower than the native chart. Warp the *sampling* coordinates, never the image.
function measureHair(v,shape) {
  const uv = landmarkField(v,shape)
  const atlas = Array(384*384)
  const base = light(v.skin)
  const white = v.skin.map(c=>clamp(base/Math.max(c,25),.67,1.38))
  for(let j=0;j<181;j++){
    const y=(j+.5)*180/384-100
    const down=-y+6*smooth(-25,-53,y)+10*smooth(-70,-99,y)
    for(let i=48;i<336;i++){
      const x=(i+.5)*180/384-90
      if(Math.abs(x)>63-34*smooth(-63,-98,y))continue
      const [u,w]=uv(x,down)
      if(!v.inside(u,w))continue
      const sample=v.sample(u,w)
      atlas[j*384+i]=white.map((a,k)=>a*sample[k])
    }
  }
  const read=hairEvidence(atlas)
  const bounds=x=>[-54-.008*x*x,-69+.007*x*x]
  const beard=lowerEvidence(read,'beard',bounds)
  const mustache=v.gap<.10?lowerEvidence(read,'mustache',bounds):null
  // LowerEvidence needs texture across a large area. For a small chin patch
  // also test contrast against the chin above it and both flanks, across views.
  const samples=(xs,ys,r)=>xs.flatMap(x=>ys.map(y=>read(x,y,r,Math.sign(x)||1))).filter(Boolean)
  const chin=samples([-12,-6,0,6,12],[-93,-96],2.3)
  const above=samples([-12,-6,0,6,12],[-84,-86],2.1)
  const flanks=samples([-27,-23,23,27],[-92,-95],2.1)
  const lip=samples([-16,-12,-8,8,12,16],[-47,-50],1.65)
  const cheek=samples([-29,-25,25,29],[-37,-44],2)
  const mid=(xs,key='level')=>median(xs.map(c=>c[key]))
  let tuft=0,upper=0
  if(chin.length>=8&&above.length>=8&&flanks.length>=6){
    const drop=1-mid(chin)/Math.max(18,mid(above))
    const local=1-mid(chin)/Math.max(18,mid(flanks))
    const detail=mid(chin,'texture')+.015*mid(chin,'spread')
    // A high-contrast side shadow can cover one jaw. Require lateral
    // separation in at least one view, and a textured drop in both.
    tuft=smooth(.18,.52,drop)*(.38+.62*smooth(.02,.24,local))*smooth(.36,.86,detail)
  }
  if(v.gap<.10&&lip.length>=6&&cheek.length>=6){
    const drop=1-mid(lip)/Math.max(20,mid(cheek))
    const texture=mid(lip,'texture')/Math.max(.55,mid(cheek,'texture'))
    upper=smooth(.07,.33,drop)*smooth(.93,1.48,texture)*smooth(.09,.36,mid(lip,'coherence'))
  }
  return {id:v.id,tuft,upper,beard:beard?.samples??0,mustache:mustache?.samples??0}
}

// Both lens rims must be traceable. Isolated shadows and large dark patches
// cannot move a frame. Anchor its centre to the eyes instead of the brows.
export function rim(v) {
  if(!v.glasses||v.unit<100||Math.abs(v.sin)>.22)return
  const scan=(s,x,a,b)=>{
    const hits=[]
    for(let y=a;y<=b;y+=.5){
      if(!v.inside(s*x/64,y/64))return
      if(light(v.sample(s*x/64,y/64))<.41*light(v.skin))hits.push(y)
    }
    if(hits.length<3||hits.at(-1)-hits[0]>8)return
    return (hits[0]+hits.at(-1))*.5
  }
  const sides=[-1,1].map(s=>[[-31,-7],[10,34]].map(([a,b])=>{
    const ys=[19,24,29,34,39,44,49].map(x=>scan(s,x,a,b)).filter(Number.isFinite)
    return ys.length>=3 ? median(ys) : NaN
  }))
  if(!sides.every(([a,b])=>b-a>=29&&b-a<=54))return
  if(sides[0].some((y,k)=>Math.abs(sides[1][k]-y)>4))return
  const top=(sides[0][0]+sides[1][0])*.5, bottom=(sides[0][1]+sides[1][1])*.5
  return {offset:round(clamp(3-(top+bottom)*.5,-4,6)),height:round(clamp((bottom-top)/46,.83,1.12))}
}

export function irisSize(views){
  const samples=[]
  for(const v of views){
    const points=v.pts.map(([x,y])=>({x,y:-y,confidence:1}))
    const pair=irisPositions({photo:{height:v.unit},points})
    if(!pair)continue
    const d=[469,474].map(i=>64*Math.abs(v.span(i,i+2)))
    if(Math.abs(d[0]-d[1])<1.5&&d.every(x=>x>=9.5&&x<14.5))
      samples.push({id:v.id,d:(d[0]+d[1])*.5})
  }
  if(samples.length<2||Math.max(...samples.map(a=>a.d))-Math.min(...samples.map(a=>a.d))>1.3)return
  return {photos:samples.map(s=>s.id),diameter:round(samples.reduce((sum,q)=>sum+q.d,0)/samples.length)}
}

export function likeness(fit,views) {
  const usable=views.filter(v=>v.unit>=95&&Math.abs(v.yaw)<.55&&light(v.skin)>28)
    .sort((a,b)=>Math.abs(a.sin)-Math.abs(b.sin)||a.digest.localeCompare(b.digest))
  const result={method:'Humanoit 1.5 portrait evidence',photos:usable.map(v=>v.id)}
  const frames=fit.frames&&usable.find(v=>rim(v))
  if(frames){
    const {offset,height}=rim(frames)
    // The frontal rim is most reliable for size. A second upper band in
    // the tilted view helps keep a raised brow from pulling both rims up.
    fit.frameOffset=fit.report.face.frames?.photos.length>1
      ? round(.62*offset+.38*fit.frameOffset) : offset
    fit.frameHeight=height
    const photos=fit.report.face.frames?.photos
    fit.report.face.frames={photos:photos?.length>1 ? photos : [frames.id],heightPhoto:frames.id,heightOffset:fit.frameOffset,heightScale:height}
  }
  const iris=irisSize(usable)
  if(iris&&!fit.shape.iris){
    result.iris=iris
    fit.shape.iris=iris.diameter
    fit.sizeOnly=true
  }
  if(fit.frames&&fit.report.face.browTrace){
    // A single oblique arch can be partially hidden by thick acetate.
    // Taper the compensation to zero at the outer tail.
    const level=Math.max(...fit.shape.brow.flat())
    const clearance=clamp(25.5+(fit.frameOffset??0)-level,0,4)
    fit.shape.brow=fit.shape.brow.map(row=>row.map((h,i)=>h+clearance*[.6,1,1,.7,.1][i]))
    result.browClearance=round(clearance)
  }
  const hair=usable.map(v=>measureHair(v,fit.shape))
  const tufts=hair.map(h=>h.tuft).sort((a,b)=>b-a)
  const chin=tufts.length>=2&&tufts[0]>.56&&tufts[1]>.23 ? Math.sqrt(tufts[0]*tufts[1]):0
  const upper=Math.max(0,...hair.map(h=>h.mustache ? .9 : h.upper))
  const jaw=Math.max(0,...hair.map(h=>clamp(h.beard/42)))
  result.facialHair={chin:round(chin),upper:round(upper),jaw:round(jaw),samples:hair.map(h=>[h.beard,h.mustache])}
  if(usable.length>=2&&fit.neutral.gap<.1&&fit.neutral.unit>=95){
    const ratios=usable.map(v=>v.chinWidth/v.breadth)
    if(Math.max(...ratios)-Math.min(...ratios)<.065){
      result.taper=round(clamp((.825-median(ratios))*150,-1.6,3.7))
    }
    // The smile and resting lip widths are independent observations.
    if(fit.grin.gap>.14&&fit.grin.unit>=100)
      result.smile=round(clamp((fit.grin.lips-fit.neutral.lips)/.265,.55,1.15))
    result.wing=round(clamp((fit.neutral.nose-.565)*17,0,1.55))
  }
  expressionFit(fit.neutral, fit.grin, result)
  return result
}
