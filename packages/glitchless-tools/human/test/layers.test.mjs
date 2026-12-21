import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { layeredCut, parting } from '../src/photo/segment.mjs'
import { recipe } from '../src/cli.mjs'

const mask = (d) => ({
  extent: [d, 0.19],
  sampleCount: [1810, 754],
  fringe: [202, 172, 150],
  root: [45, 24, 14],
})

test('layers need enough segmented hair beside the face in both views', () => {
  for (const pair of [
    [],
    [null, mask(0.8)],
    [mask(0.2), mask(0.7)],
    [mask(1.2), { ...mask(0.8), sampleCount: [330, 140] }],
    [mask(0.73), { ...mask(0.8), fringe: null }],
  ]) {
    assert.equal(layeredCut(pair), null)
  }
  const a = mask(0.82),
    b = { ...mask(0.94), fringe: [208, 186, 154], root: [57, 38, 24] }
  const fit = layeredCut([a, b])
  assert.deepEqual(fit, layeredCut([b, a]))
  assert.deepEqual(fit.tone, [205, 179, 152])
  assert.deepEqual(fit.roots, [51, 31, 19])
  assert.ok(Math.abs(fit.drop - 0.88) < 0.0001)
  assert.equal(fit.sweep, 1)
  assert.equal(layeredCut([mask(2.14), mask(2.43)]).drop, 1.75)
})

test('a visible seam sets the part only with enough frontal hair coverage', () => {
  const columns = Array.from({ length: 15 }, (_, i) =>
    Array.from({ length: 50 }, (_, n) => [65 + n, i >= 9 && i <= 11 ? 48 : 174]),
  )
  assert.deepEqual(parting(columns, 0), { height: 67, part: 15 })
  assert.deepEqual(parting(columns.toReversed(), 0), { height: 67, part: -15 })
  assert.equal(parting(columns, 0.61), undefined)
  assert.equal(parting(columns.slice(0, 8), 0), undefined)
  assert.deepEqual(
    parting(
      columns.map(() => columns[0]),
      0,
    ),
    { height: 67, part: null },
  )
  const split = columns.slice()
  split[1] = split[10]
  assert.equal(parting(split, 0).part, null)
})

test('reject invalid hair controls and preserve manual choices', () => {
  const limits = { height: { min: 145, max: 210 } }
  for (const input of [{ tips: 'blue' }, { drop: 3 }, { drop: NaN }, { sweep: 0 }, { cut: 'cape' }]) {
    assert.throws(() => recipe(input, limits), /tips|hair|cut/)
  }
  const v = recipe({ cut: 'layers', tips: '#805631', sweep: -1, drop: 1.2, clips: [] }, limits)
  assert.equal(v.tips, '#805631')
  assert.equal(v.sweep, -1)
  assert.deepEqual(v.clips, [])
})

test(
  'skinned hair ribbons fit the head and taper without Blender',
  {
    skip: !existsSync(new URL('../runtime/three.js', import.meta.url)),
  },
  async () => {
    const { layers } = await import('../src/layers.mjs')
    const body = {
      jointNames: ['root', 'c_head'],
      landmarks: { left: { eyeUpper: 0, eyeLower: 1 }, right: { eyeUpper: 2, eyeLower: 3 } },
    }
    const shell = {
      position: new Float32Array([
        0.032, 1.68, 0.127, 0.032, 1.668, 0.127, -0.032, 1.68, 0.127, -0.032, 1.668, 0.127, 0, 1.785, 0,
      ]),
    }
    const params = { hair: '#422617', tips: '#e7bc82', drop: 0.91 }
    const hair = layers(body, shell, params)
    const n = hair.position.length / 3
    assert.equal(n % 50, 0)
    assert.equal(hair.indices.length, (n / 50) * 24 * 6)
    assert.ok(hair.position.every(Number.isFinite) && hair.normal.every(Number.isFinite))
    assert.ok(hair.indices.every((k) => k < n))
    assert.equal(hair.joints.length, n * 4)
    assert.ok(hair.weights.every((w, i) => w === (i % 4 === 0 ? 1 : 0)))
    assert.ok(hair.joints.every((j, i) => j === (i % 4 === 0 ? 1 : 0)))
    const width = (k) =>
      Math.hypot(...[0, 1, 2].map((d) => hair.position[3 * k + d] - hair.position[3 * k + 3 + d]))
    assert.ok(width(48) < width(8) * 0.2)
    const fringe = { height: 81, part: 18 }
    const left = layers(body, shell, params, 17, fringe)
    const right = layers(body, shell, { ...params, sweep: -1 }, 17, fringe)
    assert.notDeepEqual(left.position, hair.position)
    for (let k = 0; k < left.position.length; k += 6) {
      // Reflection reverses the across vector, so compare strip centers.
      for (let d = 0; d < 3; d++) {
        const mid = (h) => (h.position[k + d] + h.position[k + d + 3]) / 2
        assert.ok(Math.abs(mid(left) - (d === 0 ? -1 : 1) * mid(right)) < 1e-6)
      }
    }
    for (const h of [hair, left, right]) {
      for (let k = 0; k < h.position.length; k += 3) {
        const x = Math.abs(h.position[k]),
          y = h.position[k + 1] - 1.674,
          z = h.position[k + 2]
        assert.ok(!(x >= 0.016 && x <= 0.049 && Math.abs(y) < 0.009 && z > 0.111), 'hair in front of the eye')
        if (h !== hair && Math.abs(y) < 0.009) assert.ok(z < 0.111, 'temple covers the eye in profile')
      }
    }
    const long = layers(body, shell, { ...params, drop: 1.48 })
    assert.ok(long.position[48 * 3 + 1] < hair.position[48 * 3 + 1] - 0.02)
  },
)

