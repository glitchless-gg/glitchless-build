import { alignPortrait } from './align.mjs'
import { refineNose } from './nose.mjs'
import { refineContour } from './contour.mjs'
import { bell, clamp, smooth } from './measure.mjs'

// Apply measured changes in the neutral bind pose. Anchor coordinates are
// shared by every MHR identity, including both sides of every UV seam.
export function sculpt(body, position, fit, features = fit.defaults.features) {
  const { neutral: face, second } = fit
  const at = (id, d) => position[body.landmarks[id] * 3 + d]
  const eye = (side) => position[3 * body.landmarks[side].eyeUpper]
  const scale = (eye('left') - eye('right')) / 64
  const eyeY =
    [1, 2].reduce(
      (sum, i) => sum + position[3 * body.landmarks.left[i === 1 ? 'eyeUpper' : 'eyeLower'] + 1],
      0,
    ) / 2
  const dy = (id, target, max) => clamp((eyeY - at(id, 1)) / scale - 64 * target, -max, max)
  const noseY = dy('nose', face.tip[1] * 0.64 + second.tip[1] * 0.36 - 0.049, 7)
  const mouthY = dy('upperLip', face.mouth[1] - 0.084, 5)
  const chinY = dy('chin', face.chin[1] * 0.76 + second.chin[1] * 0.24, 8)
  const breadth = clamp(
    ((fit.shape.breadth ?? face.breadth * 0.53 + second.breadth * 0.47) - 2.17) * 14 - 1.44,
    -4.75,
    4,
  )
  const taper = clamp((face.chinWidth * 0.67 + second.chinWidth * 0.33 - 1.85) * 24, -6, 4)
  const width = clamp((face.lips - 0.85) * 25, -4.4, 5) -
    (fit.report.face.likeness?.smile && features.lips === fit.defaults.features.lips ?
      clamp((1-face.lips)*30,0,2.6) : 0)
  const fullness = clamp(((fit.shape.lipHeight ?? face.lipHeight) - 0.239) * 22, -1.36, 4)
  const lift = fit.shape.corners.map((t) => clamp((t - 2.6) * 0.34, -1.48, 2.72))
  const taperJaw = clamp((face.chinWidth / face.breadth - 0.85) * 27 - 3.55, -6.25, 0.35)
  const noseLength = clamp((0.62 * face.base[1] + 0.38 * second.base[1] - 0.754) * 28, -2.1, 5.2)
  // Keep the shorter, foreshortened view from overextending the jaw.
  const chinTrim = clamp(5.84 + (1.89 - face.chin[1]) * 6, 3.2, 7.51)
  const alar = clamp((0.74 * face.nose + 0.26 * second.nose - 0.558) * 24, -1.54, 2.97)
  const chinDepth = clamp((face.chin[2] - 0.16) * 16, -2, 5.4)
  const bridge = clamp((second.base[1] - 0.77) * 12, -1.6, 2.6)
  const measured = fit.report.face.likeness
  const taperFit = features.jaw === fit.defaults.features.jaw ? measured?.taper ?? 0 : 0
  const wingFit = features.noseWidth === fit.defaults.features.noseWidth ? measured?.wing ?? 0 : 0
  const jaw = body.jointNames.indexOf('c_jaw')
  const lidDelta = new Float32Array(position.length)
  for (let k = 0; k < position.length; k += 3) {
    const x = body.anchor[k] * 1000,
      y = body.anchor[k + 1] * 1000,
      z = body.anchor[k + 2] * 1000
    if (y < 1480) continue
    const r = Math.abs(x),
      s = Math.sign(x),
      f = smooth(66, 119, z)
    const area = (u, v, w, h) => bell((r - u) / w) * bell((y - v) / h)
    const nasal = area(0, 1589, 29, 17)
    const lips = area(0, 1557, 38, 16)
    const lid = area(32, 1623, 18, 10) * f
    const sideId = Number(x > 0)
    const contour = fit.shape.lids?.[sideId]
    let lidY = clamp(y - 1623, -7, 7) * lid * (fit.shape.eyes[sideId] - 0.9)
    let tilt = 0
    if (contour && r < 69 && y > 1593 && y < 1653) {
      // The inner corner sits below the arc of the upper lid. Raise the
      // outer corner in the rest mesh and preserve that tilt on closure.
      tilt = contour.lift * area(46, 1621.5, 8.8, 9.5) * smooth(80, 110, z)
      const arc = smooth(18.9, 24.1, r) * smooth(46.2, 39, r)
      const local = contour.inset * bell((r - 25) / 4.9) + contour.outset * bell((r - 39) / 4.7)
      const height = 0.19 + 0.084 * (contour.opening - 10) + 0.083 * local
      const upper = smooth(1620.8, 1625, y)
      lidY =
        (clamp(y - 1623, -6, 6) * height + 0.38 * upper + 0.31 * bell((r - 26) / 5.5)) *
        arc *
        bell((y - 1623) / 9.4) *
        f
    }
    // Use neutral lid evidence only when a full orbit fit is unavailable.
    // Keep this displacement in lidDelta so closure remains exact.
    if (!contour && measured?.lids) {
      const target = clamp((measured.lids.rest - 8.55) * .57, -.4, .92)
      lidY += target * area(32,1626,10,5) * smooth(1621,1625,y) * f
    }
    const browHeight = fit.shape.brow[sideId][1]
    const browLift = clamp((browHeight - 18) * 0.37, -2.25, 2.3) * area(30, 1642, 25, 9) * f
    lidDelta[k + 1] = scale * lidY
    let lower = 0
    for (let j = (k / 3) * 4; j < (k / 3) * 4 + 4; j++)
      if (body.skinIndices[j] === jaw) lower += body.skinWeights[j]
    const seal = (2 * lower - 1) * 1.81 * area(0, 1557, 29, 4)
    const curve = area(0, 1513, 57, 30) * smooth(8, 103, z)
    const side = area(64, 1571, 29, 67) * smooth(-15, 78, z)
    const deltaX =
      s *
      (breadth * side +
        taperJaw * area(46, 1542, 28, 35) * smooth(-15, 86, z) +
        taper * area(55, 1541, 21, 44) * smooth(-12, 100, z) +
        f * (width * area(24, 1557, 18, 19) - (0.24 - alar) * area(18, 1587, 9, 9)))
    const deltaY =
      (chinY + chinTrim) * curve +
      browLift +
      tilt +
      f *
        ((noseY - noseLength - 0.25) * nasal +
          0.58 * area(17, 1586, 11, 10) +
          (mouthY - 0.73) * lips +
          lift[sideId] * area(24, 1557, 8.6, 10) +
          (measured?.smile != null && features.lips === fit.defaults.features.lips
            ? 1.95 * area(25,1557,11,13) - 1.15 * area(0,1557,17,16) : 0) +
          seal +
          fullness * (area(6, 1564, 18, 4.6) - area(6, 1549, 19, 5))) +
      lidY
    const deltaZ =
      -(0.91 + chinDepth) * curve +
      f *
        (3.53 * area(0, 1590, 10, 9) +
          (1.15 + bridge) * area(0, 1607, 9, 18) +
          1.78 * area(3, 1554, 20, 9) -
          0.77 * area(0, 1557, 22, 1.68) +
          0.65 * area(3, 1550, 16, 4.1) -
          0.85 * area(29 + 0.37 * (1570 - y), 1571, 4, 10) +
          0.55 * area(6, 1567, 4.7, 8) -
          0.57 * area(0, 1568, 3.4, 8) -
          2.73 * area(40, 1562, 17, 23) +
          0.92 * area(31, 1640, 21, 8) +
          0.46 * area(32, 1614, 16, 4.6) +
          0.39 * area(34, 1606, 16, 7.1) +
          0.66 * area(33, 1629 - 0.071 * (r - 32) ** 2, 14, 2.6) -
          0.91 * area(33, 1632 - 0.078 * (r - 32) ** 2, 14, 1.7) +
          0.33 * area(33, 1617 + 0.045 * (r - 32) ** 2, 13, 2.45) -
          0.26 * area(28, 1609.8 - 0.24 * (r - 28), 11, 2.91) +
          1.18 * area(43, 1584, 20, 23) +
          1.47 * area(17, 1586, 7, 6) -
          0.92 * area(21, 1587, 3.5, 6) -
          2.42 * area(11, 1582, 5.4, 3.3) +
          0.65 * fullness * lips -
          1.09 * area(0, 1544, 24, 5) -
          1.26 * area(26, 1557, 5, 6))
    // Change only the flank below the cheek. Keep the lips and all oral
    // vertices outside the field. The usual alignment and fold checks follow.
    const flank = smooth(26,51,r)*smooth(-5,47,z)*area(53,1545,34,42)
    const wing = smooth(4,14,r)*f*area(17,1587,12,10)
    position[k] += (deltaX + s*(wingFit*wing - taperFit*flank)) * scale
    position[k + 1] += deltaY * scale
    position[k + 2] += deltaZ * scale
    if (fit.depth && z > 40) {
      // Blend overlapping depth controls along the midline, then taper
      // to the temples. Preserve the sockets and the orbital rim.
      const d = fit.depth
      const root = area(0, 1623, 11, 14)
      const ridge = area(0, 1607, 12, 12)
      const tip = area(0, 1590, 18, 14)
      const lip = area(0, 1557, 32, 18)
      const chin = area(0, 1522, 39, 23)
      const mid =
        (root * d.root + ridge * d.bridge + tip * d.tip + lip * d.lip + chin * d.chin) /
        Math.max(1, root + ridge + tip + lip + chin)
      const cheek = area(48, 1592, 18, 17)
      const jaw = area(54, 1564, 17, 24)
      position[k + 2] +=
        scale * (mid * smooth(62, 114, z) + (cheek * d.cheek + jaw * d.jaw) * smooth(40, 105, z) * 0.67)
    }
  }
  refineNose(body, position, scale, fit.nose)
  if (fit.contour) {
    // Let manual recipe adjustments survive the silhouette fit.
    const { contour, defaults } = fit
    const width = (features.jaw - defaults.features.jaw) * 4
    const correction = refineContour(body, position, scale, {
      ...contour,
      // The template allowance for partial outlines can undo a narrow
      // measured jaw. Reduce it only with a consistent second view.
      taperEvidence: taperFit,
      arch: contour.arch + (features.cheeks - defaults.features.cheeks) * 3,
      angle: contour.angle + width,
      chin: contour.chin + 0.55 * width,
    })
    if (correction)
      fit.report.face.contour.change = Object.fromEntries(
        Object.entries(correction).map(([k, v]) => [k, Math.round(100 * v) / 100]),
      )
  }
  alignPortrait(body, position, scale, fit, features)
  return { lidDelta, scale, iris: fit.shape.iris, sizeOnly:fit.sizeOnly }
}

