// Expression coefficients for the pinned Momentum face. The asymmetric
// shapes leave the bilateral labial contacts to the speech animation.
export const actingShapes = {
  Concern: [
    [22, 0.74],
    [23, 0.66],
    [0, 0.25],
    [1, 0.28],
    [66, -0.22],
    [67, -0.18],
  ],
  Downturn: [
    [30, 0.69],
    [31, 0.59],
    [42, 0.36],
    [43, 0.43],
    [8, 0.12],
  ],
  EyesWide: [
    [68, 0.57],
    [69, 0.62],
    [12, -0.065],
    [13, -0.07],
  ],
  NoseWrinkle: [
    [60, 0.42],
    [61, 0.38],
    [64, 0.22],
    [65, 0.22],
    [4, 0.11],
    [5, 0.09],
  ],
  Smirk: [
    [32, 0.43],
    [4, 0.14],
    [66, 0.47],
    [10, 0.11],
  ],
}

// Brow, smile, lid tension, inner brows, lip corners, eye opening,
// nose, one-sided smile, head pitch, roll, vertical gaze and torso lean.
const poses = {
  neutral: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  happy: [0.26, 0.72, 0.47, 0, 0, 0, 0.1, 0.1, 1.4, 2, 0, 0.8],
  angry: [-0.91, 0, 0.69, 0, 0.45, 0, 0.87, 0, -3.1, -2.8, 0.78, 3.1],
  sad: [-0.12, 0, 0.22, 0.89, 0.89, 0, 0, 0, -5.3, 3.4, -4.5, 1.4],
  surprised: [0.9, 0, 0, 0, 0.07, 0.89, 0, 0, 4.9, -2.8, 0.18, -2.9],
  worried: [-0.24, 0, 0.13, 0.9, 0.44, 0.38, 0, 0, 0.65, 3, -1.2, 1.2],
  curious: [0.43, 0, 0.24, 0.07, 0, 0.15, 0, 0.38, 1.35, 5.2, 0, 1.65],
  soft: [-0.09, 0, 0.15, 0.47, 0.14, 0.09, 0, 0, -2.9, -1.65, -0.58, 1.9],
  warm: [0.05, 0.47, 0.44, 0.24, 0, 0, 0, 0.06, -0.8, -3.3, 0.4, 1],
  wry: [-0.14, 0.31, 0.44, 0, 0, 0, 0.03, 0.89, 1.9, 4.9, -0.55, -0.65],
  laugh: [0.18, 0.84, 0.79, 0, 0, 0, 0.42, 0.11, 3.65, -2.8, -1.7, -1.5],
}
const ramp = (x) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}
export function actingAt(keys, t) {
  const channels = Array(12).fill(0)
  let amount = 0,
    laugh = 0,
    pulse = 0,
    drop = 0,
    turn = 0,
    tremor = 0
  for (const { start, end, emotion, strength } of keys) {
    const dt = t - start
    if (dt < -0.31 || t > end + 1.95) continue
    const sad = emotion === 'sad',
      alert = emotion === 'surprised',
      smiling = ['warm', 'wry', 'happy', 'laugh'].includes(emotion)
    const release = sad ? 1.87 : smiling ? 1.05 : 0.67
    const onset = alert ? 0.16 : sad ? 0.48 : 0.29
    const peak = alert ? 0.44 : emotion === 'angry' ? 0.19 : 0.12
    const hold = 1 - peak * ramp((dt - 0.19) / 0.53)
    const weight = strength * ramp((dt + 0.22) / onset) * (1 - ramp((t - end) / release)) * hold
    if (!weight) continue
    amount += weight
    for (let j = 0; j < channels.length; j++) channels[j] += weight * poses[emotion][j]
    if (emotion === 'laugh') {
      laugh += weight
      pulse += weight * (0.5 + 0.5 * Math.sin(dt * 24 + 0.1))
    }
    if (sad) {
      const down = ramp((dt + 0.16) / 0.16) * (1 - ramp((dt - 1.38) / 0.24))
      drop += down * weight
      tremor += weight * Math.sin(2 * Math.PI * dt * 6.35)
    }
    turn +=
      weight * (emotion === 'angry' ? 1.8 * Math.cos(dt * 7) : smiling ? 2.1 : alert ? -2.4 : sad ? -4.35 : 0)
  }
  // Crossfade neighbouring beats, including a smile fading into a frown.
  const denom = Math.max(1, amount)
  const [brow, smile, squint, concern, downturn, wide, nose, smirk, pitch, roll, gaze, lean] = channels.map(
    (v) => v / denom,
  )
  return {
    amount: Math.min(1, amount),
    brow,
    smile,
    squint,
    concern,
    downturn,
    wide,
    nose,
    smirk,
    pitch: pitch + 2.1 * pulse - laugh,
    roll,
    lean,
    turn: turn / denom,
    gaze: gaze - 3.1 * drop,
    drop: drop / denom,
    laugh: laugh / denom,
    pulse: pulse / denom,
    tremor: tremor / denom,
  }
}
