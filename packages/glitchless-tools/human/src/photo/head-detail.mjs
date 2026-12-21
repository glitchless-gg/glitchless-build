// Headless adaptation of Humanoit's head-detail and refine-points stages.
// Photos constrain visible surfaces only. Hard volume constraints require a
// registered scan. Every trial is evaluated with the original eye frame.
import { Vector3 } from '../../runtime/three.js'
import { bell, clamp, robust, smooth } from './math.mjs'
import { folded, step } from './upstream/step.js'
import { overlap } from './upstream/head-volume.js'
import { headFrame, headSurface, inspectHead, lipChecks, units } from './head-check.mjs'
import { lipTrace, lipCandidate } from './lip-fit.mjs'

const round = (n) => Math.round(n * 1000) / 1000
const rms = (xs) => Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length)
const mean = (a, f) => a.reduce((s, x) => s + f(x), 0) / a.length
const oblique = [
  [127, 356],
  [234, 454],
  [93, 323],
  [132, 361],
  [58, 288],
  [172, 397],
  [136, 365],
  [150, 379],
  [149, 378],
]
const cheek = [
  [50, 280],
  [205, 425],
  [187, 411],
  [101, 330],
  [117, 346],
  [123, 352],
]
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t)

function fields(x, y, z) {
  const r = Math.abs(x),
    s = Math.sign(x)
  const side = s * smooth(30, 61, r) * smooth(-92, -55, z)
  const cheek = smooth(23, 39, r) * smooth(77, 53, r) * smooth(-57, -10, z) * smooth(8, 22, y)
  return [
    [side * bell((y - 30) / 26) * smooth(60, 40, y), 0, 0],
    [side * bell((y - 69) / 24) * smooth(39, 61, y), 0, 0],
    [s * bell((r - 39) / 24) * bell((y - 94) / 19) * smooth(-44, 0, z), 0, 0],
    [0, 0, cheek * bell((y - 33) / 20)],
    [0, 0, cheek * bell((y - 57) / 24)],
    [0, 0, cheek * bell((y - 78) / 20)],
    [side * bell((y + 45) / 30) * smooth(0, -30, y), 0, 0],
  ]
}

