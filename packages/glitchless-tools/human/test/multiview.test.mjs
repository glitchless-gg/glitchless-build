import assert from 'node:assert/strict'
import { test } from 'node:test'
import { facialMeasurements } from '../src/photo/measure.mjs'
import { landmarkFrame } from '../src/photo/detect.mjs'
import { noseProfile, refineNose } from '../src/photo/nose.mjs'
import { profile } from '../src/photo/profile.mjs'
import { multiView, selectViews } from '../src/photo/multiview.mjs'

function view(id, yaw, depth = 41) {
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw)
  const pts = Array.from({ length: 478 }, () => [0, 0, 0])
  for (const [i, d, y] of [
    [10, 20, -56],
    [152, -10, 126],
    [4, depth, 40],
    [0, 28, 68],
    [168, 22, 0],
    [197, 33, 18],
    [175, 20, 102],
    [50, 4, 30],
    [280, 4, 30],
    [187, -3, 42],
    [411, -3, 42],
  ]) {
    pts[i] = [(sin * d) / 64, y / 64, (-cos * d) / 64]
  }
  return { id, yaw, digest: String(id), quality: 10, sin, cos, unit: 170, pts, gap: 0 }
}

test('oblique views triangulate the nasal tip without moving unrelated features', () => {
  const front = view(1, 0),
    a = view(2, -0.63, 45),
    b = view(3, 0.58, 45)
  const fit = { neutral: front, second: a }
  const result = multiView([front, a, b], [], fit)
  assert.deepEqual(result, multiView([b, a, front], [], fit))
  assert.ok(result.correction.tip > 1.85 && result.correction.tip < 3.1)
  for (const [name, d] of Object.entries(result.correction)) if (name !== 'tip') assert.equal(Math.abs(d), 0)
  assert.deepEqual(selectViews([b, a, front]), selectViews([a, front, b]))
  assert.equal(selectViews([front])[0], front)
  assert.throws(() => selectViews([a, b]), /straight-on/)
  const near = multiView([front, view(2, 0.04, 400), view(3, 0.01)], [], fit)
  assert.equal(near.report.method, 'two-view fallback')
  assert.equal(near.correction.tip, 0)
  const far = multiView([front, a, b, view(4, 0.9, 10000)], [], fit)
  assert.ok(Math.abs(far.correction.tip) < 4)
})

function side(sign, flat = false) {
  const x = (u) => (sign > 0 ? u : 420 - u)
  const box = {
    marks: [
      [122, 138],
      [150, 138],
      [200, 220],
      [172, 280],
    ].map(([u, v]) => [x(u), v]),
    x: x(116),
    size: 290,
    confidence: 0.97,
  }
  if (sign < 0) [box.marks[0], box.marks[1]] = [box.marks[1], box.marks[0]]
  const img = {
    width: 420,
    height: 420,
    rgb(u, v) {
      const y = (v - 220) / 2
      const bridge = Math.min(0, Math.max(-21, y * 0.53))
      const edge = y < 0 ? bridge : y < 11 ? -1.4 * y : y < 40 ? -15 : -21
      return flat || x(u) <= 200 + 2 * edge ? [164, 117, 90] : [43, 51, 63]
    },
  }
  return profile(img, box)
}

test('left and right silhouettes produce the same depth and uniform patches are rejected', () => {
  const left = side(-1),
    right = side(1)
  assert.equal(left.side, -1)
  assert.equal(right.side, 1)
  assert.deepEqual(left.depths, right.depths)
  assert.deepEqual(left.nose, right.nose)
  const profiles = [
    { id: 4, outline: left },
    { id: 2, outline: right },
  ]
  const contour = noseProfile(profiles)
  assert.deepEqual(contour, noseProfile(profiles.toReversed()))
  assert.deepEqual(contour.photos, [2, 4])
  assert.ok(contour.height > 30 && contour.height < 50)
  assert.equal(contour.depth, left.depths.tip)
  assert.equal(contour.rows.find((row) => row.dy === 0).depth, 0)
  assert.ok(contour.rows.find((row) => row.dy === 8).depth < -5)
  for (const keep of [(dy) => dy < 4, (dy) => dy > -20, (dy) => dy !== 0]) {
    assert.equal(
      noseProfile([{ id: 3, outline: { ...left, nose: left.nose.filter((row) => keep(row.dy)) } }]),
      undefined,
    )
  }
  assert.ok(left.depths.tip - left.depths.root > 12)
  assert.equal(side(1, true), undefined)
  const v = view(1, 0)
  const result = multiView([v], [{ id: 2, outline: left }], { neutral: v, second: v })
  assert.equal(result.report.method, 'multi-view')
  assert.equal(result.report.inputs[1].role, 'profile outline')
  assert.equal(result.correction.cheek, 0)
  assert.ok(!JSON.stringify(result.report).includes('pts'))
})

