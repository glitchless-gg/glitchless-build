import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitContour, refineContour } from '../src/photo/contour.mjs'
import { lowerLidTone } from '../src/photo/measure.mjs'

function view(id, arch, jaw, chin, yaw = 0) {
  return {
    id,
    yaw,
    cos: Math.cos(yaw),
    sin: Math.sin(yaw),
    unit: 200,
    gap: 0,
    span: (i) => ({ 234: arch, 93: arch, 172: jaw, 150: chin })[i] / 32,
  }
}

test('contours reject bad views and bound a conflicting jaw without depending on order', () => {
  const face = view(1, 73, 60, 43)
  const tilted = view(2, 82, 73, 48, 0.59)
  const unusable = [
    { ...face, id: 3, gap: 0.28 },
    { ...face, id: 4, unit: 61 },
    view(5, 71, 61, 60),
    view(6, 70, 60, 42, 0.98),
  ]
  const samples = [face, tilted, ...unusable]
  const result = fitContour(samples)
  assert.deepEqual(result, fitContour(samples.reverse()))
  assert.deepEqual(result.photos, [1, 2])
  assert.ok(result.angle >= 60 && result.angle < 61)
  assert.equal(fitContour([tilted, ...unusable]), undefined)
  assert.equal(fitContour([face]).arch, 73)
})

test('contour displacement uses the existing width and keeps paired seams, eyes and mouth aligned', () => {
  const anchor = Float32Array.from(
    [
      32, 1623, 121, -32, 1623, 121, 22, 1557, 129, 0, 1310, 60, 75, 1600, 59, -75, 1600, 59, 75, 1600, 59,
      61, 1540, 58, 42, 1521, 108, 92, 1600, 15, 51, 1531, 76,
    ],
    (x) => x / 1000,
  )
  const body = { anchor, landmarks: { left: { eyeUpper: 0 }, right: { eyeUpper: 1 } } }
  const run = (target) => {
    const p = anchor.slice()
    const change = refineContour(body, p, 0.001, target)
    assert.deepEqual(p.slice(0, 12), anchor.slice(0, 12))
    assert.equal(p[12], -p[15])
    assert.deepEqual(p.slice(12, 15), p.slice(18, 21))
    assert.deepEqual(p.slice(27, 30), anchor.slice(27, 30))
    assert.ok(p.every(Number.isFinite))
    return { change, p }
  }
  assert.deepEqual(run(undefined).p, anchor)
  const broad = run(fitContour([view(1, 88, 78, 58)]))
  const narrow = run(fitContour([view(2, 60, 45, 27)]))
  assert.equal(broad.change.cheek, 6.4)
  assert.equal(narrow.change.jaw, -4.6)
  for (const i of [12, 21, 24]) {
    assert.ok(broad.p[i] > anchor[i])
    assert.ok(narrow.p[i] < anchor[i])
  }
})

test('under-eye color is relative to the same cheek and ignores frames and deep shadows', () => {
  const make = (lid, cheek) => ({
    ...view(1, 70, 57, 43),
    pts: { 145: [-0.5, 0], 374: [0.5, 0] },
    sample: (x, y) => (x > 0 || y > 0.2 ? cheek : lid),
  })
  const a = make([162, 118, 103], [180, 145, 119])
  const b = make([81, 59, 51.5], [90, 72.5, 59.5])
  const tint = lowerLidTone([a], 145)
  assert.deepEqual(tint, lowerLidTone([b], 145))
  assert.ok(tint[0] > 0 && tint[1] < 0)
  assert.deepEqual(lowerLidTone([a], 374), [0, 0, 0])
  const obscured = [{ ...a, glasses: true }, make([6, 7, 9], [123, 109, 98]), { ...a, unit: 40 }]
  assert.deepEqual(lowerLidTone(obscured, 145), [0, 0, 0])
  assert.deepEqual(lowerLidTone([...obscured, a], 145), tint)
})
