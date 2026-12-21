// Blender runs in a separate process. Keep it optional for the base GLB workflow.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lashRoots } from './photo/eyes.mjs'
import { png, hairline } from './surface.mjs'

function invoke(task, folder, extra = []) {
  const mac = '/Applications/Blender.app/Contents/MacOS/Blender'
  const exe =
    process.env.GLITCHLESS_BLENDER || (process.platform === 'darwin' && existsSync(mac) ? mac : 'blender')
  const script = fileURLToPath(new URL('../blender/' + task + '.py', import.meta.url))
  const result = spawnSync(
    exe,
    [
      '--background',
      '--factory-startup',
      '--disable-autoexec',
      '--python-exit-code',
      '1',
      '--python',
      script,
      '--',
      ...extra,
      folder,
    ],
    { encoding: 'utf8', timeout: 900000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (result.error?.code === 'ENOENT')
    throw Error('Blender was not found. Set GLITCHLESS_BLENDER to the executable path or omit --blender.')
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || (result.stdout + result.stderr).trim().slice(-1400)
    throw Error('Blender ' + task + ' failed. ' + detail)
  }
}

function readArray(folder, name, Type, count) {
  const data = readFileSync(join(folder, name))
  if (data.length !== count * Type.BYTES_PER_ELEMENT) throw Error('Incomplete Blender attribute ' + name)
  return new Type(data.buffer, data.byteOffset, count)
}

// Use the canonical coordinates to place roots on every body shape. Blender
// returns a new primitive. Reuse the original GLB writer to keep bind matrices,
// morph channels, clip names and material slots identical across engines.
export function detail(body, outer, spec, blink) {
  const folder = mkdtempSync(join(tmpdir(), 'glitchless-groom-'))
  try {
    const edges = new Float32Array(body.vertexCount)
    for (let i = 0; i < edges.length; i++) {
      const x = body.anchor[i * 3] * 100,
        y = body.anchor[i * 3 + 1] * 100,
        z = body.anchor[i * 3 + 2] * 100
      edges[i] = hairline(x, y, z, spec.hairlineOffset, spec.cap)
    }
    const { position, normal, indices, weights, joints } = outer
    for (const [name, values] of Object.entries({
      position,
      normal,
      indices,
      joints,
      weights,
      blink,
      edges,
      anchor: body.anchor,
    }))
      writeFileSync(join(folder, name), values)
    const groom = spec.look === 'photo' ? { ...spec, lashRoots: lashRoots(body, outer) } : spec
    writeFileSync(join(folder, 'spec.json'), JSON.stringify(groom))
    invoke('groom', folder)
    const report = JSON.parse(readFileSync(join(folder, 'groom.json'), 'utf8'))
    const { vertices, triangles } = report
    const floats = (name, width) => readArray(folder, 'strand-' + name, Float32Array, vertices * width)
    const hair = {
      position: floats('position', 3),
      normal: floats('normal', 3),
      uv: floats('uv', 2),
      weights: floats('weights', 4),
      joints: readArray(folder, 'strand-joints', Uint16Array, vertices * 4),
      indices: readArray(folder, 'strand-indices', Uint32Array, triangles * 3),
      roots: readArray(folder, 'strand-roots', Uint32Array, vertices / 5),
      blink: floats('blink', 3),
      texture: png(readArray(folder, 'palette', Uint8Array, 64 * 64 * 3), 64),
    }
    const ao = readArray(folder, 'occlusion', Float32Array, body.vertexCount)
    return { hair, ao, report }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

export function sampleMotion(value) {
  const [filename, action = ''] = value.split('#')
  const file = resolve(filename)
  if (!['.bvh', '.fbx', '.glb'].includes(extname(file).toLowerCase()) || !existsSync(file))
    throw Error('Choose a local .bvh, .fbx or .glb file for the motion.')
  const folder = mkdtempSync(join(tmpdir(), 'glitchless-motion-'))
  try {
    invoke('motion', folder, [file, action])
    return JSON.parse(readFileSync(join(folder, 'motion.json'), 'utf8'))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

export function studio(folder, groom) {
  invoke('studio', folder, [JSON.stringify(groom)])
  const report = JSON.parse(readFileSync(join(folder, 'blender.json'), 'utf8'))
  for (const file of ['character.blend', 'portrait.png'])
    if (!existsSync(join(folder, file))) throw Error('Blender did not write ' + file)
  return {
    blend: 'character.blend',
    portrait: 'portrait.png',
    ...(existsSync(join(folder, 'smile.png')) && { smile: 'smile.png' }),
    ...report,
  }
}
