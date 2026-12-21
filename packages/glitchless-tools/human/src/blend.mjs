// Body tracks are mutually exclusive. The mask follows the hierarchy so
// wrist helpers and finger joints are carried along with their shoulder.
export function motionMask(model) {
  const branch = model.getObjectByName('c_spine0')
  if (!branch) throw Error('Movement clips need the Momentum spine.')
  const upper = new Set()
  branch.traverse((bone) => upper.add(bone.name))
  return (track) => {
    if (
      /^(c_(neck|head|jaw)|[lr]_eye)\.quaternion$/.test(track.name) ||
      track.name.endsWith('.morphTargetInfluences')
    )
      return 'face'
    return upper.has(track.name.split('.')[0]) ? 'upper' : 'lower'
  }
}

const limit = (x) => Math.max(0, Math.min(1, x))
const ramp = (x) => {
  const p = limit(x)
  return p * p * (3 - 2 * p)
}
const wrap = (x) => x - Math.floor(x)

// Weight a gait by how much of the requested velocity its stride covers.
// One cycle advances by the sum of the longitudinal and lateral rates.
export function strideMix(motion, phase, forward, right, dt) {
  const { Walk, Run, StrafeLeft } = motion
  const sprint = limit((forward - Walk.speedMps) / (Run.speedMps - Walk.speedMps))
  const rateF = Math.abs(forward) / (Walk.distanceM + sprint * (Run.distanceM - Walk.distanceM))
  const rateS = Math.abs(right) / StrafeLeft.distanceM
  const rate = rateF + rateS
  const side = rate > 1e-4 ? rateS / rate : 0
  const speed = Math.hypot(forward, right)
  phase = wrap(phase + dt * rate)
  return {
    phase,
    sprint,
    side,
    speed,
    move: ramp(speed / Walk.speedMps),
    walking: wrap(0.19 + (forward >= 0 ? phase : -phase)),
    direction: right > 0 ? 'StrafeRight' : 'StrafeLeft',
  }
}

// A reversing strafe passes through zero speed. Wait for a sustained stop
// before adding a planted pose, then ease the hips in over 200 ms.
export function settleTime(motion, elapsed, speed, dt) {
  return speed >= 0.8 * motion.Walk.speedMps ? 0 : Math.min(0.5, elapsed + dt)
}

// Keep the planted whole-body version at rest. As the player accelerates,
// only the spine branch carries the action. The original gait never pauses.
export function actionMask(motion, gesture, speed, settled = 0.5) {
  if (!gesture) return { upper: 0, lower: 0 }
  const { name, time, fade = 0 } = gesture
  const take = motion[name]
  const mobile = take.layer === 'upper'
  const upper =
    (take.family === 'Arc' ? handoff(motion, gesture).total : ramp(time / (mobile ? 0.28 : 0.32))) *
    ramp((take.duration - time) / (take.family === 'Arc' ? 0.26 : mobile ? 0.32 : 0.35)) *
    (1 - ramp(fade / 0.24))
  const plant = ramp((settled - 0.3) / 0.2) * (1 - ramp((speed / motion.Walk.speedMps - 0.05) / 0.75))
  return { upper, lower: mobile ? upper * plant : upper }
}

// Velocity is in actor space. Compare like units across actors of different
// heights. Resolve ties in export order and do not change a playing take.
export function chooseArc(motion, forward, right, history = []) {
  const x = forward / motion.Run.speedMps,
    y = right / motion.StrafeRight.speedMps
  let chosen = 'Arc',
    best = Infinity
  for (const [name, clip] of Object.entries(motion)) {
    if (clip.family !== 'Arc') continue
    const [f, s] = clip.preferredVelocity
    const penalty = name === history[0] ? 100 : name === history[1] ? 0.85 : 0
    const score = (x - f) ** 2 + (y - s) ** 2 + penalty
    if (score < best) {
      best = score
      chosen = name
    }
  }
  return chosen
}

// Store the request only. The movement at the handoff selects the take.
export function queueArc(gesture, motion) {
  if (gesture && motion[gesture.name]?.family === 'Arc') gesture.queued = true
}
export function beginArc(motion, forward, right, history, previous = null) {
  const name = chooseArc(motion, forward, right, history)
  history.unshift(name)
  history.length = Math.min(2, history.length)
  return { name, time: 0, previous: previous ? { name: previous.name, time: previous.time } : null }
}
export function advanceArc(gesture, motion, forward, right, history, dt) {
  const clip = motion[gesture.name]
  if (gesture.queued && gesture.time + dt + 1e-7 >= clip.events.chainAt) {
    const into = Math.max(0, clip.events.chainAt - gesture.time)
    gesture.time += into
    dt = Math.max(0, dt - into)
    gesture = beginArc(motion, forward, right, history, gesture)
  }
  gesture.time += dt
  if (gesture.previous) {
    gesture.previous.time += dt
    if (gesture.time >= 0.26) gesture.previous = null
  }
  return gesture
}

export function handoff(motion, gesture) {
  const current = ramp(gesture.time / 0.26)
  const old = gesture.previous
  // Freeze the exit envelope at the instant of the handoff. Otherwise
  // the old clip's normal fade-out fights the crossfade for a few frames.
  const previous = old ? (1 - current) * ramp((motion[old.name].duration - (old.time - gesture.time)) / 0.26) : 0
  const total = current + previous
  return { total, share: total > 0 ? current / total : 1 }
}

// All demo inputs use the same button. No named variations on the timeline.
export const blendCues = [0.65, 1.18, 2.03, 3.68, 4.22, 4.63, 6.6, 7.14, 9.3, 9.94].map((at) => ({
  at,
  name: 'Arc',
}))
export function blendInput(t) {
  const at = (from, to) => t >= from && t < to
  const smooth = (from, to) => ramp((t - from) / (to - from))
  const orbit = -0.73 + 1.78 * smooth(0, 4.25) + 1.02 * smooth(4.15, 7.8) + 0.86 * smooth(7.85, 12.6)
  return {
    forward: at(0.1, 3.12) || at(8.49, 11.67) ? 1 : at(7.02, 8.32) ? -1 : 0,
    right: at(3.12, 4.71) ? 1 : at(4.71, 6.96) || at(8.49, 9.55) ? -1 : 0,
    sprint: at(0.25, 2.02) || at(8.49, 11.23),
    orbit: -Math.PI / 2 - orbit,
  }
}
