import { clamp, rgb, smooth, mix, scale, bell } from './measure.mjs'
import { folded } from './upstream/step.js'
import { png } from '../surface.mjs'

// The fitted cornea and contact solver share the same forward surface.
// Normalized x points out toward the temple on either side.
export function eyeFront(x, y, sizeOnly) {
  const r2 = x*x + y*y
  const z = Math.sqrt(Math.max(0, 1 - r2))
  const dome = Math.max(0, 1 - r2 / .183)
  const edge = sizeOnly ? .115 * Math.max(0, (Math.abs(x) - .39) / .61) : 0
  return z * (1 - edge) + .051 * dome * dome - .139 * x
}

// A linear blink travels along a chord of the eyeball. Account for the
// intermediate poses as well as both endpoints. Lift adjacent skin with
// the margin, leaving the eye pivot, iris UVs and lid weights untouched.
export function lidContact(anchor, position, blink, sockets, unit) {
  let moved = 0, maxLift = 0
  for (let k=0; k<anchor.length; k+=3) {
    const r = Math.abs(anchor[k]), y = anchor[k+1]
    if (r < .012 || r > .054 || y < 1.605 || y > 1.644 || anchor[k+2] < .103) continue
    const {center, radius, sizeOnly} = sockets[Number(position[k] > 0)]
    function needed(t) {
      const x = (position[k] + t*blink[k] - center.x) * Math.sign(center.x) / radius
      const v = (position[k+1] + t*blink[k+1] - center.y) / radius
      if (x*x + v*v >= .99) return 0
      const depth = center.z + radius * eyeFront(x,v,sizeOnly)
      const gap = (position[k+2] + t*blink[k+2] - depth) / unit
      // Feather over the last fraction of a millimetre to avoid a ridge.
      const deficit = .48 - gap
      return clamp(.5 * (deficit + Math.hypot(deficit,.17)),0,1.65)
    }
    const start = needed(0), end = needed(1)
    let arc = 0
    for (const t of [.25,.5,.75])
      arc = Math.max(arc, needed(t) - (1-t)*start - t*end)
    const a = Math.min(1.65, start + arc)
    const b = Math.min(1.65, end + arc)
    position[k+2] += unit * a
    blink[k+2] += unit * (b-a)
    if (Math.max(a,b) > .05) moved++
    maxLift = Math.max(maxLift,a,b)
  }
  return { moved, maxLift: Math.round(100*maxLift)/100 }
}

