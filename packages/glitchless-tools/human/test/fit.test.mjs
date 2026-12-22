import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { sleeveWeights } from '../src/wardrobe/arms.mjs'

const ready = existsSync(new URL('../runtime/body/index.js', import.meta.url))
const { skinTint } = ready ? await import('../src/ren.mjs') : {}
const { stock, takeIn } = ready ? await import('../src/wardrobe/pattern.mjs') : {}

const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

test('a portrait keeps a skin hue at any complexion', { skip: !ready }, () => {
  const imani = [153, 83, 51]
  for (const target of [[224, 177, 143], [201, 146, 112], [90, 52, 36], imani]) {
    const tint = skinTint(imani, target)
    tint(imani).forEach((v, i) => assert.ok(Math.abs(v - target[i]) < 1e-9))
    // Highlights and cheek shadows, including the olive cast that went green.
    for (const texel of [[228, 160, 118], [120, 74, 44], [104, 70, 38], [88, 50, 31]]) {
      const [r, g, b] = tint(texel)
      assert.ok(r > g && g > b, target + ' from ' + texel + ' became ' + [r, g, b])
      for (const v of [r, g, b]) assert.ok(v >= 0 && v <= 255)
    }
    assert.ok(luma(tint([24, 17, 14])) < 40, 'Brows and lashes stay dark')
  }
})

test('coats follow a slim torso and keep the sample size otherwise', { skip: !ready }, () => {
  const table = () => stock.map(([y, w, f, b]) => [y, w + 15, f + 12, b - 20])
  assert.deepEqual(takeIn(table(), stock, 'close'), table())
  const larger = stock.map(([y, w, f, b]) => [y, w + 30, f + 40, b - 30])
  assert.deepEqual(takeIn(table(), larger, 'close'), table())
  const slim = stock.map(([y, w, f, b]) => [y, w - 50, f - 50, b + 50])
  const waist = (ease) => takeIn(table(), slim, ease)[4][1]
  assert.ok(waist('close') < waist('regular') && waist('regular') < waist('relaxed'))
  for (const [i, row] of takeIn(table(), slim, 'close').entries()) {
    assert.ok(row[1] > slim[i][1] && row[2] > slim[i][2] && row[3] < slim[i][3], 'Cloth stays outside the body')
  }
})

test('raised sleeves keep to the arm away from the armhole and stay joined at it', () => {
  const names = ['c_spine3', 'l_uparm', 'l_lowarm']
  // Ribs on the left triangle, arm on the right one, 4 cm apart.
  const frame = {
    names,
    joint: new Uint16Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    weight: new Float32Array(Array.from({ length: 24 }, (_, i) => Number(i % 4 === 0))),
    triangles: new Uint32Array([0, 1, 2, 3, 4, 5]),
  }
  const cut = {
    positions: new Float32Array([0, 1.4, 0, 0, 1.2, 0, 0, 1.4, 0, 0.02, 1.2, 0]),
    regions: ['Linen', 'Linen', 'Sleeves', 'Sleeves'],
  }
  const whole = () => new Map([[0, 0.5], [1, 0.5]])
  const field = (triangles) => () => new Map([[triangles[0] === 0 ? 0 : 1, 1]])
  const at = sleeveWeights(frame, cut, whole, field)
  assert.deepEqual([...at(0, 1.4, 0)], [[0, 0.5], [1, 0.5]])
  assert.deepEqual([...at(0.02, 1.2, 0)], [[1, 1]])
  assert.deepEqual([...at(0, 1.2, 0)], [[0, 1]])
  assert.deepEqual(at(0.6, 0.2, 0), whole())
})
