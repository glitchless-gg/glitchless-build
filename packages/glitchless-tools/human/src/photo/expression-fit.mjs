import { upperIncisors } from './dentition.mjs'
import { clamp, smooth } from './math.mjs'

const round = n => Math.round(n * 100) / 100

// Work in the roll-corrected 64-unit eye frame. A smile should not set
// the resting aperture. Require two visible lids and reject one-sided blinks.
export function lidOpening(view) {
  if (!view || view.unit < 108 || Math.abs(view.yaw) > .42) return
  const openings = []
  for (const [a, b, top, low, iris] of [[33,133,159,145,468], [362,263,386,374,473]]) {
    const width = view.span(a,b) * 64
    const upper = view.pts[top][1], lower = view.pts[low][1]
    const height = 64 * (lower - upper)
    const fraction = (view.pts[iris]?.[1] - upper) * 64 / height
    if (!(width > 19 && width < 36 && height >= 4 && height <= 14 &&
          fraction > .2 && fraction < .8)) return
    openings.push(height)
  }
  if (Math.abs(openings[0] - openings[1]) > 1.8) return
  return round((openings[0] + openings[1]) / 2)
}

// Compare the central dental band with the nearby skin and lower lip.
// Never project a photograph onto crowns or infer individual tooth shapes.
export function enamelEvidence(v) {
  if (!v || v.unit < 110 || Math.abs(v.yaw) > .32 || !(v.gap > .16 && v.gap < .46)) return
  const top = v.pts[13][1], bottom = v.pts[14][1]
  const samples = []
  let columns = 0
  for (let i = -6; i <= 6; i++) {
    const x = v.mouth[0] + v.lips * i / 22
    const lip = bottom + .38 * (v.pts[17][1] - bottom)
    if (!v.inside(x, top) || !v.inside(x, lip)) return
    const floor = Math.max(84, v.skin[1] * .86, v.sample(x,lip)[1] + 24)
    let hits = 0
    for (const fraction of [.24,.32,.4,.48,.56]) {
      const [r,g,b] = v.sample(x, top + fraction * v.gap)
      if (g > floor && g > r * .67 && b > g * .62 && b < g * 1.22 && g < 253) {
        samples.push(g)
        hits++
      }
    }
    if (hits >= 3) columns++
  }
  if (columns < 7) return
  const level = samples.sort((a,b)=>a-b)[Math.floor(samples.length / 2)]
  const incisors = upperIncisors(v)
  return {
    photo: v.id, columns, ...(incisors && { incisors }),
    strength: round(smooth(1.03,1.82,level / Math.max(65,v.skin[1]))),
    display: round(clamp((64 * v.gap - 13) / 10)),
  }
}

export function expressionFit(neutral, grin, evidence) {
  if (neutral.gap >= .1) return
  const rest = lidOpening(neutral)
  if (rest && rest > 7.2) {
    const smile = grin.gap > .14 && grin !== neutral ? lidOpening(grin) : undefined
    evidence.lids = { photo: neutral.id, rest }
    if (smile && smile < rest) {
      evidence.lids.smile = smile
      evidence.lids.squeeze = round(clamp((rest - smile - 2.1) * .61, 0, 1.3))
    }
  }
  if (evidence.smile != null) {
    const teeth = enamelEvidence(grin)
    if (teeth) evidence.teeth = teeth
    const drop = (grin.chin[1] - neutral.chin[1]) * 64
    if (drop > 0 && drop < 15) {
      evidence.chinDrop = round(clamp(drop * .45, 0, 3.6))
      // A long open smile moves the chin down while the jaw turns inward.
      // Require corroborated taper and a frontal expression. Ignore pitch
      // changes inconsistent with the measured opening of the mouth.
      const travel = drop / (64 * grin.gap)
      if (evidence.taper > 0 && Math.abs(grin.yaw) < .22 && travel > .16 && travel < .68) {
        const ratio = grin.chinWidth / grin.chin[1]
        if (ratio > .73 && ratio < 1.04) {
          const turn = smooth(1.025, .92, ratio) * smooth(0, 3, evidence.taper)
          evidence.jawArc = round(turn * clamp((drop - evidence.chinDrop) * .55, 0, 2.6))
        }
      }
    }
  }
}
