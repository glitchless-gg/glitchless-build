import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../src/cli.mjs'
import { createWizardSession, planWizard, runEditor, serveWizard } from '../src/wizard.mjs'

const id = crypto.randomUUID()
function poll() {
  const nodes = Object.fromEntries(
    ['ideation', 'previews', 'body', 'head', 'hair', 'clothing', 'assembly', 'result'].map((key) => [
      key,
      { id: key, status: key === 'ideation' ? 'ready' : 'locked', outputs: {} },
    ]),
  )
  return {
    id,
    revision: 4,
    state: { id, revision: 4, started: true, paused: false, tripo: false, allowGeneration: false, nodes },
  }
}

test('offline setup, unpaired discovery and a private snapshot require no active editor', async (t) => {
  const report = await run(['wizard', '--wizard-id', id])
  assert.equal(report.next.wizardId, id)
  assert.equal(report.prepared, existsSync(new URL('../runtime/wizard/package.json', import.meta.url)))
  assert.match(report.billing, /paid/)
  assert.ok((await run(['--help'])).commands.some((c) => c.startsWith('wizard-mcp')))
  await assert.rejects(run(['wizard', '--code', 'invalid']))
  await assert.rejects(serveWizard(['https://example.org']))
  await assert.rejects(serveWizard(['http://127.0.0.1:5850/path']))
  if (report.prepared) {
    const session = await createWizardSession()
    t.after(session.close)
    assert.match((await session.request({ guide: 'wizard' })).text, /humanoit_wizard_poll/)
    await assert.rejects(session.request({ guide: '../package.json' }))
    await assert.rejects(session.request({ guide: 'constructor' }))
    const list = await session.request({ schema: 'list' })
    assert.equal(list.tools.length, report.tools)
    assert.equal(list.guides.length, report.guides)
    for (const name of list.guides) assert.ok((await session.request({ guide: name })).text.length)
    for (const name of [
      'head_overview',
      'set_pattern',
      'import_garment',
      'wizard_publish',
      'wizard_poll',
      'wizard_update',
      'wizard_image',
    ]) {
      assert.ok((await session.request({ schema: 'humanoit_' + name })).inputSchema)
    }
    await assert.rejects(session.request({ wizardId: id }), /pair/)
    await assert.rejects(session.pair({ wizardId: id, code: 'bad' }), /fresh/)
  }
  const dir = await mkdtemp(join(tmpdir(), 'wizard-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'poll.json')
  await writeFile(file, JSON.stringify(poll()))
  assert.deepEqual(await run(['wizard', '--state', file]), planWizard(poll()))
})

test('fresh run, passive heartbeat, pause, review and rejected feedback never imply approval', () => {
  const p = poll(),
    n = p.state.nodes
  assert.deepEqual(planWizard(p).update, {
    wizardId: id,
    revision: p.revision,
    event: {
      type: 'progress',
      nodeId: 'ideation',
      status: 'working',
      summary: 'Reviewing your references and brief',
    },
  })
  assert.throws(() => planWizard(p, crypto.randomUUID()), /Wrong wizard/)
  assert.throws(() => planWizard({ ...p, revision: 6 }), /matching/)
  assert.equal(planWizard({ id, revision: 5 }).phase, 'unchanged')
  p.state.paused = true
  assert.equal(planWizard(p).phase, 'paused')
  p.state.paused = false
  n.ideation.status = 'review'
  assert.deepEqual(planWizard(p).review, ['ideation'])
  n.ideation.status = 'ready'
  n.ideation.decision = 'rejected'
  assert.deepEqual(planWizard(p).revise, ['ideation'])
  assert.equal(planWizard(p).update, undefined)
  n.ideation.status = 'approved'
  n.previews.status = 'ready'
  assert.equal(planWizard(p).missing.length, 10)
  assert.equal(planWizard(p).nextJob, undefined)
  p.state.allowGeneration = true
  assert.equal(planWizard(p).nextJob, 'body-front')
  n.previews.outputs = { 'body-front': 'a', 'body-side': 'b' }
  assert.equal(planWizard(p).nextJob, 'body-back')
  n.previews.job = 'body-back'
  assert.equal(planWizard(p).nextJob, undefined)
})

test('fitting honors live jobs, paid scan recovery, the four approvals and final review', () => {
  const p = poll(),
    n = p.state.nodes
  n.ideation.status = n.previews.status = 'approved'
  n.head.status = n.body.status = n.clothing.status = 'ready'
  n.hair.status = 'paused'
  assert.equal(planWizard(p).headMode, 'fitPhotos')
  p.state.tripo = true
  n.head.job = 'scan'
  assert.deepEqual(planWizard(p).ready, ['body', 'clothing'])
  assert.equal(planWizard(p).headMode, undefined)
  assert.match(planWizard(p).billing, /paid/)
  delete n.head.job
  n.head.scanId = crypto.randomUUID()
  assert.equal(planWizard(p).headMode, 'recover-scan')
  n.head.scanFile = 'saved.glb'
  assert.equal(planWizard(p).headMode, 'reuse-scan')
  n.head.status = n.hair.status = n.body.status = 'approved'
  n.clothing.status = 'review'
  assert.equal(planWizard(p).phase, 'wait')
  n.clothing.status = 'approved'
  n.assembly.status = 'working'
  assert.equal(planWizard(p).phase, 'assembly')
  n.assembly.status = 'done'
  n.result.status = 'review'
  assert.equal(planWizard(p).phase, 'wait')
  n.result.status = 'approved'
  assert.equal(planWizard(p).phase, 'complete')
})

test('Build refuses stale, cross-wizard, unauthorized, duplicate and paused writes', async () => {
  const snapshot = poll(),
    writes = []
  const inspect = { access: 'control', capture: true, busy: false, files: true }
  const send = async (method, input) => {
    if (method === 'humanoit_inspect') return inspect
    if (method === 'humanoit_wizard_poll') return snapshot
    writes.push({ method, input })
    return { id, revision: 5 }
  }
  const run = (args) => runEditor(send, id, args)
  const method = 'humanoit_wizard_update'
  const input = { revision: 4, event: { type: 'generate', nodeId: 'ideation', job: 'master' } }
  await assert.rejects(run({ method, input }), /approval/)
  await assert.rejects(run({ method, input, confirmPaid: true }), /provider/)
  await assert.rejects(run({ method, input: { ...input, revision: 3 } }), /Stale/)
  await assert.rejects(run({ method, input: { ...input, wizardId: crypto.randomUUID() } }), /Wrong wizard/)
  await assert.rejects(run({ method: 'humanoit_save_project' }), /working name/)
  await assert.rejects(run({ method: 'humanoit_export' }), /exports/)
  snapshot.state.allowGeneration = true
  snapshot.state.nodes.ideation.job = 'master'
  await assert.rejects(run({ method, input, confirmPaid: true }), /existing job/)
  snapshot.state.paused = true
  await assert.rejects(run({ method: 'humanoit_set_controls' }), /Resume/)
  inspect.capture = false
  await assert.rejects(run({}), /control/)
  assert.equal(writes.length, 0)
  inspect.capture = true
  snapshot.state.paused = false
  delete snapshot.state.nodes.ideation.job
  const { plan } = await run({})
  snapshot.state.nodes.ideation.status = snapshot.state.nodes.previews.status = 'approved'
  snapshot.state.nodes.head.status = 'ready'
  snapshot.state.tripo = true
  inspect.files = false
  assert.equal((await run({})).plan.headMode, 'project-files-needed')
  const scan = { revision: 4, event: { type: 'scan', nodeId: 'head' } }
  await assert.rejects(run({ method, input: scan, confirmPaid: true }), /provider/)
  inspect.files = true
  snapshot.state.nodes.head.scanFile = 'saved.glb'
  await assert.rejects(run({ method, input: scan, confirmPaid: true }), /existing job/)
  Object.assign(snapshot, poll())
  await run({ method, input: plan.update })
  assert.deepEqual(writes, [{ method, input: plan.update }])
})
