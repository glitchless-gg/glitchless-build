import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitOrbits } from '../src/photo/orbit.mjs'
import { brows } from '../src/photo/measure.mjs'

const defaults = {
  brow: [
    [13, 17, 18, 17, 12],
    [13, 17, 18, 17, 12],
  ],
}
function view(id, pitch = 0) {
  const pts = Array.from({ length: 478 }, () => [0, 0, 0])
  const set = (i, y, z = 0) => {
    pts[i] = [0, -y / 64, z / 64]
  }
  set(10, 55)
  set(152, -125, 30 - 180 * pitch)
  for (const [k, row] of brows.entries())
    for (const [j, pair] of row.entries())
      for (const i of pair) set(i, [16, 20, 22, 19, 14][j] + 24 * pitch + k)
  for (const [i, y] of [
    [33, 1],
    [133, -1],
    [158, 5],
    [159, 6],
    [160, 5],
    [145, -4],
    [153, -3],
    [144, -3],
    [263, 1.5],
    [362, -1.5],
    [385, 6],
    [386, 7],
    [387, 6],
    [374, -4],
    [380, -3],
    [373, -3],
    [470, 6],
    [472, -6],
    [475, 6],
    [477, -6],
  ])
    set(i, y)
  return { id, pts, sin: 0, cos: 1, yaw: 0, gap: 0, unit: 180 }
}
const fit = (v) => fitOrbits(v, defaults, brows)
test('lid shape keeps eye asymmetry, compensates for pitch and is independent of view order', () => {
  const a = view(1),
    b = view(2, 0.12),
    c = view(3, -0.11)
  const result = fit([a, b, c])
  assert.deepEqual(result, fit([c, a, b]))
  assert.deepEqual(result.photos, [1, 2, 3])
  assert.ok(result.lids[0].opening < result.lids[1].opening)
  assert.ok(result.lids[0].lift < result.lids[1].lift)
  assert.equal(result.iris, 12)
  for (const [i, side] of result.brow.entries())
    for (const [k, h] of side.entries()) assert.ok(Math.abs(h - fit([a]).brow[i][k]) < 1e-8)
})
test('closed, tiny or obscured eyes cannot skew an unobstructed view', () => {
  const a = view(1),
    b = view(2),
    c = view(3),
    d = view(4)
  b.glasses = true
  c.unit = 15
  d.pts[159] = d.pts[145]
  d.pts[386] = d.pts[374]
  assert.deepEqual(fit([a, b, c, d]), fit([a]))
  assert.equal(fit([b, c, d]), undefined)
})
test('inner and outer lid controls are independent of the pupil and center opening', () => {
  const a = view(1),
    b = view(2)
  b.pts[158][1] -= 0.021
  b.pts[160][1] += 0.011
  const left = fit([a]).lids[0],
    right = fit([b]).lids[0]
  assert.equal(left.opening, right.opening)
  assert.ok(right.inset > left.inset)
  assert.ok(right.outset < left.outset)
})
