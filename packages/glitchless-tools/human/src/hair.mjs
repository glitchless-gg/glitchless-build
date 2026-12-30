import { Vector3 } from '../runtime/three.js'
import { hairline, png } from './surface.mjs'

// Short tapered locks follow the skull. Sample by surface area so UV seams
// and the finer triangles near the forehead don't change the strand density.
export function crop(body, shell, portrait, color = portrait?.hair) {
  const position = [],
    normal = [],
    uv = [],
    joints = [],
    weights = [],
    indices = []
  const curlDensity = portrait?.look === 'photo' ? portrait?.cap?.curl ?? 0 : 0
  let state = 317
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296
  const head = body.jointNames.indexOf('c_head')
  const point = (a, i) => new Vector3().fromArray(a, 3 * i)
  const up = new Vector3(0, 1, 0)
  for (let t = 0; t < body.indices.length; t += 3) {
    const [a, b, c] = body.indices.subarray(t, t + 3)
    if (body.anchor[3 * a + 1] < 1.53) continue
    const A = point(shell.position, a),
      B = point(shell.position, b),
      C = point(shell.position, c)
    const area = B.clone().sub(A).cross(C.clone().sub(A)).length() * 0.5
    const count = Math.floor(area * 148000 * (1+1.4*curlDensity) + rand())
    for (let i = 0; i < count; i++) {
      const q = Math.sqrt(rand()),
        p = rand() * q
      const interp = (arr) =>
        point(arr, a)
          .multiplyScalar(1 - q)
          .addScaledVector(point(arr, b), p)
          .addScaledVector(point(arr, c), q - p)
      const { x, y, z } = interp(body.anchor).multiplyScalar(100)
      const edge = hairline(x, y, z, portrait?.hairlineOffset, portrait?.cap)
      if (edge < 0.85 - .65*curlDensity || Math.abs(x) > 7.42 || (y < 164 && z > 3.7)) continue
      const n = interp(shell.normal).normalize()
      const root = interp(shell.position).addScaledVector(n, -0.001)
      const top = Math.max(0, Math.min(1, (y - 163) / 6))
      const length =
        (portrait?.cap
          ? Math.min(1.12, 0.18 + portrait.cap.rise * 0.046)
          : portrait?.cut === 'buzz'
            ? 0.39
            : 1) *
        (0.004 + 0.015 * top) *
        (0.55 + 0.85 * rand()) *
        Math.min(1, edge / (3.6 - 2.05*curlDensity)) * (1 + curlDensity*(.16 - .73*(1-top)))
      const coil = portrait?.cap?.curl ?? 0
      const curl = Math.sin(x * 1.2 + z * 0.8) * 0.34 + coil * 0.38 * Math.sin(7 * x + z * 6)
      const swirl=coil*2.5*Math.sin(x*6+y*4+z*3)
      const flow = new Vector3(-0.42 + curl + swirl, 0.45 + curl, -1 + coil*Math.cos(8*x-3*z)).projectOnPlane(n).normalize()
      const tangent = flow.clone().cross(n).normalize()
      const shade = rand()
      const width = (1-.23*curlDensity)*(0.00043 + rand() * 0.00057) * (0.4 + 0.6 * top)
      const start = position.length / 3
      for (let j = 0; j < 4; j++) {
        const u = j / 3
        const center = root
          .clone()
          .addScaledVector(flow, length * u)
          .addScaledVector(n, length * ((.44+.23*curlDensity) * Math.sin(u * 2.9) + (.13+.27*curlDensity) * u))
          .addScaledVector(tangent, (0.24 + 0.26 * coil) * length * Math.sin(u * (4 + 3.2 * coil) + curl) * u)
        const shadeNormal = n
          .clone()
          .addScaledVector(flow, u * 0.36 - 0.22)
          .addScaledVector(up, rand() * 0.28)
          .addScaledVector(tangent, curl)
          .normalize()
        for (const sign of j === 3 ? [0] : [-1, 1]) {
          position.push(
            ...center
              .clone()
              .addScaledVector(tangent, width * (1 - u * 0.5) * sign)
              .toArray(),
          )
          normal.push(...shadeNormal.toArray())
          uv.push(shade, u)
          joints.push(head, 0, 0, 0)
          weights.push(1, 0, 0, 0)
        }
      }
      for (const j of [start, start + 2]) indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2)
      indices.push(start + 4, start + 5, start + 6)
    }
  }
  const pigment = color
    ? color
        .slice(1)
        .match(/../g)
        .map((x) => parseInt(x, 16))
    : [37, 29, 26]
  const pixels = new Uint8ClampedArray(64 * 64 * 3)
  for (let i = 0; i < 64 * 64; i++) {
    const level = (0.55 + (0.9 * (i % 64)) / 64) * (0.7 + (0.48 * Math.floor(i / 64)) / 64)
    pixels.set(
      pigment.map((v) => v * level),
      i * 3,
    )
  }
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    uv: new Float32Array(uv),
    joints: new Uint16Array(joints),
    weights: new Float32Array(weights),
    indices: new Uint32Array(indices),
    texture: png(pixels, 64),
  }
}