// Fit a common contact curve in closed space. The two borders have
// different sampling densities. Sample by temple distance, never by index.
export function softenClosure(body, indices, position, blink, unit, smile) {
  const change = new Map()
  const closed = position.map((v,k)=>v+blink[k])
  for (const pair of lashRoots(body,{indices})) {
    const rows = pair.map(row => row.map(i => ({
      i, x:Math.abs(closed[3*i])/unit, y:closed[3*i+1]/unit, z:closed[3*i+2]/unit
    })).sort((a,b)=>a.x-b.x))
    const lo = Math.max(...rows.map(row=>row[0].x))
    const hi = Math.min(...rows.map(row=>row.at(-1).x))
    const at = (row,x,k) => {
      const j = row.findIndex(p=>p.x>=x)
      if (j < 0) return row.at(-1)[k]
      if (!j) return row[0][k]
      const a = row[j-1], b = row[j]
      return a[k]+(b[k]-a[k])*(x-a.x)/(b.x-a.x)
    }
    for (const [side,row] of rows.entries()) for (const {i,x,y,z} of row) {
      const taper = smooth(lo+1,lo+4,x)*smooth(hi-.25,hi-2.8,x)
      if (!taper) continue
      let height=0, depth=0
      for (const d of [-1,0,1]) {
        const w = d===0 ? .5 : .25
        height += w*.5*(at(rows[0],x+d,'y')+at(rows[1],x+d,'y'))
        depth += w*Math.max(at(rows[0],x+d,'z'),at(rows[1],x+d,'z'))
      }
      const dy = clamp(height-y+(side===0 ? -.055 : .055),-.8,.8)
      const dz = clamp(depth-z+(side===0 ? .11 : 0),0,1.45)
      change.set(i,[unit*taper*dy,unit*taper*dz])
    }
  }
  // Propagate the displacement over successive skin rings without crossing
  // the open socket. Back off if a triangle flips anywhere along the arc.
  const neighbors = new Map()
  for (let k=0;k<indices.length;k+=3) for (let a=0;a<3;a++) {
    const i=indices[k+a]
    if (Math.abs(body.anchor[i*3])>.06 || body.anchor[3*i+1]<1.59 || body.anchor[3*i+1]>1.65) continue
    if (!neighbors.has(i)) neighbors.set(i,new Set())
    neighbors.get(i).add(indices[k+(a+1)%3]).add(indices[k+(a+2)%3])
  }
  for (const gain of [.78,.66,.52,.38,.26]) {
    const ring = new Map()
    for (const [i,adj] of neighbors) {
      if (change.has(i)) continue
      const near = [...adj].filter(j=>change.has(j))
      if (near.length) ring.set(i,[0,1].map(d=>gain*near.reduce((sum,j)=>sum+change.get(j)[d],0)/near.length))
    }
    for (const [i,d] of ring) change.set(i,d)
  }
  // Filter jumps at the margin before checking for foldovers.
  for (let pass=0;pass<3;pass++) {
    const next=new Map()
    for (const [i,d] of change) {
      const ring=[...neighbors.get(i)].filter(j=>change.has(j))
      if (!ring.length) continue
      next.set(i,d.map((v,k)=>.54*v+.46*ring.reduce((sum,j)=>sum+change.get(j)[k],0)/ring.length))
    }
    for (const [i,d] of next) change.set(i,d)
  }
  const triangles=[]
  for (let k=0;k<indices.length;k+=3)
    if (change.has(indices[k])||change.has(indices[k+1])||change.has(indices[k+2]))
      triangles.push(indices[k],indices[k+1],indices[k+2])
  const vertices = new Set(triangles), a=position.slice(), b=position.slice()

  // Reduce only unstable neighborhoods. A single nearly degenerate tear
  // duct triangle must not discard the adjustment in the other eye.
  const amount = new Map([...change.keys()].map(i=>[i,1]))
  for (let pass=0;pass<=8;pass++) {
    const weak = new Set()
    for (const grin of [0,.5,1]) for (let step=1;step<=100;step++) {
      const t=step/100
      for (const i of vertices) {
        for (let j=3*i;j<3*i+3;j++) b[j]=a[j]=position[j]+t*blink[j]+grin*smile[j]
        const d=change.get(i)
        if (d) {
          const w=t*amount.get(i)
          b[3*i+1]+=w*d[0]
          b[3*i+2]+=w*d[1]
        }
      }
      if (folded(triangles,a,b,body.vertexCount)) {
        for (let k=0;k<triangles.length;k+=3) {
          const tri=triangles.slice(k,k+3)
          if (folded(tri,a,b,body.vertexCount)) for (const i of tri) weak.add(i)
        }
      }
    }
    if (!weak.size) {
      let total=0, used=0
      for (const [i,d] of change) {
        const w=amount.get(i)
        blink[3*i+1]+=w*d[0]
        blink[3*i+2]+=w*d[1]
        total+=Math.hypot(...d)
        used+=w*Math.hypot(...d)
      }
      return {gain:total ? Math.round(100*used/total)/100 : 0, steps:101, smileLevels:3}
    }
    for (const i of amount.keys()) {
      if (weak.has(i)) amount.set(i,pass>=5 ? 0 : amount.get(i)*.4)
      else if ([...neighbors.get(i)].some(j=>weak.has(j))) amount.set(i,amount.get(i)*.72)
    }
  }
  return {gain:0, steps:101, smileLevels:3}
}

