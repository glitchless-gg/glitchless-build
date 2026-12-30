import { gnmStatus, installGnm, requireGnm, refineGnm, gnmNotice } from './gnm/local.mjs'
import { mkdirSync, readFileSync, existsSync, writeFileSync, cpSync, rmSync } from 'node:fs'
import { segmentReady } from './photo/segment.mjs'
import { photoReady, maxPhotos } from './photo/detect.mjs'
import { actionNames, lateralNames } from './action-presets.mjs'
import { wardrobe, wardrobePresets } from './wardrobe/presets.mjs'
import { parseArgs } from 'node:util'
import { join, resolve, extname } from 'node:path'

import { checkDialogue, speechShapes } from './dialogue.mjs'

import { readAudio } from './audio.mjs'
import { emotions, readTags } from './emotion.mjs'
import { analyzeVoice } from './voice.mjs'

// Use the file beside this recording only. A renamed Build take must
// retain its hash, so a replacement recording cannot inherit stale acting.
export function voiceOptions(values, track) {
  const automatic = !values.tags && (!values.emotion || values.emotion === 'auto')
  let file = values.tags
  if (automatic && !values['no-sidecar']) {
    const stem = values.audio.slice(0, values.audio.length - extname(values.audio).length)
    file = [stem + '.tags.json', values.audio + '.tags.json'].find((f) => existsSync(f))
  }
  let tags = readTags(file)
  if (tags?.audioSha256 && tags.audioSha256 !== track.sha256)
    throw Error(
      'This timing file belongs to a different recording. Use its original audio or remove the stale sidecar.',
    )
  if (tags?.text && !/\[[^\]]+\]/.test(tags.text) && !tags.alignment?.characters?.includes('[')) tags = null
  return { tags, emotion: values.emotion }
}

const pack = new URL('../runtime/momentum.fmr', import.meta.url)
const defaults = {
  name: 'Courier',
  look: 'sport',
  features: {},
  body: { height: 178 },
  skin: '#b97752',
  hair: '#271e1c',
  iris: '#625039',
  suit: '#294363',
  accent: '#ff652b',
  cut: 'crop',
  stubble: 0.25,
  clips: ['Idle', 'Reach'],
}
const movement = ['Walk', 'Run', 'Jump', 'Leap', ...lateralNames]
const looks = ['sport', 'ren', 'imani', 'mack', 'custom', 'photo']
const faceControls = { jaw: 0, cheeks: 0, noseWidth: 0, noseDepth: 0, lips: 0 }
const cuts = ['crop', 'buzz', 'shaved', 'layers']
const recipeFields = { ...defaults, dialogue: null, wardrobe: null, tips: null, drop: null, sweep: null }

function object(value, fields, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(label + ' must be an object')
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) throw Error('Unknown ' + label + ' field: ' + key)
  }
}

