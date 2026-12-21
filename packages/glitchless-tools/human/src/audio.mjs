// Keep the playback and analysis clocks on the same decoded sample range.
import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const maxBytes = 64 * 1024 * 1024
export const voiceFile = (name) => new URL('../runtime/voice/' + name, import.meta.url)

function pcmWave(pcm, rate, channels) {
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(pcm.length + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * channels * 2, 28)
  header.writeUInt16LE(channels * 2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}
function readWave(bytes) {
  let format, data
  for (let p = 12; p + 8 <= bytes.length;) {
    const name = bytes.toString('ascii', p, p + 4),
      size = bytes.readUInt32LE(p + 4)
    p += 8
    if (name === 'data' && size === 0xffffffff) {
      data = bytes.subarray(p)
      break
    }
    if (p + size > bytes.length) throw Error('Truncated WAV chunk.')
    if (name === 'fmt ') format = bytes.subarray(p, p + size)
    if (name === 'data') data = bytes.subarray(p, p + size)
    p += size + (size & 1)
  }
  if (!format || format.length < 16 || !data?.length) throw Error('Invalid WAV header or missing audio.')
  const type = format.readUInt16LE(0),
    channels = format.readUInt16LE(2),
    rate = format.readUInt32LE(4)
  if (type !== 1 || format.readUInt16LE(14) !== 16 || channels > 2) return null
  if (!channels || rate < 8000 || rate > 192000 || data.length % (2 * channels))
    throw Error('Invalid PCM format.')
  return { data, rate, channels }
}

// The Xing frame itself decodes to silence. If a LAME-compatible tag is
// present, also trim the encoder delay and end padding on this exact stream.
function gapless(bytes, count, channels, rate) {
  const spf = rate >= 32000 ? 1152 : 576
  const xing = [bytes.indexOf('Xing'), bytes.indexOf('Info')].find((i) => i >= 0 && i + 12 < bytes.length)
  if (xing === undefined) return [0, count]
  const flags = bytes.readUInt32BE(xing + 4)
  if (!(flags & 1) || flags > 15 || count !== (1 + bytes.readUInt32BE(xing + 8)) * spf * channels)
    return [0, count]
  const pos = xing + 12 + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0)
  if (pos + 24 > bytes.length || !['LAME', 'Lavc', 'Lavf'].includes(bytes.toString('ascii', pos, pos + 4)))
    return [spf * channels, count]
  const packed = bytes.readUIntBE(pos + 21, 3)
  const start = (spf + (packed >> 12) + 529) * channels,
    end = count - ((packed & 4095) - 529) * channels
  return start < end && end <= count ? [start, end] : [spf * channels, count]
}
async function readMp3(bytes) {
  const { Decoder } = await import(voiceFile('minimp3.mjs'))
  const { instance } = await WebAssembly.instantiate(readFileSync(voiceFile('mp3.wasm')))
  const decoder = new Decoder(instance.exports, bytes)
  if (decoder.duration > 91) throw Error('Split the recording into takes of up to 90 seconds.')
  if (!decoder.duration) throw Error('No playable audio in MP3.')
  const { pcm, numSamples, numChannels: channels, samplingRate: rate } = decoder.decode(92)
  if (!numSamples || rate < 8000 || rate > 48000 || ![1, 2].includes(channels) || numSamples > pcm.length)
    throw Error('Unable to decode MP3 audio.')
  const [first, last] = gapless(bytes, numSamples, channels, rate)
  return { rate, channels, data: Buffer.from(pcm.buffer, pcm.byteOffset + first * 2, (last - first) * 2) }
}

function transcode(bytes) {
  // Only pipe the supplied file, never open a URL or secondary media file.
  const r = spawnSync(
    process.env.GLITCHLESS_FFMPEG || 'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-protocol_whitelist',
      'pipe',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-vn',
      '-t',
      '91',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-c:a',
      'pcm_s16le',
      '-f',
      's16le',
      'pipe:1',
    ],
    { input: bytes, timeout: 60000, maxBuffer: 20 * 1024 * 1024 },
  )
  if (r.error?.code === 'ENOENT')
    throw Error('Use MP3 or 16-bit PCM WAV, or install FFmpeg for this audio format.')
  if (r.error || r.status !== 0 || !r.stdout.length)
    throw Error('Could not decode audio. Supply a local MP3, WAV or FFmpeg-readable voice file.')
  return { rate: 44100, channels: 2, data: r.stdout }
}

// Windowed sinc low pass before resampling. Table covers 128 fractional
// offsets to avoid evaluating trigonometric functions per audio sample.
function mono16k({ data, rate, channels }) {
  const src = new Float32Array(data.length / (2 * channels))
  for (let i = 0, j = 0; i < src.length; i++, j += channels * 2) {
    const a = data.readInt16LE(j)
    src[i] = channels === 1 ? a / 32768 : (a + data.readInt16LE(j + 2)) / 65536
  }
  if (rate === 16000) return src
  const ratio = rate / 16000,
    cutoff = Math.min(1, 1 / ratio) * 0.94
  const n = Math.ceil(7 / cutoff)
  const bank = Array.from({ length: 128 }, (_, p) =>
    Float32Array.from({ length: 2 * n + 1 }, (_, j) => {
      const d = j - n - p / 128
      return (
        (d === 0 ? cutoff : Math.sin(Math.PI * d * cutoff) / (Math.PI * d)) *
        (0.5 + 0.5 * Math.cos((Math.PI * d) / n))
      )
    }),
  )
  const samples = new Float32Array(Math.round(src.length / ratio))
  for (let i = 0; i < samples.length; i++) {
    const t = i * ratio,
      b = Math.floor(t),
      kernel = bank[Math.floor((t - b) * 128)]
    let value = 0
    for (let j = Math.max(0, b - n); j <= Math.min(src.length - 1, b + n); j++)
      value += src[j] * kernel[j - b + n]
    samples[i] = value
  }
  return samples
}

export async function readAudio(file) {
  const stat = statSync(file)
  if (!stat.isFile() || !stat.size || stat.size > maxBytes)
    throw Error('Supply a local voice file up to 64 MiB.')
  const b = readFileSync(file)
  const wav = b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'
  const mp3 = b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 0xe6) === 0xe2)
  const pcm = wav ? readWave(b) : mp3 ? await readMp3(b) : null
  const track = pcm ?? transcode(b)
  const duration = track.data.length / (2 * track.channels * track.rate)
  if (duration < 0.5 || duration > 90) throw Error('Use a voice take between 0.5 and 90 seconds.')
  return {
    duration,
    sha256: createHash('sha256').update(b).digest('hex'),
    format: wav ? 'wav' : mp3 ? 'mp3' : 'ffmpeg',
    samples: mono16k(track),
    audio: wav && pcm ? b : pcmWave(track.data, track.rate, track.channels),
  }
}
