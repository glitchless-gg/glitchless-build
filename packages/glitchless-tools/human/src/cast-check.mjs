// Publish rig movement only. No transcript, frame data or user identifiers.
export function observeActor(model, actionJoint, start = 'Space') {
  const data = document.documentElement.dataset
  const bone = (name) => {
    const node = model.getObjectByName(name)
    if (!node) throw Error('Missing joint for the actor check: ' + name)
    return node
  }
  const joints = ['c_jaw', 'l_eye', 'r_eye', actionJoint].map(bone)
  const initial = joints.map((b) => b.quaternion.clone())
  let face
  model.traverse((o) => {
    if (!face && o.morphTargetDictionary?.Round !== undefined) face = o
  })
  if (!face) throw Error('Use a speaking rig for the actor check.')
  const slots = ['Round', 'Spread', 'Seal', 'LowerLip'].map((name) => face.morphTargetDictionary[name])
  const lips = slots.map((i) => face.morphTargetInfluences[i])
  const stats = { jaw: 0, eyes: 0, lips: 0, action: 0, samples: 0 }
  const angle = (i) => (joints[i].quaternion.angleTo(initial[i]) * 180) / Math.PI
  delete data.humanMotion
  data.humanStart = start
  return (talking, acting) => {
    if (data.humanMotion) return
    if (talking) {
      stats.samples++
      stats.jaw = Math.max(stats.jaw, angle(0))
      stats.eyes = Math.max(stats.eyes, Math.min(angle(1), angle(2)))
      stats.lips = Math.max(
        stats.lips,
        ...slots.map((k, i) => Math.abs(face.morphTargetInfluences[k] - lips[i])),
      )
    }
    if (acting) stats.action = Math.max(stats.action, angle(3))
    if (stats.samples >= 4 && stats.action > 4)
      data.humanMotion = JSON.stringify(stats, (_, x) => (typeof x === 'number' ? +x.toFixed(4) : x))
  }
}