export function recipe(input, limits, custom = []) {
  object(input, recipeFields, 'recipe')
  const baseSkin = { mack: '#885137', ren: '#bc835e', imani: '#995333' }[input.look] ?? defaults.skin
  const spec = { ...defaults, skin: baseSkin, ...input }
  if (Object.hasOwn(input, 'wardrobe')) spec.wardrobe = wardrobe(input.wardrobe)
  if (
    typeof spec.name !== 'string' ||
    !spec.name.trim() ||
    spec.name.length > 80 ||
    /[\x00-\x1f]/.test(spec.name)
  )
    throw Error('Use a short character name (1–80 characters).')
  object(spec.body, limits, 'body')
  for (const [id, value] of Object.entries(spec.body)) {
    const { min, max } = limits[id]
    if (!Number.isFinite(value) || value < min || value > max)
      throw Error(id + ' must be a number from ' + min + ' to ' + max)
  }
  spec.body = { ...defaults.body, ...spec.body }
  for (const key of ['skin', 'hair', 'iris', 'suit', 'accent', ...('tips' in spec ? ['tips'] : [])]) {
    if (typeof spec[key] !== 'string' || !/^#[\da-f]{6}$/i.test(spec[key]))
      throw Error('Use #RRGGBB for ' + key)
  }
  if (!looks.includes(spec.look)) throw Error('Choose a look from ' + looks.join(', '))
  object(spec.features, faceControls, 'features')
  for (const [key, v] of Object.entries(spec.features)) {
    if (!Number.isFinite(v) || Math.abs(v) > 1) throw Error(key + ' must be a number from -1 to 1')
  }
  if ('drop' in spec && !(Number.isFinite(spec.drop) && spec.drop >= 0.4 && spec.drop <= 1.75))
    throw Error('Choose a hair drop between 0.4 and 1.75')
  if ('sweep' in spec && ![-1, 1].includes(spec.sweep)) throw Error('Choose a hair sweep of -1 or 1')
  if (!cuts.includes(spec.cut)) throw Error('Choose a cut from ' + cuts.join(', '))
  if (!(Number.isFinite(spec.stubble) && spec.stubble >= 0 && spec.stubble <= 1))
    throw Error('Use a stubble strength between 0 and 1.')
  if (Object.hasOwn(spec, 'dialogue')) checkDialogue(spec.dialogue)
  if (
    !Array.isArray(spec.clips) ||
    !spec.clips.every(
      (name) =>
        defaults.clips.includes(name) ||
        movement.includes(name) ||
        actionNames.includes(name) ||
        custom.includes(name) ||
        (name === 'Dialogue' && spec.dialogue),
    ) ||
    new Set(spec.clips).size !== spec.clips.length
  )
    throw Error(
      'Use distinct clips from ' +
        [...defaults.clips, ...movement, ...actionNames, ...custom].join(', ') +
        ' or supply --motion NAME=FILE again.',
    )
  if (spec.dialogue) spec.clips = ['Dialogue', ...spec.clips.filter((c) => c !== 'Dialogue')]
  return spec
}

export async function run(args) {
  if (args[0] === 'performances' && !args.includes('--help') && !args.includes('-h')) {
    return (await import('./performances.mjs')).bakePerformances(args.slice(1))
  }
  if (args[0] === 'studio' && !args.includes('--help') && !args.includes('-h')) {
    return (await import('./studio.mjs')).studioCLI(args.slice(1))
  }
  if (args[0] === 'wizard' && !args.includes('--help') && !args.includes('-h')) {
    const { wizard } = await import('./wizard.mjs')
    return wizard(args.slice(1))
  }
  if (args[0] === 'check-updates' && !args.includes('--help') && !args.includes('-h')) {
    const { checkUpdates } = await import('./check-updates.mjs')
    return checkUpdates(args.slice(1))
  }
  if (args[0] === 'verify-head' && !args.includes('--help') && !args.includes('-h')) {
    if (!existsSync(pack)) throw Error('Missing runtime. Use the prepared Glitchless Human kit.')
    const { verifyHead } = await import('./photo/verify-head.mjs')
    return verifyHead(args.slice(1))
  }
  if (args[0] === 'portrait' && !args.includes('--help') && !args.includes('-h')) {
    const { exportPortrait } = await import('./pack-portrait.mjs')
    return exportPortrait(args.slice(1))
  }
  if (args[0] === 'groom' && !args.includes('--help') && !args.includes('-h')) {
    const { exportGroom } = await import('./pack-groom.mjs')
    return exportGroom(args.slice(1))
  }
  if (args[0] === 'editor' && !args.includes('--help') && !args.includes('-h')) {
    const { startEditor } = await import('./editor.mjs')
    return startEditor(args.slice(1))
  }
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      web: { type: 'boolean' },
      unreal: { type: 'boolean' },
      locomotion: { type: 'boolean' },
      actions: { type: 'boolean' },
      sword: { type: 'boolean' },
      'sword-cuts': { type: 'string' },
      travel: { type: 'boolean' },
      motion: { type: 'string', multiple: true },
      blender: { type: 'boolean' },
      identity: { type: 'string' },
      gnm: { type: 'boolean' },
      photo: { type: 'string', multiple: true },
      glasses: { type: 'string' },
      shirt: { type: 'boolean' },
      'head-scan': { type: 'string' },
      dialogue: { type: 'string' },
      audio: { type: 'string' },
      gaze: { type: 'string' },
      emotion: { type: 'string' },
      tags: { type: 'string' },
      'no-sidecar': { type: 'boolean' },
      soundtrack: { type: 'string' },
      recipe: { type: 'string' },
      garment: { type: 'string' },
      wardrobe: { type: 'string' },
      cloth: { type: 'boolean' },
      'no-cloth': { type: 'boolean' },
      tails: { type: 'boolean' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const [command] = positionals
  const ready = existsSync(pack)
  if (values.help || !args.length)
    return {
      commands: [
        'describe',
        'gnm-status',
        'install-gnm',
        'performances --source lines.json --out NEW_DIRECTORY',
        'studio --reference IMAGE [--reference IMAGE] --brief TEXT [--auto-review]',
        'studio --session ID [--method METHOD --input JSON --source FILE]',
        'studio --status | --configure --root EDITOR [--data HOME]',
        'wizard [--wizard-id UUID] [--state POLL.json]',
        'wizard-mcp [ORIGIN] [--profile=UUID]',
        'check-updates [--offline] [--root ABSOLUTE_HUMANOIT_CHECKOUT]',
        'verify-head --source CANDIDATE.glb --baseline BEFORE.glb [--head-scan REGISTERED.json] --out NEW_DIRECTORY',
        'portrait [--source LOOK.json] --out NEW_DIRECTORY',
        'groom --source EXTRACTED_RUNTIME_DATA --out NEW_DIRECTORY',
        'editor --root ABSOLUTE_HUMANOIT_CHECKOUT [--port 5848]',
        'make --photo FRONT --photo SECOND [--photo EXTRA ...] [--head-scan REGISTERED.json | --gnm] --out NEW_DIRECTORY [--glasses auto|black|off] [--shirt] [--web] [--unreal] [--blender]',
        'analyze --audio FILE [--gaze camera|left|right] [--tags FILE | --no-sidecar] [--emotion auto|off|STYLE]',
        'make --out NEW_DIRECTORY [--recipe FILE_OR_-] [--garment panels.json] [--wardrobe ranger|civic|rain|guild|boxing|athletic] [--cloth | --no-cloth] [--tails] [--web] [--unreal] [--blender] [--locomotion] [--actions] [--sword] [--sword-cuts FILE.json] [--motion NAME=FILE[#ACTION]] [--travel] [--identity DIRECTORY] [--dialogue FILE] [--audio FILE] [--gaze camera|left|right] [--soundtrack FILE] [--tags FILE | --no-sidecar] [--emotion auto|off|STYLE]',
      ],
      ready,
    }
  if (['gnm-status', 'install-gnm'].includes(command)) {
    if (args.length !== 1) throw Error('Use ' + command + ' alone, without game inputs.')
    return command === 'gnm-status' ? gnmStatus() : installGnm()
  }
  if (positionals.length !== 1 || !['describe', 'make', 'analyze'].includes(command))
    throw Error('Expected describe, wizard, wizard-mcp, check-updates, verify-head, editor, groom, portrait, analyze or make. Run with --help for usage.')
  if (
    values.photo &&
    (command !== 'make' || values.photo.length < 2 || values.photo.length > maxPhotos || values.identity)
  )
    throw Error('Use make with 2 to ' + maxPhotos + ' --photo arguments, without --identity.')
  if (values.gnm) {
    if (!values.photo || values['head-scan'] !== undefined)
      throw Error('Use --gnm with make and photos, without --head-scan.')
    requireGnm()
  }
  if (values['head-scan'] !== undefined && !values.photo) throw Error('--head-scan requires --photo inputs.')
  if ((values.shirt || values.glasses !== undefined) && !values.photo)
    throw Error('--shirt and --glasses require photos.')
  if (values.glasses !== undefined && !['auto', 'black', 'off'].includes(values.glasses))
    throw Error('Choose --glasses auto, black or off.')
  if ((values.tags || values.emotion) && (!values.audio || values.dialogue))
    throw Error('Use --tags or --emotion with --audio and without a manual --dialogue.')
  if (values.tags && values.emotion && values.emotion !== 'auto')
    throw Error('Use --tags with automatic emotion or choose a single --emotion.')
  if (values.emotion !== undefined && !['auto', 'off', ...emotions].includes(values.emotion))
    throw Error('Unknown emotion. Run describe to see the supported choices.')
  if (values.gaze && (!values.audio || values.dialogue))
    throw Error('--gaze requires --audio without manual --dialogue.')
  if (command === 'analyze') {
    if (!values.audio) throw Error('Provide --audio with a local voice file.')
    const track = await readAudio(values.audio)
    return (await analyzeVoice(track, values.gaze, voiceOptions(values, track))).dialogue
  }
  if (!ready)
    throw Error('Missing runtime. Run prepare.py with Python 3.11+ and NumPy or use the offline kit.')
  const { controls, loadBody } = await import('../runtime/body/index.js')
  const limits = Object.fromEntries(controls.map(({ id, min, max }) => [id, { min, max }]))
  if (command === 'describe')
    return {
      ready,
      unrealKit: 'Use make --unreal to include the UE 5.9 wardrobe importer and a fixed-step performance recorder.',
      wizard: await (await import('./wizard.mjs')).wizardSetup(),
      updates: 'check-updates compares the kit with Humanoit on GitHub. Add --offline for local pins only.',
      defaults,
      cuts,
      layeredHair: 'With cut layers set drop 0.4–1.75 for length (0.5 jaw, 1.7 collar), sweep -1 or 1 for the part side and tips #RRGGBB for lighter ends.',
      portrait: {
        source: 'Optional Humanoit look or project JSON. Only nine numeric skin and eye controls are copied.',
        command: 'portrait --source look.json --out Finish',
        targets: 'Three.js and Unreal skin, refracted irises, lid shadows and soft reflections. Read skin-eyes.md before binding.',
      },
      groom: {
        source: 'Extracted Humanoit Hair Studio Runtime data with a v1 locks manifest',
        web: 'groom --source HairBake --out HairWeb produces strands.bin and groom.mjs for existing skinned cards. Keep locks/frames for directional shading.',
        unreal: 'Import a separate Unreal groom ABC with unreal/import_groom.py. Use groom.json and groom_material.py for the Hair material. For strand separation, lash coverage, motion shimmer and in-game FPS, read groom-unreal.md and compare groom-close.json with the original.',
      },
      looks,
      performances: 'Use performances --source lines.json --out NEW_DIRECTORY for every clip in {clips:{id:{file, mood?, tags?, words?}}}. Load lines.mjs and speech-layer.mjs with a speaking rig.',
      wardrobe: {
        presets: wardrobePresets.map((preset) => wardrobe({ preset })),
        garment: 'Add --garment panels.json for custom layers or gear. See realistic-humans/wardrobe.md. Use the same recipe and rest pose.',
        activewear: 'Fit either boxing or athletic using neckDrop 9–19, strapWidth 4–11 and shortsLength 22–48 in template cm. Choose stripe plain, twin or chevron. No cloth simulation for fitted cuts.',
        fit: ['close', 'regular', 'relaxed'],
        wear: [0, 1],
        cloth: 'Boolean. Simulate the hem and sleeves. Add tails for ranger or guild.',
        dyes: 'outer, under and trim use #RRGGBB',
      },
      features: { defaults: faceControls, min: -1, max: 1 },
      photos: {
        ready: photoReady(),
        gnm: gnmStatus(),
        hairSegmentation: photoReady() && segmentReady(),
        multiView: 'Two or more clear, distinct angles. Inspect geometry.alignment in fit.json.',
        hairFit:
          'Show the whole crown in front and the temples in another photo. A true profile can also guide depth.',
        minCount: 2,
        headReview: 'Whole-head detail, independent lip shape and tint, and a 42-view surface check. Optional --head-scan uses a registered eye64-v1 mesh. Without it the orbit reports change only.',
        maxCount: maxPhotos,
        formats: ['JPEG', 'PNG'],
        glasses: ['auto', 'black', 'off'],
        instructions:
          'Use 2 to 6 views of one authorized adult. Include a clear front view. Additional three-quarter views and side profiles guide depth. Add --shirt for a clear front view down to the waist.',
      },
      identity: 'Use --identity DIRECTORY with portrait.png and landmarks.json for a custom look.',
      stubble: { min: 0, max: 1 },
      body: limits,
      heightUnit: 'cm',
      locomotion: {
        clips: movement,
        actions: actionNames,
        sword: 'Use --sword for five authored directional cuts and a thrust. Edit sword-cuts.json and pass --sword-cuts FILE.json to rebake. Includes --actions.',
        blending:
          'Use --actions --web for five movement-selected Arc variations. Tap 1 again to queue the next action. Pulse uses 2. Open play.html#blend for the chain demo. UE 5.9 template in unreal/PierBlend.',
        mode: 'In-place. Add --travel for horizontal root motion.',
        custom: 'Use --motion NAME=FILE[#ACTION] with a humanoid FBX, GLB or BVH and Blender.',
      },
      dialogue: {
        mouthShapes: speechShapes,
        emotions: ['auto', 'off', ...emotions],
        tags: 'Reads NAME.tags.json next to the voice automatically. Use --tags FILE with a tagged script, ElevenLabs v4 alignment JSON or [{start, tag, end?, strength?}] in seconds.',
        example: 'examples/ren-dialogue.json',
        unit: 'seconds',
        audio:
          'Pass --audio a voice MP3 or PCM WAV (0.5 to 90 seconds). Add --dialogue to override automatic cues.',
        gaze: ['camera', 'left', 'right'],
        soundtrack: 'Optional final mix of matching duration for playback.',
      },
      blender:
        'Use --blender for strand geometry, contact shading, a packed Blender scene and a Cycles portrait.',
      otherBodyDefault: 0,
      output: 'Rigged GLB in metres with a racing suit by default or custom wardrobe',
    }
  if (!values.out) throw Error('Provide --out with a new directory for the character.')
  const target = resolve(values.out)
  if (existsSync(target)) throw Error('Destination already exists. Choose a new --out directory.')
  let input =
    values.recipe === undefined
      ? {}
      : JSON.parse(readFileSync(values.recipe === '-' ? 0 : values.recipe, 'utf8'))
  object(input, recipeFields, 'recipe')
  if (values.wardrobe !== undefined && values.wardrobe !== input.wardrobe?.preset) input.wardrobe = { preset: values.wardrobe }
  if (values['no-cloth']) {
    if (values.cloth || values.tails) throw Error('Choose either --no-cloth or simulated clothing.')
    if (input.wardrobe) input.wardrobe = { ...input.wardrobe, cloth: false, tails: false }
  }
  if (values.cloth || values.tails) {
    if (!input.wardrobe) throw Error('Choose a wardrobe preset to simulate cloth.')
    input.wardrobe = { ...input.wardrobe, cloth: true, ...(values.tails ? { tails: true } : {}) }
  }
  if (values.shirt && input.wardrobe) throw Error('Choose --shirt or a wardrobe preset.')
  if (input.look === 'photo' && !values.photo)
    throw Error('Resupply every original photo with a separate --photo argument.')
  let fit
  if (values.photo) {
    if ('body' in input) object(input.body, limits, 'body')
    if ('features' in input) object(input.features, faceControls, 'features')
    const { photoFit } = await import('./photo/measure.mjs')
    fit = await photoFit(values.photo, { gnm: values.gnm, glasses: values.glasses, shirt: values.shirt })
    if (values['head-scan'] !== undefined) {
      const { registeredScan } = await import('./photo/head-check.mjs')
      fit.scan = registeredScan(values['head-scan'])
    }
    input = {
      ...fit.defaults,
      ...input,
      look: 'photo',
      body: { ...fit.defaults.body, ...input.body },
      features: { ...fit.defaults.features, ...input.features },
    }
  }
  if (fit) fit.report.hair.selected = input.cut
  const track = values.audio ? await readAudio(values.audio) : null
  let analysis
  if (values.dialogue) input.dialogue = JSON.parse(readFileSync(values.dialogue, 'utf8'))
  else if (track) {
    const take = await analyzeVoice(track, values.gaze, voiceOptions(values, track))
    input.dialogue = take.dialogue
    analysis = take.analysis
  }
  const paths = new Map()
  for (const entry of values.motion ?? []) {
    const parts = /^([a-zA-Z][a-zA-Z0-9_-]{0,47})=(.+)$/.exec(entry)
    if (
      !parts ||
      paths.has(parts[1]) ||
      (fit && parts[1] === 'Smile') ||
      ['Idle', 'Dialogue', 'Reach', 'Rig', ...movement, ...actionNames].includes(parts[1])
    )
      throw Error('Each --motion requires a unique new clip NAME=FILE.')
    paths.set(parts[1], parts[2])
  }
  if (paths.size > 8) throw Error('Use at most eight custom actions.')
  if (values.sword || values['sword-cuts']) values.actions = true
  const spec = recipe(input, limits, [...paths.keys(), ...(fit ? ['Smile'] : [])])
  spec.clips = [
    ...new Set([
      ...spec.clips,
      // An explicitly empty clip list requests a still rig, even with photos.
      ...(fit && spec.clips.length ? ['Smile'] : []),
      ...(values.locomotion || values.actions ? movement : []),
      ...(values.actions ? ['Idle', ...actionNames] : []),
      ...paths.keys(),
    ]),
  ]
  // Keep the interactive player available for recipes using the original four gaits.
  if (
    values.web &&
    !values.travel &&
    ['Idle', 'Walk', 'Run', 'Jump', 'Leap'].every((k) => spec.clips.includes(k))
  ) {
    for (const name of lateralNames) if (!spec.clips.includes(name)) spec.clips.push(name)
  }
  const playback = values.soundtrack ? await readAudio(values.soundtrack) : track
  if (playback && (!spec.dialogue || Math.abs(spec.dialogue.duration - playback.duration) > 0.05))
    throw Error('Use a soundtrack and dialogue with matching duration (within 50 ms).')
  const audio = playback?.audio
  if (values.identity) spec.look = 'custom'
  if (spec.look === 'custom' && !values.identity)
    throw Error('Specify --identity DIRECTORY for a custom face.')
  const { generate } = await import('./model.mjs')
  const body = await loadBody({ bytes: readFileSync(pack) })
  const blender = values.blender || paths.size ? await import('./blender.mjs') : null
  const custom = new Map(Array.from(paths, ([key, file]) => [key, blender.sampleMotion(file)]))
  let { glb, summary } = generate(
    body,
    spec,
    values.blender ? blender.detail : null,
    fit ?? values.identity,
    custom,
    values.travel,
  )
  if (values.gnm) {
    glb = refineGnm(glb, fit, body, spec.features)
    fit.report.geometry.headReviewStage = 'before GNM'
  }
  let swordCuts
  if (values.sword || values['sword-cuts']) {
    const { bakeSword, swordDefaults } = await import('./sword.mjs')
    swordCuts = values['sword-cuts'] ? JSON.parse(readFileSync(values['sword-cuts'], 'utf8')) : swordDefaults
    const baked = bakeSword(glb, swordCuts)
    glb = baked.glb
    for (const [name, weapon] of Object.entries(baked.weapons)) {
      const motion = summary.locomotion[name]
      motion.source = 'authored-sword'
      delete motion.capture
      delete motion.captureFrames
      motion.weapon = weapon
      motion.events = { ...motion.events, contact: weapon.contact }
      if (name === 'Pulse') motion.events.release = weapon.contact
    }
    summary.sword = { cuts: 'sword-cuts.json', socket: 'sword-socket.mjs', unreal: 'SwordSocket.h' }
  }
  if (values.garment) {
    const { attachPanels } = await import('./wardrobe/index.mjs')
    const panels = attachPanels(glb,spec,JSON.parse(readFileSync(values.garment,'utf8')))
    glb = panels.glb
    summary.triangles += panels.triangles
    summary.garment = panels.garment
  }
  if (spec.wardrobe) {
    const { dress } = await import('./wardrobe/index.mjs')
    const fitted = dress(glb, spec, { body })
    glb = fitted.glb
    summary.wardrobe = spec.wardrobe
    summary.triangles += fitted.triangles
    if (fitted.cloth) {
      summary.cloth = fitted.cloth
      summary.joints += fitted.cloth.controls
    }
  }
  if (!spec.wardrobe && !values.shirt && !values.garment) {
    summary.wardrobeReview =
      'This actor wears the default racing suit. Keep it only if the game calls for that uniform. ' +
      'Otherwise use realistic-humans/wardrobe.md to design the cut and gear for this role. ' +
      'Reuse the recipe and recording in a fresh output, then check the silhouette in motion.'
  }
  const html = values.web ? (await import('./viewer.mjs')).viewer(glb, spec, audio) : null
  const play =
    html && !values.travel && movement.every((key) => spec.clips.includes(key)) && spec.clips.includes('Idle')
      ? (await import('./viewer.mjs')).viewer(glb, spec, audio, summary.locomotion)
      : null
  // The destination is exclusive, even if two agents finish the same request together.
  mkdirSync(target, fit ? { mode: 0o700 } : undefined)
  try {
    if (fit)
      writeFileSync(join(target, 'fit.json'), JSON.stringify(fit.report, null, 2) + '\n', { flag: 'wx' })
    writeFileSync(join(target, 'character.glb'), glb, { flag: 'wx' })
    if (spec.dialogue)
      writeFileSync(join(target, 'dialogue.json'), JSON.stringify(spec.dialogue, null, 2) + '\n', {
        flag: 'wx',
      })
    if (audio) writeFileSync(join(target, 'dialogue.wav'), audio, { flag: 'wx' })
    if (analysis?.directions && !values.soundtrack)
      writeFileSync(
        join(target, 'dialogue.tags.json'),
        JSON.stringify(
          analysis.directions.map(({ start, end, strength, emotion }) => ({
            start,
            end,
            strength,
            tag: emotion,
          })),
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      )
    if (swordCuts) {
      writeFileSync(join(target, 'sword-cuts.json'), JSON.stringify(swordCuts, null, 2) + '\n', { flag: 'wx' })
      cpSync(new URL('./sword-socket.mjs', import.meta.url), join(target, 'sword-socket.mjs'))
      cpSync(new URL('../unreal/PierBlend/Source/PierBlend/SwordSocket.h', import.meta.url), join(target, 'SwordSocket.h'))
    }
    if (summary.cloth) cpSync(new URL('./cloth.mjs', import.meta.url), join(target, 'cloth.mjs'))
    if (play) {
      writeFileSync(join(target, 'play.html'), play, { flag: 'wx' })
      const linked = (await import('./viewer.mjs')).viewer(null, spec, audio, summary.locomotion)
      writeFileSync(join(target, 'build.html'), linked, { flag: 'wx' })
    }
    if (html) writeFileSync(join(target, 'index.html'), html, { flag: 'wx' })
    writeFileSync(join(target, 'recipe.json'), JSON.stringify(spec, null, 2) + '\n', { flag: 'wx' })
    cpSync(new URL('../runtime/notices', import.meta.url), join(target, 'notices'), { recursive: true })
    if (values.gnm) gnmNotice(join(target, 'notices'))
    if (summary.locomotion)
      cpSync(
        new URL('../src/Motion-NOTICE.txt', import.meta.url),
        join(target, 'notices', 'Motion-NOTICE.txt'),
      )
    if (summary.locomotion) {
      // Build's preview serves local modules. Keep a matching JSON file for Unreal and offline edits.
      writeFileSync(join(target, 'motion-data.mjs'), 'export default ' + JSON.stringify(summary.locomotion).replaceAll('<', '\\u003c') + '\n', { flag: 'wx' })
      writeFileSync(join(target, 'motion.json'), JSON.stringify(summary.locomotion, null, 2) + '\n', {
        flag: 'wx',
      })
    }
    if (values.unreal) {
      const files = ['import_character.py', 'record-take.mjs', 'README.md']
      mkdirSync(join(target, 'unreal'))
      for (const file of files)
        cpSync(new URL('../unreal/' + file, import.meta.url), join(target, 'unreal', file))
      mkdirSync(join(target, 'runtime'))
      for (const file of ['package.json', 'sparse.js'])
        cpSync(new URL('../runtime/' + file, import.meta.url), join(target, 'runtime', file))
      summary.unrealKit = {
        importer: 'unreal/import_character.py',
        recorder: 'unreal/record-take.mjs',
        instructions: 'unreal/README.md',
      }
    }
    if (values.blender) summary.blender = blender.studio(target, summary.groom)
  } catch (error) {
    rmSync(target, { force: true, recursive: true })
    throw error
  }
  return {
    directory: target,
    model: 'character.glb',
    ...(fit && { photos: fit.report, fit: 'fit.json' }),
    recipe: 'recipe.json',
    notices: 'notices',
    preview: html ? 'index.html' : null,
    ...(play && { play: 'play.html', buildPlay: 'build.html' }),
    ...(spec.dialogue && { cues: 'dialogue.json' }),
    ...(analysis && { analysis }),
    ...(analysis?.directions && !values.soundtrack && { tags: 'dialogue.tags.json' }),
    ...(audio && { audio: 'dialogue.wav' }),
    name: spec.name,
    bytes: glb.length,
    ...summary,
  }
}