test('a visible crown distinguishes a short crop from a buzz at the same hairline', async () => {
  const { measureGroom, capEdge } = await import('../src/photo/groom.mjs')
  const views = [0, -0.36].map((yaw, i) => ({
    id: i + 1,
    digest: String(i),
    unit: 100,
    yaw,
    sin: Math.sin(yaw),
    cos: Math.cos(yaw),
  }))
  const rows = Array.from({ length: 12 }, (_, i) => [35 + 5 * i, -65, 69])
  const hair = (top, base = 82) => ({
    rows,
    columns: Array.from({ length: 23 }, (_, i) => [(i - 11) * 5, base, top]),
  })
  const full = hair(115),
    clipped = hair(null)
  const fit = measureGroom([full, clipped], views, false)
  assert.equal(fit.cut, 'crop')
  assert.equal(fit.crown, 115)
  assert.deepEqual(fit, measureGroom([clipped, full], views.toReversed(), false))
  assert.equal(measureGroom([hair(99), clipped], views, false).cut, 'buzz')
  assert.equal(measureGroom([clipped, clipped], views, false), undefined)
  assert.equal(measureGroom([full, hair(115, 58)], views, false), undefined)
  assert.equal(measureGroom([full, null], views, false), undefined)
  assert.equal(capEdge(fit, 0, 161, -1, 3.5), 3.5)
  assert.ok(capEdge(fit, 0, 169, 11, 1) < 0)
  assert.ok(capEdge(fit, 0, 171, 11, 1) > 0)
  const depth = { id: 3, rows: rows.map(([h]) => [h, -174, -10]) }
  const paired = measureGroom([full], [views[0]], false, [depth])
  assert.equal(paired.profile.id, 3)
  assert.deepEqual(paired.profile.rows[0], [35, -81, 83])
})

test('signed envelope fitting preserves roots and never invents depth from a front mask', async () => {
  const { fitLocks } = await import('../src/photo/groom.mjs')
  const locks = [-1, 1].map((s) => ({
    name: String(s),
    width: 6,
    depth: 6,
    points: [
      [s * 62, 102, s * 75],
      [s * 68, 62, s * 80],
      [s * 71, 20, s * 82],
      [s * 75, -20, s * 83],
    ],
  }))
  const original = structuredClone(locks)
  const groom = {
    rows: [
      [70, -76, 80],
      [55, -78, 83],
      [30, -82, 84],
      [10, -81, 86],
    ],
  }
  const report = {}
  fitLocks(locks, groom, report)
  assert.ok(report.envelope.after < report.envelope.before)
  for (const [i, l] of locks.entries()) {
    assert.deepEqual(l.points[0], original[i].points[0])
    assert.deepEqual(
      l.points.map((p) => p[2]),
      original[i].points.map((p) => p[2]),
    )
  }
  fitLocks(
    locks,
    {
      ...groom,
      profile: {
        rows: [
          [52, -92, 94],
          [29, -97, 96],
        ],
      },
    },
    report,
  )
  assert.ok(report.profileEnvelope.after < report.profileEnvelope.before)
  assert.deepEqual(locks[1].points[0], original[1].points[0])
})
