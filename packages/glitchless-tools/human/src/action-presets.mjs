// The CLI needs clip names before the Three.js runtime has been prepared.
// Normalized forward and right velocity, then timing of the light in actor
// space. These five curves are VFX. Body movement comes from the BVH samples.
export const arcSettings = {
  ArcDrive: [
    [1, 0],
    [-1.52, 0.65, -0.55, 1.04, 0.38, -0.16, 1.54, -0.57],
  ],
  ArcCross: [
    [0, -1],
    [-1.86, 0.13, -1.1, 0.06, 0.32, 0.15, 1.93, 0.52],
  ],
  ArcReturn: [
    [0, 1],
    [1.63, -0.32, 1, -0.15, -0.49, 0.24, -1.83, 0.66],
  ],
  ArcRise: [
    [-0.29, 0],
    [-1.75, 0.61, -1.48, -0.29, -0.51, -0.09, 0.74, 0.95],
  ],
  ArcSweep: [
    [0.42, 0.065],
    [-1.61, 0.52, -0.91, 0.4, 0.56, 0.08, 1.68, -0.13],
  ],
}
export const variantNames = Object.keys(arcSettings)

export const actions = {
  Arc: {
    duration: 1.4,
    events: { windup: 0.13, trailOn: 0.49, crest: 0.66, trailOff: 0.85, recovery: 0.97 },
  },
  Pulse: { duration: 1.8, events: { charge: 0.22, release: 0.84, fade: 1.32, recovery: 1.46 } },
  Jetpack: {
    duration: 3.8,
    events: { ignite: 0.26, lift: 0.39, hover: 1.32, descend: 2.25, touchdown: 3.14, recovery: 3.42 },
  },
  Dodge: { duration: 1.2, events: { lean: 0.14, low: 0.44, recovery: 0.8 } },
}
export const actionNames = [...Object.keys(actions), ...variantNames]

export const lateralNames = ['StrafeLeft', 'StrafeRight']
