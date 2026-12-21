import { readFileSync } from 'node:fs'

// Inline the modules and the GLB so a file opened directly or offline can render.
export function viewer(glb, spec, audio, movement) {
  const imports = {}
  for (const [alias, module] of Object.entries({
    'three-core': 'three',
    three: 'web/three',
    'three-utils': 'web/utils',
    orbit: 'web/controls',
    glb: 'web/gltf',
  })) {
    const data = readFileSync(new URL('../runtime/' + module + '.js', import.meta.url))
    imports[alias] = 'data:text/javascript;base64,' + data.toString('base64')
  }
  const page = readFileSync(new URL(movement ? 'play.html' : 'viewer.html', import.meta.url), 'utf8')
  const notices =
    ['CHANGES', 'NOTICE', 'LICENSE', 'Humanoit-MIT', 'Three-MIT']
      .map((f) => readFileSync(new URL('../runtime/notices/' + f + '.txt', import.meta.url), 'utf8'))
      .join('\n') +
    '\n' +
    readFileSync(new URL('./Motion-NOTICE.txt', import.meta.url), 'utf8')
  const backdrop =
    spec.look !== 'sport' && spec.look !== 'photo'
      ? 'url(data:image/png;base64,' +
        readFileSync(new URL('../looks/ren/marina.png', import.meta.url)).toString('base64') +
        ')'
      : 'none'
  return page
    .replace('/* fabric */', () =>
      movement && spec.wardrobe?.cloth
        ? readFileSync(new URL('./cloth.mjs', import.meta.url), 'utf8')
        : 'function createCloth(){return null}',
    )
    .replace('/* blending */', () =>
      movement ? readFileSync(new URL('./blend.mjs', import.meta.url), 'utf8') : '',
    )
    .replace('/* effects */', () =>
      movement && Object.values(movement).some((m) => m.events)
        ? ['sword-socket.mjs', 'effects.mjs'].map(name => readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n')
        : 'function gameEffects(){return ()=>{}}',
    )
    .replace('/* movement */', () => JSON.stringify(movement ?? {}).replaceAll('<', '\\u003c'))
    .replace('/* marina */', () => backdrop)
    .replace('/* imports */', () => JSON.stringify({ imports }))
    .replace('/* audio */', () => (audio ? (glb ? 'data:audio/wav;base64,' + audio.toString('base64') : './dialogue.wav') : ''))
    .replace('/* model */', () => glb ? Buffer.from(glb).toString('base64') : '')
    .replace('/* licenses */', () => notices)
}