// The smile uses the kit's blendshapes, adjusted by the measured aperture
// and corner separation. Keep the speech Smile target independent if present.
export function expression(body, spec, base, rest, fit, unit, oral) {
  const gap = fit.grin.gap
  const amount = fit.report.expression ? clamp(gap * 2.2, 0.42, 1) : 0.6
  const wide = fit.report.expression ? clamp((fit.grin.lips - 0.79) * 1.48 + 0.255, 0.48, 1) : 0.73
  // Fit the smile arc separately from the relaxed lip seal. An open
  // smile lifts the corners even when the neutral close-up does not.
  const { grin } = fit
  const arc =
    fit.cameraViews && fit.report.expression
      ? clamp(64 * (grin.mouth[1] - (grin.pts[61][1] + grin.pts[291][1]) * 0.5), 0, 6)
      : 0
  const e = base.slice()
  for (const [a, b, n] of [
    [32, 33, 0.81 * wide],
    [4, 5, 0.19 * wide],
    [70, 71, 0.79 * amount],
    [54, 55, 0.51 * amount],
    [28, 29, 0.22 * wide],
    [16, 17, 0.105 * wide],
  ])
    e[a] = e[b] = n
  const smile = body.evaluate(spec.body, 'a', { expressions: e, computeNormals: false })
  const jaw = body.jointNames.indexOf('c_jaw')
  const delta = new Float32Array(rest.length)
  for (let k = 0; k < rest.length; k += 3) {
    const x = body.anchor[k] * 1000,
      y = body.anchor[k + 1] * 1000,
      z = body.anchor[k + 2] * 1000
    if (y < 1490 || z < 28) continue
    const r = Math.abs(x),
      f = smooth(54, 115, z)
    const region = (u, v, w, h) => bell((r - u) / w) * bell((y - v) / h)
    const lift = f * wide
    for (let d = 0; d < 3; d++) delta[k + d] = (smile.positions[k + d] - rest[k + d]) * f
    delta[k] += unit * lift * Math.sign(x) * (1.47 * region(23, 1557, 8, 16) + 1.5 * region(16, 1587, 10, 9))
    const evidence = fit.report.face?.likeness
    const spread = evidence?.smile
    if (spread != null) {
      const corner = f * smooth(5,22,r) * region(24,1557,22,16)
      delta[k] *= 1 + corner*(spread-1)
      delta[k] -= unit * Math.sign(x) * corner * (1-spread) * 3.4
      // Resting corners and the raised corners come from separate poses.
      if (spec.features?.lips === fit.defaults?.features?.lips)
        delta[k+1] -= unit * f * (3.4 * region(25,1557,12,14) - 1.15 * region(0,1557,17,16))
    }
    // The upper and lower lip share nearly the same Y coordinate at
    // the seal. Separate them by jaw weights so neither rolls over the teeth.
    let lower = 0
    for (let j = (k / 3) * 4; j < (k / 3) * 4 + 4; j++)
      if (body.skinIndices[j] === jaw) lower += body.skinWeights[j]
    const bottom = smooth(0.28, 0.73, lower)
    const opening = spread == null ? 1 : clamp(gap/.29,.95,1.14)
    const aperture =
      opening * amount * (1 - bottom) * region(0, 1557, 23, 8) * 2.6 - opening * amount * bottom * region(0, 1555, 25, 12) * 11.8
    delta[k + 1] +=
      unit *
      (lift * (2.14 * region(0, 1589, 30, 18) + (1.45 * arc - 1.68) * region(25, 1558, 15, 12)) +
        f * (aperture + wide * (1 - bottom) * region(2, 1561, 20, 6) * 2.8))
    if (evidence?.lids?.squeeze) {
      const lowerLid = region(32,1619,11,7) * smooth(1624,1620,y) * 1.46
      delta[k + 1] += unit * f * evidence.lids.squeeze * lowerLid
    }
    if (evidence?.chinDrop) {
      const hinge = region(0,1518,57,30) * smooth(1558,1536,y)
      const arc = spec.features?.jaw === fit.defaults?.features?.jaw ? evidence.jawArc ?? 0 : 0
      delta[k + 1] -= unit * smooth(35,98,z) * (evidence.chinDrop + arc) * hinge
      // Keep the hinge away from the dental arch, seam and ears.
      const angle = region(53,1542,25,32) * smooth(32,49,r) * smooth(22,60,z)
      delta[k] -= unit * Math.sign(x) * arc * .48 * angle
    }
    if (evidence?.teeth) {
      delta[k + 1] += unit * f * evidence.teeth.display *
        (1.55 * (1-bottom) * region(0,1559,22,9) - 1.8 * bottom * region(0,1551,20,10))
    }
    if (spread != null && spec.features?.lips === fit.defaults?.features?.lips) {
      // Lift the cheek and corners together. Keep the centre of the upper
      // lip over the gumline and leave the incisal edges visible.
      const cheek = region(43,1593,21,19)*smooth(1613,1602,y)
      delta[k+1] += unit * lift * (4.45*region(26,1558,13,15) + 1.9*bottom*region(0,1551,20,14) + 2.25*cheek
        - 1.95*(1-bottom)*region(0,1559,19,10))
      delta[k+2] += unit * lift * (.86*cheek - .7*region(29,1559,9,13))
    }
    const crease = 24 + 0.46 * (1586 - y)
    delta[k + 2] +=
      unit *
      lift *
      (3.52 * region(45, 1583, 21, 27) -
        1.46 * region(crease, 1568, 3.9, 21) -
        1.27 * region(29, 1558, 5, 8) +
        2.55 * region(10, 1556, 28, 14) +
        1.5 * region(7, 1588, 19, 8))
  }
  if (!oral) return { delta }
  const teeth = new Float32Array(oral.position.length)
  for (let k = 0; k < teeth.length; k += 3) {
    // Only the dental arches follow this correction. Pulling the dark
    // throat surface forward can push it through the cheeks on a wide smile.
    const tooth = Math.floor(oral.uv[(k / 3) * 2] * 8)
    if (tooth === 0 || tooth === 3) continue
    const lower = oral.joints[(k / 3) * 4] === jaw
    const display = fit.report.face?.likeness?.teeth?.display ?? 0
    const segmented = fit.report.face?.likeness?.teeth?.incisors
    const drop = lower ? -.87 : 1.33 - (segmented ? .52 : .14) * display
    // Seat both arches together when the reference resolves the front teeth.
    const seat = segmented && spec.features?.lips === fit.defaults?.features?.lips ? 1.35*display : 0
    teeth[k + 1] = unit * (seat - drop) * amount
    const reach = lower ? (segmented ? 5.36 : 5.92) : 5.3
    // Seat the incisal edges close to the lips and keep the gumline back.
    teeth[k + 2] = unit * (tooth === 4 ? 3.7 : reach) * clamp(0.63 + amount * 0.5)
  }
  return { name: spec.dialogue ? 'PhotoSmile' : 'Smile', delta, teeth }
}
