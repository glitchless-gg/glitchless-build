// Humanoit 1.5, src/rig/vrm.js, MIT. See Portrait-NOTICE.txt.
// Only the named expression coefficients are shared. No avatar metadata,
// export permissions, private meshes or VRM dependencies are needed.
export const editorExpressions={
  happy:{mouthSmileLeft:1,mouthSmileRight:1,cheekSquintLeft:.5,cheekSquintRight:.5},
  angry:{browDownLeft:1,browDownRight:1,mouthPressLeft:.6,mouthPressRight:.6},
  sad:{browInnerUp:.8,mouthFrownLeft:1,mouthFrownRight:1},
  relaxed:{mouthSmileLeft:.35,mouthSmileRight:.35,eyeSquintLeft:.25,eyeSquintRight:.25},
  surprised:{eyeWideLeft:1,eyeWideRight:1,browInnerUp:1,jawOpen:.15},
  aa:{jawOpen:.85},ih:{jawOpen:.15,mouthStretchLeft:.55,mouthStretchRight:.55},
  ou:{mouthPucker:.9,jawOpen:.12},ee:{mouthStretchLeft:.75,mouthStretchRight:.75,jawOpen:.32},
  oh:{mouthFunnel:.85,jawOpen:.45},
  blink:{eyeBlinkLeft:1,eyeBlinkRight:1},blinkLeft:{eyeBlinkLeft:1},blinkRight:{eyeBlinkRight:1},
  lookLeft:{eyeLookOutLeft:1,eyeLookInRight:1},lookRight:{eyeLookInLeft:1,eyeLookOutRight:1},
  lookUp:{eyeLookUpLeft:1,eyeLookUpRight:1},lookDown:{eyeLookDownLeft:1,eyeLookDownRight:1}
}

// The photo rig already includes jaw travel in Smile. Do not pull the
// teeth twice. Speech, gaze and asymmetric blinks need their own driver.
export const photoExpressions = {
  happy: { Smile: 1, Squint: .5 },
  relaxed: { Smile: .35, Squint: .25 },
  sad: { Concern: .8, Downturn: 1 },
  angry: { BrowKnit: 1, Downturn: .36 },
  surprised: { BrowLift: 1, EyesWide: 1 },
  blink: { Blink: 1 },
}

const unit = x => Number.isFinite(x) ? Math.min(1, Math.max(0,x)) : 0
export function faceWeights(signals = {}, rig = 'editor') {
  if (!['photo','editor'].includes(rig)) throw Error('Expected photo or editor face rig')
  const weights = {}
  const channels = rig === 'photo' ? photoExpressions : editorExpressions
  for (const [name, shape] of Object.entries(channels))
    for (const [target, k] of Object.entries(shape))
      weights[target] = unit((weights[target] ?? 0) + k * unit(signals[name]))
  for (const side of ['Left','Right']) {
    const blink = weights['eyeBlink'+side] ?? weights.Blink
    for (const name of rig === 'photo' ? ['EyesWide','Squint'] : ['eyeWide'+side,'eyeSquint'+side])
      weights[name] *= 1 - blink
    if (rig === 'photo') break
  }
  return weights
}

// Write absolute values after the mixer to avoid accumulated offsets. Only
// affected channels are owned, and only on the supplied actor.
export function bindExpressions(root, rig = 'editor') {
  const slots = []
  const neutral = faceWeights({}, rig)
  root.traverse(mesh => {
    if (!mesh.morphTargetInfluences) return
    for (const [name, index] of Object.entries(mesh.morphTargetDictionary ?? {}))
      if (Object.hasOwn(neutral,name)) slots.push([mesh.morphTargetInfluences,index,name])
  })
  if (!slots.length) throw Error('No matching face targets on this rig')
  return signals => {
    const values = faceWeights(signals,rig)
    for (const [array,index,name] of slots) array[index] = values[name]
    return values
  }
}
