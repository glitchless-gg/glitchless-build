// Real garment panels in Momentum A-pose. Measurements below are mm at the sample size.
// Shares Humanoit's seam solver, edge code and closest-triangle contacts with the editor.
import { Vector3, CatmullRomCurve3, TubeGeometry, SphereGeometry } from '../../runtime/three.js'
import { boots } from './legs.mjs'
import { details } from './details.mjs'
import { palette } from './presets.mjs'
import { jacketBuilder } from './upstream/jacket-builder.js'
import { bodyColliders } from './upstream/cloth-contact.js'
import { grid, settle, tape, crease, bell, mix, smooth } from './upstream/sand-finish.js'

const { PI: pi, sin, cos, abs, max, min, sqrt } = Math
const V = (...p) => new Vector3(...p),
  sat = (t) => min(1, max(0, t)),
  ease = (a, b, n) => smooth((n - a) / (b - a))
const profile = (a, y) => {
  let i = 0
  while (i < a.length - 2 && a[i + 1][0] < y) i++
  const row = a[i],
    next = a[i + 1]
  return row.slice(1).map((p, k) => mix(p, next[k + 1], sat((y - row[0]) / (next[0] - row[0]))))
}
// Half width, front and back of the stock torso the sample coat was drafted on,
// in sample mm. Same rows as the fit table below, measured by girth().
export const stock = [
  [880, 207, 137, -127],
  [956, 211, 171, -162],
  [1035, 202, 190, -149],
  [1090, 191, 193, -128],
  [1150, 183, 188, -107],
  [1210, 176, 177, -119],
  [1240, 180, 167, -125],
  [1290, 190, 170, -135],
  [1320, 196, 167, -138],
  [1360, 190, 147, -140],
]
const ARM = /^[lr]_(?:uparm|lowarm|wrist|thumb|index|middle|ring|pinky)/

// Measure the torso at each row. Skip arms and hands, which hang beside the hips.
export function girth({ p, joint, weight, names }, k) {
  const arm = names.map((name) => ARM.test(name))
  const rows = stock.map(([y]) => [y, 0, -Infinity, Infinity])
  for (let i = 0; i < p.length / 3; i++) {
    const y = p[3 * i + 1] / k
    if (y < 868 || y > 1372) continue
    let share = 0
    for (let h = 0; h < 4; h++) if (arm[joint[4 * i + h]]) share += weight[4 * i + h]
    if (share > 0.35) continue
    for (const row of rows) {
      if (abs(row[0] - y) > 12) continue
      row[1] = max(row[1], abs(p[3 * i]) / k)
      row[2] = max(row[2], p[3 * i + 2] / k)
      row[3] = min(row[3], p[3 * i + 2] / k)
    }
  }
  return rows
}

// Take the coat in where this body is slimmer than the stock torso. Larger bodies
// keep the sample size, and settle() pushes the cloth off the skin. Without this
// every slim or athletic build wore a boxy coat with a belly.
export function takeIn(fit, body, ease) {
  const follow = ease === 'relaxed' ? 0.5 : ease === 'close' ? 0.88 : 0.75
  const slack = body.map((row, i) =>
    [1, 2, 3].map((c) => {
      const d = (stock[i][c] - row[c]) * (c === 3 ? -1 : 1)
      return Number.isFinite(d) ? max(0, d - 4) * follow : 0
    }),
  )
  for (const row of fit) {
    const i = stock.findIndex(([y]) => y === row[0])
    // Above the armhole, hold the last chest measurement and fade it out.
    const [w, f, b] = i < 0 ? slack.at(-1).map((d) => d * sat((1460 - row[0]) / 100)) : slack[i]
    row[1] -= w
    row[2] -= f
    row[3] += b
  }
  return fit
}

