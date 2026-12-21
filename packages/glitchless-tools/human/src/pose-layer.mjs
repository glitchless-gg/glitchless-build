// Three's PropertyMixer skips writes on unchanged tracks. Restore the previous
// animated samples before evaluating the next frame, even during dialogue.
export function createPoseLayer(THREE, model) {
  const eyes = ['l_eye', 'r_eye'].map((name) => model.getObjectByName(name)).filter(Boolean)
  const chest = model.getObjectByName('c_spine2')
  const lids = []
  model.traverse((mesh) => {
    const names = mesh.morphTargetDictionary
    if (names?.Blink !== undefined && mesh.morphTargetInfluences) lids.push({ mesh, names, saved: 0 })
  })
  const bones = [...eyes, ...(chest ? [chest] : [])]
  const samples = bones.map((bone) => bone.quaternion.clone())
  const delta = new THREE.Quaternion()
  const angles = new THREE.Euler()
  const clamp = THREE.MathUtils.clamp
  let active = false
  function restore() {
    if (!active) return
    bones.forEach((bone, i) => bone.quaternion.copy(samples[i]))
    for (const { mesh, names, saved } of lids) mesh.morphTargetInfluences[names.Blink] = saved
    active = false
  }
  function apply({ yaw = 0, pitch = 0, blink = 0, breath = 0 } = {}) {
    if (active) throw Error('Call pose.restore() before mixer.update() on every frame.')
    active = true
    bones.forEach((bone, i) => samples[i].copy(bone.quaternion))
    // The eye bind frame points along local +Z. Never accumulate Euler rotations.
    delta.setFromEuler(angles.set(clamp(pitch, -0.08, 0.08), clamp(yaw, -0.12, 0.12), 0))
    for (const eye of eyes) eye.quaternion.multiply(delta)
    if (chest) chest.quaternion.multiply(delta.setFromEuler(angles.set(0, 0, clamp(breath, -0.025, 0.025))))
    let closure = -0.18
    for (const lid of lids) {
      const { mesh, names } = lid
      const weights = mesh.morphTargetInfluences
      lid.saved = weights[names.Blink]
      weights[names.Blink] = Math.max(lid.saved, clamp(blink, 0, 1))
      closure = Math.max(
        closure,
        weights[names.Blink] + 0.25 * (weights[names.Squint] ?? 0) - 0.22 * (weights[names.EyesWide] ?? 0),
      )
    }
    return lids.length ? clamp(closure, -0.18, 1) : 0
  }
  return { restore, apply }
}
