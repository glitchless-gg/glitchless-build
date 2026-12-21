// Apply after the base animation and before gaze, blinks and IK. The caller
// owns the base pose. Sampling by the audio clock also handles seeks and skips.
export function createSpeechLayer(model, data) {
  const bone = (name) => {
    const b = model.getObjectByName(name)
    if (!b) throw Error('Missing speech joint ' + name)
    return b
  }
  const jaw = bone('c_jaw'),
    head = bone('c_head'),
    neck = bone('c_neck')
  const eyes = [bone('l_eye'), bone('r_eye')]
  const surfaces = []
  model.traverse((o) => {
    if (o.morphTargetDictionary?.Blink === undefined) return
    const slots = data.shapes.map((k) => o.morphTargetDictionary[k])
    if (slots.some((i) => i === undefined))
      throw Error('Generate the rig with an audio take and automatic emotion.')
    surfaces.push({ o, slots })
  })
  if (!surfaces.length) throw Error('Expected a performance rig with facial morph targets.')
  const rad = Math.PI / 180
  return function speak(id, seconds, strength = 1) {
    if (!Object.hasOwn(data.clips, id)) throw Error('Missing performance for ' + id)
    const { duration, frames } = data.clips[id]
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration) return false
    const index = (seconds / duration) * (frames.length - 1),
      i = Math.floor(index)
    const a = frames[i],
      b = frames[i + 1] ?? a
    const blend = Math.max(0, Math.min(1, strength, seconds / 0.055, (duration - seconds) / 0.09))
    const value = (k) => a[k] + (b[k] - a[k]) * (index - i)
    jaw.rotateX(rad * value(0) * blend)
    const turn = rad * blend * value(3),
      nod = rad * blend * value(4),
      roll = rad * blend * value(5)
    neck
      .rotateX(0.32 * turn)
      .rotateY(0.23 * roll)
      .rotateZ(-0.29 * nod)
    head
      .rotateX(0.68 * turn)
      .rotateY(0.77 * roll)
      .rotateZ(-0.71 * nod)
    eyes.forEach((eye, j) =>
      eye.rotateX(-rad * blend * value(2)).rotateY(rad * blend * (value(1) - (j ? 3.5 : 4.05))),
    )
    for (const { o, slots } of surfaces) {
      const weights = o.morphTargetInfluences
      slots.forEach((k, j) => {
        weights[k] += (value(j + 6) - weights[k]) * blend
      })
    }
    return true
  }
}