export function draft(frame, groom) {
  const { p, triangles, bone, spec } = frame,
    settings = spec.wardrobe
  const guild = settings.preset === 'guild',
    civic = settings.preset === 'civic'
  const stature = bone('c_head').y / 1.543,
    k = stature * 0.001
  const breadth = sat((bone('l_uparm').x / stature - 0.168) / 0.029)
  const easeMm = settings.fit === 'relaxed' ? 9 : settings.fit === 'close' ? -6 : 0
  const wx = 1 + 0.06 * breadth + easeMm / 210
  const b = jacketBuilder({ stature: stature * 173, positions: p }),
    tree = bodyColliders({ triangles }, { positions: p })[0].tree
  const panels = [],
    join = [],
    mode = palette(settings)
  const fit = [
    [880, 242, 169, -155],
    [956, 239, 201, -181],
    [1035, 224, 208, -166],
    [1090, 205, 202, -145],
    [1150, 197, 194, -133],
    [1210, 192, 187, -133],
    [1240, 188, 193, -139],
    [1290, 193, 202, -150],
    [1320, 199, 193, -154],
    [1360, 204, 160, -154],
    [1410, 209, 119, -149],
    [1460, 203, 104, -130],
    [1490, 199, 89, -103],
  ]
  takeIn(fit, girth(frame, k), settings.fit)
  const n = 46,
    neck = 20,
    m = 64,
    c = 52
  function addTube(name, line, r, radial = 7) {
    const g = new TubeGeometry(new CatmullRomCurve3(line), Math.max(8, line.length - 1), r, radial, false)
    addGeo(name, g)
  }
  function addBall(name, o, scale, rot = [0, 0, 0]) {
    const g = new SphereGeometry(1, 16, 10)
    g.scale(...scale)
    g.rotateX(rot[0])
    g.rotateY(rot[1])
    g.rotateZ(rot[2])
    g.translate(o.x, o.y, o.z)
    addGeo(name, g)
  }
  function addGeo(name, g) {
    const { position: P, uv: U } = g.attributes,
      idx = g.index.array,
      j = b.positions.length / 3
    for (let i = 0; i < P.count; i++)
      b.vertex(name, V().fromBufferAttribute(P, i), 0.07 * U.getX(i), 0.07 * U.getY(i))
    for (let i = 0; i < idx.length; i += 3) b.tri(j + idx[i], j + idx[i + 1], j + idx[i + 2])
    g.dispose()
  }
  for (let sign of [1, -1])
    for (let face of [1, -1]) {
      const front = face > 0,
        flip = sign !== face,
        side = sign > 0 ? 'l_' : 'r_'
      const s = bone(side + 'uparm')
          .clone()
          .divideScalar(k),
        e = bone(side + 'lowarm')
          .clone()
          .divideScalar(k),
        w = bone(side + 'wrist')
          .clone()
          .divideScalar(k)
      const torso = grid(
        b,
        'Linen',
        n,
        m + c,
        (u, v, i, j) => {
          const a = pi * 0.5 * u,
            lower = j / m,
            h = mix((guild ? 924 : civic ? 938 : 913) - (guild ? 4 : 7) * cos(a) ** 2, 1240, min(1, lower)),
            t = sat((j - m) / c)
          let y = h + t * 252
          const [width, F, B] = profile(fit, y)
          let x = sin(a) * width * wx,
            z = -6 + ((front ? F : B) + 6) * sqrt(max(0, 1 - sin(a) ** (front ? 3.45 : 2.55)))
          if (t) {
            const ang = pi * 0.5 * min(1, i / neck),
              over = max(0, (i - neck) / (n - neck)),
              rim = 81 + 8 * breadth
            const sx = mix(rim * sin(ang), abs(s.x) + 12, over)
            const rise = mix(1518, 1495, over ** 0.72) - (front ? 76 : 24) * cos(ang)
            const sz = -17 + (front ? 110 : -71) * cos(ang)
            const scye = ease(0.51, 1, u),
              blend = ease(0.11, 1, t)
            y = mix(1240, rise, mix(t, 0.5 - 0.5 * cos(t * pi), scye))
            x = mix(x, sx, blend) + scye * (10 + 4 * breadth) * sin(pi * t)
            z = mix(z, sz, blend) + face * sin(pi * t) * mix(4, 86, scye ** 2)
            if (front) z += 6 * sin(2 * pi * t) * cos(a)
          }
          let angleFold = (u - 0.12 * sin(t * 1.3 + sign)) * 14.5
          const pleat =
            (sin(angleFold) + 0.6 * sin(angleFold * 2.26 + sign * 0.7) + 0.23 * cos(6 * angleFold)) *
            (1.2 + 4 * bell((y - 1034) / 147) + 3 * bell((y - 1385) / 92))
          const pocket = sin((y + 39 * u + sign * 11) * 0.094) * bell((y - 1156) / 72) * 4.6
          const fall = 2.2 * sin(u * 18 + sign) + 3.9 * cos(19 * u + v)
          const push =
            (pleat + pocket) * ease(1, 0.85, t) * sin(a * 2) * (civic ? 0.52 : 1) +
            easeMm * cos(a) * ease(1, 0.4, t)
          return V(
            sign * (x + push * sin(a)) * k,
            (y + ease(984, 910, y) * fall * sin(a * 2)) * k,
            (z + face * push * cos(a)) * k,
          )
        },
        flip,
      )
      torso.fold = (u, v, P) => {
        const y = P.y / k,
          aa = abs(P.x) / k
        return (
          sin(pi * u) *
            (0.8 * crease((aa + 0.21 * y - 371) / 4.3) +
              1.1 * crease((aa + 0.38 * y - 678) / 5.1) +
              1.5 * crease((aa - 0.26 * y + 260) / 5.6)) +
          1.9 * crease((y - 1112 - 22 * u - 9 * sin(5 * u)) / 6) * sin(pi * u)
        )
      }
      torso.fitWeight = () => 0.08
      const sl = grid(
        b,
        'Sleeves',
        c,
        94,
        (u, v, i, j) => {
          const pt = torso[m + i][n].p
          if (j === 0) return pt.clone()
          const a = pi * u,
            elbow = 0.51
          // The inside seam starts lower, near the elbow. Shorten it so
          // the sleeve cannot fold back through the torso in the bind pose.
          const underarm = ease(0.52, 0, u) * (1 - ease(0, 0.69, v))
          const t = v * ((civic ? 0.97 : 0.945) + 0.02 * breadth) + 0.347 * underarm
          const center =
            t <= elbow ? s.clone().lerp(e, t / elbow) : e.clone().lerp(w, (t - elbow) / (1 - elbow))
          const r =
            (1 + 0.045 * breadth) *
            (76 +
              easeMm * 0.65 +
              (guild ? 2 : civic ? -6 : 0) -
              32 * t +
              5 * bell((t - 0.52) / 0.16) +
              8 * bell((t - 0.25) / 0.16) +
              (guild ? 20 : civic ? 6 : 10) * bell((t - 0.78) / 0.12))
          const ridge = sin(a * 3 + sign + v * 32)
          const folds =
            4.1 * sin(44 * v + cos(a * 2) + u * 2 + sign) * bell((v - 0.6) / 0.38) +
            1.21 * ridge +
            5.9 * bell((v - 0.91) / 0.024)
          const pitch = r + folds * (guild ? 1.24 : civic ? 0.58 : 1.12)
          const tip = V(
            center.x - sign * 0.893 * pitch * cos(a) + sign * 16 * underarm,
            center.y - 0.46 * pitch * cos(a),
            center.z + face * 0.96 * pitch * sin(a),
          )
          tip.y -= 5.8 * (1 - v) * sin(a)
          return pt.clone().lerp(tip.multiplyScalar(k), ease(0, mix(0.3, 0.165, underarm), v))
        },
        !flip,
      )
      sl.fold = (u, v) =>
        ease(0, 0.22, v) *
        (1.95 * crease((v - 0.44 - 0.08 * cos(pi * u)) / 0.014) +
          1.81 * crease((v - 0.71 + 0.053 * cos(pi * u)) / 0.018) +
          1.15 * sin(v * 95 + 3 * u) * sin(pi * v) ** 2)
      sl.fitWeight = () => 0.061
      panels.push(torso, sl)
      join.push({ torso, sl, front, sign, face, flip })
    }
  settle(b, panels, tree, 0.008)
  const tint = b.occlusion
  function edge(name, line, width, side, rolled = true, lift = 0) {
    tape(b, name, line, width, side, rolled, lift)
  }
  details({ b, join, edge, addTube, addBall, k, settings })
  boots({ b, p, k, addTube, addBall, settings })
  if (groom) groom(b, addGeo, addTube)
  // Keep the shirt beneath the opening, and remove the hidden centre of
  // the side panels. Keep a return at the neck and where the sleeve joins.
  const result = b.finish()
  if (!civic) {
    const { indices, positions, groups } = result
    const shell = groups.find((g) => g.name === 'Linen')
    let next = shell.start
    for (let i = shell.start; i < shell.start + shell.count; i += 3) {
      const a = indices[i] * 3,
        x = abs(positions[a] / k),
        y = positions[a + 1] / k,
        z = positions[a + 2] / k
      if (settings.tails && y < 990 && (z < 0 || x > 63)) continue
      if (y < 1200 && (z < 0 || x > (guild ? 64 : 83)) && y > 963) continue
      indices[next++] = indices[i]
      indices[next++] = indices[i + 1]
      indices[next++] = indices[i + 2]
    }
    shell.count = next - shell.start
  }
  return { ...result, ao: tint, tree, palette: mode }
}
