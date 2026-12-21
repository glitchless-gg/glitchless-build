import test from 'node:test'
import assert from 'node:assert/strict'
import { schemas, startEditor } from '../src/editor.mjs'
import { offer } from '../src/webmcp.mjs'

function tab(control) {
  const ctx = { origin: {}, assistant: { control, enabled: true, changes: new EventTarget() } }
  const commands = new Map()
  const api = {
    async registerTool(tool, { signal }) {
      commands.set(tool.name, tool.execute)
      signal.addEventListener('abort', () => commands.delete(tool.name), { once: true })
    },
  }
  const tools = ['humanoit_inspect', 'humanoit_set_controls'].map(name => ({ name }))
  const events = new EventTarget()
  const call = (name) => commands.get('humanoit_' + name)({})
  return { ctx, api, tools, events, call, commands }
}

test('the editor must point at a deliberately selected local checkout', async () => {
  await assert.rejects(startEditor([]), /absolute path/)
  await assert.rejects(startEditor(['--root', '.']), /absolute path/)
  await assert.rejects(startEditor(['--root', process.cwd(), '--port', '0']), /port/)
})

test('WebMCP never inherits files, paid workflows or viewport capture from the native catalog', () => {
  const names = ['inspect', 'open_panel', 'list_controls', 'set_controls', 'get_preview', 'set_preview',
    'set_hair_color', 'set_garment_color', 'capture', 'save_project', 'wizard_update', 'export', 'other']
  const catalog = Object.fromEntries(names.map(key => ['humanoit_' + key, { inputSchema: {} }]))
  const tools = schemas(catalog, { toJSONSchema: () => ({ type: 'object' }) })
  assert.deepEqual(tools.map(t => t.name), names.slice(0, 8).map(name => 'humanoit_' + name))
})

test('inspect-only is explicit and grants never escalate on a permission change', async () => {
  const { ctx, api, tools, events, commands } = tab(false)
  const bridge = offer(ctx, api, tools, (_, access) => ({ access }), events)
  assert.equal(commands.size, 0)
  await bridge.start()
  assert.deepEqual([...commands.keys()], ['humanoit_inspect'])
  const inspect = commands.get('humanoit_inspect')
  assert.equal((await inspect({})).access, 'inspect')
  ctx.assistant.control = true
  ctx.assistant.changes.dispatchEvent(new Event('change'))
  assert.equal(commands.size, 0)
  await assert.rejects(inspect({}), /stopped/)
})

test('an edit requires an idle inspection, is serialized and is cancelled on takeover', async () => {
  const { ctx, api, tools, events, commands, call } = tab(true)
  let busy = true
  const pending = Promise.withResolvers()
  const bridge = offer(ctx, api, tools, (_, access, name, args, options) => {
    assert.equal(access, 'control')
    assert.equal(options.files, false)
    assert.equal(options.capture, false)
    if (name === 'humanoit_inspect') return { busy }
    options.signal.addEventListener('abort', () => pending.reject(Error('cancelled')))
    return pending.promise
  }, events)
  await bridge.start()
  await assert.rejects(call('set_controls'), /inspect/)
  await call('inspect')
  await assert.rejects(call('set_controls'), /inspect/)
  busy = false
  await call('inspect')
  const first = call('set_controls')
  await assert.rejects(call('set_controls'), /Wait/)
  ctx.assistant.linked = true
  ctx.assistant.changes.dispatchEvent(new Event('change'))
  await assert.rejects(first, /cancelled/)
  assert.equal(commands.size, 0)
})

test('switching projects, navigating or disabling MCP invalidates even retained callbacks', async () => {
  for (const event of ['project', 'pagehide', 'disable']) {
    const { ctx, api, tools, events, commands } = tab(true)
    const bridge = offer(ctx, api, tools, () => ({ busy: false }), events)
    await bridge.start()
    const inspect = commands.get('humanoit_inspect')
    if (event === 'project') ctx.origin = {}
    if (event === 'pagehide') events.dispatchEvent(new Event(event))
    if (event === 'disable') ctx.assistant.enabled = false
    await assert.rejects(inspect({}), /stopped/)
    assert.equal(commands.size, 0)
  }
})

test('a partial registration failure removes previously registered tools', async () => {
  const { ctx, api, tools, events, commands } = tab(true)
  const register = api.registerTool
  api.registerTool = (tool, opts) => {
    if (commands.size) throw Error('registration failed')
    return register(tool, opts)
  }
  await assert.rejects(offer(ctx, api, tools, () => {}, events).start(), /registration failed/)
  assert.equal(commands.size, 0)
})
