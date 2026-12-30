// Extracted for offline use from Humanoit 1.5.0 c4ebe8837b07. MIT, see LICENSE.txt.
// src/app/appearance/transfer.js, src/portrait/photo-field.js, src/skin/face-map.js,
// src/app/auto-align/{brow-field,lower-hair-fit,iris-height}.js. Renderer omitted.
const n=384
export const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x))
export function quantile(values,f){
  if(!values.length)throw Error('Face outside the reference. Run Auto Align first.')
  return values.sort((a,b)=>a-b)[Math.floor((values.length-1)*f)]
}
export const photoGrids={
  brow:{width:25,height:3,x0:0,x1:1,y0:-.7,y1:.7},
  mustache:{width:11,height:5,x0:0,x1:28,y0:-61,y1:-43},
  beard:{width:13,height:13,x0:0,x1:66,y0:-97,y1:-25}
}
const pixel=180/n
const mean=list=>list.reduce((s,v)=>s+v,0)/Math.max(1,list.length)
const point=(x,y)=>[Math.round((x+90)/pixel-.5),Math.round((y+100)/pixel-.5)]
const luminance=([r,g,b])=>.24*r+.61*g+.15*b
const median=a=>quantile(a,.5)

// Run in the neutral head chart, where a one-pixel gradient has the same
// orientation as a follicle tangent regardless of image roll or mirroring.
// Analyze the gradient of the high-pass residual to reject broad changes
// in illumination. Use both polarities of the fine ridges.
export function hairEvidence(atlas){
  const luma=new Float32Array(n*n),detail=luma.slice()
  for(let i=0;i<luma.length;i++)if(atlas[i])luma[i]=luminance(atlas[i])
  for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){
    const i=x+y*n
    if(luma[i]&&luma[i+1]&&luma[i-1]&&luma[i+n]&&luma[i-n])
      detail[i]=luma[i]-.25*(luma[i+1]+luma[i-1]+luma[i+n]+luma[i-n])
  }
  return function measure(x,y,radius,side){
    const [u,v]=point(x,y),r=Math.ceil(radius/pixel)
    const levels=[],residuals=[]
    let a=0,b=0,power=0,red=0,green=0,blue=0
    for(let j=-r;j<=r;j++)for(let k=-r;k<=r;k++){
      if(k*k+j*j>r*r||u+k<2||u+k>=n-2||v+j<2||v+j>=n-2)continue
      const i=u+k+(v+j)*n
      if(!atlas[i]||!atlas[i-1]||!atlas[i+1]||!atlas[i+n]||!atlas[i-n])continue
      const dx=side*(detail[i+1]-detail[i-1]),dy=detail[i+n]-detail[i-n]
      const energy=dx*dx+dy*dy,w=1/(1+energy/1156)
      a+=w*(dy*dy-dx*dx)
      b-=2*w*dx*dy
      power+=w*energy
      residuals.push(Math.abs(detail[i]))
      levels.push(luma[i])
      red+=atlas[i][0];green+=atlas[i][1];blue+=atlas[i][2]
    }
    const size=levels.length
    if(size<.74*Math.PI*r*r)return
    // An isolated contour can dominate gradient energy, but its residual
    // occupies only a narrow strip. Require detail throughout the patch.
    const level=median(levels),texture=median(residuals)
    const coherence=Math.hypot(a,b)/(power+12*size)
    const angle=.5*Math.atan2(b,a)
    return {x,y,r,level,texture,angle,coherence,rgb:[red/size,green/size,blue/size],
      spread:quantile(levels,.85)-quantile(levels,.15)}
  }
}

export function fieldGrid(region,measure){
  const {width,height,x0,x1,y0,y1}=photoGrids[region]
  return [-1,1].map(side=>Array.from({length:width*height},(_,i)=>{
    const x=x0+(x1-x0)*(i%width)/(width-1),y=y0+(y1-y0)*Math.floor(i/width)/(height-1)
    return measure(x,y,side,i%width)
  }))
}

