import { readFileSync, statSync } from 'node:fs'
import { Triangle, Vector3 } from '../../runtime/three.js'
import { columns, overlap } from './upstream/head-volume.js'
import { headOrbit } from './upstream/head-orbit.js'

// Coordinates in the fixed eye frame, front = +Z. Keep the original registration
// through all passes. Move the origin to fit the editor's fixed mm grid.
const offset = [0, -9, 25]
export const units = 'mm at 64 mm eye spacing'
export function headFrame(body, base, indices = body.indices) {
  const l = body.landmarks
  const eyes = [l.right.eyeUpper, l.left.eyeUpper, l.right.eyeLower, l.left.eyeLower]
  const origin = offset.map((_, k) => eyes.reduce((n, id) => n + base[id * 3 + k] / 4, 0))
  const scale = (base[l.left.eyeUpper * 3] - base[l.right.eyeUpper * 3]) / 64
  if (!(scale > 0.00045 && scale < 0.002)) throw Error('Invalid head coordinate frame.')
  const ids = [],
    map = new Int32Array(body.vertexCount).fill(-1),
    t = []
  for (let i = 0; i < body.vertexCount; i++) {
    const y = body.anchor[i * 3 + 1],
      x = Math.abs(body.anchor[i * 3])
    if (y < 1.477 || (y < 1.537 && (x > 0.081 || body.regions.head[i] < 0.044))) continue
    map[i] = ids.length
    ids.push(i)
  }
  for (let k = 0; k < indices.length; k += 3) {
    const a = map[indices[k]],
      b = map[indices[k + 1]],
      c = map[indices[k + 2]]
    if (a >= 0 && b >= 0 && c >= 0) t.push(a, b, c)
  }
  if (!t.length) throw Error('Missing head triangles')
  const triangles = Uint32Array.from(t)
  const points = (p) => {
    const result = new Float32Array(ids.length * 3)
    for (let j = 0; j < ids.length; j++)
      for (let d = 0; d < 3; d++) result[3 * j + d] = (p[3 * ids[j] + d] - origin[d]) / scale + offset[d]
    if (!result.every(Number.isFinite)) throw Error('Invalid head coordinates')
    return result
  }
  return { scale, origin, ids, triangles, points }
}

// A small, lazily built triangle index keeps the CLI offline. Use nearest surface
// points, not the nearest vertex, even when the reference has different topology.
// Use exactly the same neck plane on a scan and both states. Intersect crossing
// edges instead of flattening the discarded collar into the silhouette.
export function headSurface(points, indices) {
  const p = [],
    t = [],
    ids = new Map()
  const index = (i) => {
    if (!ids.has(i)) {
      ids.set(i, p.length / 3)
      p.push(points[i], points[i + 1], points[i + 2])
    }
    return ids.get(i)
  }
  for (let k = 0; k < indices.length; k += 3) {
    const ring = []
    for (let j = 0; j < 3; j++) {
      const a = 3 * indices[k + j],
        b = 3 * indices[k + ((j + 1) % 3)]
      const y = points[a + 1] + 122,
        h = points[b + 1] + 122
      if (y >= 0) ring.push(index(a))
      if (y * h < 0) {
        const w = y / (y - h)
        ring.push(p.length / 3)
        p.push(
          points[a] + w * (points[b] - points[a]),
          -122,
          points[a + 2] + w * (points[b + 2] - points[a + 2]),
        )
      }
    }
    if (ring.length >= 3) t.push(ring[0], ring[1], ring[2])
    if (ring.length === 4) t.push(ring[2], ring[3], ring[0])
  }
  if (!t.length) throw Error('No usable triangles above the neck.')
  return surface(Float32Array.from(p), Uint32Array.from(t))
}
export function surface(p, t) {
  let root, grid
  const tri = new Triangle(),
    closest = new Vector3(),
    best = new Vector3()
  const centroids = new Float32Array(t.length)
  function build(list) {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity]
    for (const i of list)
      for (let k = 0; k < 3; k++)
        for (let d = 0; d < 3; d++) {
          const x = p[3 * t[i + k] + d]
          lo[d] = Math.min(x, lo[d])
          hi[d] = Math.max(x, hi[d])
        }
    if (list.length <= 10) return { lo, hi, list }
    const spans = lo.map((v, i) => hi[i] - v),
      axis = spans.indexOf(Math.max(...spans))
    list.sort((a, b) => centroids[a + axis] - centroids[b + axis])
    const n = list.length >> 1
    return { lo, hi, left: build(list.slice(0, n)), right: build(list.slice(n)) }
  }
  function index() {
    const list = []
    for (let i = 0; i < t.length; i += 3) {
      list.push(i)
      for (let d = 0; d < 3; d++)
        centroids[i + d] = p[3 * t[i] + d] + p[3 * t[i + 1] + d] + p[3 * t[i + 2] + d]
    }
    return build(list)
  }
  const gap = (x, lo, hi) => Math.max(0, lo - x, x - hi) ** 2
  function closestPointToPoint(v, hit = {}) {
    root ??= index()
    let least = Infinity,
      face = -1
    const cost = ({ lo, hi }) => gap(v.x, lo[0], hi[0]) + gap(v.y, lo[1], hi[1]) + gap(v.z, lo[2], hi[2])
    function visit(node) {
      if (node.list) {
        for (const i of node.list) {
          tri.a.fromArray(p, 3 * t[i])
          tri.b.fromArray(p, 3 * t[i + 1])
          tri.c.fromArray(p, 3 * t[i + 2])
          tri.closestPointToPoint(v, closest)
          const d = closest.distanceToSquared(v)
          if (d < least) {
            least = d
            best.copy(closest)
            face = i
          }
        }
        return
      }
      const a = cost(node.left),
        b = cost(node.right)
      if (a < b) {
        if (a < least) visit(node.left)
        if (b < least) visit(node.right)
      } else {
        if (b < least) visit(node.right)
        if (a < least) visit(node.left)
      }
    }
    visit(root)
    if (face < 0) throw Error('No usable head surface.')
    hit.distance = Math.sqrt(least)
    hit.face = face
    if (hit.point) hit.point.copy(best)
    return hit
  }
  return {
    geometry: { attributes: { position: { array: p } }, index: { array: t } },
    closestPointToPoint,
    grid: () => (grid ??= columns(p, t)),
  }
}

