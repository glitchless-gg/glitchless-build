import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import pins from './humanoit.json' with { type: 'json' }

export const wizardRuntime = new URL('../runtime/wizard/', import.meta.url)
const hosted = 'https://humanoit.dev'
const previewJobs = {
  'body-front': ['body-front', 'body-side'],
  'body-back': ['body-back'],
  'dressed-front': ['dressed-front', 'dressed-side'],
  'dressed-back': ['dressed-back'],
  face: ['face-front', 'face-side'],
  hair: ['hair-front', 'hair-side'],
}
const parts = ['body', 'head', 'hair', 'clothing']
const stages = ['ideation', 'previews', ...parts, 'assembly', 'result']
const active = (node) => ['ready', 'working', 'error'].includes(node?.status) && !node.job
const approved = (node) => node.status === 'approved' || (node.status === 'done' && !parts.includes(node.id))
const notice =
  'With Tripo enabled, approving previews can automatically start a paid Head scan. Check the settings before approval. Never resubmit a pending job.'

function uuid(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))
    throw Error('Use the wizard ID or profile UUID from this editor.')
  return value
}
function origin(value = hosted) {
  const url = URL.parse(value)
  if (
    url?.origin !== value ||
    !(
      value === hosted ||
      (['http:', 'https:'].includes(url.protocol) &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw Error(
      'Use https://humanoit.dev or the exact trusted loopback editor origin without a trailing slash.',
    )
  return value
}

export async function wizardSetup(wizardId) {
  const info = {
    ...pins.wizard,
    editor: hosted,
    workflow: 'For a new session use studio with brief and references. Use wizard for existing pairings or native guides.',
    studio: 'glitchless-human studio --reference IMAGE --brief TEXT [--auto-review]. Reuse existing provider connections for authorized work. No keys or copied instructions.',
    guide: 'realistic-humans/wizard.md',
    access:
      'Native pairing only. Enable MCP with control and captures for this tab. Enable project files only for requested saves or scans. Keep provider keys in the Companion.',
    mcp: { command: 'glitchless-human', args: ['wizard-mcp', hosted], resource: 'humanoit://wizard' },
    build:
      'For an existing native session use the game’s humanoit_pair with the fresh editor code and wizardId once, then glitchless_human with action wizard and that wizardId. Use guide or schema to discover instructions and tools.',
    billing: notice,
    offline: 'Use make with a recipe or 2–6 authorized photos for local generation.',
  }
  if (wizardId !== undefined) info.next = { action: 'wizard', wizardId: uuid(wizardId) }
  try {
    const meta = JSON.parse(await readFile(new URL('package.json', wizardRuntime), 'utf8'))
    if (meta.commit !== pins.wizard.commit || meta.version !== pins.wizard.version)
      throw Error('Wizard build mismatch. Restore the prepared kit.')
    return { ...info, prepared: true, tools: meta.tools, guides: meta.guides }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return {
      ...info,
      prepared: false,
      setup: 'Use the prepared kit or run prepare_wizard.mjs on the pinned editor checkout.',
    }
  }
}

// A read-only projection of the editor graph. Never infer user sign-off from the existence of an image.
export function planWizard(poll, wizardId = poll?.id) {
  const id = uuid(wizardId)
  const { revision, state } = poll ?? {}
  if (id !== poll.id || !Number.isSafeInteger(revision) || revision < 0)
    throw Error('Wrong wizard ID or revision. Poll the active wizard again.')
  const plan = { wizardId: id, revision, poll: { wizardId: id, since: revision, waitMs: 25000 } }
  if (state === undefined) return { ...plan, phase: 'unchanged' }
  const nodes = state?.nodes
  if (
    state?.id !== id ||
    state.revision !== revision ||
    typeof state.started !== 'boolean' ||
    typeof state.paused !== 'boolean' ||
    !stages.every(
      (key) => nodes?.[key]?.id === key && typeof nodes[key].status === 'string' && nodes[key].outputs,
    )
  )
    throw Error('Expected a matching full Humanoit wizard poll snapshot.')
  if (!state.started || state.paused) return { ...plan, phase: state.paused ? 'paused' : 'start-in-editor' }
  const list = Object.values(nodes)
  plan.review = list.filter((n) => n.status === 'review').map((n) => n.id)
  plan.jobs = list.filter((n) => n.job).map((n) => ({ nodeId: n.id, job: n.job }))
  plan.revise = list.filter((n) => n.decision === 'rejected' && active(n)).map((n) => n.id)
  if (state.tripo) plan.billing = notice
  const { ideation, previews, head, assembly, result } = nodes
  if (!approved(ideation)) {
    if (!active(ideation)) return { ...plan, phase: 'wait' }
    if (ideation.status === 'ready' && !ideation.outputs.master && !ideation.decision)
      return {
        ...plan,
        phase: 'begin',
        update: {
          wizardId: id,
          revision,
          event: {
            type: 'progress',
            nodeId: 'ideation',
            status: 'working',
            summary: 'Reviewing your references and brief',
          },
        },
      }
    return {
      ...plan,
      phase: 'ideation',
      next: ideation.outputs.master
        ? 'Compare master against the brief and latest feedback, revise if needed and submit for review.'
        : 'Read the brief and references. Publish a full-length master for review.',
    }
  }
  if (!approved(previews)) {
    const missing = Object.values(previewJobs)
      .flat()
      .filter((slot) => !previews.outputs[slot])
    const jobs = Object.entries(previewJobs)
      .filter(([, slots]) => slots.some((slot) => missing.includes(slot)))
      .map(([job]) => job)
    return {
      ...plan,
      phase: active(previews) ? 'previews' : 'wait',
      missing,
      ...(active(previews) &&
      !previews.decision &&
      previews.status !== 'error' &&
      state.allowGeneration &&
      jobs.length
        ? { nextJob: jobs[0] }
        : {}),
    }
  }
  if (!parts.every((key) => approved(nodes[key]))) {
    const ready = [
      ...parts,
      ...Object.keys(nodes).filter((id) => id.startsWith('apparel-') && active(nodes.clothing)),
    ].filter((key) => active(nodes[key]))
    return {
      ...plan,
      phase: ready.length ? 'fit' : 'wait',
      ready,
      head: head.nextStep,
      ...(active(head)
        ? {
            headMode: head.scanFile
              ? 'reuse-scan'
              : head.scanId
                ? 'recover-scan'
                : state.tripo
                  ? 'check-scan'
                  : 'fitPhotos',
          }
        : {}),
    }
  }
  if (!approved(assembly)) return { ...plan, phase: active(assembly) ? 'assembly' : 'wait' }
  return { ...plan, phase: approved(result) ? 'complete' : active(result) ? 'result' : 'wait' }
}

export async function wizard(args) {
  const { values } = parseArgs({
    args,
    options: { 'wizard-id': { type: 'string' }, state: { type: 'string' } },
  })
  if (values.state === undefined) return wizardSetup(values['wizard-id'])
  const file = await stat(values.state)
  if (!file.isFile() || file.size > 16 * 1024 * 1024)
    throw Error('Choose a wizard poll JSON file up to 16 MiB.')
  let data
  try {
    data = JSON.parse(await readFile(values.state, 'utf8'))
  } catch {
    throw Error('Expected a Humanoit wizard poll JSON file.')
  }
  return planWizard(data, values['wizard-id'])
}

// Preserve stdout for MCP protocol traffic, including during startup and shutdown.
export async function serveWizard(args) {
  const { values, positionals } = parseArgs({
    args,
    options: { profile: { type: 'string' } },
    allowPositionals: true,
  })
  if (positionals.length > 1) throw Error('Use wizard-mcp [ORIGIN] [--profile=UUID].')
  const entry = new URL('mcp/server.mjs', wizardRuntime)
  process.argv = [
    process.execPath,
    fileURLToPath(entry),
    origin(positionals[0]),
    ...(values.profile ? ['--profile=' + uuid(values.profile)] : []),
  ]
  await import(entry)
}

export async function createWizardSession() {
  const { createBridge, discovery, guidePaths, pairInput } = await import(
    new URL('bridge.mjs', wizardRuntime)
  )
  const catalog = discovery(() => {})
  // A live catalog can describe newer commands. Use only methods reviewed with this bridge.
  const supported = new Set(catalog.tools.map((tool) => tool.name))
  let bridge, boundId
  const close = () => {
    bridge?.close()
    bridge = undefined
    boundId = undefined
    catalog.reset()
  }
  return {
    close,
    async pair({ wizardId, code, port, origin: editor }, signal) {
      if (bridge) throw Error('Close the previous wizard connection before pairing.')
      const id = uuid(wizardId)
      const pair = pairInput.safeParse({ code, port })
      if (!pair.success) throw Error('Check the fresh Humanoit pairing instructions and port.')
      const connection = createBridge(origin(editor), undefined, catalog)
      bridge = connection
      try {
        await connection.pair(code, signal, pair.data.port)
        await catalog.ready
        if (bridge !== connection) throw Error('Pairing was cancelled.')
        boundId = id
        return { connected: true, wizardId: id, sessionOnly: true }
      } catch (error) {
        if (bridge === connection) close()
        throw error
      }
    },
    async request(args, signal) {
      if (args.guide !== undefined) {
        const name = args.guide
        if (!Object.hasOwn(guidePaths, name))
          throw Error('Choose one guide from ' + Object.keys(guidePaths).join(', ') + '.')
        const text = Object.hasOwn(catalog.guides ?? {}, name)
          ? catalog.guides[name]
          : await readFile(new URL(guidePaths[name], wizardRuntime), 'utf8')
        return { guide: name, text }
      }
      if (args.schema !== undefined) {
        if (args.schema === 'list')
          return {
            tools: catalog.tools.map((t) => t.name).filter((name) => supported.has(name)),
            guides: Object.keys(guidePaths),
          }
        const tool = catalog.tools.find((t) => t.name === args.schema)
        if (!tool || !supported.has(tool.name)) throw Error('Unknown editor tool. Use schema list.')
        return tool
      }
      if (args.method === 'close') {
        close()
        return { connected: false }
      }
      if (!args.wizardId && !args.method) return wizardSetup()
      if (!bridge || !boundId || uuid(args.wizardId) !== boundId)
        throw Error('Use humanoit_pair for this wizardId in this game first.')
      if (args.method && !supported.has(args.method)) throw Error('Unknown editor tool. Use schema list.')
      const current = bridge
      const call = (method, input) => current.call(method, input, signal)
      return runEditor(call, boundId, args)
    },
  }
}

// The native bridge validates against the paired tab. Build also checks scope, the current
// revision and spend intent. No writes are retried and no image is sent just by polling.
export async function runEditor(
  call,
  wizardId,
  { method = 'humanoit_wizard_poll', input = {}, confirmPaid },
) {
  const inspect = await call('humanoit_inspect', {})
  if (method === 'humanoit_inspect') return inspect
  if (
    inspect.access !== 'control' ||
    !inspect.capture ||
    (inspect.busy &&
      !['humanoit_wizard_poll', 'humanoit_garment_bake_status', 'humanoit_cancel_garment_bake'].includes(
        method,
      ))
  )
    throw Error('Use an idle Humanoit tab with control and capture enabled.')
  if ([input.wizardId, input.wizard?.wizardId].some((id) => id !== undefined && id !== wizardId))
    throw Error('Wrong wizard ID.')
  if (method === 'humanoit_wizard_poll') {
    const data = await call(method, { ...input, wizardId })
    const plan = planWizard(data, wizardId)
    if (plan.headMode === 'check-scan' && !inspect.files) plan.headMode = 'project-files-needed'
    return { ...data, plan }
  }
  if (method === 'humanoit_wizard_image') return call(method, { ...input, wizardId })
  const current = await call('humanoit_wizard_poll', { wizardId })
  const plan = planWizard(current, wizardId)
  if (['unchanged', 'start-in-editor', 'paused'].includes(plan.phase))
    throw Error('Resume the wizard and poll again before editing.')
  const { state, revision } = current
  const { event } = input
  if (['humanoit_wizard_update', 'humanoit_wizard_publish'].includes(method)) {
    if (input.revision !== revision) throw Error('Stale revision. Poll and recheck feedback before editing.')
    if (method === 'humanoit_wizard_update') {
      if (['generate', 'scan'].includes(event?.type)) {
        const node = state.nodes[event.nodeId]
        if (!confirmPaid)
          throw Error('Get explicit approval for this paid provider request before setting confirmPaid.')
        if (!active(node) || node.scanFile) throw Error('Check the node and reuse its existing job or scan.')
        if (event.type === 'generate' ? !state.allowGeneration : !state.tripo || !inspect.files)
          throw Error('Check provider permission and project files in Humanoit.')
      }
      if (event?.type === 'fitHair' && !state.allowHair) throw Error('Local research hair requires opt-in.')
      if (event?.status === 'done' && event.nodeId !== 'assembly')
        throw Error('Submit for artist review. Only Assembly uses done.')
    }
    return call(method, { ...input, wizardId })
  }
  // Project switches and downloads belong to the artist. Saves require a named copy
  // or the exact working filename, plus Humanoit project file access.
  if (['humanoit_open_project', 'humanoit_export'].includes(method))
    throw Error('Use the editor for project switches and exports.')
  if (method === 'humanoit_save_project' && (!inspect.files || !(input.name || input.expectedFile)))
    throw Error('Enable project files and use a new working name or the verified expectedFile.')
  if (method === 'humanoit_head_overview') return call(method, { ...input, wizardId })
  return call(method, input)
}