// The tensor estimates an unoriented line. Choose the half that agrees
// with the region's anatomical growth. A disagreement near 90 degrees
// has weak sign evidence and should barely turn the procedural strand.
export function encodeCell(cell,density,prior,weight){
  const d=Math.round(clamp(density,0,2)*100)
  if(!cell)return [d,0,0]
  const dot=Math.cos(cell.angle-prior)
  const confidence=clamp((cell.coherence-.12)*1.5)*clamp((cell.texture-1)/4)*clamp(Math.abs(dot)*2)*clamp(weight)
  const gain=95*confidence*Math.sign(dot)
  return [d,Math.round(gain*Math.cos(cell.angle))||0,Math.round(gain*Math.sin(cell.angle))||0]
}
// Directional texture and a local intensity drop must agree. Dark skin,
// cast shadow, lip pigment or a fold on their own are weak evidence.
export function lowerEvidence(measure,region,bounds){
  const lip=region==='mustache',radius=lip?1.55:2.65
  const skin=[-1,1].map(side=>{
    const cells=[[26,-19],[35,-22],[44,-16],[27,-29]].map(([x,y])=>measure(x*side,y,3,side))
      .filter(q=>q&&q.level>36&&q.level<247)
    if(cells.length<2)return
    return {cells,level:quantile(cells.map(c=>c.level),.5),texture:quantile(cells.map(c=>c.texture),.5)}
  })
  if(!skin.every(Boolean))return
  const grid=fieldGrid(region,(x,y,side)=>{
    const [upper,lower]=x<28?bounds(x):[-62,-65]
    if(lip){
      if(x>26||y> -44||y<upper+2.1)return
    }else if((x<31&&y>lower-4)||y>Math.min(-27,-47+Math.max(0,x-38)))return
    const cell=measure(x*side,y,radius,side)
    if(!cell||cell.level<10||cell.level>245)return
    const [r,g,b]=cell.rgb
    if((r-g)/(r+g+24)>.24||b>1.28*r)return
    const base=skin[+(side>0)]
    // Tight clusters can leave the median near skin brightness. Include
    // the darker fibers without confounding broad cast shadow with detail.
    const dark=clamp(1-(cell.level-.22*cell.spread)/base.level)
    const detail=clamp((cell.texture-base.texture*1.3-.75)/3.5)
    const line=clamp((cell.coherence-.08)*3.5)
    const strands=detail*(.38+.62*line)*clamp((cell.spread-10)/27)
    const score=strands*clamp((dark-.11)/.24)
    return {cell,dark,score,side,base}
  })
  const cells=grid.flat().filter(Boolean),visible=cells.filter(q=>q.score>.23)
  // Require coverage across multiple patches, well away from one contour.
  const minimum=lip?5:12
  if(visible.length<minimum||new Set(visible.map(q=>q.cell.y.toFixed(2))).size<2)return
  const typical=quantile(visible.map(q=>q.dark),.68)
  const field=grid.map(half=>half.flatMap(q=>{
    if(!q)return [100,0,0]
    const {cell,score,dark}=q
    // Dense locks can fill an entire cell, reducing internal contrast.
    // Once a region is supported, do not thin its darkest cells for that.
    const dense=clamp((dark/typical-.55)*2.5)
    const density=clamp((dark-.075)/Math.max(.15,typical-.075),0,1.4)*(.58+.42*Math.max(dense,clamp(score*3)))
    return encodeCell(cell,density,lip?-.85:-1.6,clamp(score*2))
  }))
  const tone=quantile(visible.map(q=>q.cell.level/q.base.level),.35)
  const pigment='#'+[95,76,66].map(c=>Math.round(clamp(c*tone,10,120)).toString(16).padStart(2,'0')).join('')
  const lighting=Math.min(...skin.map(s=>s.level))/Math.max(...skin.map(s=>s.level))
  return {region,skin,field,cells,typical,pigment,lighting,samples:visible.length}
}
// Fraction down the opening, in a frame aligned to the two outer corners.
// Only accept a pair of open, well-resolved, approximately front-facing eyes.
// A single portrait cannot reliably separate a large gaze change from anatomy.
export function irisPositions({points:p,photo}){
  if(!photo||!p)return
  const ids=[33,133,159,145,263,362,386,374,468,469,471,473,474,476]
  if(ids.some(i=>!p[i]?.confidence||!Number.isFinite(p[i].x+p[i].y)))return
  const dx=p[263].x-p[33].x,dy=p[263].y-p[33].y
  const span=Math.hypot(dx,dy)
  if(!(span*photo.height>=95))return
  const x=i=>(dx*p[i].x+dy*p[i].y)/span
  const y=i=>Math.sign(dx)*(dx*p[i].y-dy*p[i].x)/span
  const values=[],widths=[],inward=[]
  for(const [a,b,t,l,c] of [[33,133,159,145,468],[362,263,386,374,473]]){
    const width=x(b)-x(a),gap=y(t)-y(l),diameter=Math.abs(x(c+1)-x(c+3))
    const center=(x(c)-x(a))/width,fraction=(y(t)-y(c))/gap
    if(width*photo.height<30||gap*photo.height<8||gap<.18*width||gap>.6*width||
      diameter<.24*width||diameter>.65*width||center<.34||center>.66||
      fraction<.30||fraction>.66)return
    // Order by image side even when detection retried on a mirror.
    inward.push((center-.5)*(a===33?1:-1))
    widths.push(width)
    values.push(fraction)
  }
  if(Math.min(...widths)<.72*Math.max(...widths)||Math.abs(values[0]-values[1])>.09)return
  if(dx<0){values.reverse();inward.reverse()}
  // Keep the established vertical fit on small or oblique portraits. Horizontal
  // displacements are subtler and need a stricter view and resolution check.
  const centered=p[1]?.confidence&&Math.abs(x(1)-(x(33)+x(263))/2)<=.10*span
  const nearFront=centered&&Math.min(...widths)>=.86*Math.max(...widths)&&Math.min(...widths)*photo.height>=50
  return {height:values,inward:nearFront?inward:undefined}
}
