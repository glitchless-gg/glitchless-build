// Run only on a reviewed, clean checkout with lockfile dependencies installed.
// Build the upstream server and its in-process transport without any editor assets.
import { isBuiltin, createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import {
  readFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  existsSync,
  copyFileSync,
  writeFileSync,
  readdirSync,
} from 'node:fs'
import { resolve, dirname, join, relative, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { wizardRuntime } from './src/wizard.mjs'
import pins from './src/humanoit.json' with { type: 'json' }

if (process.argv.length !== 3 || !isAbsolute(process.argv[2]))
  throw Error('Pass the absolute path to a clean, prepared Humanoit checkout.')
const root = resolve(process.argv[2])
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
if (
  pkg.name !== 'humanoit-editor' ||
  pkg.version !== pins.wizard.version ||
  git('rev-parse', 'HEAD') !== pins.wizard.commit ||
  git(
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    'mcp',
    'src',
    'companion',
    'skills',
    'LICENSE',
    'package*.json',
  )
)
  throw Error('Use the clean wizard revision from src/humanoit.json.')
const out = fileURLToPath(wizardRuntime)
if (existsSync(out)) throw Error('Prepare the wizard in a fresh kit. The active bridge is preserved.')
const req = createRequire(join(root, 'package.json'))
const packer = req('esbuild')
const { guidePaths, toolCatalog } = await import(pathToFileURL(join(root, 'src/automation/tool-catalog.js')))
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
mkdirSync(dirname(out), { recursive: true })
const tmp = mkdtempSync(join(dirname(out), '.preparing-wizard-'))
try {
  const result = await packer.build({
    absWorkingDir: root,
    entryPoints: [{ in: 'mcp/server.mjs', out: 'mcp/server' }],
    stdin: {
      contents: `export {createBridge} from './mcp/bridge.mjs'
export {discovery} from './mcp/discovery.mjs'
export {pairInput} from './src/automation/protocol.js'
export {guidePaths} from './src/automation/tool-catalog.js'`,
      resolveDir: root,
      sourcefile: 'bridge-entry.js',
    },
    platform: 'node',
    target: 'node22',
    format: 'esm',
    outdir: tmp,
    splitting: true,
    bundle: true,
    metafile: true,
    outExtension: { '.js': '.mjs' },
    charset: 'utf8',
    legalComments: 'inline',
    define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
    banner: {
      js: "import {createRequire as hostRequire} from 'node:module'; const require=hostRequire(import.meta.url);",
    },
  })
  const packages = new Set()
  for (const file of Object.keys(result.metafile.inputs)) {
    const match = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)
    if (match) packages.add(match[1])
  }
  for (const item of Object.values(result.metafile.outputs))
    for (const dep of item.imports) {
      if (dep.external && !isBuiltin(dep.path)) throw Error('Unexpected external import ' + dep.path)
    }
  const notices = [readFileSync(join(root, 'LICENSE'), 'utf8')]
  for (const path of [...packages].sort()) {
    const dir = join(root, path)
    const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (version !== lock.packages[path]?.version || !['BSD-3-Clause', 'MIT', 'ISC'].includes(license))
      throw Error('Check dependency ' + name)
    const files = readdirSync(dir).filter((n) => /^(license|notice)(\.(txt|md))?$/i.test(n))
    if (!files.length) throw Error('No notice for ' + name)
    notices.push(
      name + ' ' + version + ' (' + license + ')',
      ...files.map((f) => readFileSync(join(dir, f), 'utf8')),
    )
  }
  for (const file of Object.values(guidePaths)) {
    if (!/^(mcp|skills)\/[\w/-]+\.md$/.test(file) || !git('ls-files', '--', file))
      throw Error('Unexpected guide ' + file)
    mkdirSync(dirname(join(tmp, file)), { recursive: true })
    copyFileSync(join(root, file), join(tmp, file))
  }
  writeFileSync(join(tmp, 'NOTICES.txt'), notices.join('\n\n'))
  writeFileSync(
    join(tmp, 'package.json'),
    JSON.stringify(
      {
        name: 'humanoit-editor',
        type: 'module',
        ...pins.wizard,
        tools: toolCatalog().length,
        guides: Object.keys(guidePaths).length,
      },
      null,
      2,
    ) + '\n',
  )
  renameSync(join(tmp, 'stdin.mjs'), join(tmp, 'bridge.mjs'))
  const bridge = await import(pathToFileURL(join(tmp, 'bridge.mjs')))
  if (!bridge.discovery(() => {}).tools.some((t) => t.name === 'humanoit_wizard_poll'))
    throw Error('Missing wizard tools.')
  renameSync(tmp, out)
  console.log('Prepared Humanoit ' + pkg.version + ' in ' + relative(process.cwd(), out))
} finally {
  packer.stop()
  rmSync(tmp, { recursive: true, force: true })
}
