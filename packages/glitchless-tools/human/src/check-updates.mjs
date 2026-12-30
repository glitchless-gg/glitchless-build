import { execFile } from 'node:child_process'
import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import pins from './humanoit.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }

const repository = 'https://github.com/azakhary/humanoit'
const api = 'https://api.github.com/repos/azakhary/humanoit'
const sha = (value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value)
const stable = /^v?(\d{1,9})\.(\d{1,9})(?:\.(\d{1,9}))?$/

async function editorHead(root) {
  if (!isAbsolute(root))
    throw Error('Pass --root with an absolute path to a trusted Humanoit editor checkout.')
  try {
    const cwd = await realpath(root)
    const meta = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'))
    if (meta.name !== 'humanoit-editor') throw Error()
    const { stdout } = await promisify(execFile)(
      'git',
      ['--no-optional-locks', 'rev-parse', '--show-prefix', '--verify', 'HEAD'],
      { cwd, timeout: 5000, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } },
    )
    const commit = stdout.trim()
    if (sha(commit)) return commit
  } catch {}
  throw Error('Use a trusted Humanoit editor Git root with a readable HEAD. Check Git is installed.')
}

function versionOrder(a, b) {
  const x = stable.exec(a),
    y = stable.exec(b)
  return x[1] - y[1] || x[2] - y[2] || (x[3] ?? 0) - (y[3] ?? 0)
}

function tags(rows, truncated) {
  if (!Array.isArray(rows) || rows.some((t) => typeof t?.name !== 'string' || !sha(t.commit?.sha)))
    throw Error()
  const versions = rows.filter((t) => stable.test(t.name)).sort((a, b) => versionOrder(b.name, a.name))
  const latest = versions[0]
  const pin = rows.find((t) => pins.tag ? t.name === pins.tag : stable.test(t.name) && versionOrder(t.name, pins.version) === 0)
  return {
    url: repository + '/tags',
    latestStable: latest ? { tag: latest.name, commit: latest.commit.sha } : null,
    newerStable:
      latest && versionOrder(latest.name, pins.tag ?? pins.version) > 0 ? true : truncated || !latest ? null : false,
    pinnedTag: !pin ? (pins.tag ? 'not-seen' : 'commit-only') : pin.commit.sha === pins.runtime ? 'matches' : 'moved',
    truncated,
  }
}

