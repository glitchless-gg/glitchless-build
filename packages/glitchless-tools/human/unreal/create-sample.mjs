// Prepare a fresh editor project. Building and importing use the owner's UE installation.
import { constants, copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { variantNames } from '../src/variations.mjs'

export function createSample(input, destination) {
  const root = fileURLToPath(new URL('./', import.meta.url))
  const project = resolve(destination)
  const spec = JSON.parse(readFileSync(join(input, 'recipe.json'), 'utf8'))
  const info = JSON.parse(readFileSync(join(input, 'motion.json'), 'utf8'))
  if (
    !spec.clips?.includes('Idle') ||
    !info.Arc?.ribbon?.length ||
    variantNames.some(
      (n) =>
        !spec.clips.includes(n) ||
        info[n]?.family !== 'Arc' ||
        info[n]?.preferredVelocity?.length !== 2 ||
        !info[n]?.events?.chainAt ||
        !info[n]?.ribbon?.length ||
        info[n].travel !== 'in-place',
    ) ||
    ['Walk', 'Run', 'StrafeLeft', 'StrafeRight', 'Arc', 'Pulse'].some(
      (n) => info[n]?.travel !== 'in-place',
    ) ||
    ['Arc', 'Pulse'].some((n) => info[n].branch !== 'c_spine0')
  )
    throw Error('Export with kit 0.8.0 or later using --actions without --travel before creating the sample.')
  const copy = (source, name) => copyFileSync(source, join(project, name), constants.COPYFILE_EXCL)
  mkdirSync(project)
  for (const dir of ['Config', 'Source/PierBlend', 'SourceArt/notices', 'Content'])
    mkdirSync(join(project, dir), { recursive: true })
  for (const name of [
    'PierBlend.uproject',
    'README.md',
    'Config/DefaultInput.ini',
    'Config/DefaultEngine.ini',
    'Source/PierBlendEditor.Target.cs',
    'Source/PierBlend.Target.cs',
    'Source/PierBlend/PierBlend.Build.cs',
    'Source/PierBlend/PierBlend.cpp',
    'Source/PierBlend/PierBlendMode.cpp',
    'Source/PierBlend/PierBlendMode.h',
    'Source/PierBlend/SwordSocket.h',
    'SourceArt/setup.py',
    'SourceArt/stage.py',
  ])
    copy(join(root, 'PierBlend', name), name)
  copy(join(root, 'import_character.py'), 'SourceArt/import_character.py')
  copy(join(root, '../looks/ren/marina.png'), 'SourceArt/marina.png')
  copy(join(root, '../LICENSE'), 'LICENSE')
  for (const name of ['motion.json', 'character.glb', 'recipe.json'])
    copy(join(input, name), 'SourceArt/' + name)
  for (const file of readdirSync(join(input, 'notices'), { withFileTypes: true })) {
    if (file.isFile() && file.name.endsWith('.txt'))
      copy(join(input, 'notices', file.name), 'SourceArt/notices/' + file.name)
  }
  return {
    project: join(project, 'PierBlend.uproject'),
    setup: join(project, 'SourceArt/setup.py'),
    level: '/Game/Concourse',
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 4) throw Error('Run node unreal/create-sample.mjs ACTOR_DIR NEW_PROJECT_DIR')
    console.log(JSON.stringify(createSample(process.argv[2], process.argv[3])))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