// The border of each socket is shared by the rolled margin and lash roots.
export function lidEdges(body, outer) {
  const edges = new Map()
  const near = (i) => {
    const x = Math.abs(body.anchor[i * 3]),
      y = body.anchor[i * 3 + 1],
      z = body.anchor[i * 3 + 2]
    return x > 0.016 && x < 0.048 && y > 1.613 && y < 1.633 && z > 0.109
  }
  for (let k = 0; k < outer.indices.length; k += 3) {
    for (let j = 0; j < 3; j++) {
      const a = outer.indices[k + j],
        b = outer.indices[k + ((j + 1) % 3)]
      if (!near(a) || !near(b)) continue
      const id = Math.min(a, b) * body.vertexCount + Math.max(a, b)
      if (edges.has(id)) edges.delete(id)
      else edges.set(id, [a, b])
    }
  }
  const next = new Map(edges.values())
  if (next.size !== 118 || ![...next.values()].every((k) => next.has(k)))
    throw Error('Unexpected lid topology')
  return next
}

export function lashRoots(body, outer) {
  const border = [...lidEdges(body, outer).keys()]
  const x = (i) => body.anchor[3 * i] * 1000
  const upper = (i) => body.anchor[3 * i + 1] * 1000 > 1621.25 + 0.03 * (Math.abs(x(i)) - 19)
  return [-1, 1].map((sign) =>
    [true, false].map((top) =>
      border.filter((i) => x(i) * sign > 0 && upper(i) === top).sort((a, b) => sign * (x(a) - x(b))),
    ),
  )
}

// Reuse the actual border vertices so the lid margins share all skin weights
// and expression deltas, even when the head has nonstandard proportions.
export function margins(body, outer, unit, spec) {
  const next = lidEdges(body, outer)
  const position = [],
    normal = [],
    joints = [],
    weights = [],
    uv = [],
    indices = [],
    roots = []
  const start = new Map()
  // Inset, depth, normal tilt and the cross-section coordinate for shading.
  const cross = [
    [-0.085, -0.028, -0.14, 0.03],
    [0.15, 0.085, 0.12, 0.17],
    [0.36, 0.018, 0.38, 0.32],
    [0.57, -0.34, 0.71, 0.51],
    [0.71, -1.28, 0.92, 0.74],
    [0.72, -4.7, 0.99, 0.97],
  ]
  for (const i of next.keys()) {
    const x = body.anchor[i * 3] * 1000
    const r = Math.abs(x),
      y = body.anchor[3 * i + 1] * 1000
    const upper = y > 1621.25 + 0.03 * (r - 19)
    const inner = smooth(23.5, 18.4, r),
      outerTip = smooth(41, 46, r)
    const sx = Math.sign(x) * (inner * 0.95 - outerTip * 0.56)
    const sy = (upper ? -1 : 1) * (1 - inner * 0.68 - outerTip * 0.54)
    const duct = bell((r - 19.8) / 1.83)
    const wet = upper ? 0.83 : 0.92
    start.set(i, roots.length)
    for (const [step, depth, tilt, t] of cross) {
      roots.push(i)
      const roll = bell((t - 0.37) / 0.25)
      const u = step * (wet + inner * 2.2 + outerTip * 0.56) + duct * roll * 0.42
      position.push(
        outer.position[3 * i] + unit * sx * u,
        outer.position[3 * i + 1] + unit * sy * u,
        outer.position[3 * i + 2] + unit * (depth + duct * 0.68 * roll),
      )
      // A soft caruncle rises between both margins at the inner corner.
      const nx = sx * tilt - 0.42 * duct * roll * Math.sign(x)
      const ny = sy * tilt + 0.43 * duct * roll * (upper ? 1 : -1)
      const nz = Math.sqrt(1 - tilt ** 2)
      const mag = Math.hypot(nx, ny, nz)
      normal.push(nx / mag, ny / mag, nz / mag)
      uv.push(0.045 + 0.905 * inner, (upper ? 0 : 0.5) + t * 0.5)
      for (let k = i * 4; k < i * 4 + 4; k++) {
        joints.push(outer.joints[k])
        weights.push(outer.weights[k])
      }
    }
  }
  for (const [i, j] of next)
    for (let k = 1; k < cross.length; k++) {
      const a = start.get(i) + k,
        b = start.get(j) + k
      indices.push(a - 1, a, b - 1, a, b, b - 1)
    }
  const pixels = new Uint8ClampedArray(128 * 128 * 3)
  const skin = rgb(spec.skin)
  for (let j = 0; j < 128; j++)
    for (let i = 0; i < 128; i++) {
      const t = (j % 64) / 63,
        upper = j < 64
      const inner = smooth(0.23, 0.86, i / 127)
      const flush = mix(skin, [153, 63, 66], 0.42 + 0.3 * inner)
      const shadow = mix(scale(flush, 0.55), [54, 28, 26], 0.74)
      const color = upper ? mix(shadow, flush, inner * 0.89) : flush
      const shade = 0.85 + 0.19 * bell((t - 0.27) / 0.09) - 0.32 * smooth(0.4, 0.91, t)
      pixels.set(scale(color, shade), 3 * (j * 128 + i))
    }
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    joints: new Uint16Array(joints),
    weights: new Float32Array(weights),
    uv: new Float32Array(uv),
    indices: new Uint16Array(indices),
    texture: png(pixels, 128),
    follow(delta, closing = false) {
      const change = new Float32Array(3 * roots.length)
      for (let i = 0; i < change.length; i++) change[i] = delta[3 * roots[Math.floor(i / 3)] + (i % 3)]
      // Roll the wet edge inside on closure. Keep its root and the deep
      // skirt attached, so the seam never depends on a transparent shader.
      if (closing) for (let i = 0; i < roots.length; i++) {
        const j = i % cross.length
        if (j === 0 || j === cross.length-1) continue
        change[3*i+2] -= unit * [0,.23,.39,.48,.3,0][j]
      }
      return change
    },
  }
}