const areas = [
  ['skills', /^(?:skills\/|mcp\/SKILL\.md)/],
  ['documentation', /^(?:docs\/|README)/],
  ['custom mesh fitting', /^src\/conform\/custom\//],
  ['face fitting', /auto-align|(?:^|[-/_.])(?:face|facial|fitting|portrait|fit-reference|eyes?|lids?|iris|teeth|jaw|mouth|dental)(?:[-/_.]|$)/],
  ['hair', /hair|groom/],
  ['wardrobe', /cloth|garment|wardrobe/],
  ['body and rig', /^src\/(?:body|rig|posing)\//],
  ['platform', /^src\/platform\//],
  ['editor automation', /automation|mcp|wizard/],
  ['export', /export|gltf|alembic/],
]

function comparison(base, commit, data) {
  const { ahead_by: aheadBy, behind_by: behindBy, commits, files } = data
  if (
    ![aheadBy, behindBy].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Array.isArray(commits) ||
    !Array.isArray(files) ||
    files.some((f) => typeof f?.filename !== 'string')
  )
    throw Error()
  const paths = files.map((f) => f.filename)
  const guides = files
    .filter((f) => f.status !== 'removed')
    .map((f) => f.filename)
    .filter((path) => /^(?:skills|docs|mcp)\/[\w./-]+\.md$/.test(path) && !path.includes('..'))
  return {
    base,
    commit,
    aheadBy,
    behindBy,
    url: repository + '/compare/' + base + '...' + commit,
    areas: areas.filter(([, re]) => paths.some((p) => re.test(p))).map(([area]) => area),
    guides: guides.slice(0, 8).map((path) => repository + '/blob/' + commit + '/' + path),
    filesMayBeTruncated: files.length >= 300,
    untrustedSubjects: commits.slice(-5).map((c) => {
      if (!sha(c.sha) || typeof c.commit?.message !== 'string') throw Error()
      return {
        commit: c.sha,
        subject: c.commit.message
          .split(/[\r\n]/, 1)[0]
          .replace(/\p{C}/gu, '')
          .slice(0, 140),
      }
    }),
  }
}

// Separate release candidates from branch experiments. The hints below are
// local constants only. A GitHub subject or file name can never be a command.
function withReview(report) {
  const { status, runtime, editor, wizard, tags, main, dev } = report
  const merged = main?.fromRuntimePin
  const experiment = dev?.fromMain
  const reasons = []
  if (status !== 'checked') reasons.push('incomplete-check')
  if (runtime.installed !== runtime.pinned) reasons.push('runtime-mismatch')
  if (editor.checkout && editor.checkout !== editor.tested) reasons.push('editor-mismatch')
  if (tags?.pinnedTag === 'moved' || tags?.pinnedTag === 'not-seen') reasons.push('verify-tag')
  if (tags?.newerStable) reasons.push('new-stable')
  if (main?.commit && main.commit !== runtime.pinned) reasons.push('main-changed')
  if (main?.commit && !wizard.matchesMain) reasons.push('wizard-differs')
  if (main?.commit && !editor.testedMatchesMain) reasons.push('tested-editor-differs')
  if (merged?.behindBy) reasons.push('check-ancestry')
  if (merged?.filesMayBeTruncated) reasons.push('inspect-full-diff')
  const checks = new Set()
  if (reasons.length) {
    checks.add('Compare the pinned revision, editor guides and asset notices before changing the kit.')
    for (const area of merged?.areas ?? []) {
      if (['face fitting', 'custom mesh fitting', 'hair'].includes(area))
        checks.add('Compare front, turn, blink, smile, speech and hair in both engines.')
      if (['body and rig', 'wardrobe', 'export'].includes(area))
        checks.add('Check skeleton, morphs, walk, weapon grip and clothing after import.')
      if (['skills', 'editor automation', 'platform'].includes(area))
        checks.add('Verify wizard tools, schemas and review permissions in an isolated editor.')
    }
    if (merged?.aheadBy || tags?.newerStable)
      checks.add('Test a stock rig and a photo fit in Three.js and Unreal before adopting a new pin.')
  }
  const experimental = experiment?.aheadBy > 0
  return { ...report, review: {
    state: status !== 'checked' ? 'unknown' : reasons.length ? 'review' : experimental ? 'dev-only' : 'aligned',
    reasons, checks: [...checks],
    dev: !experiment ? 'unknown' : experimental && experiment.behindBy ? 'diverged' :
      experimental ? 'experimental' : experiment.behindBy ? 'behind' : 'aligned',
  } }
}

// Compare public pins and resolved public refs only. A local checkout may contain private commits.
export async function checkUpdates(args, request = globalThis.fetch) {
  const { values } = parseArgs({ args, options: { offline: { type: 'boolean' }, root: { type: 'string' } } })
  const warnings = []
  let installed = null
  try {
    const meta = JSON.parse(await readFile(new URL('../runtime/package.json', import.meta.url), 'utf8'))
    if (!sha(meta.humanoit)) throw Error()
    installed = meta.humanoit
    if (installed !== pins.runtime)
      warnings.push('Installed runtime differs from the kit pin. Comparisons use the pin.')
  } catch (error) {
    warnings.push(
      error.code === 'ENOENT'
        ? 'No prepared runtime metadata. Comparing the source pin.'
        : 'Invalid runtime metadata. Comparing the source pin.',
    )
  }
  if (!sha(pins.runtime) || !sha(pins.editor) || !sha(pins.wizard.commit) || !stable.test(pins.tag ?? pins.version))
    throw Error('Invalid kit pins in src/humanoit.json.')
  const checkout = values.root === undefined ? null : await editorHead(values.root)
  const report = {
    status: 'offline',
    repository,
    kitVersion: pkg.version,
    runtime: { tag: pins.tag, version: pins.version, pinned: pins.runtime, installed },
    editor: { tested: pins.editor, checkout },
    facePorts: pins.facePorts,
    wizard: pins.wizard,
    warnings,
  }
  if (values.offline) return withReview(report)
  const failures = []
  const signal = AbortSignal.timeout(12000)
  const get = async (path, parse, optional = false) => {
    try {
      const res = await request(api + '/' + path, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'glitchless-human' },
        signal,
        redirect: 'error',
        credentials: 'omit',
      })
      if (optional && res.status === 404) return null
      if (!res.ok) {
        const limited =
          res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')
        failures.push({ path, reason: limited ? 'rate-limited' : 'HTTP ' + res.status })
        return null
      }
      const data = await res.json()
      try {
        return parse(data, /rel="next"/.test(res.headers.get('link') ?? ''))
      } catch {
        failures.push({ path, reason: 'invalid GitHub response' })
      }
    } catch (error) {
      failures.push({
        path,
        reason: signal.aborted
          ? 'timeout'
          : error instanceof SyntaxError
            ? 'invalid JSON'
            : 'network unavailable',
      })
    }
    return null
  }
  const ref = (name) =>
    get(
      'git/ref/heads/' + name,
      (data) => {
        if (data.ref !== 'refs/heads/' + name || !sha(data.object?.sha)) throw Error()
        return data.object.sha
      },
      name === 'dev',
    )
  const [tagInfo, release, main, dev] = await Promise.all([
    get('tags?per_page=100', tags),
    get(
      'releases/latest',
      (data) => {
        if (typeof data.tag_name !== 'string' || !/^[\w.-]{1,100}$/.test(data.tag_name)) throw Error()
        return { tag: data.tag_name, url: repository + '/releases/latest' }
      },
      true,
    ),
    ref('main'),
    ref('dev'),
  ])
  const compare = (base, commit) => {
    if (!base || !commit) return null
    if (base === commit)
      return comparison(base, commit, { ahead_by: 0, behind_by: 0, commits: [], files: [] })
    return get('compare/' + base + '...' + commit, (data) => comparison(base, commit, data))
  }
  // Editor versions sometimes land on main before the next stable tag.
  const manifest = (data) => {
    if (data.encoding !== 'base64' || typeof data.content !== 'string' || data.content.length > 131072)
      throw Error('Invalid package data.')
    const editor = JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'))
    if (editor.name !== 'humanoit-editor' || typeof editor.version !== 'string' || !stable.test(editor.version))
      throw Error('Invalid editor package.')
    return editor.version
  }
  const [fromPin, fromMain, editorVersion] = await Promise.all([
    compare(pins.runtime, main),
    compare(main, dev),
    main && get('contents/package.json?ref=' + main, manifest),
  ])
  if (tagInfo?.pinnedTag === 'moved')
    warnings.push('The published tag points to a different commit. Keep the verified pin and investigate.')
  if (tagInfo?.pinnedTag === 'not-seen')
    warnings.push('Pinned tag absent from the returned tag list. Verify the pin manually.')
  if (tagInfo?.truncated) warnings.push('Only the first 100 tags were checked.')
  if (failures.length)
    warnings.push('Incomplete GitHub check. Unknown results do not confirm that the kit is current.')
  return withReview({
    ...report,
    status:
      !main && !dev && !tagInfo && !release
        ? 'unavailable'
        : failures.length || tagInfo?.truncated
          ? 'partial'
          : 'checked',
    tags: tagInfo,
    release,
    editor: {
      ...report.editor,
      testedMatchesMain: main && pins.editor === main,
      checkoutMatchesMain: main && checkout && checkout === main,
    },
    wizard: { ...pins.wizard, matchesMain: main && main === pins.wizard.commit },
    main: { commit: main, editorVersion, fromRuntimePin: fromPin },
    dev: { commit: dev, experimental: true, fromMain },
    failures,
  })
}
