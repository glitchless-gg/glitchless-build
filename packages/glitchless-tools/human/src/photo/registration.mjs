import { clamp, smooth, mix, brows, browX } from './measure.mjs'

// Coordinates on the resting Momentum face, in mm right/down from the eye line.
// Keep controls on both lip loops. A single point would stretch visible teeth
// over the skin when a person supplies a smiling second view.
const center = [
  [0, -55, 10],
  [0, -30, 9],
  [0, -0.4, 168],
  [0, 8, 6],
  [0, 16, 197],
  [0, 23, 195],
  [0, 28.5, 5],
  [0, 30.5, 4],
  [0, 32.4, 1],
  [0, 43.5, 2],
  [0, 49, 164],
  [0, 60.6, 0],
  [0, 65.3, 13],
  [0, 66.6, 14],
  [0, 74.3, 17],
  [0, 81, 18],
  [0, 104, 175],
  [0, 113.6, 152],
]
const pairs = [
  [46.2, 0.1, 33, 263],
  [40, -4.1, 160, 387],
  [32, -4.7, 159, 386],
  [25, -3.6, 158, 385],
  [18.4, 1.25, 133, 362],
  [25, 3.65, 153, 380],
  [32, 4.3, 145, 374],
  [40, 3.2, 163, 390],
  [53, 17, 117, 346],
  [63, 15, 116, 345],
  [51, 33, 50, 280],
  [43, 44, 205, 425],
  [21.2, 32.8, 129, 358],
  [19.5, 39, 98, 327],
  [11.2, 41, 97, 326],
  [7, 34.4, 45, 275],
  [29, 44.7, 203, 423],
  [34, 50, 206, 426],
  [56, 48, 187, 411],
  [45, 72, 212, 432],
  [7.1, 59, 37, 267],
  [14.4, 60.4, 39, 269],
  [21, 62.4, 40, 270],
  [25, 65.4, 61, 291],
  [8, 65.2, 82, 312],
  [17, 65.5, 80, 310],
  [8, 66.6, 87, 317],
  [17, 66.6, 88, 318],
  [8, 74, 84, 314],
  [16, 71.8, 181, 405],
  [21, 68.9, 91, 321],
  [37, 87, 210, 430],
  [49, 90, 136, 365],
  [36, 103, 150, 379],
  [19, 110, 176, 400],
]
export function browAt(brow, x) {
  const r = Math.abs(x) * 10
  const row = brow[Number(x > 0)]
  let j = 1
  while (j < 4 && r > browX[j]) j++
  return (
    162.3 + 0.1 * (row[j - 1] + (row[j] - row[j - 1]) * clamp((r - browX[j - 1]) / (browX[j] - browX[j - 1])))
  )
}

// Thin-plate splines minimize bending between corresponding landmarks.
// Solve both source coordinates together. Regularize at sub-mm scale and
// cache the resulting field on a 1 mm grid before rasterizing the UV atlas.
function warp(points) {
  const n = points.length,
    m = n + 3
  const radial = (q) => (q > 1e-8 ? q * Math.log(q) : 0)
  const rows = Array.from({ length: m }, () => new Float64Array(m + 2))
  for (let i = 0; i < n; i++) {
    const [x, y, u, v] = points[i],
      a = rows[i]
    for (let j = 0; j < n; j++)
      a[j] = i === j ? 1.4 : radial((x - points[j][0]) ** 2 + (y - points[j][1]) ** 2)
    a[n] = rows[n][i] = 1
    a[n + 1] = rows[n + 1][i] = x
    a[n + 2] = rows[n + 2][i] = y
    a[m] = u
    a[m + 1] = v
  }
  for (let i = 0; i < m; i++) {
    let k = i
    for (let j = i + 1; j < m; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[k][i])) k = j
    const a = rows[k]
    rows[k] = rows[i]
    rows[i] = a
    const pivot = a[i]
    if (Math.abs(pivot) < 1e-13) throw Error('Degenerate face registration')
    for (let j = i; j < m + 2; j++) a[j] /= pivot
    for (let j = 0; j < m; j++)
      if (i !== j) {
        const b = rows[j],
          f = b[i]
        for (let z = i; z < m + 2; z++) b[z] -= a[z] * f
      }
  }
  const w = 151,
    h = 191,
    field = new Float32Array(2 * w * h)
  for (let y = -65; y < h - 65; y++)
    for (let x = -75; x < w - 75; x++) {
      let u = rows[n][m] + x * rows[n + 1][m] + y * rows[n + 2][m]
      let v = rows[n][m + 1] + x * rows[n + 1][m + 1] + y * rows[n + 2][m + 1]
      for (let i = 0; i < n; i++) {
        const f = radial((x - points[i][0]) ** 2 + (y - points[i][1]) ** 2)
        u += f * rows[i][m]
        v += f * rows[i][m + 1]
      }
      const k = 2 * (x + 75 + (y + 65) * w)
      field[k] = u
      field[k + 1] = v
    }
  return (x, y) => {
    const a = clamp(75 + x, 0, w - 1.001),
      b = clamp(65 + y, 0, h - 1.001)
    const u = a % 1,
      v = b % 1,
      k = 2 * (Math.floor(a) + w * Math.floor(b))
    const lerp = (i) => field[i] + u * (field[i + 2] - field[i])
    return [lerp(k) * (1 - v) + lerp(k + 2 * w) * v, lerp(k + 1) * (1 - v) + lerp(k + 1 + 2 * w) * v]
  }
}

