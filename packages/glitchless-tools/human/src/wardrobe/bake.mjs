import * as T from '../../runtime/three.js'
import { createCloth } from '../cloth.mjs'

// Mirror just the rig and linear TRS tracks. A bake never decodes the skin,
// face textures or morph targets. No DOM, renderer or physics plug-in needed.
export function bakeCloth({ j, attr }, cloth, view) {
  const model = new T.Group()
  model.userData.cloth = cloth
  const nodes = j.nodes.map(({ name }) => {
    const b = new T.Bone()
    b.name = name
    return b
  })
  for (const [i, n] of j.nodes.entries()) for (const child of n.children ?? []) nodes[i].add(nodes[child])
  model.add(nodes[j.skins[0].skeleton])
  const simulation = createCloth(T, model)
  const ids = j.skins[0].joints.slice(-cloth.controls)
  const peak = { hem: 0, sleeves: 0 }
  const add = (data, type, extra = {}) =>
    j.accessors.push({
      bufferView: view(data),
      type,
      count: data.length / (type === 'VEC3' ? 3 : type === 'VEC4' ? 4 : 1),
      componentType: 5126,
      ...extra,
    }) - 1
  for (const clip of j.animations ?? []) {
    for (const [i, n] of j.nodes.entries()) {
      if (n.translation) nodes[i].position.fromArray(n.translation)
      if (n.rotation) nodes[i].quaternion.fromArray(n.rotation)
      if (n.scale) nodes[i].scale.fromArray(n.scale)
    }
    let duration = 0
    const tracks = []
    for (const {
      sampler,
      target: { node, path },
    } of clip.channels) {
      const { input, output, interpolation } = clip.samplers[sampler]
      const times = attr(input)
      duration = Math.max(duration, times.at(-1))
      if (path === 'weights') continue
      if (interpolation && interpolation !== 'LINEAR') throw Error('Expected a linear kit motion')
      const points = attr(output),
        obj = nodes[node]
      const value = path === 'rotation' ? obj.quaternion : path === 'translation' ? obj.position : obj.scale
      const temp = value.clone(),
        stride = path === 'rotation' ? 4 : 3
      let i = 0
      tracks.push((t) => {
        while (i && times[i] > t) i--
        while (i + 1 < times.length && times[i + 1] <= t) i++
        value.fromArray(points, i * stride)
        if (t <= times[i] || i + 1 >= times.length) return
        temp.fromArray(points, (i + 1) * stride)
        const u = (t - times[i]) / (times[i + 1] - times[i])
        if (stride === 4) value.slerp(temp, u)
        else value.lerp(temp, u)
      })
    }
    if (!duration) continue
    const loop = clip.extras?.loop ?? clip.name === 'Idle'
    // Preserve half-frames on 60 Hz motion captures and the exact end time.
    const fps = Math.abs(Math.round(duration * 30) - duration * 30) > 0.1 ? 60 : 30
    const count = Math.max(1, Math.round(duration * fps)),
      dt = duration / count
    const samples = Float32Array.from({ length: count + 1 }, (_, i) => i * dt)
    const out = ids.map(() => new Float32Array(samples.length * 3))
    const rot = ids.slice(0, cloth.panels[1].first).map(() => new Float32Array(samples.length * 4))
    const air = new T.Vector3()
    if (clip.extras?.travel === 'in-place') {
      const speed = clip.extras.speedMps ?? 0
      if (clip.name.startsWith('Strafe')) air.x = (clip.name === 'StrafeLeft' ? -1 : 1) * speed
      else air.z = -speed
    }
    simulation.reset()
    const warm = loop ? Math.min(count, Math.ceil(0.8 / dt)) : Math.ceil(0.3 / dt)
    for (let i = -warm; i <= count; i++) {
      const time = i < 0 ? (loop ? duration + i * dt : 0) : i * dt
      for (const sample of tracks) sample(time)
      simulation.update(dt, air)
      if (i >= 0)
        for (let h = 0; h < ids.length; h++) {
          nodes[ids[h]].position.toArray(out[h], i * 3)
          if (rot[h]) nodes[ids[h]].quaternion.toArray(rot[h], i * 4)
        }
    }
    const input = add(samples, 'SCALAR', { min: [0], max: [samples[count]] })
    for (const [h, node] of ids.entries()) {
      const data = out[h],
        bind = j.nodes[node].translation
      if (loop) {
        // Remove substep drift at a looping take's seam without a new hold frame.
        const end = 3 * count,
          width = Math.min(count, Math.max(1, Math.round(0.11 / dt)))
        for (let c = 0; c < 3; c++) {
          const diff = data[c] - data[end + c]
          for (let i = 0; i < width; i++) data[end - i * 3 + c] += diff * (1 - i / width) ** 2
        }
      }
      const group = h < cloth.panels[1].first ? 'hem' : 'sleeves'
      for (let i = 0; i < data.length; i += 3) {
        const d = Math.hypot(data[i] - bind[0], data[i + 1] - bind[1], data[i + 2] - bind[2])
        if (!Number.isFinite(d)) throw Error('Non-finite cloth sample')
        peak[group] = Math.max(peak[group], Math.round(d * 1000))
      }
      if (rot[h]) {
        if (loop) rot[h].set(rot[h].subarray(0, 4), count * 4)
        const output = add(rot[h], 'VEC4')
        const sampler = clip.samplers.push({ input, output }) - 1
        clip.channels.push({ sampler, target: { node, path: 'rotation' } })
      }
      const output = add(data, 'VEC3')
      const sampler = clip.samplers.push({ input, output }) - 1
      clip.channels.push({ sampler, target: { node, path: 'translation' } })
    }
  }
  return { controls: cloth.controls, clips: j.animations?.length ?? 0, peakMm: peak }
}
