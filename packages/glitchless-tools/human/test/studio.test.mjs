import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewEvent } from '../src/studio-review.mjs'
import { imageInput, scanInput, launchStudio } from '../src/studio.mjs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const node = { id: 'ideation', status: 'review', outputs: { master: 'A' } }
const state = { id: 'wizard', revision: 3, nodes: { ideation: node }, images: { A: {}, B: {} } }
const request = {
  wizardId: 'wizard',
  revision: 3,
  nodeId: 'ideation',
  reason: 'Coat and gaze match the supplied front view.',
}
test('reviews require delegation, unchanged evidence, an idle graph and disabled providers', () => {
  const seen = new Set(['A'])
  assert.deepEqual(reviewEvent(state, request, seen, true), { type: 'approve', nodeId: 'ideation' })
  assert.throws(() => reviewEvent(state, request, seen, false))
  assert.throws(() => reviewEvent(state, request, new Set(), true))
  for (const change of [
    { paused: true },
    { tripo: true },
    { allowHair: true },
    { allowGeneration: true },
    { id: 'other' },
    { revision: 4 },
    { nodes: { ideation: node, body: { job: 'scan' } } },
  ])
    assert.throws(() => reviewEvent({ ...state, ...change }, request, seen, true))
  for (const change of [
    { status: 'working' },
    { decision: 'rejected' },
    { rejectedOutputs: node.outputs },
    { outputs: { master: 'B' } },
  ])
    assert.throws(() =>
      reviewEvent({ ...state, nodes: { ideation: { ...node, ...change } } }, request, seen, true),
    )
})
test('every preview and exact comparison sheet must be inspected in the current revision', () => {
  const preview = {
    ...state,
    nodes: {
      previews: { id: 'previews', status: 'review', outputs: { template: 'fixed', front: 'A', left: 'B' } },
    },
  }
  const accept = (s, key, seen) => reviewEvent(s, { ...request, nodeId: key }, new Set(seen), true)
  assert.throws(() => accept(preview, 'previews', ['A']))
  assert.equal(accept(preview, 'previews', ['A', 'B']).type, 'approve')
  const branch = {
    ...state,
    nodes: { head: { id: 'head', status: 'review', outputs: { 'review-sheet': 'B' } } },
  }
  assert.equal(accept(branch, 'head', ['B']).reviewImage, 'B')
  assert.throws(() => accept(branch, 'head', ['A']))
})
test('input checks reject file type confusion, oversized lists, bad GLB and silent grants', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'studio-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'bad.glb')
  await writeFile(file, 'bad mesh')
  await assert.rejects(imageInput(file))
  await assert.rejects(scanInput(file, 'head'))
  await assert.rejects(launchStudio({ brief: 'a', references: Array(7).fill(file) }))
  await assert.rejects(launchStudio({ brief: 'a', references: [file], autoReview: 'yes' }))
})
