import { runEditorCommand } from '/src/automation/editor.js'
import { permission } from '/src/automation/protocol.js'
import { openWizard, snapshot, dispatch, approveApparel, subscribe } from '/src/wizard/controller.js'
import { projectStore } from '/src/app/project-catalog.js'
import { isApparel } from '/src/wizard/apparel.js'
import { reviewEvent } from 'virtual:studio-review'

export async function connect(ctx) {
  const token = new URLSearchParams(location.hash.slice(1)).get('studio')
  if (!token) return
  history.replaceState(history.state, '', location.pathname)
  const initial = await openWizard()
  if (initial.started || initial.allowHair || initial.tripo || initial.allowGeneration || initial.revision > 0)
    throw Error('An existing wizard is open. Start a separate local session to keep it intact.')
  const socket = new WebSocket('ws://' + location.host + '/glitchless-studio', 'studio-' + token)
  const control = new AbortController()
  const { signal } = control
  const transfer = {}
  let running = false,
    auto = false,
    authorized = false,
    seenAt,
    unsubscribe
  const inspected = new Set(),
    scans = new Map()
  const readMesh = projectStore.readMesh
  const card = document.createElement('section')
  card.id = 'gl-studio'
  card.style.cssText =
    'margin:auto;position:fixed;inset:0;z-index:10001;width:min(416px,92vw);height:fit-content;max-height:86vh;overflow:auto;padding:20px;border-radius:16px;background:#262321;color:#faf5ee;box-shadow:0 12px 45px #0006;font:14px/1.5 system-ui;box-sizing:border-box'
  const label = document.createElement('strong')
  label.textContent = 'Connecting to Glitchless Build…'
  function button(text, fn) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = text
    b.onclick = fn
    b.style.cssText =
      'cursor:pointer;border:0;border-radius:7px;font:600 13px system-ui;background:#ffc095;color:#381606;padding:9px 13px;margin:6px 5px 0 0'
    return b
  }
  const send = (value) => socket.send(JSON.stringify(value))
  function stop() {
    if (signal.aborted) return
    control.abort()
    socket.close()
    unsubscribe?.()
    scans.clear()
    projectStore.readMesh = readMesh
    card.remove()
    if (ctx.studioStatus) ctx.studioStatus.textContent = 'Disconnected. Your work is still in the editor.'
  }
  card.append(label, button('Cancel', stop))
  document.body.append(card)
  window.addEventListener('pagehide', stop, { once: true })
  socket.onclose = stop
  const file = ({ data, mimeType, name }) =>
    new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: mimeType })
  async function start(data) {
    if (authorized || signal.aborted) return
    try {
      if (snapshot() !== initial) throw Error('Wizard changed. Relaunch with a fresh tab.')
      const files = data.images.map(file)
      const state = await dispatch({ type: 'start', text: data.brief, files })
      signal.throwIfAborted()
      auto = data.autoReview
      authorized = true
      // A virtual mesh slot can read only assets supplied to this session.
      projectStore.readMesh = async (name) => {
        if (!scans.has(name)) throw Error('Attach this session’s GLB first.')
        return scans.get(name)
      }
      unsubscribe = subscribe(() => {
        if (snapshot()?.id !== initial.id) stop()
      })
      ctx.studioStatus = document.createElement('div')
      ctx.studioStatus.style.cssText =
        'padding:5px 12px;background:#302824;color:#fff;font:13px system-ui;display:flex;align-items:center;flex-wrap:wrap;gap:6px'
      const status = document.createElement('span')
      const update = () =>
        (status.textContent =
          (auto ? 'Agent reviews' : 'Manual reviews') + ' · Local only · Paid services off')
      update()
      ctx.studioStatus.append(status)
      if (auto)
        ctx.studioStatus.append(
          button('Review myself', (e) => {
            auto = false
            update()
            e.currentTarget.remove()
            send({ mode: false })
          }),
        )
      ctx.studioStatus.append(button('Disconnect agent', stop))
      card.remove()
      await ctx.newHuman()
      send({ ready: state.id, auto })
    } catch (e) {
      label.textContent = e.message
    }
  }
  function offer(data) {
    label.textContent =
      'New Human  ·  ' + data.images.length + ' reference' + (data.images.length === 1 ? '' : 's')
    const brief = document.createElement('p')
    brief.style.overflowWrap = 'anywhere'
    brief.textContent = data.brief
    const strip = document.createElement('div')
    for (const image of data.images) {
      const img = document.createElement('img')
      img.src = 'data:' + image.mimeType + ';base64,' + image.data
      img.style.cssText =
        'width:58px;height:72px;object-fit:contain;background:#1114;border-radius:6px;margin:0 4px 4px 0'
      img.alt = image.name
      strip.append(img)
    }
    const note = document.createElement('p')
    note.textContent =
      'Allow the agent to edit this character, read references, attach supplied meshes and capture views until disconnected. ' +
      (data.autoReview ? 'The agent can approve reviewed stages. ' : 'You review each stage. ') +
      'Paid services and project file access stay off.'
    card.replaceChildren(
      label,
      brief,
      strip,
      note,
      button(data.autoReview ? 'Start with agent reviews' : 'Start with manual reviews', (e) => {
        e.currentTarget.disabled = true
        void start(data)
      }),
      button('Cancel', stop),
    )
  }
  async function command(method, input) {
    const current = snapshot()
    if (!authorized || signal.aborted || current.id !== initial.id) throw Error('Disconnected.')
    if (current.allowHair || current.tripo || current.allowGeneration) throw Error('Paid providers must stay off.')
    if (method === 'attach') {
      if (!['head.glb', 'body.glb'].includes(input.name) || scans.has(input.name))
        throw Error('Choose a fresh head or body slot.')
      scans.set(input.name, file(input))
      return { file: input.name, sessionOnly: true }
    }
    if (method === 'review') {
      const event = reviewEvent(current, input, seenAt === current.revision ? inspected : new Set(), auto)
      const next = await (isApparel(event.nodeId) || ['assembly', 'result'].includes(event.nodeId)
        ? approveApparel(ctx, current, event)
        : dispatch({ ...event, studioRevision: current.revision }))
      const item = ctx.studioStatus.querySelector('[data-review]') ?? document.createElement('span')
      item.dataset.review = 'last'
      item.style.cssText = 'max-width:40ch;overflow:hidden;white-space:nowrap;text-overflow:ellipsis'
      item.title = input.reason
      item.textContent = 'Agent approved ' + event.nodeId + ' · ' + input.reason
      ctx.studioStatus.append(item)
      return {
        nodeId: event.nodeId,
        revision: next.revision,
        decision: next.nodes[event.nodeId].status,
        reviewedBy: 'agent',
        reason: input.reason,
      }
    }
    if (
      method === 'humanoit_wizard_update' &&
      ['scan', 'generate', 'fitHair', 'approve', 'acceptDraft'].includes(input.event?.type)
    )
      throw Error('Unavailable in local mode.')
    if (input.wizardId && input.wizardId !== initial.id) throw Error('Wrong wizard.')
    const mesh = [
      'humanoit_head_overview',
      'humanoit_fit_head',
      'humanoit_apply_head_fit',
      'humanoit_verify_head',
      'humanoit_fit_mesh',
      'humanoit_apply_fit',
    ].includes(method)
    if (permission(method, input) === 'files' && !mesh)
      throw Error('Project files are disabled in local mode.')
    const result = await runEditorCommand(ctx, 'control', method, input, {
      capture: true,
      files: mesh,
      signal,
      transfer,
    })
    if (method === 'humanoit_wizard_image' && current === snapshot()) {
      if (seenAt !== current.revision) {
        inspected.clear()
        seenAt = current.revision
      }
      inspected.add(input.imageId)
    }
    return result
  }
  socket.onmessage = async (e) => {
    const { id, method, input } = JSON.parse(e.data)
    if (method === 'offer') return offer(input)
    if (running) return send({ id, error: 'The editor is busy.' })
    running = true
    try {
      const result = await command(method, input)
      if (!signal.aborted) send({ id, result })
    } catch (e) {
      if (!signal.aborted) send({ id, error: e.message })
    } finally {
      running = false
    }
  }
}
