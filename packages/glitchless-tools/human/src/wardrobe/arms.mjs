// The nearest skin to an underarm point can be the ribs or the arm. Taking
// either one tears the sleeve apart when the arm is raised. Let sleeves follow
// arm bones and the coat follow the torso, and blend them near the armhole.
import { smooth } from './upstream/sand-finish.js'

const armBone = /^[lr]_(uparm|lowarm|wrist|pinky|ring|middle|index|thumb)/
const blendStart = 0.015,
  blendEnd = 0.09,
  reach = 0.045

export function keep(weights, test) {
  let sum = 0
  for (const [id, w] of weights) if (test(id)) sum += w
  if (sum < 1e-5) return null
  return new Map([...weights].filter(([id]) => test(id)).map(([id, w]) => [id, w / sum]))
}
export function blend(a, b, t) {
  const total = [...a.values()].reduce((x, y) => x + y, 0) || 1
  const out = new Map([...a].map(([id, w]) => [id, (w / total) * (1 - t)]))
  for (const [id, w] of b) out.set(id, (out.get(id) ?? 0) + w * t)
  // A bone with no influence left must not stay listed on the vertex.
  return new Map([...out].filter(([, w]) => w > 1e-6))
}
function lookup(points, size) {
  const cells = new Map()
  const at = (v) => Math.floor(v / size)
  for (const point of points) {
    const key = at(point[0]) + ',' + at(point[1]) + ',' + at(point[2])
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(point)
  }
  return (x, y, z) => {
    let best = null,
      distance = size
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++)
          for (const p of cells.get(at(x) + i + ',' + (at(y) + j) + ',' + (at(z) + k)) ?? []) {
            const d = Math.hypot(x - p[0], y - p[1], z - p[2])
            if (d < distance) [best, distance] = [p, d]
          }
    return best && { point: best, distance }
  }
}
// `field` builds a weight sampler from a list of body triangles.
export function sleeveWeights(frame, { positions: P, regions }, whole, field) {
  const arms = frame.names.map((name) => armBone.test(name))
  const share = (vertex) => {
    let sum = 0
    for (let h = 0; h < 4; h++) if (arms[frame.joint[4 * vertex + h]]) sum += frame.weight[4 * vertex + h]
    return sum
  }
  const split = [[], []]
  for (let i = 0; i < frame.triangles.length; i += 3) {
    const tri = [...frame.triangles.subarray(i, i + 3)]
    split[tri.reduce((sum, v) => sum + share(v), 0) > 1.5 ? 1 : 0].push(...tri)
  }
  const [torso, sleeve] = split.map((list) => field(new Uint32Array(list)))
  const panels = [],
    coat = new Set(),
    seam = []
  const spot = (p) => p.map((v) => Math.round(v * 1e5)).join()
  for (const region of ['Linen', 'Sleeves'])
    for (let i = 0; i < regions.length; i++) {
      if (regions[i] !== region) continue
      const p = [P[3 * i], P[3 * i + 1], P[3 * i + 2]]
      panels.push([...p, region === 'Sleeves'])
      if (region === 'Linen') coat.add(spot(p))
      else if (coat.has(spot(p))) seam.push(p)
    }
  if (!seam.length) return whole
  const nearPanel = lookup(panels, reach),
    nearSeam = lookup(seam, blendEnd)
  return (x, y, z) => {
    const all = whole(x, y, z)
    const panel = nearPanel(x, y, z)
    if (!panel) return all
    const onArm = panel.point[3]
    const own = keep((onArm ? sleeve : torso)(x, y, z), (id) => arms[id] === onArm)
    if (!own) return all
    const gap = nearSeam(x, y, z)?.distance ?? blendEnd
    return blend(all, own, smooth((gap - blendStart) / (blendEnd - blendStart)))
  }
}
