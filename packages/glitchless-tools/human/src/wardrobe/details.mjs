import { grid, mix, smooth, bell } from './upstream/sand-finish.js'
const { sin, cos, PI, min, max, floor } = Math
const ease = (a, b, x) => smooth((x - a) / (b - a))
const range = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n, i))
const column = (rows, i) => rows.map((r) => r.at(i))
const along = (rows, x, y, h = 0) => {
  x = min(rows[0].length - 1, max(0, x))
  y = min(rows.length - 1, max(0, y))
  const i = min(rows[0].length - 2, floor(x)),
    j = min(rows.length - 2, floor(y))
  const at = (row, key) => row[i][key].clone().lerp(row[i + 1][key], x - i)
  const interp = (key) => at(rows[j], key).lerp(at(rows[j + 1], key), y - j)
  const normal = interp('normal').normalize()
  return { p: interp('p').addScaledVector(normal, h * 0.001), normal }
}

// Place panel edges in the relaxed grid. x and y are fractional stitch and
// course numbers. All offsets are in mm, measured along the cloth normal.
export function details({ b, join, edge, addTube, addBall, k, settings }) {
  const ranger = settings.preset === 'ranger',
    guild = settings.preset === 'guild',
    civic = settings.preset === 'civic'
  const layer = (name, n, m, flip, sample) => {
    const normals = []
    const rows = grid(
      b,
      name,
      n,
      m,
      (u, v, i, j) => {
        const q = sample(u, v, i, j)
        normals.push(q.normal)
        return q.p
      },
      flip,
    )
    for (const [j, row] of rows.entries())
      for (const [i, q] of row.entries()) {
        q.normal = normals[j * (n + 1) + i]
        b.occlusion[q.id] = i === 0 || i === n || j === 0 || j === m ? 0.27 : 0.025
      }
    return rows
  }
  function pipe(name, line, r = 0.9) {
    addTube(
      name,
      line.map((q) => q.p),
      r * k,
      5,
    )
  }
  function stud({ p, normal }, size, metal = 'Brass') {
    const pt = (h) => p.clone().addScaledVector(normal, h * k)
    addBall('Band', pt(0), [size * k * 1.14, size * k * 1.14, size * k * 0.47])
    addBall(metal, pt(2), [size * k, size * k, size * k * 0.52])
  }
  for (const { torso, sl, front, sign, flip } of join) {
    const T = (x, y, h) => along(torso, x, y, h)
    const S = (x, y, h) => along(sl, x, y, h)
    const side = flip ? 1 : -1
    // Rolled neck, shoulder and lower edge. Keep the shoulder seal continuous.
    edge('Binding', torso.at(-1).slice(0, 21), guild ? 7 : 12, side)
    if (!settings.tails) edge('Binding', torso[0], guild ? 6 : 12, -side)
    edge('Binding', sl[0], 7, side, false, 0.8)
    const cuff = layer(guild ? 'Outer' : 'Binding', 52, 11, !flip, (u, v) =>
      S(52 * u, mix(guild ? 81 : 85, 94, v), 3.3 + sin(PI * v)),
    )
    edge('Binding', cuff.at(-1), 7, side)
    pipe('Binding', cuff[0], 2.2)
    pipe('Stitch', cuff[1], guild ? 1.15 : 0.62)
    if (guild) pipe('Stitch', cuff[9], 1.12)
    if (front) stud(cuff[6][25], 4.5)
    if (!guild) {
      // Shaped stand. Tapers to a gap at the throat.
      const collar = layer('Outer', 25, 10, flip, (u, v) => {
        let a = mix(front ? (civic ? 2 : 10) : 0, 20, u)
        const q = T(a, 116, 2.4)
        const h = (civic ? 23 : 33) * v * (front ? mix(0.52, 1, u) : 1)
        q.normal.set(q.p.x * 1.08, 0, q.p.z + 0.012).normalize()
        q.p.y += k * h
        q.p.addScaledVector(q.normal, k * (civic ? 1.3 : 9) * v * v)
        return q
      })
      pipe('Binding', collar.at(-1), 2.3)
      if (front) pipe('Binding', column(collar, 0), 2)
    }
    if (guild || ranger) {
      // A lined waistcoat with a deep curved opening and two pointed tails.
      const opening = (y) => (front ? (ranger ? 9 * ease(92, 116, y) : 16.7 * ease(65, 126, y) ** 1.22) : 0)
      const vest = layer('Outer', 46, 116, flip, (u, v, i, j) => {
        const x = mix(opening(j), 46, u)
        const hem = front ? 11 * bell(u / 0.19) - 7 * bell((u - 0.31) / 0.25) + 3 * u : 3 * u
        const delta = (hem * 4 - 22) * ease(32, 0, j)
        const q = T(x, j + max(0, delta) / 5, 6.3 + 1.1 * sin(PI * u) * sin(j * 0.26))
        q.p.y += k * min(0, delta)
        // Drop the back below the seat and leave the front free for the advancing knee.
        if (settings.tails && j < 32) {
          const hemDepth = ranger
            ? front ? 0.51 * ease(0.08, 1, u) + (sign > 0 ? 0.26 : 0.08) * sin(PI * u)
              : 0.51 + 0.49 * sin(PI * (0.17 + u * 0.83))
            : front ? 0.6 * ease(0.2, 1, u) : 1 - 0.4 * ease(0.12, 1, u)
          const drape = (1 - j / 32) ** 1.35
          const flute = (16 * sin(6 * PI * u + 0.5 * drape) + 5 * sin(13 * PI * u - drape)) * sin(PI * u)
          q.p.y -= k * drape * hemDepth * (248 + flute)
          q.p.x += k * sign * drape * sin((u * PI) / 2) * (24 * hemDepth - 24 + flute * 0.74)
          q.p.z += k * (front ? 1 : -1) * drape * cos((u * PI) / 2) * ((front ? 37 : 87) + flute)
        }
        return q
      })
      const V = (x, y, h = 0) => along(vest, x, y, h)
      edge('Binding', column(vest, 0), 13, side)
      edge('Binding', vest[0], 13, -side)
      for (const x of [0, 1.6])
        pipe(
          'Stitch',
          range(113, (v) => V(x, 116 * v, 1.95)),
          x ? 0.68 : 1.5,
        )
      pipe(
        'Stitch',
        range(46, (u) => V(u * 46, 1.3, 2.1)),
        1.3,
      )
      for (const a of [16, 20]) {
        const seam = range(99, (v) => V(a + 2 * cos(v * 4.7) - v * 1.8, 116 * v, 1.35))
        pipe('Binding', seam, a === 16 ? 1.8 : 1.1)
      }
      if (ranger) {
        // A continuous baldric from the high left shoulder to the right hip.
        // Both half-patterns meet at the centre line, even on the back.
        const strap = layer('Band', 36, 9, flip, (u, v) => {
          const x = 32 * u
          const y = 74 + sign * 1.24 * x + (v - .5) * 12
          return V(x, y, 6 + sin(PI * v))
        })
        for (const j of [0, 9]) pipe('Binding', strap[j], 1.9)
        for (const j of [1, 8]) pipe('Stitch', strap[j], .62)
        if (front && sign > 0) {
          for (const i of [12, 18]) pipe('Brass', column(strap, i), 2.2)
          for (const j of [0, 9]) pipe('Brass', strap[j].slice(12, 19), 2.2)
          stud(strap[5][15], 4.4)
        }
        // Asymmetrical layered leather pauldron and separate forearm guards.
        if (sign > 0) {
          for (const n of [2, 1, 0]) {
            const plate = layer('Band', 52, 14, !flip, (u, v) =>
              S(52 * u, (n * 8 + v * 12) * (.45 + .55 * u), 6 + (2 - n) * 3 + sin(PI * v)))
            pipe('Binding', plate[14], 2.6)
            pipe('Stitch', plate[12], 1)
            for (const i of [21, 44]) stud(plate[10][i], 2.8)
          }
        }
        const guard = layer('Band', 52, 28, !flip, (u, v) =>
          S(52 * u, mix(61 + 6 * cos(PI * u), 89, v), 5 + sin(PI * v)))
        for (const j of [0, 24, 28]) pipe('Binding', guard[j], 3)
        pipe('Stitch', guard[2], 1)
        if (front) for (const j of [5, 20]) stud(guard[j][34], 3.1)
        const waist = layer('Band', 46, 12, flip, (u, v) => V(46 * u, 29 + v * 12 + 2 * u, 10))
        for (const j of [0, 12]) pipe('Binding', waist[j], 2.5)
        if (front) {
          for (const j of [1, 11]) pipe('Brass', waist[j].slice(0, 6), 2.4)
          pipe('Brass', column(waist, 5), 2.4)
          for (const i of [10, 14, 18]) stud(waist[6][i], 2.7)
        }
        continue
      }
      // Sloped shoulder caps, double braid and a run of small embroidered scallops.
      const cap = layer('Outer', 52, 22, !flip, (u, v) =>
        S(52 * u, v * (14 + 11 * u * u), 6.2 + 1.8 * sin(PI * v)),
      )
      edge('Binding', cap.at(-1), 11, side)
      pipe('Stitch', cap[22], 1.65)
      pipe('Stitch', cap[19], 0.9)
      for (const a of [5, 12, 19, 26, 33, 40, 47]) {
        const p = along(cap, a, 12.7, 1.3)
        addBall('Brass', p.p, [2.55 * k, 2.55 * k, 2.55 * k])
      }
      pipe(
        'Stitch',
        range(128, (u) => along(cap, u * 52, 15 + 2.6 * cos(u * PI * 14), 1.1)),
        0.84,
      )
      // Embroidered branch and narrow alternating leaves, stitched onto the vest.
      for (const [start, span, mid] of front
        ? [
            [61, 49, 6.6],
            [5, 29, 7.6],
          ]
        : [[56, 53, 7.1]]) {
        const stem = (t) => mid + 1.4 * sin(2 * PI * t)
        pipe(
          'Stitch',
          range(48, (t) => V(stem(t), start + span * t, 1.7)),
          1,
        )
        for (let i = 0; i < 9; i++) {
          const t = (i + 0.24) / 10,
            a = i % 2 ? -1 : 1
          layer('Stitch', 4, 9, flip, (u, v) =>
            V(
              stem(t + v * 0.07) + a * 2.5 * v + (u - 0.5) * 1.08 * sin(PI * v),
              start + span * (t + 0.094 * v) + (u - 0.5) * sin(PI * v) * (-a * 1.4),
              1.65 + 1.85 * sin(PI * u),
            ),
          )
        }
      }
      if (front) {
        for (const y of [49, 61, 73]) {
          const x = opening(y) + 4.4
          pipe(
            'Band',
            range(14, (t) => T(t * x, y - 1.3 * sin(PI * t), 9.2)),
            3.4,
          )
          pipe(
            'Stitch',
            range(14, (t) => T(t * x, y - 1.3 * sin(PI * t), 12.3)),
            0.9,
          )
          stud(T(x, y, 11), 6)
        }
        if (sign === 1) {
          pipe(
            'Binding',
            range(26, (t) => T(0, 79 + 36 * t, 3)),
            3,
          )
          for (const j of [84, 94, 104, 113]) stud(T(0, j, 6), 3.9)
        }
      }
      const belt = layer('Band', 46, 10, flip, (u, v) =>
        T(u * 46, 32 + 9 * v + (front ? -2 * cos(u * PI) : 2), 11 + sin(v * PI)),
      )
      for (const j of [0, 10]) pipe('Binding', belt[j], 2.3)
      for (const j of [1, 9]) pipe('Stitch', belt[j], 0.56)
      if (front) {
        pipe(
          'Brass',
          range(20, (t) => along(belt, 4.4 * sin(PI * t), 5 + 4.85 * cos(PI * t), 3.2)),
          3.25,
        )
        stud(along(belt, 0, 5, 3.5), 8)
        for (const i of [7, 10, 13]) stud(along(belt, i, 5, 2), 2.7)
      }
    } else if (civic) {
      // One continuous diagonal yoke reads from both sides and extends into the sleeve.
      const inset = (x) => (front ? 88 + sign * (x / 46) * 15 : 88 + (12 * x) / 46)
      const yoke = layer('Facing', 46, 42, flip, (u, v) => T(46 * u, mix(inset(46 * u), 116, v), 4))
      const cap = layer('Facing', 42, 20, !flip, (u, v) => {
        const start = inset(46) - 64
        return S(mix(start, 52, u), v * (15 + 6 * sign * (1 - u)), 4)
      })
      edge('Binding', yoke[0], 10, -side)
      pipe('Stitch', yoke[0], 2.15)
      pipe('Stitch', column(cap, 0), 2.1)
      edge('Binding', cap.at(-1), 8, side)
      pipe('Stitch', cap.at(-1), 1.55)
      const seam = range(94, (t) => T(23 - 8 * sin(t * PI), t * inset(23), 1.4))
      pipe('Binding', seam, 2.35)
      const patch = layer('Binding', 34, 17, !flip, (u, v) => S(18 + 34 * u, 40 + 6 * u + 17 * v, 2.5))
      pipe('Outer', patch[0], 2.1)
      const hem = layer('Binding', 46, 6, flip, (u, v) => T(46 * u, v * 6, 3.25))
      pipe('Outer', hem.at(-1), 2)
      if (front) {
        if (sign === 1) {
          const flap = layer('Outer', 6, 116, flip, (u, v) =>
            T(1.7 + 3.9 * ease(0.44, 0.95, v) + 4 * u, 116 * v, 7),
          )
          pipe('Binding', column(flap, 0), 1.92)
          pipe('Binding', column(flap, -1), 1.65)
          pipe('Stitch', column(flap, -1).slice(89), 1)
        } else {
          const badge = layer('Binding', 14, 5, flip, (u, v) => T(12 + 11 * u, 87 + 6 * v - 3 * u, 8))
          for (const i of [2, 4, 6]) pipe('Stitch', column(badge, i).slice(1, 5), 1.4)
          pipe('Brass', badge[2].slice(8, 13), 0.74)
        }
      } else {
        pipe(
          'Binding',
          range(90, (t) => T(0, 87 * t, 2)),
          2,
        )
        for (const i of [1.7, 3.2, 4.7])
          pipe(
            'Stitch',
            range(8, (t) => T(i, 76 + 8 * t, 2)),
            1.1,
          )
      }
      pipe(
        'Outer',
        range(53, (u) => S(52 * u, 26, 2)),
        1.9,
      )
      if (sign === -1)
        pipe(
          'Stitch',
          range(53, (u) => S(52 * u, 28, 2)),
          1,
        )
    } else {
      // Unzipped hide coat with turned-back lapels and a rib knit underlayer.
      const opening = (y) => (front ? 2.65 + 1.3 * ease(25, 81, y) + 8.3 * ease(70, 120, y) : 0)
      const shell = layer('Outer', 46, 116, flip, (u, v, i, j) => {
        const x = mix(opening(j), 46, u)
        return T(x, j, 6 + 2 * sin(u * 15 + v) * sin(PI * u) + 2.7 * bell((j - 7) / 3))
      })
      const H = (x, y, h = 0) => along(shell, x, y, h)
      edge('Binding', shell[0], 19, -side)
      edge('Binding', column(shell, 0), 12, side)
      for (const y of [2.5, 4.1])
        pipe(
          'Binding',
          range(46, (u) => H(u * 46, y, 1.9)),
          1,
        )
      const shoulder = layer('Facing', 46, 25, flip, (u, v) =>
        H(46 * u, mix(front ? 97 - 7 * u : 92 + 9 * u, 116, v), 3.2),
      )
      pipe('Binding', shoulder[0], 2.2)
      pipe('Binding', shoulder[2], 1.05)
      const seam = layer('Binding', 52, 4, !flip, (u, v) => S(52 * u, 4 * v, 8.7 * (1 - v) + 2.2))
      pipe('Binding', seam[0], 2.0)
      const patch = layer('Facing', 35, 28, !flip, (u, v) => S(17 + 35 * u, 36 + 5 * u + 24 * v, 2.7))
      for (let i of [0, 27]) pipe('Binding', patch[i], 1.75)
      for (let i of [2, 4, 6, 8, 10, 12]) pipe('Binding', patch[i], 0.88)
      for (let x of [31, 32])
        pipe(
          'Binding',
          range(92, (v) => S(x + 2.8 * sin(PI * v), 94 * v, 1.6)),
          1.3,
        )
      for (let x of [23, 24]) {
        pipe(
          'Binding',
          range(91, (t) => H(x + 2.7 * cos(6 * t), 89 * t, 1.6)),
          1.45,
        )
      }
      if (front) {
        // Separate folded leather with a peaked notch, brass snap and rolled edge.
        const lapel = layer('Facing', 14, 45, flip, (u, v) => {
          const width = 1 + 13 * sin(0.5 * PI * v) ** 1.2 - 6.5 * bell((v - 0.78) / 0.038)
          const q = H(u * width, 71 + 45 * v - 6 * u * sin(PI * v), 6 + 9 * (1 - u) * sin(PI * v) + 3 * u)
          q.p.z += 0.005 * v
          return q
        })
        pipe('Binding', column(lapel, 0), 2.55)
        pipe('Binding', column(lapel, -1), 2)
        pipe('Stitch', column(lapel, 13), 0.44)
        stud(lapel[30][10], 5.4)
        pipe(
          'Band',
          range(77, (v) => H(0.1, 71 * v, 3.2)),
          3.15,
        )
        for (let i = 0; i < 93; i++) {
          const y = (71 * i) / 93
          pipe('Brass', [H(0, y, 5.5), H(0.49, y, 5.4)], 1.15)
        }
        if (sign === 1) {
          const pocket = layer('Facing', 20, 22, flip, (u, v) =>
            H(5 + 15 * u, 52 + 22 * v + 3 * u, 3.7 + sin(PI * u) * 4),
          )
          for (let x of [0, 20]) pipe('Binding', column(pocket, x), 1.45)
          pipe('Binding', pocket[0], 1.45)
          const flap = layer('Binding', 20, 8, flip, (u, v) =>
            H(4.5 + 16 * u, 69 + 8 * v + 3 * u - 2 * sin(PI * u), 10 + 2 * (1 - v)),
          )
          stud(flap[3][10], 4.55)
          pipe('Binding', flap[0], 1.65)
          stud(H(0.3, 69, 6.3), 4.15)
        } else {
          pipe(
            'Band',
            range(25, (u) => H(5 + 16 * u, 73 + 7 * u, 4.1)),
            4.8,
          )
          pipe(
            'Brass',
            range(25, (u) => H(5 + 16 * u, 73 + 7 * u, 8.4)),
            1.15,
          )
          stud(H(6, 73.5, 8.5), 3.2)
          pipe(
            'Brass',
            range(10, (u) => H(6 + 0.52 * u, 73.5 - 4 * u, 10)),
            1.83,
          )
        }
        const welt = layer('Binding', 7, 22, flip, (u, v) =>
          H(12 + 7 * v + 2.4 * u, 13 + 22 * v - 2 * u, 4.2 + sin(PI * u) * 1.8),
        )
        pipe('Band', column(welt, 0), 2.65)
      } else {
        pipe(
          'Binding',
          range(100, (t) => H(0.3, 92 * t, 1.95)),
          1.6,
        )
        const tab = layer('Band', 15, 6, flip, (u, v) => H(30 + 16 * u, 5 + 6 * v, 5.2))
        stud(tab[3][3], 4.5)
      }
    }
  }
}
