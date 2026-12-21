import { readFileSync, statSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { voiceFile } from '../audio.mjs'

import { profile } from './profile.mjs'

export const maxPhotos = 6
const asset = (name) => new URL('../../runtime/photo/' + name, import.meta.url)
const models = ['face_detection_short_range.onnx', 'face_landmarker_Nx3x256x256.onnx']
export const photoReady = () =>
  [...models, 'jpeg.js', 'package.json', '../pngjs/png-sync.js'].every((name) => existsSync(asset(name))) &&
  ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.wasm'].every((name) => existsSync(voiceFile(name)))

// jpeg-js strips the EXIF tag and one of its two trailing zeros.
function orientation(exif) {
  if (!exif || exif.length < 12) return 1
  const start = exif[0] === 0 ? 1 : 0
  const view = new DataView(exif.buffer, exif.byteOffset + start, exif.length - start)
  const little = view.getUint16(0) === 0x4949
  const word = (i) => view.getUint16(i, little)
  if (word(2) !== 42) return 1
  const off = view.getUint32(4, little)
  if (off + 2 > view.byteLength) return 1
  const end = Math.min(off + 2 + word(off) * 12, view.byteLength)
  for (let k = off + 2; k + 12 <= end; k += 12) if (word(k) === 274 && word(k + 2) === 3) return word(k + 8)
  return 1
}

export function sampler({ data, width: w, height: h, exifBuffer }) {
  const o = orientation(exifBuffer),
    flip = o >= 5 && o <= 8
  const width = flip ? h : w,
    height = flip ? w : h
  function index(x, y) {
    let i = flip ? y : x,
      j = flip ? x : y
    if (o === 2 || o === 3 || o === 7 || o === 8) i = w - 1 - i
    if (o === 3 || o === 4 || o === 6 || o === 7) j = h - 1 - j
    return 4 * (j * w + i)
  }
  function rgb(u, v) {
    if (u < 0 || v < 0 || u >= width - 1 || v >= height - 1) return [0, 0, 0]
    const x = Math.floor(u),
      y = Math.floor(v),
      a = u - x,
      b = v - y
    const i = index(x, y),
      right = index(x + 1, y),
      down = index(x, y + 1),
      last = index(x + 1, y + 1)
    return [0, 1, 2].map(
      (c) =>
        (1 - b) * ((1 - a) * data[i + c] + a * data[right + c]) +
        b * ((1 - a) * data[down + c] + a * data[last + c]),
    )
  }
  return { width, height, rgb }
}

async function decode(file, id) {
  try {
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw Error()
    const bytes = readFileSync(file)
    let pixels
    if (bytes[0] === 255 && bytes[1] === 216) {
      const { default: jpeg } = await import(asset('jpeg.js'))
      pixels = jpeg(bytes, {
        useTArray: true,
        maxResolutionInMP: 25,
        maxMemoryUsageInMB: 384,
        tolerantDecoding: false,
      })
    } else if (
      bytes.length > 33 &&
      bytes.readUInt32BE() === 0x89504e47 &&
      bytes.readUInt32BE(16) * bytes.readUInt32BE(20) <= 25e6
    ) {
      const { default: png } = await import('../../runtime/pngjs/png-sync.js')
      pixels = png.read(bytes, { checkCRC: true })
    } else throw Error()
    if (Math.min(pixels.width, pixels.height) < 96) throw Error()
    return { ...sampler(pixels), id, digest: createHash('sha256').update(pixels.data).digest('hex') }
  } catch {
    throw Error(
      'Photo ' +
        id +
        ' could not be read. Choose a local JPEG or PNG, 96 pixels or larger, up to 25 MP and 32 MiB.',
    )
  }
}

// Both networks consume square RGB tensors. Keep all transforms in source
// coordinates so letterboxing and roll correction never stretch the face.
function square(x, y, size, angle = 0) {
  const c = Math.cos(angle),
    s = Math.sin(angle)
  return (u, v, z = 0) => [
    x + size * ((u - 0.5) * c - (v - 0.5) * s),
    y + size * ((u - 0.5) * s + (v - 0.5) * c),
    z * size,
  ]
}
function infer(ort, session, img, point, n) {
  const a = new Float32Array(3 * n * n)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [x, y] = point((i + 0.5) / n, (j + 0.5) / n)
      const rgb = img.rgb(x, y)
      for (let c = 0; c < 3; c++) a[c * n * n + j * n + i] = n === 128 ? rgb[c] / 127.5 - 1 : rgb[c] / 255
    }
  return session.run({ input: new ort.Tensor('float32', a, [1, 3, n, n]) })
}
const sigmoid = (x) => 1 / (1 + Math.exp(-x))
async function detect(ort, session, img) {
  const { width: w, height: h } = img,
    side = Math.max(w, h)
  const candidates = []
  // A distant face in a standing portrait can be only a tenth of the image.
  // Search overlapping tiles as well as the full image, including the edges.
  const runs = [[w / 2, h / 2, side]]
  for (const size of [0.56 * side, 0.32 * side]) {
    const centers = (dim) =>
      dim <= size
        ? [dim / 2]
        : Array.from(
            { length: Math.ceil((dim - size) / (0.67 * size)) + 1 },
            (_, i) => size / 2 + (i * (dim - size)) / Math.ceil((dim - size) / (0.67 * size)),
          )
    for (const y of centers(h)) for (const x of centers(w)) runs.push([x, y, size])
  }
  for (const [cx, cy, span] of runs) {
    const transform = square(cx, cy, span)
    const { regressors, scores } = await infer(ort, session, img, transform, 128)
    const r = regressors.data
    for (let i = 0; i < scores.data.length; i++) {
      const prob = sigmoid(scores.data[i])
      if (prob < 0.58) continue
      // Two anchors per stride-8 cell and six per stride-16 cell.
      const grid = i < 512 ? 16 : 8,
        cell = i < 512 ? i >> 1 : Math.floor((i - 512) / 6)
      const point = (k) =>
        transform(
          ((cell % grid) + 0.5) / grid + r[16 * i + k] / 128,
          (Math.floor(cell / grid) + 0.5) / grid + r[16 * i + k + 1] / 128,
        )
      const [x, y] = point(0),
        left = point(4),
        right = point(6)
      const size = (span * Math.max(r[16 * i + 2], r[16 * i + 3])) / 128
      if (
        size < 55 ||
        size > Math.min(w, h) * 1.24 ||
        x < size * 0.27 ||
        x > w - size * 0.27 ||
        y < size * 0.27 ||
        y > h - size * 0.23
      )
        continue
      const angle = Math.atan2(right[1] - left[1], right[0] - left[0])
      candidates.push({
        prob,
        x,
        y,
        size,
        angle,
        marks: [left, right, point(8), point(10), point(12), point(14)],
      })
    }
  }
  const clusters = []
  for (const box of candidates.sort((a, b) => b.prob - a.prob)) {
    const group = clusters.find(
      ([b]) => Math.hypot(b.x - box.x, b.y - box.y) < 0.48 * Math.max(b.size, box.size),
    )
    if (group) group.push(box)
    else clusters.push([box])
  }
  return clusters.map((all) => {
    const list = all.slice(0, 8)
    const sum = list.reduce((s, b) => s + b.prob, 0)
    return {
      marks: list[0].marks,
      confidence: list[0].prob,
      ...Object.fromEntries(
        ['x', 'y', 'size', 'angle'].map((k) => [k, list.reduce((s, b) => s + b[k] * b.prob, 0) / sum]),
      ),
    }
  })
}
// Use the same pose and visibility thresholds for choosing the detector
// result and for constructing the roll-corrected landmark sampler.
export function landmarkFrame(p, width, height) {
  const mid = (a, b) => a.map((v, k) => v + (b[k] - v) * 0.5)
  const l = mid(p[33], p[133]),
    r = mid(p[263], p[362])
  const [cx, cy, cz] = mid(l, r)
  const angle = Math.atan2(r[1] - l[1], r[0] - l[0])
  const a = Math.cos(angle),
    b = Math.sin(angle)
  const distance = Math.hypot(r[0] - l[0], r[1] - l[1])
  const yaw = Math.atan2(p[454][2] - p[234][2], (p[454][0] - p[234][0]) * a + (p[454][1] - p[234][1]) * b)
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    unit = distance / cos
  if (distance < 32 || Math.abs(yaw) > 1.12 || unit > Math.max(width, height)) return null
  return { cx, cy, cz, a, b, distance, yaw, cos, sin, unit }
}