export function registeredScan(path) {
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > 32 * 1024 * 1024)
    throw Error('Use a registered head JSON file up to 32 MiB.')
  const { frame, positions: p, indices: t } = JSON.parse(readFileSync(path, 'utf8')) ?? {}
  if (
    frame !== 'eye64-v1' ||
    !Array.isArray(p) ||
    !Array.isArray(t) ||
    p.length < 12 ||
    p.length % 3 ||
    p.length > 900000 ||
    !p.every((v) => Number.isFinite(v) && Math.abs(v) <= 350) ||
    t.length < 12 ||
    t.length % 3 ||
    t.length > 1800000 ||
    !t.every((i) => Number.isInteger(i) && i >= 0 && i < p.length / 3)
  )
    throw Error('Expected a registered eye64-v1 head mesh with flat positions and triangle indices.')
  return headSurface(
    Float32Array.from(p, (v, i) => v + offset[i % 3]),
    Uint32Array.from(t),
  )
}
// Use the exact same triangles in both states. A change in lip pigment
// cannot move the samples. Include both upper and lower bands.
export function lipChecks(frame, base, scan) {
  const t = frame.triangles,
    p = frame.points(base)
  const center = new Vector3(),
    v = new Vector3(),
    hit = {}
  const band = { upper: [], lower: [] }
  const seam = (base[9768 * 3 + 1] + base[9669 * 3 + 1]) / 2
  const level = (seam - frame.origin[1]) / frame.scale + offset[1]
  function at(points, i) {
    center.set(0, 0, 0)
    for (let j = 0; j < 3; j++) center.add(v.fromArray(points, 3 * t[i + j]))
    return center.multiplyScalar(1 / 3)
  }
  for (let i = 0; i < t.length; i += 3) {
    const { x, y, z } = at(p, i)
    if (z > 25 && (x / 27) ** 2 + ((y - level) / 13) ** 2 <= 1) band[y > level ? 'upper' : 'lower'].push(i)
  }
  return (q) => {
    const points = frame.points(q)
    const stats = {}
    for (const [k, rows] of Object.entries(band)) {
      if (!rows.length) continue
      const distances = rows.map((i) => scan.closestPointToPoint(at(points, i), hit).distance)
      stats[k] = {
        triangles: rows.length,
        rms: Math.sqrt(distances.reduce((n, d) => n + d * d, 0) / rows.length),
      }
    }
    return stats
  }
}
export function inspectHead(frame, base, positions, scan, tile) {
  const original = headSurface(frame.points(base), frame.triangles)
  const candidate = headSurface(frame.points(positions), frame.triangles)
  const reference = scan ?? original
  const lips = scan && lipChecks(frame, base, scan)
  const orbit = headOrbit(reference, candidate, scan ? original : null, tile)
  const volume = {
    before: scan ? overlap(reference.grid(), original.grid()) : null,
    after: overlap(reference.grid(), candidate.grid()),
  }
  return {
    reference: scan ? 'registered scan' : 'pre-refinement mesh',
    units,
    meaning: scan
      ? 'Shape difference from the supplied scan in one registration.'
      : 'Geometric change only. No scan was supplied. Unseen angles cannot measure likeness.',
    orbit,
    volume,
    ...(lips && { lipBands: { before: lips(base), after: lips(positions) } }),
  }
}
