// Convert an extracted Humanoit Runtime data bake, without an editor or a Three.js dependency.
import { existsSync, mkdirSync, copyFileSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'

function check(ok, field) {
  if (!ok) throw Error('Invalid Humanoit hair bake. Check ' + field + '.')
}

function finishSettings(style) {
  function fraction(key, fallback) {
    const n = style.groom?.[key] ?? fallback
    check(Number.isFinite(n) && n >= 0 && n <= 100, key)
    return n / 100
  }
  return {
    material: '/Game/PortraitGrooms/M_Strands', rebuild: false,
    roots: style.groom?.rootColor || style.color, color: style.color,
    rootLength: fraction('rootLength', 25), gloss: fraction('gloss', 35),
    tips: fraction('tips', 25), rootDark: fraction('roots', 40), fileTint: 0,
  }
}

export function packGroom(folder, finishOut) {
  const root = realpathSync(folder)
  function read(file, size, max = size) {
    const path = realpathSync(join(root, file))
    check(path.startsWith(root + sep), file)
    const stat = statSync(path)
    check(stat.isFile(), file)
    const length = stat.size
    check(length >= size && length <= max, file)
    return readFileSync(path)
  }
  const meta = JSON.parse(read('locks/manifest.json', 2, 32 << 20))
  const style = JSON.parse(read('style.json', 2, 8 << 20))
  const finish = finishSettings(style)
  if (finishOut) Object.assign(finishOut, finish)
  const { fibers: count, stations, locks } = meta.counts || {}
  const { units, up, front, origin } = meta.space || {}
  check(meta.schema === 'forma.hair.locks' && meta.version === 1 && meta.byteOrder === 'little', 'locks format')
  check(units === 'm' && up === '+Y' && front === '+Z' && origin === 'portrait-local', 'coordinate space')
  check([count, stations, locks].every(n => Number.isInteger(n) && n > 0 && n <= 65535) &&
    stations >= 2 && stations <= 256 && count * stations <= 2000000 && style.samples === stations, 'counts')
  check(locks * stations <= 2000000, 'lock count')
  const points = count * stations
  const xyz = read('fibers.f32', points * 12)
  const ids = read('locks/fiberLocks.u16', count * 2)
  const shade = read('locks/shade.f32', count * 4)
  const vis = read('locks/visibility.u8', locks * stations * 4)
  const sheen = read('locks/sheen.u8', locks * stations * 4)
  const detail = read('locks/detailOrder.u16', 0, count * 2)
  const order = new Set()
  check(detail.length % 2 === 0, 'detail order')
  for (let i = 0; i < detail.length; i += 2) order.add(detail.readUInt16LE(i))
  check(order.size === detail.length / 2, 'duplicate detail index')
  for (let i = 0; i < count; i++) order.add(i)
  check(order.size === count, 'detail index')

  // Positions sorted by Humanoit's strand priority. Each prefix is a cheaper level of detail.
  const frames = existsSync(join(root, 'locks/frames'))
  const base = 44 + points * 8
  const out = Buffer.alloc(base + (frames ? 4 + 2 * count + 17 * locks * stations : 0))
  out.write(frames ? 'GHR2' : 'GHR1')
  // One shared record per lock station. Individual hairs reference the same transported
  // tangent, cross section, visibility and optical spread even when priority order changes.
  if (frames) {
    out.writeUInt16LE(locks, base)
    out[base+2] = Math.round(100 * finish.tips)
    out[base+3] = Math.round(100 * finish.rootDark)
    const axes = ['normals', 'binormals', 'tangents'].map(k =>
      read('locks/frames/' + k + '.f32', 12 * locks * stations))
    let id = 0
    for (const i of order) out.writeUInt16LE(ids.readUInt16LE(i*2), base + 4 + 2*id++)
    for (let j = 0; j < locks * stations; j++) {
      const start = base + 4 + count*2 + j*17
      for (let a = 0; a < 3; a++) for (let d = 0; d < 3; d++) {
        const v = axes[a].readFloatLE(12*j + d*4)
        check(Number.isFinite(v) && Math.abs(v) < 1.01, 'lock axes')
        out.writeInt8(Math.round(Math.min(1, Math.max(-1, v))*127), start + a*3 + d)
      }
      vis.copy(out, start + 9, j*4, j*4+4)
      sheen.copy(out, start + 13, j*4, j*4+4)
    }
  }
  out.writeUInt32LE(count, 4)
  out.writeUInt16LE(stations, 8)
  out.writeUInt16LE(detail.length / 2, 10)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let k = 0; k < points * 3; k++) {
    const p = xyz.readFloatLE(k * 4), a = k % 3
    check(Number.isFinite(p) && Math.abs(p) < 100, 'point coordinates')
    min[a] = Math.min(min[a], p)
    max[a] = Math.max(max[a], p)
  }
  const step = max.map((v, i) => (v - min[i]) / 65535)
  for (let i = 0; i < 3; i++) {
    out.writeFloatLE(min[i], 12 + 4 * i)
    out.writeFloatLE(step[i], 24 + 4 * i)
  }
  for (const [off, hex] of [[36, style.color], [39, style.groom?.rootColor || style.color]]) {
    check(/^#[0-9a-f]{6}$/i.test(hex), 'hair color')
    out.write(hex.slice(1), off, 'hex')
  }
  out[42] = Math.min(100, Math.max(0, style.groom?.rootLength ?? 25))
  out[43] = Math.min(100, Math.max(0, style.groom?.gloss ?? 35))
  let dst = 44
  for (const i of order) {
    const lock = ids.readUInt16LE(i * 2), gain = shade.readFloatLE(i * 4)
    check(lock < locks && Number.isFinite(gain), 'strand attributes')
    for (let j = 0; j < stations; j++, dst += 8) {
      for (let a = 0; a < 3; a++) {
        const p = xyz.readFloatLE((i * stations + j) * 12 + 4 * a)
        out.writeUInt16LE(step[a] ? Math.round((p - min[a]) / step[a]) : 0, dst + a * 2)
      }
      const k = (lock * stations + j) * 4
      out[dst + 6] = Math.round(.19 * (vis[k] + vis[k+1] + vis[k+2] + vis[k+3]) + .24 * sheen[k+3])
      out[dst + 7] = Math.min(255, Math.max(0, Math.round(100 * gain)))
    }
  }
  return out
}

export function exportGroom(args) {
  const { values } = parseArgs({ args, options: { source: { type: 'string' }, out: { type: 'string' } } })
  if (!values.source || !values.out) throw Error('Use groom --source EXTRACTED_RUNTIME_DATA --out NEW_DIRECTORY')
  const finish = {}
  const packed = packGroom(values.source, finish)
  const dir = resolve(values.out)
  mkdirSync(dir)
  writeFileSync(join(dir, 'strands.bin'), packed, { flag: 'wx' })
  copyFileSync(new URL('./groom.mjs', import.meta.url), join(dir, 'groom.mjs'))
  writeFileSync(join(dir, 'groom.json'), JSON.stringify(finish, null, 2) + '\n', { flag: 'wx' })
  // Keep the original recipe available for comparisons. An ABC may not contain
  // a usable scalp UV or pigment even if those existed in the runtime bake.
  const close = { ...finish, material: finish.material + '_Close', finish:'separated',
    rootLayout:'off', separation:.55, glint:.43 }
  writeFileSync(join(dir, 'groom-close.json'), JSON.stringify(close, null, 2) + '\n', { flag:'wx' })
  const closeup = {
    recipe: 'groom-close.json', dialogue: 'GroomDialogue.h', timing: 'GroomFrameTimes.h',
    compare: 'groom-timing.mjs', guide: 'groom-unreal.md', lashes: 'lash_material.py',
  }
  for (const file of ['Portrait-NOTICE.txt', '../unreal/groom_material.py',
    ...Object.values(closeup).filter(file => file !== closeup.recipe).map(file => '../unreal/'+file)])
    copyFileSync(new URL(file, import.meta.url), join(dir, file.split('/').at(-1)))
  return { dir, renderer: 'groom.mjs', data: 'strands.bin', directional: packed.toString('ascii', 0, 4) === 'GHR2',
    settings: 'groom.json', unreal: 'groom_material.py', closeup, fibers: packed.readUInt32LE(4), stations: packed.readUInt16LE(8), bytes: packed.length }
}
