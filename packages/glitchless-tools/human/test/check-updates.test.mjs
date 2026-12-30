import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkUpdates } from '../src/check-updates.mjs'
import { run } from '../src/cli.mjs'
import pins from '../src/humanoit.json' with { type: 'json' }

const main = 'a'.repeat(40),
  dev = 'b'.repeat(40)
const tag = (name, sha) => ({ name, commit: { sha } })
const branch = (name, sha) => ({ ref: 'refs/heads/' + name, object: { sha } })
const comparison = (sha, filenames, behind = 0) => ({
  ahead_by: 1,
  behind_by: behind,
  commits: [{ sha, commit: { message: 'Review fitting\nextra text' } }],
  files: filenames.map((filename) => ({ filename })),
})
const fixtures = {
  ['contents/package.json?ref=' + main]: {
    encoding: 'base64',
    content: Buffer.from(JSON.stringify({ name: 'humanoit-editor', version: '1.2.3' })).toString('base64'),
  },
  'tags?per_page=100': [
    tag('v9.0-beta', dev),
    tag('v1.9', main),
    tag("v"+pins.version, pins.runtime),
    tag('v1.10.0', main),
  ],
  'releases/latest': new Response(null, { status: 404 }),
  'git/ref/heads/main': branch('main', main),
  'git/ref/heads/dev': branch('dev', dev),
  ['compare/' + pins.runtime + '...' + main]: comparison(main, ['src/body/index.js', 'docs/tools.md']),
  ['compare/' + main + '...' + dev]: comparison(
    dev,
    ['skills/humanoit-face/SKILL.md', 'docs/../other.md'],
    2,
  ),
}
function fake(overrides = {}, seen = []) {
  const data = { ...fixtures, ...overrides }
  return async (url, options) => {
    const path = url.replace('https://api.github.com/repos/azakhary/humanoit/', '')
    seen.push({ path, options })
    if (!Object.hasOwn(data, path)) throw Error('Unexpected request')
    return data[path] instanceof Response ? data[path] : Response.json(data[path])
  }
}

test('the CLI exposes an offline version check without implicit requests', async () => {
  assert.ok((await run(['--help'])).commands.some((line) => line.startsWith('check-updates ')))
  let calls = 0
  const local = await checkUpdates(['--offline'], () => {
    calls++
  })
  assert.equal(calls, 0)
  assert.equal(local.status, 'offline')
  assert.equal(local.runtime.pinned, pins.runtime)
  assert.equal(local.editor.tested, pins.editor)
  assert.equal(local.main, undefined)
  assert.deepEqual(await run(['check-updates', '--offline']), local)
  await assert.rejects(run(['check-updates', '--root', '.']), /absolute path/)
  await assert.rejects(run(['check-updates', '--out', 'foo']), /Unknown option/)
  await assert.rejects(run(['check-updates', '--pull']), /Unknown option/)
})

test('source-only kit and skill launcher work before preparation and flag a different runtime', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'human-source-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const file of ['package.json', 'bin', 'src', 'skills']) {
    cpSync(new URL('../' + file, import.meta.url), join(root, file), { recursive: true })
  }
  const offline = (entry) =>
    JSON.parse(execFileSync(process.execPath, [join(root, entry), 'check-updates', '--offline']))
  const before = offline('bin/glitchless-human')
  assert.equal(before.runtime.installed, null)
  assert.match(before.warnings[0], /No prepared runtime/)
  mkdirSync(join(root, 'runtime'))
  writeFileSync(join(root, 'runtime/package.json'), JSON.stringify({ humanoit: dev }))
  const after = offline('skills/realistic-humans/scripts/human.mjs')
  assert.equal(after.runtime.installed, dev)
  assert.equal(after.runtime.pinned, pins.runtime)
  assert.match(after.warnings[0], /differs/)
})

test('public tag, main and dev comparisons are separate from private editor HEAD', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'test-human-editor-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  git('init', '--quiet')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'humanoit-editor' }))
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=user@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--quiet',
    '--allow-empty',
    '-m',
    'local',
  )
  const before = git('status', '--porcelain')
  const seen = []
  const r = await checkUpdates(['--root', root], fake({}, seen))
  assert.equal(r.status, 'checked')
  assert.equal(r.editor.checkout, git('rev-parse', 'HEAD'))
  assert.equal(r.editor.checkoutMatchesMain, false)
  assert.equal(git('status', '--porcelain'), before)
  assert.equal(r.main.editorVersion, '1.2.3')
  assert.equal(r.wizard.matchesMain, false)
  assert.deepEqual(seen.map((x) => x.path).sort(), Object.keys(fixtures).sort())
  for (const { options } of seen) {
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    assert.equal(options.body, undefined)
    assert.deepEqual(Object.keys(options.headers).sort(), ['Accept', 'User-Agent'])
  }
  assert.equal(r.release, null)
  assert.equal(r.tags.latestStable.tag, 'v1.10.0')
  assert.equal(r.tags.newerStable, true)
  assert.equal(r.tags.pinnedTag, 'matches')
  assert.equal(r.main.fromRuntimePin.base, pins.runtime)
  assert.deepEqual(r.main.fromRuntimePin.areas, ['documentation', 'body and rig'])
  assert.equal(r.dev.experimental, true)
  assert.equal(r.dev.fromMain.base, main)
  assert.equal(r.dev.fromMain.behindBy, 2)
  assert.equal(r.dev.fromMain.untrustedSubjects[0].subject, 'Review fitting')
  assert.deepEqual(r.dev.fromMain.guides, [r.repository + '/blob/' + dev + '/skills/humanoit-face/SKILL.md'])
  assert.ok(!JSON.stringify(r).includes(root))
})