// Pigment only. Highlights come from the light reflected on the curved cornea.
export function irisMap(hex) {
  const iris = rgb(hex),
    size = 512
  const tex = new Uint8ClampedArray(size * size * 3)
  const luma = iris[0] * 0.28 + iris[1] * 0.55 + iris[2] * 0.17
  // Balance warm light from the reference. Keep the dark limbal boundary
  // irregular and soften the transition between sclera and tear film.
  const dye = mix(iris, [luma, luma, luma], 0.41)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = (i + 0.5) / size - 0.5,
        y = (j + 0.5) / size - 0.5
      const r = Math.hypot(x, y),
        theta = Math.atan2(y, x)
      const ripple = Math.sin(theta * 19 + 13 * r) * 0.004 + Math.sin(theta * 45 - 11 * r) * 0.0032
      const wave = theta + 0.013 * Math.sin(theta * 8 + 46 * r)
      const fine =
        0.105 * Math.sin(147 * wave + 18 * r) +
        0.13 * Math.sin(81 * wave - 52 * r) +
        0.086 * Math.cos(213 * theta + 8 * r)
      const ring = bell((r - 0.102 - ripple) / 0.021)
      const fibers =
        0.125 * Math.sin(53 * wave + 1.7 * Math.cos(7 * theta + 109 * r)) +
        0.09 * Math.sin(35 * theta - 29 * r)
      const f = 1 + 0.19 * ring + 0.085 * Math.sin(331 * r + Math.sin(theta * 26)) + fine + fibers
      const pigment = scale(
        dye,
        f * (0.62 + 0.245 * smooth(79,32,luma) + 0.14 * smooth(-0.03, 0.15, y)) * (1 - 0.59 * smooth(0.135, 0.173, r + ripple)),
      )
      const center = mix([7, 5, 6], pigment, smooth(0.07, 0.084, r + ripple * 0.43))
      const veins = bell((y - 0.068 * Math.sin(theta * 5 + r * 27) - 0.017 * Math.sin(143 * r)) / 0.003)
      const edge = smooth(0.155, 0.206, r + ripple * 0.4)
      const white = mix(
        [181, 172, 163],
        [142, 68, 64],
        0.61 * smooth(0.21, 0.396, r) + 0.22 * veins * smooth(0.21, 0.35, r),
      )
      const falloff = 1 - 0.28 * smooth(0.21, 0.43, r) - 0.47 * smooth(0.05, -0.107, y)
      tex.set(scale(mix(center, white, edge), falloff), 3 * (j * size + i))
    }
  return png(tex, size)
}
