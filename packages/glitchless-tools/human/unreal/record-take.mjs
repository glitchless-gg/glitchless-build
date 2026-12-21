// Sample an already posed Three.js actor in its native GLB bind space.
// No renderer, audio device, evaluation of user input or editor connection.
import { chunks, writeGlb } from '../runtime/sparse.js'

export function recordTake(bytes, actor, { name = 'Performance', fps = 30 } = {}) {
  const { json: doc, bin } = chunks(bytes)
  if (!Number.isInteger(fps) || fps < 1 || fps > 120)
    throw Error('Choose a fixed frame rate between 1 and 120.')
  if (
    !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(name) ||
    doc.animations?.some((a) => a.name?.toLowerCase() === name.toLowerCase())
  )
    throw Error('Use a new animation name.')
  if (doc.skins?.length !== 1 || !doc.meshes[0]?.primitives?.length) throw Error('Expected a kit actor.')
  const tracks = []
  function add(node, path, rest, sample) {
    tracks.push({ node, path, rest, sample, values: [], changed: false })
  }
  for (const node of doc.skins[0].joints) {
    const joint = doc.nodes[node]
    const bone = actor.getObjectByName(joint.name)
    if (!bone?.isBone) throw Error('Missing joint ' + joint.name)
    add(node, 'translation', joint.translation ?? [0, 0, 0], () => bone.position.toArray())
    add(node, 'rotation', joint.rotation ?? [0, 0, 0, 1], () => bone.quaternion.toArray())
    add(node, 'scale', joint.scale ?? [1, 1, 1], () => bone.scale.toArray())
  }
  const names = doc.meshes[0].extras?.targetNames ?? []
  if (names.length) {
    const node = doc.nodes.findIndex((n) => n.mesh === 0 && n.skin === 0)
    let face
    actor.traverse((o) => {
      if (!face && names.every((key) => Number.isInteger(o.morphTargetDictionary?.[key]))) face = o
    })
    if (!face || node < 0) throw Error('Missing matching facial morphs.')
    add(node, 'weights', doc.meshes[0].weights ?? names.map(() => 0), () =>
      names.map((k) => face.morphTargetInfluences[face.morphTargetDictionary[k]]),
    )
  }
  let frames = 0
  let finished = false
  return {
    capture() {
      if (finished || frames > 120 * fps) throw Error('Start another take.')
      for (const t of tracks) {
        let v = t.sample()
        if (v.length !== t.rest.length || !v.every(Number.isFinite))
          throw Error('Invalid pose for ' + doc.nodes[t.node].name)
        if (t.path === 'rotation') {
          const length = Math.hypot(...v)
          if (length < 1e-6) throw Error('Invalid rotation.')
          const dot = v.reduce(
            (sum, x, i) => sum + x * (frames ? t.values[t.values.length - 4 + i] : t.rest[i]),
            0,
          )
          v = v.map((x) => (dot < 0 ? -x : x) / length)
        }
        if (!t.changed && v.some((x, i) => Math.abs(t.rest[i] - x) > 1e-6)) t.changed = true
        t.values.push(...v)
      }
      frames++
    },
    finish() {
      if (finished || frames < 2 || !tracks.some((t) => t.changed))
        throw Error('Expected at least two frames with a pose.')
      finished = true
      const blocks = [bin]
      let offset = bin.byteLength
      function accessor(values, type, bounds = {}) {
        const data = Float32Array.from(values)
        const block = new Uint8Array(data.buffer)
        blocks.push(block)
        const view = doc.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: block.byteLength }) - 1
        offset += block.byteLength
        return (
          doc.accessors.push({
            bufferView: view,
            componentType: 5126,
            count: type === 'SCALAR' ? data.length : frames,
            type,
            ...bounds,
          }) - 1
        )
      }
      const times = Array.from({ length: frames }, (_, i) => i / fps)
      const input = accessor(times, 'SCALAR', { min: [0], max: [Math.fround(times.at(-1))] })
      const clip = { name, samplers: [], channels: [] }
      for (const { node, path, values, changed } of tracks)
        if (changed) {
          const output = accessor(
            values,
            path === 'weights' ? 'SCALAR' : path === 'rotation' ? 'VEC4' : 'VEC3',
          )
          const sampler = clip.samplers.push({ input, output, interpolation: 'LINEAR' }) - 1
          clip.channels.push({ sampler, target: { node, path } })
        }
      doc.animations ??= []
      doc.animations.push(clip)
      doc.buffers[0].byteLength = offset
      const data = new Uint8Array(offset)
      let start = 0
      for (const block of blocks) {
        data.set(block, start)
        start += block.byteLength
      }
      return writeGlb(doc, data)
    },
  }
}
