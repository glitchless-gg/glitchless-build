import { readFile, writeFile, realpath, mkdir, rename, rm, lstat, link } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { runtime } from './install.mjs'
import { bake } from './bake.mjs'
import { prepareMotions, profileFile } from './profile.mjs'
import { playable, previewHeader, previewModule } from './playable.mjs'

const json = (x) => JSON.stringify(x, null, 2) + '\n'
// Regenerate only motion derivatives. Do not execute scripts in a character
// folder or reimport the skeletal mesh. The VRM and rig must still match.
export async function retune(file) {
  const parent = dirname(dirname(file))
  if (file !== join(parent, 'motion', 'profile.json')) throw Error('Choose the exported motion/profile.json.')
  const out = await realpath(parent)
  file = join(out, 'motion', 'profile.json')
  const vrm = 'character.vrm',
    settingsFile = 'character.json',
    config = 'UE/SourceArt/motion.json',
    samples = 'UE/SourceArt/motion.bin',
    clips = 'motion/clips.json',
    catalog = 'motion/available.json',
    web = 'play.html',
    moduleName = 'preview.mjs'
  for (const name of [vrm, settingsFile, config, samples, clips, catalog, web, 'motion/profile.json']) {
    const path = join(out, name)
    if ((await realpath(path)) !== path || !(await lstat(path)).isFile())
      throw Error('Retune needs a complete local character export without links.')
  }
  const root = await runtime(),
    lock = join(out, '.retuning')
  await mkdir(lock)
  const changed = []
  let result
  try {
    const modulePath = join(out, moduleName)
    const existing = await lstat(modulePath).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
    if (existing && (!existing.isFile() || existing.size > 64 * 1024 * 1024 ||
        !(await readFile(modulePath, 'utf8')).startsWith(previewHeader)))
      throw Error('Keep your existing preview.mjs. Choose a fresh export folder or rename that file first.')
    const settings = JSON.parse(await readFile(join(out, settingsFile), 'utf8'))
    const bytes = await readFile(join(out, vrm))
    if (settings.motionVersion !== 1 || createHash('sha256').update(bytes).digest('hex') !== settings.sha256)
      throw Error('The model or adapter has changed. Make a fresh export with this profile.')
    const plan = await prepareMotions(root, await profileFile(file))
    const { bank, rig, runtime: motion, sword } = await bake(root, bytes, settings, plan, false)
    const prior = JSON.parse(await readFile(join(out, config), 'utf8'))
    if (JSON.stringify(prior.rig) !== JSON.stringify(rig))
      throw Error('The exported rig no longer matches this character.')
    // Older templates have no sword input or prop. Leave their C++ and files alone.
    const combat = prior.sword?.version === 1
    const blade = 'UE/SourceArt/sword.bin'
    if (combat) {
      const path = join(out, blade)
      if ((await realpath(path)) !== path || !(await lstat(path)).isFile())
        throw Error('Missing local sword bank. Make a fresh export.')
    }
    const player = { ...settings, rig, motion, sword: plan.profile.sword }
    const files = [
      [web, await playable(root, bytes, player, { bank })],
      [config, json({ rig, runtime: motion, sword: combat ? sword.config : undefined })],
      ...(combat ? [[blade, sword.bank]] : []),
      [samples, bank],
      [clips, json(plan.clips)],
      [catalog, json(plan.catalog)],
      [moduleName, await previewModule(root, player, bank)],
    ]
    for (const [i, [, content]] of files.entries()) await writeFile(join(lock, 'next' + i), content)
    for (const [i, [name]] of files.entries()) {
      const path = join(out, name),
        backup = join(lock, 'prev' + i)
      // Upgrade earlier exports without replacing a file created during the bake.
      if (name === moduleName && !existing) {
        await link(join(lock, 'next' + i), path)
        changed.push([null, path])
        continue
      }
      await rename(path, backup)
      changed.push([backup, path])
      await rename(join(lock, 'next' + i), path)
    }
    result = {
      updated: files.map(([key]) => key),
      slots: Object.fromEntries(Object.entries(motion.slots).map(([name, s]) => [name, s.clip])),
    }
  } catch (error) {
    for (const [backup, path] of changed.reverse()) {
      if (backup) await rename(backup, path)
      else await rm(path)
    }
    await rm(lock, { recursive: true, force: true })
    throw error
  }
  await rm(lock, { recursive: true, force: true })
  return result
}
