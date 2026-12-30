import {
  CatmullRomCurve3,
  ExtrudeGeometry,
  Path,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from '../../runtime/three.js'

// Unify all lens and frame pieces per material. Everything follows c_head,
// independently of the eyes, expressive skin and animated jaw.
export function glasses(body, p, unit, doc, primitive, offset, height) {
  const bone = body.jointNames.indexOf('c_head')
  const eye = body.landmarks.left
  const y0 = (p[3 * eye.eyeUpper + 1] + p[3 * eye.eyeLower + 1]) * 0.5
  const z0 = p[3 * eye.eyeUpper + 2] + 29 * unit
  const batches = [[], [], []]
  function loop(nodes, side) {
    return new CatmullRomCurve3(
      nodes.map(([x, y]) => new Vector3(side * x, y, 0)),
      true,
    ).getPoints(72)
  }
  const strip = (pts, r) =>
    new TubeGeometry(new CatmullRomCurve3(pts.map((v) => new Vector3(...v))), 32, r, 12)
  for (const s of [-1, 1]) {
    const inner = loop(
      [
        [9, 7],
        [13, 13],
        [26, 17],
        [51, 18],
        [60, 14],
        [60, 1],
        [56, -16],
        [49, -21],
        [30, -21],
        [19, -17],
        [12, -7],
      ],
      s,
    )
    const frame = new Shape(
      loop(
        [
          [6, 8],
          [9, 17],
          [25, 21],
          [51, 23],
          [68, 21],
          [66, 13],
          [63, 6],
          [59, -16],
          [52, -23],
          [32, -24],
          [18, -20],
          [10, -9],
        ],
        s,
      ),
    )
    frame.holes.push(new Path(inner))
    const rim = new ExtrudeGeometry(frame, {
      depth: 3.8,
      bevelThickness: 0.74,
      bevelSize: 0.65,
      bevelSegments: 3,
    })
    const lens = new ExtrudeGeometry(new Shape(inner), { depth: 0.75, bevelEnabled: false })
    for (const [id, g] of [
      [0, rim],
      [2, lens],
    ]) {
      const a = g.attributes.position
      for (let i = 0; i < a.count; i++) {
        const x = a.getX(i)
        a.setZ(i, a.getZ(i) - 0.00323 * x * x + (id === 0 ? -1.9 : 0))
      }
      g.computeVertexNormals()
      batches[id].push(g)
    }
    const arm = [
      [65, 17, -14],
      [72, 16, -23],
      [78, 14, -54],
      [81, 11, -93],
      [80, 8, -126],
      [78, -1, -146],
      [76, -12, -153],
    ]
    batches[0].push(
      strip(
        arm.map(([x, y, z]) => [s * x, y, z]),
        3,
      ),
    )
    batches[1].push(
      strip(
        arm.slice(1, 4).map(([x, y, z]) => [s * (x + 2.2), y, z]),
        1.73,
      ),
    )
    for (const y of [16.4, 18.9]) batches[1].push(new SphereGeometry(0.87, 12, 8).translate(s * 64, y, -10.9))
  }
  batches[0].push(
    strip(
      [
        [-9, 9, -1],
        [-6, 10, 0],
        [0, 11, 0.5],
        [6, 10, 0],
        [9, 9, -1],
      ],
      3.48,
    ),
  )
  const materials = [
    ['Acetate', [0.006, 0.005, 0.007, 1], 0.195, 0],
    ['Hinges', [0.48, 0.38, 0.23, 1], 0.28, 0.84],
    ['Lenses', [0.19, 0.21, 0.25, 0.078], 0.08, 0],
  ]
  return batches.map((parts, id) => {
    const vertices = [],
      normals = []
    for (const g of parts) {
      const geom = g.index ? g.toNonIndexed() : g
      const a = geom.attributes.position
      for (let i = 0; i < a.count; i++) {
        const front = Math.max(0, Math.min(1, 1 + a.getZ(i) / 118))
        const shift = offset == null ? 0 : front * offset
        const inset = offset == null ? 0 : front * (4.3 + (height != null ? 1.3 : 0))
        vertices.push(unit * a.getX(i), y0 + unit * (a.getY(i) * (1 + ((height ?? 1) - 1) * front) - 2 + shift), z0 + unit * (a.getZ(i) - inset))
      }
      normals.push(...geom.attributes.normal.array)
    }
    const [name, baseColorFactor, roughnessFactor, metallicFactor] = materials[id]
    const slot =
      doc.materials.push({
        name,
        pbrMetallicRoughness: { baseColorFactor, roughnessFactor, metallicFactor },
        ...(id === 2 ? { alphaMode: 'BLEND' } : {}),
      }) - 1
    const count = vertices.length / 3
    return primitive(
      {
        position: new Float32Array(vertices),
        normal: new Float32Array(normals),
        indices: Uint16Array.from({ length: count }, (_, i) => i),
        uv: new Float32Array(count * 2),
        joints: Uint16Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : bone)),
        weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 ? 0 : 1)),
      },
      slot,
    )
  })
}
