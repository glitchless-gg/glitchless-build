import { join, resolve, basename, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { readFile, writeFile, rename, mkdir, stat, realpath, access, rm } from 'node:fs/promises'
import { fork, execFile } from 'node:child_process'
import { promisify, parseArgs } from 'node:util'
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import pins from './humanoit.json' with { type: 'json' }

const dir = join(homedir(), '.local', 'share', 'glitchless', 'humanoit')
const config = join(dir, 'studio-' + pins.wizard.commit.slice(0, 12) + '.json')
async function verify({ root, data }) {
  if (!isAbsolute(root) || (data && !isAbsolute(data)))
    throw Error('Use a trusted absolute editor and data directory.')
  const check = async (args) => (await promisify(execFile)('git', args, { cwd: root })).stdout.trim()
  if (
    (await check(['rev-parse', 'HEAD'])) !== pins.wizard.commit ||
    (await check(['diff', '--name-only', 'HEAD']))
  )
    throw Error('Use the clean pinned Humanoit 1.2 editor.')
  await access(join(root, 'node_modules/vite/package.json'))
  if (data) await access(join(data, 'PrivateAssets'))
  return { root: await realpath(root), ...(data ? { data: await realpath(data) } : {}) }
}
async function configured() {
  try {
    return await verify(JSON.parse(await readFile(config, 'utf8')))
  } catch (e) {
    if (!e.code) throw e
    throw Error(
      'Connect the configured editor drive or run glitchless-human studio --configure --root EDITOR [--data HOME]. Offline make still works.',
    )
  }
}
export async function imageInput(path) {
  const info = await stat(path)
  if (!info.isFile() || info.size > 12 * 1024 * 1024)
    throw Error('Each reference must be a local picture up to 12 MiB.')
  const bytes = await readFile(path)
  const mimeType =
    bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      ? 'image/png'
      : bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
        ? 'image/jpeg'
        : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
          ? 'image/webp'
          : null
  if (!mimeType) throw Error('Use JPEG, PNG or WebP images.')
  return { name: basename(path), mimeType, data: bytes.toString('base64') }
}
export async function scanInput(file, part) {
  if (!['head', 'body'].includes(part) || !file.toLowerCase().endsWith('.glb'))
    throw Error('Specify a head or body GLB.')
  const s = await stat(file)
  if (!s.isFile() || s.size < 24 || s.size > 48 * 1024 * 1024)
    throw Error('Use a standalone GLB up to 48 MiB.')
  const b = await readFile(file)
  if (
    b.toString('ascii', 0, 4) !== 'glTF' ||
    b.readUInt32LE(4) !== 2 ||
    b.readUInt32LE(8) !== b.length ||
    b.toString('ascii', 16, 20) !== 'JSON'
  )
    throw Error('Invalid GLB.')
  const doc = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString())
  if (!doc.meshes?.length || [...(doc.buffers ?? []), ...(doc.images ?? [])].some((item) => item.uri))
    throw Error('Use a self-contained mesh with embedded buffers.')
  return { name: part + '.glb', mimeType: 'model/gltf-binary', data: b.toString('base64') }
}
export async function launchStudio({ references, brief, autoReview = false }) {
  if (
    !Array.isArray(references) ||
    references.length < 1 ||
    references.length > 6 ||
    !brief?.trim() ||
    brief.length > 2400 ||
    typeof autoReview !== 'boolean'
  )
    throw Error('Provide a brief and one to six authorized local images.')
  const { root, data } = await configured()
  const images = await Promise.all(references.map(imageInput))
  const env = Object.fromEntries(
    [
      'HOME',
      'PATH',
      'TEMP',
      'TMP',
      'TMPDIR',
      'USERPROFILE',
      'LOCALAPPDATA',
      'APPDATA',
      'SystemRoot',
      'ELECTRON_RUN_AS_NODE',
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  )
  if (data) env.HUMANOIT_HOME = data
  const child = fork(new URL('studio-server.mjs', import.meta.url), [], {
    cwd: root,
    env,
    execArgv: [],
    silent: true,
  })
  child.stdout.resume()
  child.stderr.resume()
  let pending,
    closed = false
  function close() {
    if (closed) return
    closed = true
    pending?.finish(Error('Studio closed.'))
    if (child.connected) child.disconnect()
  }
  child.on('error', close)
  child.once('exit', close)
  child.on('message', (msg) => {
    if (pending?.id === msg.id) pending.finish(msg.error ? Error(msg.error) : null, msg.value)
  })
  function rpc(data, signal) {
    if (closed) throw Error('This studio has closed.')
    if (pending) throw Error('Wait for the previous studio request.')
    signal?.throwIfAborted()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending?.finish(Error('Studio timed out. Check your character before retrying.'))
        close()
      }, 240000)
      const id = crypto.randomUUID()
      pending = {
        id,
        finish(error, value) {
          clearTimeout(timer)
          signal?.removeEventListener('abort', close)
          pending = null
          if (error) reject(error)
          else resolve(value)
        },
      }
      signal?.addEventListener('abort', close, { once: true })
      child.send({ id, ...data })
    })
  }
  try {
    const details = await rpc({ start: { brief, autoReview, images } })
    return {
      details,
      child,
      close,
      get closed() {
        return closed
      },
      async request({ method, input = {}, source, wizardId } = {}, signal) {
        if (method === 'close') {
          close()
          return { closed: true }
        }
        if (method === 'publish') input = { ...input, image: await imageInput(source) }
        else if (method === 'attach') input = await scanInput(source, input.part)
        else if (source) throw Error('Use source only to publish an image or attach a mesh.')
        return rpc({ args: { method, input, wizardId } }, signal)
      },
    }
  } catch (e) {
    close()
    throw e
  }
}
// Local CLI control stays on an owner-only socket. Build uses child IPC directly.
function socketPath(id) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw Error('Check the studio session ID.')
  return process.platform === 'win32'
    ? '\\\\.\\pipe\\gl-human-' + id
    : join('/tmp', 'gl-human-' + id, 'control')
}
export async function studioCLI(args) {
  const options = Object.fromEntries(
    'root data brief session method input source'.split(' ').map((k) => [k, { type: 'string' }]),
  )
  const { values: v } = parseArgs({
    args,
    options: {
      ...options,
      'save-image': { type: 'string' },
      configure: { type: 'boolean' },
      status: { type: 'boolean' },
      reference: { type: 'string', multiple: true },
      'auto-review': { type: 'boolean' },
    },
  })
  if (v.configure) {
    const details = await verify(v)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const tmp = config + '.' + crypto.randomUUID()
    await writeFile(tmp, JSON.stringify(details), { mode: 0o600 })
    await rename(tmp, config)
    return { configured: true, ...pins.wizard }
  }
  if (v.status) {
    await configured()
    return { ready: true, ...pins.wizard }
  }
  if (v.session) {
    const socket = socketPath(v.session)
    const payload = {
      method: v.method,
      input: v.input && JSON.parse(v.input),
      source: v.source && resolve(v.source),
    }
    return new Promise((resolve, reject) => {
      const req = request({ socketPath: socket, path: '/', method: 'POST' }, async (res) => {
        try {
          let text = ''
          res.setEncoding('utf8')
          for await (const part of res) text += part
          const { value, error } = JSON.parse(text)
          if (error) throw Error(error)
          if (v['save-image']) {
            if (!value.image?.data) throw Error('This reply has no image.')
            await writeFile(v['save-image'], Buffer.from(value.image.data, 'base64'), {
              flag: 'wx',
              mode: 0o600,
            })
            delete value.image
            value.path = v['save-image']
          }
          resolve(value)
        } catch (e) {
          reject(e)
        }
      })
      req.on('error', () => reject(Error('No active local studio for this session.')))
      req.end(JSON.stringify(payload))
    })
  }
  const studio = await launchStudio({ references: v.reference, brief: v.brief, autoReview: v['auto-review'] })
  const session = crypto.randomUUID().replaceAll('-', '').slice(0, 24)
  const socket = socketPath(session)
  const folder = join('/tmp', 'gl-human-' + session)
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.headers.origin) throw Error('Local control only.')
      let data = ''
      req.setEncoding('utf8')
      for await (const c of req) {
        data += c
        if (data.length > 2e6) throw Error('Request too large.')
      }
      res.end(JSON.stringify({ value: await studio.request(JSON.parse(data)) }))
    } catch (e) {
      res.end(JSON.stringify({ error: e.message }))
    }
  })
  try {
    if (process.platform !== 'win32') await mkdir(folder, { mode: 0o700 })
    studio.child.once('exit', () => {
      server.close()
      if (process.platform !== 'win32') void rm(folder, { recursive: true, force: true })
    })
    server.listen(socket)
    await once(server, 'listening')
    process.once('SIGINT', studio.close)
    process.once('SIGTERM', studio.close)
    return { ...studio.details, session }
  } catch (e) {
    studio.close()
    throw e
  }
}