async function locate(ort, detector, mesh, img) {
  const boxes = await detect(ort, detector, img)
  const faces = []
  for (const box of boxes.slice(0, 8)) {
    const point = square(box.x, box.y, box.size * 1.54, box.angle)
    const { landmarks, score } = await infer(ort, mesh, img, point, 256)
    if (!(sigmoid(score.data[0]) > 0.85)) continue
    const p = Array.from({ length: 478 }, (_, i) =>
      point(...landmarks.data.slice(3 * i, 3 * i + 3).map((x) => x / 256)),
    )
    const span = Math.hypot(p[33][0] - p[263][0], p[33][1] - p[263][1])
    if (!p.flat().every(Number.isFinite) || span < 36 || span > box.size * 1.08) continue
    if (!faces.some((f) => Math.hypot(f[1][0] - p[1][0], f[1][1] - p[1][1]) < span * 0.5)) faces.push(p)
  }
  // A fringe can hide part of the near eye at three-quarter angles.
  // Preserve a usable pair of eyes even when the coarse box resembles
  // a profile. Use the silhouette only when dense tracking breaks down.
  if (boxes.length === 1 && (!faces.length || !landmarkFrame(faces[0], img.width, img.height))) {
    const outline = profile(img, boxes[0])
    if (outline) return { id: img.id, digest: img.digest, outline }
  }
  if (!faces.length)
    throw Error('No clear face in photo ' + img.id + '. Try a closer, upright, evenly lit portrait.')
  if (faces.length > 1)
    throw Error('Multiple faces in photo ' + img.id + '. Crop to the intended person and retry.')
  return { ...img, p: faces[0] }
}

export async function readFaces(paths) {
  if (paths.length < 2 || paths.length > maxPhotos)
    throw Error('Pass 2 to ' + maxPhotos + ' different views of the same person with --photo.')
  if (!photoReady())
    throw Error(
      'The photo runtime is missing. Run prepare_photo.py after prepare_voice.py or install the prepared kit.',
    )
  const ort = await import(voiceFile('ort.wasm.min.mjs'))
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmBinary = readFileSync(voiceFile('ort-wasm-simd-threaded.wasm'))
  const sessions = []
  try {
    for (const model of models)
      sessions.push(
        await ort.InferenceSession.create(readFileSync(asset(model)), { executionProviders: ['wasm'] }),
      )
    const faces = [],
      seen = new Map()
    for (const [index, path] of paths.entries()) {
      const img = await decode(path, index + 1)
      if (seen.has(img.digest))
        throw Error(
          'Photos ' +
            seen.get(img.digest) +
            ' and ' +
            img.id +
            ' are identical. Use a different view or expression.',
        )
      seen.set(img.digest, img.id)
      faces.push(await locate(ort, ...sessions, img))
    }
    return faces
  } finally {
    for (const session of sessions) await session.release()
  }
}
