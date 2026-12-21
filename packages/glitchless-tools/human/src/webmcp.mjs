// One explicit, temporary grant per tab. Local MCP retains exclusive use once
// linked. Do not expose project files, captures, imports or paid jobs in the page.
const active = new WeakMap()

export function offer(ctx, api, tools, dispatch, tab = window) {
  const session = ctx.assistant
  const control = session.control
  const project = ctx.origin
  const lifetime = new AbortController()
  const { signal } = lifetime
  let inspected = false
  let busy = false
  const valid = () => !signal.aborted && session.enabled && !session.linked && !session.paired &&
    session.control === control && ctx.origin === project
  function stop() {
    if (signal.aborted) return
    lifetime.abort()
    active.delete(session)
    session.changes.dispatchEvent(new Event('change'))
  }
  const guard = () => {
    if (valid()) return
    stop()
    throw Error('Browser tools stopped. Check the current project and permissions in Settings.')
  }
  async function start() {
    guard()
    if (active.has(session)) throw Error('Browser tools are already active.')
    active.set(session, stop)
    session.changes.addEventListener('change', () => { if (!valid()) stop() }, { signal })
    tab.addEventListener('pagehide', stop, { once: true, signal })
    try {
      for (const tool of tools) {
        const { name } = tool
        if (!control && name !== 'humanoit_inspect') continue
        const execute = async (args, client) => {
          guard()
          if (busy) throw Error('Wait for the current editor command.')
          if (name !== 'humanoit_inspect' && !inspected) throw Error('Call humanoit_inspect first with Settings closed.')
          const cancel = client?.signal ?? client
          const job = cancel instanceof AbortSignal ? AbortSignal.any([signal, cancel]) : signal
          job.throwIfAborted()
          busy = true
          try {
            const result = await dispatch(ctx, control ? 'control' : 'inspect', name, args, {
              signal: job, capture: false, files: false,
            })
            guard()
            if (name === 'humanoit_inspect') inspected = !result.busy
            return result
          } catch (error) {
            inspected = false
            throw error
          } finally {
            busy = false
          }
        }
        await api.registerTool({ ...tool, execute }, { signal })
        guard()
      }
    } catch (error) {
      stop()
      throw error
    }
  }
  return { start, stop }
}

export function attach(page, ctx, tools, dispatch, { div, h, info, button }) {
  const api = document.modelContext
  const session = ctx.assistant
  if (!api?.registerTool || ctx.wizardHandoff) return page
  const hint = info('')
  const toggle = button('Enable browser tools', async () => {
    const stop = active.get(session)
    if (stop) return stop()
    toggle.disabled = true
    try {
      await offer(ctx, api, tools, dispatch).start()
      refresh()
    } catch {
      refresh()
      hint.textContent = 'Browser tools could not start. Use Copy instructions to pair a local assistant.'
    }
  }, 'Globe', 'secondary')
  toggle.style.flexShrink = '0'
  function refresh() {
    const enabled = active.has(session)
    toggle.lastElementChild.textContent = enabled ? 'Stop browser tools' : 'Enable browser tools'
    toggle.disabled = !session.enabled || session.linked || session.paired
    hint.textContent = !session.enabled ? 'Enable MCP first. Browser tools stay off until you enable them here.'
      : session.linked || session.paired ? 'This project is paired with a local assistant.'
      : (enabled ? 'On for this tab. ' : '') + (session.control
        ? 'Let a browser agent inspect and edit sliders, lighting and colors. No files or captures.'
        : 'Let a browser agent inspect this tab. Turn on Allow editor control for edits.')
  }
  const row = div('setting-row', div('', h('h3', '', 'Browser tools (WebMCP)'), hint), toggle)
  row.style.flexWrap = 'wrap'
  row.firstElementChild.style.flex = '1 1 230px'
  page.content.append(row)
  const dispose = page.dispose
  page.dispose = () => { session.changes.removeEventListener('change', refresh); dispose() }
  session.changes.addEventListener('change', refresh)
  refresh()
  return page
}