const samplePoint = (frame, p, i) => frame.origin.map((v, d) => (p[i * 3 + d] - v) / frame.scale)
function photoPatches(frame, p, fit, features, zone, base) {
  const views = (fit.cameraViews ?? [fit.neutral]).filter((v) => v.unit >= 64 && Math.abs(v.yaw) < 0.67)
  if (!views.length) return
  const defaults = fit.defaults.features
  const jaw = defaults.jaw === features.jaw,
    cheeks = defaults.cheeks === features.cheeks
  const mask = [cheeks, jaw, jaw, cheeks, cheeks, jaw, cheeks].map(
    (v, i) =>
      v && ['cheek width', 'jaw', 'jaw', 'cheek depth', 'cheek depth', 'cheek depth', 'temples'][i] === zone,
  )
  const rows = []
  const verts = frame.ids.map((i) => {
    const [x, h, z] = samplePoint(frame, base, i)
    return { x, y: -h, z, i }
  })
  // Reserve alternate contour sites and three cheek landmarks. These do
  // not contribute to the least-squares system or move with the candidate.
  function row(label, hold, selected, axis, sign, target) {
    if (selected.length < 1) return
    const value = (q) =>
      mean(selected, ({ i }) => (sign * (q[i * 3 + axis] - frame.origin[axis])) / frame.scale)
    const col = mask.map((enabled, k) =>
      enabled ? sign * mean(selected, ({ x, y, z }) => fields(x, y, z)[k][axis]) : 0,
    )
    rows.push({ label, hold, value, col, target })
  }
  const observations = views.map((v) => ({
    v,
    weight: (clamp(v.unit / 155, 0.25, 1) * v.cos ** 3) / (1 + v.gap * 5),
  }))
  const metric = (fn, n = 3) => robust(observations, ({ v }) => fn(v), n)
  for (const [j, [a, b]] of oblique.entries()) {
    const y = metric((v) => 32 * (v.pts[a][1] + v.pts[b][1]) * clamp(1.75 / v.chin[1], 0.94, 1.055))
    const width = metric((v) => 32 * v.span(a, b))
    if (width < 16 || width > 92 || y < 0 || y > 111) continue
    for (const sign of [-1, 1]) {
      const group = verts
        .filter(
          (o) => sign * o.x > 10 && Math.abs(o.y - y) < 3.1 && o.z > Math.max(-59, -50 + 1.86 * (y - 71)),
        )
        .sort((a, b) => sign * (b.x - a.x))
        .slice(0, 5)
      // Perspective-correct the internal landmark band towards the skin edge.
      const target = width * (1.054 - 0.035 * smooth(76, 106, y))
      row(y < 50 ? 'Cheeks' : 'Jaw', j % 2 === 1, group, 0, sign, target)
    }
  }
  // Depth is a weak cue. Center relative to the nose tip to suppress camera
  // bias, and use only coherent residuals in the supported central cheek.
  for (const [j, [a, b]] of cheek.entries()) {
    const x = metric((v) => 32 * v.span(a, b)),
      y = metric((v) => 32 * (v.pts[a][1] + v.pts[b][1]))
    if (x < 30 || x > 64 || y < 15 || y > 70) continue
    const depth = metric((v) => {
      const z = (i) => 64 * (v.sin * v.pts[i][0] - v.cos * v.pts[i][2])
      return (z(a) + z(b)) / 2 - 0.56 * (z(1) - 40)
    }, 4)
    for (const sign of [-1, 1]) {
      const group = verts
        .filter((o) => Math.abs(o.x - sign * x) < 3.3 && Math.abs(o.y - y) < 3.3 && o.z > -55)
        .sort((a, b) => b.z - a.z)
        .slice(0, 4)
      row('Malar depth', j % 2 === 1, group, 2, 1, depth)
    }
  }
  // The scalp layer is already fitted to hair. Only a frontal short cut
  // can constrain the outer contour. Hair never determines back depth.
  if (fit.groom?.cut)
    for (const [j, [h, l, r]] of fit.groom.rows.entries()) {
      if (h > 78 || h < 25) continue
      for (const sign of [-1, 1]) {
        const group = verts
          .filter((o) => sign * o.x > 22 && Math.abs(o.y + h) < 2.7)
          .sort((a, b) => sign * (b.x - a.x))
          .slice(0, 4)
        row('Temple envelope', j % 2 === 1, group, 0, sign, (r - l) * 0.5 * 1.067)
      }
    }
  const train = rows.filter((r) => !r.hold),
    held = rows.filter((r) => r.hold)
  if (train.length < 6 || held.length < 4) return
  const residual = (q, rows) => rows.map((r) => r.value(q) - r.target)
  const cols = mask.map((_, j) => train.map((r) => r.col[j]))
  const ranges = [3.2, 4.1, 3.8, 4.6, 5, 3.4, 3.2]
  const solved = step(
    cols,
    residual(p, train).map((v) => -clamp(v, -6, 6)),
    new Float64Array(ranges.length),
    ranges.map((hi) => ({ lo: -hi, hi })),
    1.18,
  )
  const next = p.slice()
  for (const { x, y, z, i } of verts) {
    if (z < -92 || y > 122) continue
    const f = fields(x, y, z)
    // Protect the lid rims, glasses bridge and the two mouth loops.
    const guard =
      smooth(122, 108, y) *
      smooth(98, 71, -y) *
      (1 - smooth(58, 46, Math.abs(x)) * smooth(18, 11, Math.abs(y))) *
      (1 - smooth(36, 26, Math.abs(x)) * smooth(23, 13, Math.abs(y - 66)) * smooth(-5, 8, z))
    for (let d = 0; d < 3; d++)
      next[3 * i + d] +=
        frame.scale *
        guard *
        clamp(
          f.reduce((n, v, j) => n + v[d] * solved[j], 0),
          -5.2,
          5.2,
        )
  }
  const score = (q) => rms(residual(q, train)),
    reserved = (q) => rms(residual(q, held))
  const groups = (q) =>
    Object.fromEntries(
      [...new Set(held.map((r) => r.label))].map((k) => [
        k,
        round(
          rms(
            residual(
              q,
              held.filter((r) => r.label === k),
            ),
          ),
        ),
      ]),
    )
  return { next, score, reserved, groups, train: train.length, held: held.length }
}