// A low-pass field over the face crop separates uneven illumination from
// smaller pigment variations. Ignore pixels outside the camera frame.
function localLight(view) {
  const n = 288,
    scale = 80
  const mean = new Float32Array(n * n)
  const luma = (c) => c[0] * 0.26 + c[1] * 0.58 + c[2] * 0.16
  const middle = luma(view.skin)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const c = view.sample(i / scale - 1.8, j / scale - 1.4)
      const y = luma(c)
      mean[j * n + i] = y > 4 ? clamp(y / middle, 0.29, 1.52) : 1
    }
  const tmp = new Float32Array(n * n)
  // Two separable box passes give a soft neighborhood of about 5 mm.
  for (const radius of [5, 4]) {
    for (const [a, b, step, stride] of [
      [mean, tmp, 1, n],
      [tmp, mean, n, 1],
    ]) {
      for (let j = 0; j < n; j++) {
        const base = j * stride
        let sum = 0
        for (let i = -radius; i <= radius; i++) sum += a[base + step * Math.max(i, 0)]
        for (let i = 0; i < n; i++) {
          b[base + step * i] = sum / (2 * radius + 1)
          sum += a[base + step * Math.min(i + 1 + radius, n - 1)] - a[base + step * Math.max(i - radius, 0)]
        }
      }
    }
  }
  return (u, v) => {
    const x = clamp((u + 1.8) * scale, 0, n - 1.001),
      y = clamp((v + 1.4) * scale, 0, n - 1.001)
    const i = Math.floor(x) + n * Math.floor(y)
    const sample = (k) => mean[k] + (x % 1) * (mean[k + 1] - mean[k])
    return sample(i) * (1 - (y % 1)) + sample(i + n) * (y % 1)
  }
}

export function landmarkField(view, shape) {
  const points = []
  const add = (x, y, p) => points.push([x, y, p[0], p[1]])
  for (const [x, y, i] of center) add(x, y, view.pts[i])
  for (const [x, y, i, j] of pairs) {
    add(-x, y, view.pts[i])
    add(x, y, view.pts[j])
  }
  for (const [side, row] of brows.entries())
    for (const [k, [a, b]] of row.entries()) {
      add((2 * side - 1) * browX[k], -shape.brow[side][k], mix(view.pts[a], view.pts[b], 0.5))
    }
  return warp(points)
}

export function register(view, shape) {
  const coords = landmarkField(view, shape)
  const skin = view.skin
  const low = localLight(view)
  const norm = skin.map((c) => 1 / Math.max(c, 20))
  const quality = clamp(view.unit / 210, 0.42, 1)
  return (x, y) => {
    const [u, v] = coords(x * 10, 1623 - y * 10)
    const c = view.sample(u, v)
    const light = (c[0] + c[1] + c[2]) / (skin[0] + skin[1] + skin[2])
    const side = 1 - smooth(0.36, 1.67, x * view.sin)
    const shade = smooth(0.235, 0.54, light) * smooth(1.88, 1.26, light)
    const tint = 1 - 0.98 * smooth(0.05, 0.26, (Math.max(c[1], c[2]) - c[0]) / Math.max(c[0], 15))
    const w = side * shade * tint * quality
    const local = low(u, v)
    const detail = clamp(light - local, -0.145, 0.105)
    const albedo = (i) => clamp(c[i] * norm[i] + 0.8 * detail - 0.41 * (local - 1), 0.19, 1.42)
    return [w, albedo(0), albedo(1), albedo(2)]
  }
}
