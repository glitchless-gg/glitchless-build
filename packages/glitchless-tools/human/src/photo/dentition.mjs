// Work in the normalized eye frame. Use shadows that persist through
// several rows of exposed enamel, away from the lip line and bite.
import { clamp } from './math.mjs'

const round = n => Math.round(n * 100) / 100
const median = xs => xs.sort((a,b) => a-b)[Math.floor(xs.length / 2)]

export function upperIncisors(v) {
  if (v.unit < 126 || Math.abs(v.yaw) > .19 || v.gap < .22 || v.gap > .43 ||
      v.lips < .84 || v.lips > 1.42) return
  const top = v.pts[13][1]
  const at = (x,t) => {
    const u = v.mouth[0] + x / 64
    const y = top + t * v.gap
    if (!v.inside(u,y)) return NaN
    const [r,g,b] = v.sample(u,y)
    return .17*r + .67*g + .16*b
  }
  function boundary(left, right) {
    let best
    for (let x = left; x <= right; x += .5) {
      const rows = [.25,.31,.37,.43,.49].map(t => {
        const l = at(x-2.5,t), r = at(x+2.5,t)
        const low = Math.min(l,r)
        if (!(low > 90)) return 0
        return (low - at(x,t)) / low
      })
      const contrast = median(rows)
      if (contrast > .075 && (!best || contrast > best.contrast)) best = {x, contrast}
    }
    return best?.x
  }
  const center = boundary(-2.5,2.5)
  if (center == null) return
  const sides = []
  for (const sign of [-1,1]) {
    const edge = boundary(center + 8.75*sign - 2, center + 8.75*sign + 2)
    if (edge == null) return
    const outer = boundary(edge + 6.5*sign - 1.5, edge + 6.5*sign + 1.5)
    if (outer == null) return
    const crowns = []
    for (const [a,b] of [[center,edge],[edge,outer]]) {
      const width = Math.abs(b-a)
      const x = (a+b)*.5
      // An incisal edge needs a clear transition to the lower arch.
      // Ignore uncertain heights rather than extending a tooth into the lip.
      const ends = []
      for (const u of [x-1.3,x,x+1.3]) {
        let peak = 0, row
        for (let j=10; j<=15; j++) {
          const drop = at(u, (j-.65)/22) - at(u, (j+.65)/22)
          if (drop > 26 && drop > peak) { peak = drop; row = j }
        }
        if (row != null) ends.push(row)
      }
      const height = ends.length >= 2 ? round(median(ends)/22) : null
      crowns.push({ width, height })
    }
    sides.push(crowns)
  }
  if (sides.some((s,i) => s.some((c,k) => Math.abs(c.width-sides[1-i][k].width) > 2))) return
  return { center, sides }
}

// Convert projected spans to a conservative arch. Keep total width stable
// by sharing the offset with the canine. Values are local model units.
export function incisorLayout(evidence, sign) {
  const widths = [8.15,6.6,7,6.7,6.3]
  if (!evidence) return { widths, shift: 0, rise: [0,0] }
  const side = evidence.sides[sign === -1 ? 0 : 1]
  const ratio = side[0].width / (side[0].width + side[1].width)
  const shift = clamp(evidence.center * .55,-.72,.72)
  const bias = clamp((ratio - .55) * 12, -.74,.86)
  widths[0] += bias
  widths[1] -= .72 * bias
  widths[2] -= .28 * bias + shift*sign
  const rise = side.map((c,k) =>
    c.height == null ? 0 : clamp(((k ? .54 : .6) - c.height) * 9, -.54,.54))
  return { widths, shift, rise }
}