// A fixed spatial split and a second set of triangle centroids keep sample
// selection independent of the optimizer. Use the existing registration.
export function scanPass(frame, p, base, scan, mode, locks) {
  const vault = mode === 'vault',
    radius = vault ? 38 : mode === 'fine' ? 12 : 20,
    limit = vault ? 8 : 1.2
  const a = frame.points(base),
    s = frame.points(p),
    t = frame.triangles,
    centers = [],
    used = new Set(),
    labels = new Map()
  const hit = { point: new Vector3() },
    u = new Vector3()
  const region = (x, y, z) => {
    if (vault) return y > 63 ? 'Crown' : y > -43 && z < -105 ? 'Back' : null
    if (z < 0 || Math.abs(x) > 70) return null
    if (y > 8) return 'Forehead'
    if (y > -41 || (Math.abs(x) < 32 && y > -91)) return null
    if (y < -84) return locks.jaw ? null : Math.abs(x) < 28 ? 'Chin' : 'Jaw'
    return locks.cheeks ? null : 'Cheeks'
  }
  const normals = new Float32Array(s.length),
    b = new Vector3(),
    c = new Vector3()
  for (let k = 0; k < t.length; k += 3) {
    u.fromArray(s, t[k] * 3)
    b.fromArray(s, t[k + 1] * 3).sub(u)
    c.fromArray(s, t[k + 2] * 3).sub(u)
    b.cross(c)
    for (let j = 0; j < 3; j++) {
      const n = t[j + k] * 3
      normals[n] += b.x
      normals[n + 1] += b.y
      normals[n + 2] += b.z
    }
  }
  for (let i = 0; i < a.length; i += 3) {
    const name = region(a[i], a[i + 1], a[i + 2])
    if (!name) continue
    labels.set(i / 3, name)
    const pos = new Vector3().fromArray(a, i)
    const bin = pos
      .toArray()
      .map((v) => Math.floor(v / (vault ? 5 : 2.8)))
      .join('/')
    if (used.has(bin)) continue
    used.add(bin)
    const normal = new Vector3().fromArray(normals, i).normalize()
    u.fromArray(s, i)
    scan.closestPointToPoint(u, hit)
    const diff = hit.point.sub(u).dot(normal)
    centers.push({ i, pos, normal, name, diff, d: hit.distance, hold: centers.length % 5 === 2 })
  }
  const train = centers.filter((r) => !r.hold && r.d < (vault ? 16 : 4) && Math.abs(r.diff) > r.d * 0.65)
  const reserved = centers.filter((r) => r.hold)
  const ranked = []
  for (const row of train) {
    if (Math.abs(row.diff) < 0.1) continue
    const near = train.filter((o) => row.pos.distanceToSquared(o.pos) < radius * radius * 0.25)
    if (near.length < 5) continue
    const delta = mean(near, (v) => v.diff)
    if (delta * row.diff > 0 && Math.abs(delta) > 0.08)
      ranked.push({ ...row, delta: clamp(delta, -limit, limit) })
  }
  const handles = []
  for (const row of ranked.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))) {
    if (handles.some((h) => h.pos.distanceToSquared(row.pos) < radius * radius * 0.25)) continue
    handles.push(row)
    if (handles.length >= (mode === 'fine' ? 128 : 64)) break
  }
  if (!handles.length || reserved.length < 3) return
  const next = p.slice()
  for (const [j, name] of labels) {
    u.fromArray(a, 3 * j)
    const guard = vault
      ? Math.max(smooth(63, 85, u.y), smooth(-105, -130, u.z) * smooth(-43, -18, u.y))
      : smooth(0, 14, u.z) *
        smooth(70, 57, Math.abs(u.x)) *
        (name === 'Forehead'
          ? smooth(8, 22, u.y)
          : smooth(-41, -53, u.y) * Math.max(smooth(32, 46, Math.abs(u.x)), smooth(-91, -102, u.y)))
    b.set(0, 0, 0)
    let total = 0
    for (const h of handles) {
      const d = h.pos.distanceToSquared(u) / (radius * radius)
      if (d >= 1) continue
      const w = (1 - d) ** 3
      b.addScaledVector(h.normal, h.delta * w)
      total += w
    }
    b.multiplyScalar((guard * frame.scale) / Math.max(1, total))
    const k = 3 * frame.ids[j]
    next[k] += b.x
    next[k + 1] += b.y
    next[k + 2] += b.z
  }
  const measure = (q, rows) => {
    const points = frame.points(q)
    return rms(rows.map(({ i }) => scan.closestPointToPoint(u.fromArray(points, i), hit).distance))
  }
  const triangles = (q) => {
    const points = frame.points(q),
      groups = {}
    for (let i = 0; i < t.length; i += 3) {
      const name = labels.get(t[i]) ?? labels.get(t[i + 1]) ?? labels.get(t[i + 2])
      if (!name) continue
      u.set(0, 0, 0)
      for (let j = 0; j < 3; j++) u.add(b.fromArray(points, t[i + j] * 3))
      ;(groups[name] ??= []).push(scan.closestPointToPoint(u.multiplyScalar(1 / 3), hit).distance)
    }
    return Object.fromEntries(Object.entries(groups).map(([name, rows]) => [name, round(rms(rows))]))
  }
  return {
    next,
    score: (q) => measure(q, train),
    reserved: (q) => measure(q, reserved),
    groups: triangles,
    train: train.length,
    held: reserved.length,
    handles: handles.length,
  }
}

