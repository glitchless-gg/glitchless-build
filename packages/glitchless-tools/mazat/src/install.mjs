import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { mkdir, readFile, writeFile, rename, rm, mkdtemp, cp, copyFile, access } from 'node:fs/promises'
import { join, resolve, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pin from './pin.json' with { type: 'json' }
import kit from '../package.json' with { type: 'json' }

const exec = promisify(execFile)
const home = join(homedir(), '.local', 'share', 'glitchless', 'mazat')
const key = pin.commit.slice(0, 12) + '-' + kit.version
const pointer = join(home, key + '.json')
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))
export const at = (dir, name) => import(pathToFileURL(join(dir, name)).href)
export async function status() {
  const info = { kitVersion: kit.version, ...pin, ready: false }
  try {
    const { directory } = await read(pointer)
    if (!isAbsolute(directory)) throw Error('Use a prepared Mazat installation.')
    const m = await read(join(directory, 'ready.json'))
    if (m.commit !== pin.commit || m.kitVersion !== kit.version)
      throw Error('Mazat version mismatch. Run setup again into a new directory.')
    await Promise.all(
      [
        'public/library/index.json',
        'tools/agent.mjs',
        'studio/index.html',
        'player.js',
        'node_modules/three/package.json',
      ].map((file) => access(join(directory, file))),
    )
    return { ...info, ready: true, directory, assets: m.assets, bytes: m.bytes }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return {
      ...info,
      setup:
        'Connect the library drive or run glitchless-anime setup once. The asset library is about 1.5 GiB. Allow 4 GiB during setup.',
    }
  }
}
export async function runtime() {
  const s = await status()
  if (!s.ready) throw Error(s.setup)
  return s.directory
}
export async function checkUpdates(fetcher = fetch) {
  const installed = await status()
  const res = await fetcher('https://api.github.com/repos/maravillalabs/mazat/commits/main', {
    signal: AbortSignal.timeout(15000),
    headers: { accept: 'application/vnd.github+json' },
    credentials: 'omit',
    redirect: 'error',
  })
  if (!res.ok) throw Error('GitHub returned ' + res.status + '. The installed version is unchanged.')
  const { sha } = await res.json()
  if (!/^[a-f0-9]{40}$/.test(sha)) throw Error('Unexpected GitHub revision.')
  return {
    ...installed,
    main: sha,
    matchesMain: sha === pin.commit,
    compare: pin.repository + '/compare/' + pin.commit + '...' + sha,
  }
}
export async function prepare(root) {
  // Keep the upstream MCP server and editor source intact. Reuse the creator up to its
  // filesystem boundary so that the caller controls output paths and retention.
  const upstream = await readFile(join(root, 'tools/create.mjs'), 'utf8')
  const end = upstream.indexOf('  const folder = path.join(root, "exports");')
  if (end < 0 || !upstream.includes('  const bytes = await compose(recipe, lib, load);'))
    throw Error('Review the Mazat creator before updating.')
  const creator = upstream
    .slice(0, end)
    .replace(
      '  function load(file) {',
      '  function load(file) {\n    if (!safeAsset(file)) throw Error("Invalid library path.")',
    )
  await writeFile(
    join(root, 'tools/agent.mjs'),
    creator +
      '  return {recipe, bytes, doc};\n}\nfunction safeAsset(name){ return typeof name==="string" && !name.includes("\\\\") && !name.includes(":") && !name.split("/").some(s=>!s||s==="."||s==="..") }\n',
  )
  const { build } = await at(root, 'node_modules/vite/dist/node/index.js')
  const bridge = await readFile(new URL('tab.mjs', import.meta.url), 'utf8')
  await copyFile(new URL('changes.mjs', import.meta.url), join(root, 'src/glitchless-changes.mjs'))
  await build({
    root,
    logLevel: 'silent',
    configFile: false,
    envFile: false,
    publicDir: false,
    build: { outDir: 'studio', assetsInlineLimit: 0 },
    plugins: [
      {
        name: 'glitchless-mazat',
        enforce: 'pre',
        transform(source, id) {
          if (id.replaceAll('\\', '/').endsWith('/src/editor.js')) return source + '\n' + bridge
        },
      },
    ],
  })
  await cp(join(root, 'docs/media/marigold'), join(root, 'studio/docs/media/marigold'), { recursive: true })
  const result = await turntable(root)
  await writeFile(join(root, 'player.js'), result.outputFiles[0].contents)
  const notices = [await readFile(join(root, 'LICENSE'), 'utf8')]
  const deps = new Set(
    Object.keys(result.metafile.inputs)
      .map((file) => file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)/)?.[1])
      .filter(Boolean),
  )
  for (const dep of deps) {
    const pkg = await read(join(root, dep, 'package.json'))
    const license = await readFile(join(root, dep, 'LICENSE'), 'utf8')
    notices.push(pkg.name + ' ' + pkg.version, license)
  }
  await writeFile(join(root, 'NOTICES.txt'), notices.join('\n\n') + '\n')
}
// Build from the installed adapter so an existing library gets current eye controls too.
export async function turntable(root) {
  const esbuild = await at(root, 'node_modules/esbuild/lib/main.js')
  try {
    return await esbuild.build({
      alias: { 'glitchless-performance': fileURLToPath(new URL('performance.mjs', import.meta.url)) },
      write: false,
      absWorkingDir: root,
      stdin: { resolveDir: root, contents: await readFile(new URL('player.mjs', import.meta.url), 'utf8') },
      bundle: true,
      minify: true,
      metafile: true,
      platform: 'browser',
      target: 'es2022',
      format: 'iife',
      outfile: join(root, 'player.js'),
    })
  } finally {
    await esbuild.stop()
  }
}
export async function setup({ from, destination } = {}) {
  await mkdir(home, { recursive: true })
  const prev = await status()
  if (prev.ready && !from && !destination) return prev
  const parent = resolve(destination || home)
  await mkdir(parent, { recursive: true })
  const dir = await mkdtemp(join(parent, 'Mazat-' + key + '-'))
  const run = async (file, args, cwd = dir) => {
    try {
      return (
        await exec(file, args, { cwd, timeout: 600000, maxBuffer: 2048 * 1024, windowsHide: true })
      ).stdout.trim()
    } catch (e) {
      throw Error(
        file +
          ' ' +
          args[0] +
          ' failed. ' +
          (file === 'npm'
            ? 'Check the npm registry, Node version and available space.'
            : String(e.stderr || e.message).slice(-360)),
      )
    }
  }
  try {
    let source = from ? resolve(from) : null
    if (source) {
      if (
        (await run('git', ['rev-parse', 'HEAD'], source)) !== pin.commit ||
        (await run('git', ['diff', '--cached', '--name-only', 'HEAD'], source))
      )
        throw Error('Use an unmodified index at the pinned Mazat commit.')
      // Read the reviewed Git index, never local projects, downloads or installed dependencies.
      await run('git', ['checkout-index', '--all', '--prefix=' + dir.replaceAll('\\', '/') + '/'], source)
    } else {
      await run('git', ['init', '-q'])
      await run('git', ['fetch', '--quiet', '--depth=1', pin.repository + '.git', pin.commit])
      if ((await run('git', ['rev-parse', 'FETCH_HEAD'])) !== pin.commit)
        throw Error('Unexpected Mazat commit.')
      await run('git', ['checkout', '--quiet', '--detach', 'FETCH_HEAD'])
      await rm(join(dir, '.git'), { recursive: true })
    }
    const pkg = await read(join(dir, 'package.json'))
    if (pkg.name !== 'mazat' || pkg.version !== pin.version) throw Error('Mazat version mismatch.')
    await run('npm', ['ci', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline'])
    await run(process.execPath, ['tools/library-lock.mjs'])
    const groups = Object.values(await read(join(dir, 'tools/library-lock.json')))
    await prepare(dir)
    const metadata = {
      kitVersion: kit.version,
      ...pin,
      assets: groups.reduce((a, g) => a + g.files, 0),
      bytes: groups.reduce((a, g) => a + g.bytes, 0),
    }
    await writeFile(join(dir, 'ready.json'), JSON.stringify(metadata))
    const tmp = pointer + '.' + crypto.randomUUID()
    await writeFile(tmp, JSON.stringify({ directory: dir }), { mode: 0o600 })
    await rename(tmp, pointer)
    return { ...metadata, ready: true, directory: dir }
  } catch (e) {
    await rm(dir, { recursive: true, force: true })
    throw e
  }
}
