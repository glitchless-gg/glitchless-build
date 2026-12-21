// Maintainer tool. Run with a folder of the five MotionBuilder BVHs named
// below. Only the short, normalized upper-body paths go into the runtime.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { Vector3 as V } from '../runtime/three.js'
import { sampleMotion } from '../src/blender.mjs'

const dir = process.argv[2]
if (!dir) throw Error('Pass a directory containing the source takes.')
const y = new V(0, 1, 0)
const diff = (a, b) => new V(...a).sub(new V(...b))
const result = {}
// Center frame in the 60 Hz sample, start, end, facing correction (degrees).
for (const [key, id, center, start, end, offset] of [
  ['ArcDrive', '124_01', 221, 195, 241, 27],
  ['ArcCross', '124_07', 168, 145, 189, 4],
  ['ArcReturn', '79_92', 196, 176, 218, -18],
  ['ArcRise', '124_13', 308, 284, 329, 18],
  ['ArcSweep', '124_09', 705, 680, 729, 3],
]) {
  const file = join(dir, id + '.bvh')
  const { frames } = sampleMotion(file)
  const pivot = diff(frames[center].lhip, frames[center].rhip)
  const yaw = Math.atan2(pivot.z, pivot.x) + (offset * Math.PI) / 180
  const rows = frames.slice(start, end + 1).map((f) => {
    const axis = (a, b) => diff(f[a], f[b]).normalize().applyAxisAngle(y, yaw)
    const chest = diff(f.lshoulder, f.lhip).add(diff(f.rshoulder, f.rhip)).normalize().applyAxisAngle(y, yaw)
    return [
      axis('lshoulder', 'rshoulder'),
      chest,
      axis('relbow', 'rshoulder'),
      axis('rhand', 'relbow'),
      axis('lelbow', 'lshoulder'),
      axis('lhand', 'lelbow'),
    ].flatMap((p) => p.toArray().map((n) => Math.round(n * 1e4)))
  })
  result[key] = {
    id,
    start,
    end,
    center,
    sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
    rows,
  }
}
writeFileSync(new URL('../src/sports.json', import.meta.url), JSON.stringify(result) + '\n')
