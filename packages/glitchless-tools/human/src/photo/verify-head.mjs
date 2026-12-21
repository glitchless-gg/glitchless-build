import { existsSync, readFileSync, statSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chunks } from '../../runtime/sparse.js'
import { loadBody } from '../../runtime/body/index.js'
import { png } from '../surface.mjs'
import { headFrame, registeredScan, inspectHead } from './head-check.mjs'

// Restrict re-checks to this kit's original, uncompressed Momentum bind mesh.
// Positions must retain their vertex order. Hair, eyes and clothes are separate.
export function bindPositions(path, body) {
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > 256 * 1024 * 1024)
    throw Error('Use a local Glitchless Human GLB up to 256 MiB.')
  const { json, bin } = chunks(readFileSync(path))
  const part = json.meshes?.[0]?.primitives?.[0]
  const vec = (key, type, width) => {
    const a = json.accessors?.[part?.attributes?.[key]],
      buf = json.bufferViews?.[a?.bufferView]
    const n = width * body.vertexCount
    const offset = (buf?.byteOffset ?? 0) + (a?.byteOffset ?? 0)
    if (
      !buf ||
      buf.buffer !== 0 ||
      buf.byteStride ||
      a.sparse ||
      a.componentType !== 5126 ||
      a.type !== type ||
      a.count !== body.vertexCount ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset % 4 ||
      offset + n * 4 > bin.length ||
      !Number.isSafeInteger(buf.byteLength) ||
      !Number.isSafeInteger(buf.byteOffset ?? 0) ||
      (buf.byteOffset ?? 0) < 0 ||
      (a.byteOffset ?? 0) < 0 ||
      buf.byteLength < (a.byteOffset ?? 0) + n * 4
    )
      throw Error('Expected original Momentum bind attributes.')
    return new Float32Array(bin.buffer, bin.byteOffset + offset, n)
  }
  const pos = vec('POSITION', 'VEC3', 3),
    uv = vec('TEXCOORD_0', 'VEC2', 2)
  if (!uv.every((n, i) => n === body.uv[i]) || !pos.every((v) => Number.isFinite(v) && Math.abs(v) < 5))
    throw Error('Check Momentum vertex order, units and UVs.')
  return pos
}

export async function verifyHead(args) {
  const { values } = parseArgs({
    args,
    options: Object.fromEntries(
      ['source', 'baseline', 'head-scan', 'out'].map((k) => [k, { type: 'string' }]),
    ),
  })
  if (!values.source || !values.baseline || !values.out)
    throw Error('Use verify-head --source EDIT.glb --baseline BEFORE.glb --out NEW_DIRECTORY')
  const directory = resolve(values.out)
  if (existsSync(directory)) throw Error('Destination already exists. Choose a new --out directory.')
  const body = await loadBody({ bytes: readFileSync(new URL('../../runtime/momentum.fmr', import.meta.url)) })
  const base = bindPositions(values.baseline, body),
    candidate = bindPositions(values.source, body)
  const reference = values['head-scan'] === undefined ? undefined : registeredScan(values['head-scan'])
  const frame = headFrame(body, base)
  let pixels, width, height
  const tile = (rgba, i, size) => {
    width = size * 7
    height = size * 6
    pixels ??= Buffer.alloc(width * height * 3)
    const start = (Math.floor(i / 7) * size * width + (i % 7) * size) * 3
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const d = start + (y * width + x) * 3,
          s = (y * size + x) * 4
        if (rgba[s + 3]) {
          pixels[d] = rgba[s]
          pixels[d + 1] = rgba[s + 1]
          pixels[d + 2] = rgba[s + 2]
        } else {
          pixels[d] = 18
          pixels[d + 1] = 27
          pixels[d + 2] = 38
        }
      }
  }
  const report = inspectHead(frame, base, candidate, reference, tile)
  if (!reference) report.reference = 'baseline GLB'
  report.legend =
    'Left to right, row by row in angles order. Green is unchanged. Red is nearer the camera, blue is farther. Saturates at 8 normalized mm. Inspect clipped views separately.'
  mkdirSync(directory, { mode: 0o700 })
  try {
    writeFileSync(join(directory, 'orbit.png'), png(pixels, width, height), { flag: 'wx' })
    writeFileSync(join(directory, 'head.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  } catch (e) {
    rmSync(directory, { recursive: true, force: true })
    throw e
  }
  const { measured, depthMm, edgeMm } = report.orbit.after
  return {
    directory,
    report: 'head.json',
    map: 'orbit.png',
    reference: report.reference,
    measured,
    depthMm,
    edgeMm,
    units: report.units,
    meaning: report.meaning,
    volumeValid: report.volume.after.valid,
    regressions: report.orbit.regressions,
  }
}