test('a moved tag is flagged independently of a matching branch and missing dev', async () => {
  const seen = []
  const r = await checkUpdates(
    [],
    fake(
      {
        'tags?per_page=100': [tag("v"+pins.version, dev)],
        'git/ref/heads/main': branch('main', pins.runtime),
        'git/ref/heads/dev': new Response(null, { status: 404 }),
        'releases/latest': { tag_name: 'v1.2.0' },
      },
      seen,
    ),
  )
  assert.equal(r.tags.pinnedTag, 'moved')
  assert.ok(r.warnings.some((message) => message.includes('different commit')))
  assert.equal(r.tags.newerStable, false)
  assert.equal(r.release.tag, 'v1.2.0')
  assert.equal(r.dev.fromMain, null)
  assert.equal(r.main.fromRuntimePin.aheadBy, 0)
  assert.equal(seen.length, 5)
  assert.equal(r.main.editorVersion, null)
  assert.equal(r.status, 'partial')
})

test('partial checks preserve successes and never substitute unknowns with zero', async () => {
  const r = await checkUpdates(
    [],
    fake({
      'tags?per_page=100': Response.json([tag("v"+pins.version, pins.runtime)], {
        headers: { link: '<https://invalid/>; rel="next"' },
      }),
      'git/ref/heads/dev': branch('dev', '../untrusted'),
      ['compare/' + pins.runtime + '...' + main]: new Response(null, { status: 429 }),
    }),
  )
  assert.equal(r.status, 'partial')
  assert.equal(r.tags.newerStable, null)
  assert.equal(r.main.commit, main)
  assert.equal(r.main.fromRuntimePin, null)
  assert.equal(r.dev.commit, null)
  assert.ok(r.failures.some((f) => f.reason === 'rate-limited'))
  assert.ok(!JSON.stringify(r).includes('../untrusted'))
  const unavailable = await checkUpdates([], async () => {
    throw Error('private diagnostic')
  })
  assert.equal(unavailable.status, 'unavailable')
  assert.equal(unavailable.tags, null)
  assert.equal(unavailable.editor.testedMatchesMain, null)
  assert.ok(!JSON.stringify(unavailable).includes('private diagnostic'))
})

test('a verified main snapshot is valid before a release tag is published', async () => {
  const r = await checkUpdates([], fake({'tags?per_page=100':[tag('v1.1',dev)]}))
  assert.equal(r.tags.pinnedTag, 'commit-only')
  assert.equal(r.tags.newerStable,false)
  assert.equal(r.runtime.pinned,pins.runtime)
})

test('release guidance distinguishes untagged main changes, experiments and incomplete checks', async () => {
  const path = 'contents/package.json?ref=' + pins.runtime
  const common = {
    'tags?per_page=100': [tag('v1.1', main)],
    'git/ref/heads/main': branch('main', pins.runtime),
    'git/ref/heads/dev': branch('dev', pins.runtime),
    [path]: fixtures['contents/package.json?ref=' + main],
  }
  const current = await checkUpdates([], fake(common))
  assert.equal(current.review.state, 'aligned')
  assert.equal(current.tags.pinnedTag, 'commit-only')
  const experiments = await checkUpdates([], fake({
    ...common,
    'git/ref/heads/dev': branch('dev',dev),
    ['compare/' + pins.runtime + '...' + dev]: comparison(dev,['src/eyes/pupil.js'],2),
  }))
  assert.equal(experiments.review.state, 'dev-only')
  assert.equal(experiments.review.dev, 'diverged')
  const candidate = await checkUpdates([], fake({
    'tags?per_page=100': common['tags?per_page=100'],
    ['compare/' + pins.runtime + '...' + main]: comparison(main, ['src/eyes/pupil.js','src/teeth.js']),
  }))
  assert.equal(candidate.review.state, 'review')
  assert.ok(candidate.review.reasons.includes('main-changed'))
  assert.ok(candidate.review.checks.some(line => line.includes('smile')))
  assert.equal((await checkUpdates(['--offline'])).review.state,'unknown')
  const partial = await checkUpdates([], fake({...common, [path]: new Response(null, {status:429})}))
  assert.equal(partial.review.state, 'unknown')
})
