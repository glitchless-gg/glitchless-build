// Only the explicit installer can fetch anything. The game supplies no paths
// to executables, dependencies, models or downloads.
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const { revision, files } = JSON.parse(readFileSync(join(here, 'models.json')))
const version = 'head-v4-' + revision.slice(0, 12) + '-1'
const python = process.platform === 'win32' ? 'env/Scripts/python.exe' : 'env/bin/python'
function cache() {
  const home = process.env.GLITCHLESS_GNM_HOME || join(homedir(), '.cache', 'glitchless-human', 'gnm')
  if (!isAbsolute(home)) throw Error('GLITCHLESS_GNM_HOME must be an absolute private cache path.')
  return join(home, version)
}
export function gnmStatus() {
  let ready = false
  try {
    const dir = cache()
    ready =
      readFileSync(join(dir, 'ready'), 'utf8') === version &&
      [
        python,
        'LICENSE',
        'gnm/shape/data/landmarks/head_sparse_68.txt',
        'gnm/prediction/gnm_loader.py',
      ].every((name) => existsSync(join(dir, name))) &&
      Object.entries(files).every(
        ([name, [, size]]) => name.endsWith('.gz') || statSync(join(dir, name)).size === size,
      )
  } catch {
    /* Uninstalled or incomplete. Ordinary photo fits stay available. */
  }
  return {
    ready,
    revision,
    localOnly: true,
    default: false,
    install: 'install-gnm',
    flag: '--gnm',
    modelBytes: Object.entries(files).reduce(
      (sum, [name, [, bytes]]) => sum + (name.endsWith('.gz') ? 0 : bytes),
      0,
    ),
  }
}

function execute(dir, bin, args, install = false) {
  const env = Object.fromEntries(
    ['PATH', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'LOCALAPPDATA', 'LANG', 'SSL_CERT_FILE']
      .filter((key) => process.env[key])
      .map((key) => [key, process.env[key]]),
  )
  Object.assign(env, {
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
    MPLCONFIGDIR: join(dir, 'matplotlib'),
    UV_CACHE_DIR: join(dir, 'uv-cache'),
    UV_PYTHON_INSTALL_DIR: join(cache(), '..', 'python'),
    JAX_PLATFORMS: 'cpu',
    CUDA_VISIBLE_DEVICES: '',
    GNM_CACHE_DIR: dir,
  })
  try {
    execFileSync(bin, args, {
      cwd: dir,
      env,
      timeout: install ? 1800000 : 600000,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
  } catch (e) {
    if (bin === 'uv' && e.code === 'ENOENT')
      throw Error('Install uv and put it on PATH, then retry install-gnm.')
    const detail = e.stderr?.toString().trim().split('\n').slice(-2).join(' ').slice(-350)
    throw Error(
      'Local GNM ' +
        (install ? 'setup' : 'fit') +
        ' failed. ' +
        (detail || e.code || e.signal || 'Check disk and memory.'),
    )
  }
}
function worker(dir, task, root = dir) {
  execute(dir, join(root, python), ['-I', '-B', join(here, 'fit.py'), root, task])
}

export function installGnm() {
  const root = cache()
  if (gnmStatus().ready) return gnmStatus()
  if (existsSync(root)) throw Error('Incomplete GNM cache. Move aside ' + root + ' and retry install-gnm.')
  const parent = join(root, '..')
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const { bavail, bsize } = statfsSync(parent)
  if (bavail * bsize < 6e9)
    throw Error('Allow 6 GB free for GNM setup or set GLITCHLESS_GNM_HOME to another disk.')
  const dir = mkdtempSync(join(parent, '.install-'))
  try {
    const py = join(dir, python)
    execute(dir, 'uv', ['venv', '--no-config', '--relocatable', '--python', '3.12', 'env'], true)
    execute(
      dir,
      'uv',
      [
        'pip',
        'install',
        '--no-config',
        '--python',
        py,
        '--only-binary',
        ':all:',
        '--index-url',
        'https://pypi.org/simple',
        '-r',
        join(here, 'requirements.txt'),
      ],
      true,
    )
    rmSync(join(dir, 'uv-cache'), { recursive: true, force: true })
    execute(dir, py, ['-I', '-B', join(here, 'download.py')], true)
    worker(dir, 'check')
    writeFileSync(join(dir, 'ready'), version)
    renameSync(dir, root)
    return gnmStatus()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function requireGnm() {
  if (!gnmStatus().ready)
    throw Error('Local GNM unavailable. Run install-gnm once or omit --gnm for standard photo fitting.')
}

// Sample in roll-corrected eye units. Keep RGB crops in the temporary
// workspace only, without EXIF data, filenames or embedded source images.
function crop(view) {
  const rgb = Buffer.alloc(768 * 768 * 3)
  let i = 0
  for (let y = 0; y < 768; y++)
    for (let x = 0; x < 768; x++) {
      const color = view.sample(((x - 384) * 4.4) / 768, ((y - 384) * 4.4) / 768 + 0.4)
      for (const value of color) rgb[i++] = Math.round(value)
    }
  return rgb
}

// A corroborated narrow lower face can otherwise broaden again when
// fitting profile depth. Preserve the landmark span unless manually edited.
export function jawGuide(fit, features) {
  const taper = fit.report.face?.likeness?.taper
  if (!(taper > 0) || !fit.contour || features?.jaw !== fit.defaults.features.jaw) return
  const { pts } = fit.neutral
  const height = 32 * (pts[172][1] + pts[397][1])
  if (!(height > 60 && height < 97)) return
  return { half: fit.contour.angle, height, confidence: Math.min(1, taper / 3.2) }
}

export function refineGnm(glb, fit, body, features) {
  const views = fit.gnmViews
  if (views.length < 2)
    throw Error('GNM needs two clear views with both eyes visible. Add a three-quarter photo.')
  const start = performance.now()
  const root = cache()
  const dir = mkdtempSync(join(root, '.fit-'))
  try {
    views.forEach((view, i) => writeFileSync(join(dir, i + '.rgb'), crop(view)))
    const eyes = ['left', 'right'].map((side) => [
      body.landmarks[side].eyeUpper,
      body.landmarks[side].eyeLower,
    ])
    writeFileSync(join(dir, 'request.json'), JSON.stringify({ eyes, count: views.length, jaw: jawGuide(fit, features) }))
    writeFileSync(join(dir, 'base.glb'), glb)
    worker(dir, 'fit', root)
    fit.report.gnm = {
      revision,
      localOnly: true,
      views: views.map((v) => v.id),
      ...JSON.parse(readFileSync(join(dir, 'metrics.json'))),
      seconds: +(0.001 * (performance.now() - start)).toFixed(2),
    }
    return readFileSync(join(dir, 'result.glb'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function gnmNotice(folder) {
  const license = readFileSync(join(cache(), 'LICENSE'), 'utf8')
  writeFileSync(
    join(folder, 'GNM.txt'),
    'Head refined locally with Google GNM, GMR and GLR v4.\nhttps://github.com/google/GNM/tree/' +
      revision +
      '\n\n' +
      license,
  )
}