test('profile adjustments taper off at the cheek and need a usable center line', () => {
  const nose = noseProfile([{ id: 3, outline: side(1) }])
  const anchor = []
  for (let i = -40; i <= 16; i += 2) anchor.push(0, (1590 - i) / 1000, (165 - Math.abs(i) * 0.29) / 1000)
  // Anchor the eyes outside the support of the nose adjustment.
  const l = anchor.length / 3
  anchor.push(0.032, 1.63, 0.125, -0.032, 1.63, 0.125, 0.03, 1.59, 0.145)
  const body = {
      anchor,
      landmarks: { left: { eyeUpper: l, eyeLower: l }, right: { eyeUpper: l + 1, eyeLower: l + 1 } },
    },
    p = anchor.slice()
  refineNose(body, p, 0.001, undefined)
  assert.deepEqual(p, anchor)
  refineNose(body, p, 0.001, nose)
  assert.ok(p[8 * 3 + 2] < anchor[8 * 3 + 2])
  assert.deepEqual(p.slice(-9), anchor.slice(-9))
  const raised = anchor.slice()
  refineNose(body, raised, 0.001, { ...nose, height: 34, depth: 46 })
  const tip = 20 * 3
  assert.ok(raised[tip + 1] > anchor[tip + 1] + 0.002)
  assert.ok(raised[tip + 2] > anchor[tip + 2])
  assert.deepEqual(raised.slice(-9), anchor.slice(-9))
  assert.ok(p.every((v, i) => Math.abs(v - anchor[i]) < 0.006))
  const stub = anchor.slice(-3)
  refineNose({ anchor: stub }, stub, 0.001, nose)
  assert.deepEqual(stub, anchor.slice(-3))
})

test('a three-quarter view retains a usable eye frame until the far eye is hidden', () => {
  const p = Array.from({ length: 478 }, () => [0, 0, 0])
  p[33] = [92, 140, 0]
  p[133] = [130, 140, 0]
  p[263] = [251, 140, 99]
  p[362] = [201, 140, 99]
  p[234] = [50, 142, 12]
  p[454] = [290, 142, 272]
  const frame = landmarkFrame(p, 420, 420)
  assert.ok(frame.yaw > 0.8 && frame.yaw < 0.85)
  assert.equal(frame.distance, 115)
  p[454] = [116, 142, 287]
  assert.equal(landmarkFrame(p, 420, 420), null)
  p[454] = [290, 142, 272]
  p[263] = [140, 140, 99]
  p[362] = [121, 140, 99]
  assert.equal(landmarkFrame(p, 420, 420), null)
})

test('extra views refine proportions without taking the expression from an outlier', () => {
  const sample = (id, brow, breadth, lipHeight) => {
    const v = view(id, 0.14 * id)
    for (const i of [107, 55, 336, 285]) v.pts[i][1] = -brow / 64
    return { ...v, mouth: [0, 1], lips: 0.8, breadth, lipHeight }
  }
  const a = sample(1, 13, 2.1, 0.21),
    b = sample(2, 16, 2.2, 0.24),
    c = sample(3, 22, 2.9, 0.28)
  const pair = facialMeasurements(a, b)
  assert.deepEqual(facialMeasurements(a, b, [a, b]), pair)
  const all = facialMeasurements(a, b, [c, b, a])
  assert.deepEqual(all.eyes, pair.eyes)
  assert.deepEqual(all.corners, pair.corners)
  assert.ok(all.brow[0][0] > pair.brow[0][0] && all.brow[0][0] < 12)
  assert.ok(all.breadth > 2.15 && all.breadth < 2.2)
  assert.ok(all.lipHeight > 0.21 && all.lipHeight < 0.24)
  const obscured = facialMeasurements(a, b, [a, b, { ...c, gap: 0.35, glasses: true }])
  assert.deepEqual(obscured.brow, pair.brow)
  assert.equal(obscured.lipHeight, undefined)
})

test('a turned second photo alone constrains the shared face while duplicates fall back', () => {
  const a = view(1, -0.01),
    b = view(2, -0.41, 46)
  const fit = { neutral: b, second: a }
  const pair = multiView([a, b], [], fit)
  assert.equal(pair.report.method, 'multi-view')
  assert.ok(pair.correction.tip > 0 && pair.correction.tip < 4.9)
  assert.deepEqual(pair, multiView([b, a], [], fit))
  const flat = multiView([a, view(2, 0.03)], [], fit)
  assert.equal(flat.report.method, 'two-view fallback')
  assert.ok(Object.values(flat.correction).every((x) => x === 0))
})
