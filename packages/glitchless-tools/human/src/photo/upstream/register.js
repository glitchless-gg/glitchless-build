// Humanoit v1.1, src/app/auto-align/geometry.js (MIT). Headless subset.
// Both sets of points use y up. Fit camera-plane translation and scale as
// nuisance variables, so a smaller photo cannot make a person shorter.
export function register(rows,face){
  let sx=0,sy=0,tx=0,ty=0,sum=0
  for(const {photo:p,model:q,weight:w} of rows){
    sx+=w*p.x;sy+=w*p.y;tx+=w*q.x;ty+=w*q.y;sum+=w
  }
  sx/=sum;sy/=sum;tx/=sum;ty/=sum
  let dot=0,cross=0,energy=0
  for(const {photo:p,model:q,weight:w} of rows){
    const x=p.x-sx,y=p.y-sy,u=q.x-tx,v=q.y-ty
    dot+=w*(x*u+y*v)
    cross+=w*(x*v-y*u)
    energy+=w*(x*x+y*y)
  }
  const angle=face?Math.atan2(cross,dot):0
  const c=Math.cos(angle),s=Math.sin(angle)
  const height=(c*dot+s*cross)/energy
  const x=tx-height*(c*sx-s*sy),y=ty-height*(s*sx+c*sy)
  if(!(height>=.01&&height<=100&&Math.abs(x)<=100&&Math.abs(y)+height/2<=100))
    throw Error('Could not register this view. Check the angle and crop.')
  return {placement:face?{x,y,height,rotation:-angle*180/Math.PI}:{x,y:y-height/2,height},
    transform:p=>({x:x+height*(c*p.x-s*p.y),y:y+height*(s*p.x+c*p.y)})}
}
