import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../src/cli.mjs'
import { lipTrace } from '../src/photo/lip-fit.mjs'

const pack = new URL('../runtime/momentum.fmr', import.meta.url)
const skip = !existsSync(pack)
function sample(id, gap, value) {
  const pts = Array.from({ length: 478 }, () => [0, 0, 0])
  for (const [a, b, c, d] of [
    [0, 13, 14, 17],
    [37, 82, 87, 84],
    [267, 312, 317, 314],
    [39, 81, 178, 181],
    [269, 311, 402, 405],
  ]) {
    pts[a][1] = -7 / 64
    pts[d][1] = 10 / 64
  }
  return {
    unit: 158,
    id,
    gap,
    yaw: 0,
    cos: 1,
    pts,
    span: () => 0.8,
    skin: [100, 100, 100],
    mouth: [0, 0],
    sample: (_, y) => [value, y > 0 ? 78 : 55, 60],
  }
}
test('relaxed shape is independent of pigment, clipped colors and open smiles', () => {
  const measure = (views) => {
    const fit = { cameraViews: views, report: { face: {} } }
    return [lipTrace(fit), fit.lipTint]
  }
  const quiet = sample(1, 0.01, 130),
    smile = sample(2, 0.25, 200)
  const [shape, tint] = measure([smile, quiet])
  assert.deepEqual(shape.photos, [1])
  assert.equal(shape.h, 7)
  assert.equal(shape.l, 10)
  assert.deepEqual(tint, [
    [1.3, 0.55, 0.6],
    [1.3, 0.78, 0.6],
  ])
  assert.deepEqual(measure([sample(3, 0, 255)].map((v) => ({ ...v, id: 1 }))), [shape, undefined])
  assert.deepEqual(measure([smile]), [undefined, undefined])
  assert.deepEqual(measure([quiet, smile]), [shape, tint])
})

test('a head scan is explicit and requires a fit or an edit to inspect', async () => {
  await assert.rejects(run(['make', '--head-scan', 'file.json', '--out', 'no-output']), /requires --photo/)
  await assert.rejects(run(['verify-head', '--out', 'no-output']), /--baseline|Missing runtime/)
  const pins = await run(['check-updates', '--offline'])
  assert.match(pins.facePorts.wholeHeadAndLips, /^0f3a4af/)
  assert.match(pins.facePorts.headOrbit, /^42207b15/)
})
test('scan input requires registration and valid triangle references', { skip }, async (t) => {
  const { registeredScan } = await import('../src/photo/head-check.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'head-input-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'scan.json')
  for (const bad of [
    { frame: 'unknown' },
    { indices: Array(12).fill(4) },
    { positions: Array(12).fill(null) },
    { positions: Array(12).fill(351) },
  ]) {
    writeFileSync(
      file,
      JSON.stringify({ frame: 'eye64-v1', positions: Array(12).fill(0), indices: Array(12).fill(0), ...bad }),
    )
    assert.throws(() => registeredScan(file), /eye64-v1/)
  }
})
test('fixed registration measures zero drift and recovers a known rear displacement', { skip }, async (t) => {
  const { loadBody } = await import('../runtime/body/index.js')
  const { registeredScan, headFrame, inspectHead } = await import('../src/photo/head-check.mjs')
  const { scanPass } = await import('../src/photo/head-detail.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'head-control-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const body = await loadBody({ bytes: readFileSync(pack) })
  const base = body.evaluate({}, 'a', { expressions: new Float32Array(72) }).positions.slice()
  const frame = headFrame(body, base),
    p = frame.points(base)
  const control = inspectHead(frame, base, base)
  assert.equal(control.orbit.after.measured, 42)
  assert.equal(control.orbit.angles.filter((a) => a.tilt !== 0).length, 6)
  assert.equal(control.orbit.after.depthMm, 0)
  assert.equal(control.orbit.after.edgeMm, 0)
  assert.equal(control.orbit.after.iou, 1)
  assert.equal(control.orbit.before, null)
  assert.match(control.meaning, /change only/)
  const positions = Array.from(p, (n, i) => n - [0, -9, 25][i % 3])
  for (let i = 2; i < p.length; i += 3) if (p[i] < -102) positions[i] -= Math.min(6, (-p[i] - 102) * 0.23)
  const file = join(dir, 'scan.json')
  writeFileSync(file, JSON.stringify({ frame: 'eye64-v1', positions, indices: [...frame.triangles] }))
  const scan = registeredScan(file)
  const proposal = scanPass(frame, base, base, scan, 'vault', {})
  assert.ok(proposal.handles > 0)
  assert.ok(proposal.reserved(proposal.next) < proposal.reserved(base))
  assert.ok(proposal.groups(proposal.next).Back < proposal.groups(base).Back)
  const { volume, orbit, lipBands } = inspectHead(frame, base, proposal.next, scan)
  assert.ok(volume.before.valid && volume.after.valid)
  assert.ok(volume.after.regions.All.iou > volume.before.regions.All.iou)
  assert.equal(orbit.after.measured, 42)
  assert.ok(orbit.after.depthMm < orbit.before.depthMm)
  assert.ok(orbit.after.toScan.Back.meanMm < orbit.before.toScan.Back.meanMm)
  assert.ok(lipBands.before.upper.triangles > 10 && lipBands.before.lower.triangles > 10)
  assert.deepEqual(lipBands.before, lipBands.after)
})
