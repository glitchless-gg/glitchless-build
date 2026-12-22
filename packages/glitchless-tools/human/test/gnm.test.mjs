import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../src/cli.mjs'

test('GNM stays optional and checks never provision a runtime', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'human-local-'))
  const cache = join(tmp, 'cache')
  const previous = process.env.GLITCHLESS_GNM_HOME
  process.env.GLITCHLESS_GNM_HOME = cache
  t.after(() => {
    if (previous === undefined) delete process.env.GLITCHLESS_GNM_HOME
    else process.env.GLITCHLESS_GNM_HOME = previous
    rmSync(tmp, { recursive: true, force: true })
  })
  const status = await run(['gnm-status'])
  assert.equal(status.ready, false)
  assert.equal(status.default, false)
  assert.equal(status.localOnly, true)
  assert.deepEqual((await run(['describe'])).photos.gnm, status)
  assert.equal(existsSync(cache), false)
  const photos = ['--photo', 'one.jpg', '--photo', 'two.jpg']
  await assert.rejects(run(['make', '--gnm']), /with make and photos/)
  await assert.rejects(run(['make', '--gnm', ...photos, '--head-scan', 'a.json']), /without --head-scan/)
  await assert.rejects(run(['make', '--gnm', ...photos]), /install-gnm/)
  for (const action of ['gnm-status', 'install-gnm']) await assert.rejects(run([action, ...photos]), /alone/)
  assert.deepEqual(readdirSync(tmp), [])

  const version = 'head-v4-' + status.revision.slice(0, 12) + '-1'
  mkdirSync(join(cache, version), { recursive: true })
  writeFileSync(join(cache, version, 'ready'), version)
  assert.equal((await run(['gnm-status'])).ready, false)
  await assert.rejects(run(['install-gnm']), /Incomplete GNM cache/)
})