// Sweep the real exported Blink and Smile deltas on the same opened skin
// triangles. Rotate about the jaw joint using the exported weights.
function motionCheck(body, start, trial, { indices, blink, smile, pivot, extra }) {
  const triangles = [],
    affected = new Set()
  for (let j = 0; j < indices.length; j += 3) {
    const ids = [indices[j], indices[j + 1], indices[j + 2]]
    if (
      !ids.some(
        (i) =>
          start[3 * i] !== trial[3 * i] ||
          start[3 * i + 1] !== trial[3 * i + 1] ||
          start[3 * i + 2] !== trial[3 * i + 2],
      )
    )
      continue
    triangles.push(...ids)
    for (const i of ids) affected.add(i)
  }
  const a = start.slice(),
    b = trial.slice(),
    jaw = body.jointNames.indexOf('c_jaw')
  const weights = new Map()
  for (const i of affected) {
    let w = 0
    for (let k = 4 * i; k < 4 * i + 4; k++) if (body.skinIndices[k] === jaw) w += body.skinWeights[k]
    weights.set(i, w)
  }
  function check(lip = 0, lid = 0, angle = 0, morph = null) {
    const sin = Math.sin(angle),
      cos = Math.cos(angle)
    for (const [i, weight] of weights) {
      const k = i * 3
      for (let j = k; j < k + 3; j++) {
        const d = smile[j] * lip + blink[j] * lid + (morph?.[j] ?? 0)
        a[j] = start[j] + d
        b[j] = trial[j] + d
      }
      if (weight && angle)
        for (const p of [a, b]) {
          const y = p[k + 1] - pivot[1],
            z = p[k + 2] - pivot[2]
          p[k + 1] += weight * ((cos - 1) * y - sin * z)
          p[k + 2] += weight * ((cos - 1) * z + sin * y)
        }
    }
    return !folded(triangles, a, b, body.vertexCount)
  }
  for (let i = 0; i <= 100; i++) if (!check(0, i / 100)) return 'blink'
  for (const t of [0.25, 0.5, 0.75, 1]) {
    if (!check(t)) return 'smile'
    if (!check(0, 0, t * 0.125)) return 'jaw'
  }
  if (!check(0.8, 1, 0.05)) return 'combined'
  for (const shape of extra) if (!check(0, 0, 0, shape.delta)) return shape.name
  return null
}
export function refineHead(body, p, fit, features, poses) {
  const base = p.slice(),
    frame = headFrame(body, p),
    scan = fit.scan
  const trace = lipTrace(fit)
  const bands = scan && lipChecks(frame, base, scan)
  const locks = Object.fromEntries(
    ['jaw', 'cheeks', 'lips'].map((k) => [k, features[k] !== fit.defaults.features[k]]),
  )
  const info = (fit.report.geometry.detail = { units, passes: [] })
  const volume = (q) => overlap(scan.grid(), headSurface(frame.points(q), frame.triangles).grid())
  const apply = (mode, proposal) => {
    const row = { mode, accepted: false }
    info.passes.push(row)
    if (!proposal) {
      row.reason = 'Insufficient supported measurements or protected by recipe'
      return row
    }
    const { next, score, reserved, groups, gap, train, held, handles } = proposal
    const prior = score(p),
      validation = reserved?.(p),
      initial = groups?.(p)
    Object.assign(row, { train, held, handles, before: round(prior), after: round(prior) })
    if (reserved)
      row.validation = {
        before: round(validation),
        after: round(validation),
        regionsBefore: initial,
        regionsAfter: initial,
      }
    const v0 = scan ? volume(p) : null
    const lipBefore = bands?.(p)
    for (const gain of [1, 0.8, 0.625, 0.5, 0.25, 0.125]) {
      const q = gain === 1 ? next : mix(p, next, gain)
      const err = score(q)
      if (!(err < prior - 0.0001)) {
        row.reason = 'No improvement'
        continue
      }
      if (gap && Math.abs(gap(q) - gap(p)) > 0.1) {
        row.reason = 'Lip contact'
        continue
      }
      if (reserved && !(reserved(q) <= validation + 0.00001)) {
        row.reason = 'Reserved sites regressed'
        continue
      }
      const region = groups?.(q)
      if (initial && Object.keys(initial).some((k) => region[k] > initial[k] + 0.05)) {
        row.reason = 'Regional regression'
        continue
      }
      if (bands) {
        const after = bands(q)
        if (Object.keys(lipBefore).some((k) => after[k].rms > lipBefore[k].rms + 0.05)) {
          row.reason = 'Lip triangle regression'
          continue
        }
      }
      if (v0?.valid) {
        const v = volume(q)
        if (
          !v.valid ||
          v.regions.All.iou < v0.regions.All.iou - 0.0001 ||
          (mode === 'vault' && v.regions.All.iou <= v0.regions.All.iou)
        ) {
          row.reason = 'Volume regression'
          continue
        }
      }
      const failure = motionCheck(body, base, q, poses)
      if (failure) {
        row.reason = 'Motion guard: ' + failure
        continue
      }
      if (reserved) Object.assign(row.validation, { after: round(reserved(q)), regionsAfter: region })
      delete row.reason
      row.accepted = true
      row.after = round(err)
      row.gain = gain
      row.motion = {
        blinkSteps: 101,
        smileSteps: 4,
        jawSteps: 4,
        combined: true,
        additional: poses.extra.length,
        folds: 0,
      }
      p.set(q)
      break
    }
    return row
  }
  for (const zone of ['jaw', 'cheek width', 'cheek depth', 'temples'])
    apply(zone, photoPatches(frame, p, fit, features, zone, base))
  const metrics = photoPatches(frame, base, fit, features, 'report', base)
  const form = trace && !locks.lips ? lipCandidate(body, p, frame, trace) : null
  const lips = apply('lip shape', form)
  fit.report.face.lipShape = {
    ...lips,
    photos: trace?.photos ?? [],
    metric: 'RMS of upper height, lower height, half width and corner lift at 64 mm eye spacing',
  }
  if (form) Object.assign(fit.report.face.lipShape, { contactChange: round(form.gap(p) - form.gap(base)) })
  if (scan) {
    const valid = volume(base).valid
    for (const mode of ['broad', 'vault', 'fine']) {
      if (mode === 'vault' && !valid) {
        info.passes.push({ mode, accepted: false, reason: 'Incomplete volume' })
        continue
      }
      apply(mode, scanPass(frame, p, base, scan, mode, locks))
    }
  } else
    info.passes.push({
      mode: 'vault',
      accepted: false,
      reason: 'No registered scan. Keep the estimated back of the head.',
    })
  let result = inspectHead(frame, base, p, scan)
  if (
    scan &&
    result.volume.before.valid &&
    (!result.volume.after.valid ||
      result.volume.after.regions.All.iou < result.volume.before.regions.All.iou - 0.001)
  ) {
    p.set(base)
    for (const row of [...info.passes, fit.report.face.lipShape])
      if (row.accepted) {
        row.accepted = false
        row.reason = 'Rolled back after volume check'
        row.after = row.before
      }
    if (form) fit.report.face.lipShape.contactChange = 0
    for (const row of info.passes)
      if (row.validation) {
        row.validation.after = row.validation.before
        row.validation.regionsAfter = row.validation.regionsBefore
      }
    result = inspectHead(frame, base, p, scan)
  }
  if (metrics)
    info.photo = {
      metric:
        'RMS on fixed contour and depth sites excluded from these patch solves. Estimates from the supplied views, not scan distances.',
      held: metrics.held,
      before: round(metrics.reserved(base)),
      after: round(metrics.reserved(p)),
      regionsBefore: metrics.groups(base),
      regionsAfter: metrics.groups(p),
    }
  fit.report.geometry.headReview = result
  if (result.orbit.after.measured !== 42)
    fit.report.warnings.push('Incomplete head orbit. Check clipped views before relying on surface metrics.')
  if (result.orbit.regressions.length)
    fit.report.warnings.push(
      'Some regional 90th percentile scan errors increased. Review geometry.headReview.orbit.regressions.',
    )
  if (!result.volume.after.valid)
    fit.report.warnings.push('The head surface is open or clipped. Volume comparison is inconclusive.')
}
