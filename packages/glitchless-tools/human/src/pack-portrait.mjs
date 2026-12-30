import { expressionHeader } from './expression-header.mjs'
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { portraitSettings } from './portrait.mjs'

export function exportPortrait(args) {
  const { values } = parseArgs({ args, options: { source: { type: 'string' }, out: { type: 'string' } } })
  if (!values.out) throw Error('Use portrait [--source LOOK.json] --out NEW_DIRECTORY')
  let input = {}
  if (values.source !== undefined) {
    const file = statSync(values.source)
    if (!file.isFile() || file.size > 32 * 1024 * 1024 || !/\.json$/i.test(values.source))
      throw Error('Expected a saved look or project JSON up to 32 MiB')
    const data = JSON.parse(readFileSync(values.source, 'utf8'))
    input = data?.look ?? data
    if (!input || !Object.keys(portraitSettings()).some(k => Object.hasOwn(input, k)))
      throw Error('No supported skin or eye settings in this JSON')
  }
  const look = portraitSettings(input)
  // Never pass through external material paths, maps, photo data or the binding flag.
  const config = {
    look, bind: false, mesh: '/Game/Hero/character/SkeletalMeshes/character',
    output: '/Game/Hero/Portrait', eyeHeightCm: 158.45, faceScale: 1, studio: .77, corneaIOR: 1.41, gain: [1, 1, 1],
    slots: { skin: 'M_Skin', left: 'M_Iris_L', right: 'M_Iris_R' },
  }
  for (const [key, map] of Object.entries({ base:'Skin_D', normal:'Skin_N', orm:'Skin_ORM',
    left:'Iris_L_D', right:'Iris_R_D' })) config[key] = '/Game/Hero/character/Textures/' + map
  const dir = resolve(values.out)
  mkdirSync(dir)
  writeFileSync(join(dir, 'HumanExpressions.h'), expressionHeader(), { flag: 'wx' })
  writeFileSync(join(dir, 'portrait.json'), JSON.stringify(config, null, 2) + '\n', { flag: 'wx' })
  writeFileSync(join(dir, 'portrait-data.mjs'), 'export default ' + JSON.stringify(config) + '\n', { flag: 'wx' })
  for (const path of ['expressions.mjs', 'portrait.mjs', 'pose-layer.mjs', 'Portrait-NOTICE.txt', '../unreal/portrait_materials.py', 'skin-eyes.md'])
    copyFileSync(new URL(path, import.meta.url), join(dir, path.split('/').at(-1)))
  return { dir, expressions: 'expressions.mjs', expressionHeader: 'HumanExpressions.h', settings: 'portrait.json', module: 'portrait-data.mjs', pose: 'pose-layer.mjs', renderer: 'portrait.mjs', unreal: 'portrait_materials.py',
    instructions: 'skin-eyes.md', source: values.source ? 'saved controls' : 'defaults', bind: false }
}
