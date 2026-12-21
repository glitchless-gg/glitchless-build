// Optional development launcher. Only load dependencies from a checkout explicitly
// chosen by the developer, never from a game, recipe, or copied pairing message.
import { readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const hook = 'mcpPage(ctx.assistant,ctx.wizardHandoff)'
const moduleId = 'virtual:glitchless-browser-tools'
const pageTools = [
  'inspect', 'open_panel', 'list_controls', 'set_controls', 'get_preview', 'set_preview',
  'set_hair_color', 'set_garment_color',
]

export function schemas(commands, z) {
  return pageTools.map((key) => {
    const name = 'humanoit_' + key
    const { description, inputSchema, readOnly = false } = commands[name]
    const schema = z.toJSONSchema(inputSchema, { io: 'input', target: 'draft-7' })
    delete schema.$schema
    return { name, description, inputSchema: schema, annotations: { readOnlyHint: readOnly } }
  })
}

export async function startEditor(args) {
  const { values } = parseArgs({ args, options: { root: { type: 'string' }, port: { type: 'string' } } })
  if (!values.root || !isAbsolute(values.root)) throw Error('Pass --root with the absolute path to a trusted Humanoit checkout.')
  const port = Number(values.port ?? 5848)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Choose a port from 1024 to 65535.')
  const root = await realpath(values.root)
  const pkg = join(root, 'package.json')
  const meta = JSON.parse(await readFile(pkg, 'utf8'))
  if (meta.name !== 'humanoit-editor') throw Error('Choose the Humanoit editor checkout.')
  const local = createRequire(pkg)
  const load = (path) => import(pathToFileURL(join(root, path)).href)
  const { createServer, normalizePath } = await import(pathToFileURL(local.resolve('vite')).href)
  const settings = normalizePath(join(root, 'src/app/settings/pages.js'))
  const bridge = await readFile(new URL('./webmcp.mjs', import.meta.url), 'utf8')
  const supported = (await readFile(settings, 'utf8')).includes(hook)
  const tools = supported ? schemas((await load('src/automation/protocol.js')).commands, local('zod').z) : []

  // Use the editor's native settings, permission checks, schema validation and
  // undo dispatcher. Leave the checkout, hosted editor and production builds alone.
  const plugin = {
    name: 'glitchless-humanoit-webmcp',
    enforce: 'pre',
    resolveId(id) { if (id === moduleId) return '\0' + id },
    load(id) {
      if (id === '\0' + moduleId) return bridge + '\nexport const tools=' + JSON.stringify(tools)
    },
    transform(code, id) {
      if (id.split('?')[0] !== settings || !code.includes(hook)) return
      return "import { attach, tools } from '" + moduleId + "'\n" +
        "import { runEditorCommand } from '../../automation/editor.js'\n" +
        code.replace(hook, 'attach(' + hook + ',ctx,tools,runEditorCommand,{div,h,info,button})')
    },
  }
  // Vite's Humanoit plugins resolve a few worker resources relative to cwd.
  process.chdir(root)
  const server = await createServer({
    root, mode: 'backend', configFile: join(root, 'vite.config.js'),
    server: { host: '127.0.0.1', port, strictPort: true, cors: false, open: false },
    plugins: supported ? [plugin] : [],
    logLevel: 'error',
  })
  try {
    await server.listen()
  } catch (error) {
    await server.close()
    throw error
  }
  const origin = 'http://127.0.0.1:' + port
  return {
    url: origin + '/editor.html',
    mcp: 'Use Settings → Integrations → AI assistant (MCP) → Copy instructions for the server, origin and profile.',
    webmcp: supported ? 'Optional in Settings → Integrations → AI assistant (MCP) on supported browsers.' : 'Unsupported editor revision. Use local MCP.',
    stop: 'Stop the local server with Ctrl+C.',
  }
}
