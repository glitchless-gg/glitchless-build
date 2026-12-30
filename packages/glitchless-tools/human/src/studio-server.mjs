// Dedicated child process. Humanoit's Vite environment resolves assets relative to cwd.
import { createServer as reserve } from 'node:net'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { runEditor } from './wizard.mjs'
const local = createRequire(join(process.cwd(), 'package.json'))
const source = (name) => readFile(new URL(name, import.meta.url), 'utf8')
const link = randomBytes(24).toString('hex')
let server,
  cacheDir,
  websocket,
  peer,
  waiter,
  wizard,
  review = false,
  failed = false,
  idle,
  exiting = false
const ttl = 30 * 60 * 1000
function touch() {
  clearTimeout(idle)
  idle = setTimeout(close, ttl)
}
async function close() {
  if (exiting) return
  exiting = true
  clearTimeout(idle)
  peer?.terminate()
  websocket?.close()
  await server?.close()
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true })
  process.exit(0)
}
function replace(code, before, after) {
  if (!code.includes(before)) throw Error('This editor version does not support the studio adapter.')
  return code.replace(before, after)
}
async function launch(offer) {
  const { WebSocketServer } = local('ws')
  const { createServer } = await import(pathToFileURL(local.resolve('vite')).href)
  const modules = {
    'virtual:studio-tab': await source('studio-tab.mjs'),
    'virtual:studio-review': await source('studio-review.mjs'),
  }
  const bridge = {
    name: 'glitchless-studio',
    enforce: 'pre',
    resolveId(id) {
      if (Object.hasOwn(modules, id)) return '\0' + id
    },
    load(id) {
      if (id.startsWith('\0virtual:studio-')) return modules[id.slice(1)]
    },
    transform(code, raw) {
      const id = raw.split('?')[0].replaceAll('\\', '/')
      if (id.endsWith('/src/app/editor.js')) {
        code = replace(
          code,
          'if(!warning)ctx.assistant.restore()',
          'if(!warning)connect(ctx).catch(e=>ctx.notify(e.message,true))',
        )
        return "import {connect} from 'virtual:studio-tab'\n" + code
      }
      if (id.endsWith('/src/wizard/controller.js'))
        return replace(
          code,
          'async function apply(event,signal,ctx){',
          'async function apply(event,signal,ctx){\nif(event.type==="approve" && event.studioRevision!==undefined && (event.studioRevision!==state.revision||state.allowHair||state.tripo||state.allowGeneration||state.paused))throw Error("Wizard changed during review.")',
        )
      if (id.endsWith('/src/wizard/Wizard.jsx')) {
        const from = code.indexOf('<Setup key='),
          to = code.indexOf('<Graph key=', from)
        if (from < 0 || to < 0) throw Error('Review the New Human setup panel.')
        return (
          code.slice(0, from) +
          '<div ref={el=>{if(el&&ctx.studioStatus)el.replaceChildren(ctx.studioStatus)}} />\n    ' +
          code.slice(to)
        )
      }
    },
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        const origin = 'http://127.0.0.1:' + vite.httpServer.address().port
        const path = new URL(req.url, origin).pathname
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader('X-Frame-Options', 'DENY')
        if (
          'http://' + req.headers.host !== origin ||
          (req.headers.origin && req.headers.origin !== origin) ||
          (req.method !== 'GET' && req.method !== 'HEAD') ||
          /^\/api\/humanoit\/(keys|wizard|projects|voices?|speech|tripo)(\/|$)/.test(path)
        ) {
          res.writeHead(403)
          res.end()
          return
        }
        next()
      })
    },
  }
  const probe = reserve().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  cacheDir = await mkdtemp(join(tmpdir(), 'glitchless-studio-'))
  server = await createServer({
    root: process.cwd(),
    cacheDir,
    mode: 'backend',
    envFile: false,
    server: { port, hmr: false, host: '127.0.0.1', cors: false, open: false, strictPort: true, watch: null },
    plugins: [bridge],
    logLevel: 'silent',
  })
  await server.listen()
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  websocket = new WebSocketServer({ noServer: true, maxPayload: 80 * 1024 * 1024 })
  server.httpServer.on('upgrade', (req, socket, head) => {
    if (req.url !== '/glitchless-studio') return
    if (
      peer ||
      req.headers.origin !== origin ||
      'http://' + req.headers.host !== origin ||
      req.headers['sec-websocket-protocol'] !== 'studio-' + link
    )
      return socket.destroy()
    websocket.handleUpgrade(req, socket, head, (ws) => {
      peer = ws
      ws.on('error', () => ws.terminate())
      ws.on('close', () => {
        failed = true
        waiter?.finish(Error('Studio disconnected.'))
      })
      ws.on('message', (bytes) => {
        let msg
        try {
          msg = JSON.parse(bytes)
        } catch {
          return ws.terminate()
        }
        if (msg.ready && !wizard) {
          wizard = msg.ready
          review = offer.autoReview && msg.auto
          touch()
          return
        }
        if (msg.mode === false) review = false
        if (waiter && msg.id === waiter.id) waiter.finish(msg.error ? Error(msg.error) : null, msg.result)
      })
      ws.send(JSON.stringify({ method: 'offer', input: offer }))
      offer.images = []
    })
  })
  touch()
  return {
    url: origin + '/editor.html?preset=neutral#studio=' + link,
    autoReview: offer.autoReview,
    localOnly: true,
    next: 'Open the private link and start this session. Poll with studio. No settings, codes or provider keys.',
  }
}
function call(method, input) {
  if (failed || !wizard || !peer) throw Error('Start this character in the studio tab first.')
  if (waiter) throw Error('One editor command at a time.')
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID()
    const timer = setTimeout(() => {
      waiter?.finish(Error('Timed out. Recheck the editor before retrying.'))
      peer.terminate()
    }, 180000)
    waiter = {
      id,
      finish(err, value) {
        clearTimeout(timer)
        waiter = null
        if (err) reject(err)
        else resolve(value)
      },
    }
    peer.send(JSON.stringify({ id, method, input }))
  })
}
async function request({ method, input = {}, wizardId }) {
  touch()
  if (failed) throw Error('Studio disconnected. Close this session before starting another.')
  if (!wizard) {
    if (method && method !== 'humanoit_wizard_poll') throw Error('Start the studio tab first.')
    return { connected: false, waitingForStart: true }
  }
  if (wizardId !== undefined && wizardId !== wizard) throw Error('Wrong wizard ID.')
  if (method === 'review') {
    if (!review) throw Error('Agent reviews are disabled.')
    return call('review', { ...input, wizardId: wizard })
  }
  if (method === 'attach') return call('attach', input)
  if (method === 'publish') {
    const { image, revision, nodeId, slot } = input
    let result,
      offset = 0
    while (offset < image.data.length) {
      const data = image.data.slice(offset, offset + 49152),
        final = offset + data.length === image.data.length
      result = await runEditor(call, wizard, {
        method: 'humanoit_wizard_publish',
        input: { nodeId, slot, revision, chunk: { data, offset, final, mimeType: image.mimeType } },
      })
      offset += data.length
      if (!final && result.nextOffset !== offset)
        throw Error('Upload interrupted. Inspect the current revision.')
    }
    return result
  }
  if (method && !/^humanoit_[a-z_0-9]+$/.test(method)) throw Error('Unknown studio command.')
  const result = await runEditor(call, wizard, { method, input })
  if (!method || method === 'humanoit_wizard_poll') {
    result.autoReview = review
    if (review && result.plan?.review?.length)
      result.reviewAction =
        'Inspect current images via humanoit_wizard_image, then call review with nodeId, revision and visual reason.'
  }
  return result
}
process.on('disconnect', close)
process.on('SIGTERM', close)
process.on('message', async ({ id, start, args }) => {
  if (args?.method === 'close') return close()
  try {
    process.send({ id, value: await (start ? launch(start) : request(args)) })
  } catch (e) {
    process.send({ id, error: String(e.message).slice(0, 480) })
  }
})
