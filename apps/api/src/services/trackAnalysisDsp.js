import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const TARGET_SAMPLE_RATE = 22050
const HOP_SIZE = 512
const MAX_FFMPEG_BUFFER = 64 * 1024 * 1024 // 64 MB (~12 min mono float32 at 22050 Hz)
const FFMPEG_TIMEOUT_MS = 30000

const PITCH_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

export const KEY_CAMELOT_MAP = {
  'B major': '1B', 'Ab minor': '1A', 'G# minor': '1A',
  'F# major': '2B', 'Gb major': '2B', 'Eb minor': '2A', 'D# minor': '2A',
  'Db major': '3B', 'C# major': '3B', 'Bb minor': '3A', 'A# minor': '3A',
  'Ab major': '4B', 'G# major': '4B', 'F minor': '4A',
  'Eb major': '5B', 'D# major': '5B', 'C minor': '5A',
  'Bb major': '6B', 'A# major': '6B', 'G minor': '6A',
  'F major': '7B', 'D minor': '7A',
  'C major': '8B', 'A minor': '8A',
  'G major': '9B', 'E minor': '9A',
  'D major': '10B', 'B minor': '10A',
  'A major': '11B', 'F# minor': '11A', 'Gb minor': '11A',
  'E major': '12B', 'Db minor': '12A', 'C# minor': '12A',
}

export const ALL_MUSICAL_KEYS = [
  'C major', 'C minor',
  'C# major', 'C# minor',
  'D major', 'D minor',
  'Eb major', 'Eb minor',
  'E major', 'E minor',
  'F major', 'F minor',
  'F# major', 'F# minor',
  'G major', 'G minor',
  'Ab major', 'Ab minor',
  'A major', 'A minor',
  'Bb major', 'Bb minor',
  'B major', 'B minor',
]

// Krumhansl-Schmuckler tonal profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

export function toCamelot(musicalKey) {
  if (!musicalKey || typeof musicalKey !== 'string') return null
  const normalized = musicalKey.trim().replace(/\s+/g, ' ')
  if (KEY_CAMELOT_MAP[normalized]) return KEY_CAMELOT_MAP[normalized]
  const lower = normalized.toLowerCase()
  for (const [k, v] of Object.entries(KEY_CAMELOT_MAP)) {
    if (k.toLowerCase() === lower) return v
  }
  return null
}

function resampleLinear(input, srcRate, dstRate) {
  if (srcRate === dstRate || input.length === 0) return input
  const ratio = srcRate / dstRate
  const outLen = Math.max(1, Math.floor(input.length / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const s0 = input[idx] ?? 0
    const s1 = input[Math.min(input.length - 1, idx + 1)] ?? s0
    out[i] = s0 + (s1 - s0) * frac
  }
  return out
}

export function decodeWavToMonoFloat32(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer)
  if (buf.length < 44) {
    throw new Error('Invalid WAV buffer: too small')
  }
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV buffer: missing RIFF/WAVE header')
  }

  let offset = 12
  let audioFormat = 0
  let numChannels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataStart = -1
  let dataSize = 0

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4)
    const chunkSize = buf.readUInt32LE(offset + 4)
    const chunkData = offset + 8
    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkData + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(chunkData)
      numChannels = buf.readUInt16LE(chunkData + 2)
      sampleRate = buf.readUInt32LE(chunkData + 4)
      bitsPerSample = buf.readUInt16LE(chunkData + 14)
    } else if (chunkId === 'data') {
      dataStart = chunkData
      dataSize = Math.min(chunkSize, buf.length - chunkData)
      break
    }
    offset = chunkData + chunkSize + (chunkSize & 1)
  }

  if (dataStart < 0 || dataSize <= 0) {
    throw new Error('Invalid WAV buffer: missing data chunk')
  }
  if (!numChannels || !sampleRate || !bitsPerSample) {
    throw new Error('Invalid WAV buffer: missing fmt chunk metadata')
  }
  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new Error(`Unsupported WAV format code: ${audioFormat} (expected PCM or IEEE float)`)
  }

  const bytesPerSample = Math.floor(bitsPerSample / 8)
  const frameSize = bytesPerSample * numChannels
  if (frameSize <= 0) {
    throw new Error('Invalid WAV frame size')
  }
  const totalFrames = Math.floor(dataSize / frameSize)
  const mono = new Float32Array(totalFrames)

  for (let i = 0; i < totalFrames; i++) {
    let sum = 0
    const framePos = dataStart + i * frameSize
    for (let ch = 0; ch < numChannels; ch++) {
      const p = framePos + ch * bytesPerSample
      let sample = 0
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = buf.readFloatLE(p)
      } else if (bitsPerSample === 8) {
        sample = (buf.readUInt8(p) - 128) / 128
      } else if (bitsPerSample === 16) {
        sample = buf.readInt16LE(p) / 32768
      } else if (bitsPerSample === 24) {
        let val = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)
        if (val & 0x800000) val -= 0x1000000
        sample = val / 8388608
      } else if (bitsPerSample === 32) {
        sample = buf.readInt32LE(p) / 2147483648
      } else {
        throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`)
      }
      sum += sample
    }
    mono[i] = sum / numChannels
  }

  const durationMs = Math.round((totalFrames / sampleRate) * 1000)
  const resampled = resampleLinear(mono, sampleRate, TARGET_SAMPLE_RATE)
  return { samples: resampled, sampleRate: TARGET_SAMPLE_RATE, durationMs }
}

let cachedFfmpegStatus = null

export function checkFfmpegAvailable() {
  if (cachedFfmpegStatus !== null) {
    return Promise.resolve(cachedFfmpegStatus)
  }
  return new Promise((resolve) => {
    execFile('ffmpeg', ['-version'], { timeout: 3000 }, (err) => {
      cachedFfmpegStatus = !err
      resolve(cachedFfmpegStatus)
    })
  })
}

export function decodeAudioFileToMonoFloat32(filePath) {
  const ext = extname(String(filePath || '')).toLowerCase()
  if (ext === '.wav') {
    return readFile(filePath).then((buf) => decodeWavToMonoFloat32(buf))
  }

  return new Promise((resolve, reject) => {
    execFile(
      'ffmpeg',
      ['-v', 'error', '-i', filePath, '-ac', '1', '-ar', String(TARGET_SAMPLE_RATE), '-f', 'f32le', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: MAX_FFMPEG_BUFFER, timeout: FFMPEG_TIMEOUT_MS },
      (err, stdout) => {
        if (err) {
          if (err.code === 'ENOENT') {
            reject(new Error('ffmpeg is required to decode non-WAV audio formats (.mp3, .flac, .m4a, .ogg, .opus).'))
            return
          }
          reject(new Error(`Audio decode failed: ${err.message}`))
          return
        }
        const byteLen = stdout.length - (stdout.length % 4)
        if (byteLen <= 0) {
          reject(new Error('Decoded audio buffer is empty'))
          return
        }
        const count = byteLen / 4
        const samples = new Float32Array(count)
        for (let i = 0; i < count; i++) {
          samples[i] = stdout.readFloatLE(i * 4)
        }
        const durationMs = Math.round((count / TARGET_SAMPLE_RATE) * 1000)
        resolve({ samples, sampleRate: TARGET_SAMPLE_RATE, durationMs })
      }
    )
  })
}

export function buildBeatgrid(bpm, durationMs, beatOffsetMs = 0, beatsPerBar = 4) {
  const safeBpm = Number.isFinite(Number(bpm)) && Number(bpm) > 20 ? Number(bpm) : 0
  const safeDur = Math.max(0, Math.round(Number(durationMs) || 0))
  const safeBpb = Math.max(1, Math.min(16, Math.round(Number(beatsPerBar) || 4)))
  if (!safeBpm || !safeDur) {
    return { beat_ms: 0, bar_ms: 0, downbeats_ms: [] }
  }
  const beatMs = 60000 / safeBpm
  const barMs = beatMs * safeBpb
  const start = ((Number(beatOffsetMs) || 0) % beatMs + beatMs) % beatMs
  const downbeats = []
  const maxBars = 512
  for (let t = start; t < safeDur && downbeats.length < maxBars; t += barMs) {
    downbeats.push(Math.round(t))
  }
  return {
    beat_ms: Number(beatMs.toFixed(2)),
    bar_ms: Number(barMs.toFixed(2)),
    downbeats_ms: downbeats,
  }
}

function estimateTempoAndOffset(flux, envRate) {
  if (flux.length < 16) {
    return { bpm: null, confidence: 0, beatOffsetMs: 0 }
  }

  let mean = 0
  for (let i = 0; i < flux.length; i++) mean += flux[i]
  mean /= flux.length
  const centered = new Float32Array(flux.length)
  let energy = 0
  for (let i = 0; i < flux.length; i++) {
    const v = flux[i] - mean
    centered[i] = v
    energy += v * v
  }
  if (energy <= 1e-8) {
    return { bpm: null, confidence: 0, beatOffsetMs: 0 }
  }

  const minLag = Math.max(4, Math.floor((60 * envRate) / 180))
  const maxLag = Math.min(flux.length - 4, Math.ceil((60 * envRate) / 65))
  if (maxLag <= minLag) {
    return { bpm: null, confidence: 0, beatOffsetMs: 0 }
  }

  let bestLag = minLag
  let bestWeighted = -Infinity
  let bestRaw = 0
  const scores = new Float32Array(maxLag + 1)

  for (let lag = minLag; lag <= maxLag; lag++) {
    let acc = 0
    const count = flux.length - lag
    for (let i = 0; i < count; i++) {
      acc += centered[i] * centered[i + lag]
    }
    const corr = (acc / Math.max(1, count)) / (energy / flux.length)
    scores[lag] = corr
    const candBpm = (60 * envRate) / lag
    // Mild perceptual tempo prior centered around 120 BPM to resist half/double-time drift
    const prior = Math.exp(-Math.pow(Math.log2(candBpm / 120) / 0.65, 2) * 0.35)
    const weighted = corr * prior
    if (weighted > bestWeighted) {
      bestWeighted = weighted
      bestLag = lag
      bestRaw = corr
    }
  }

  // Parabolic interpolation around bestLag for sub-frame BPM accuracy
  let refinedLag = bestLag
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = scores[bestLag - 1]
    const y1 = scores[bestLag]
    const y2 = scores[bestLag + 1]
    const denom = 2 * (2 * y1 - y0 - y2)
    if (Math.abs(denom) > 1e-6) {
      const delta = (y0 - y2) / denom
      if (Math.abs(delta) <= 1) refinedLag = bestLag + delta
    }
  }

  let bpm = (60 * envRate) / refinedLag
  // Fold extreme octave guesses lightly into DJ range
  while (bpm < 72 && bpm > 0) bpm *= 2
  while (bpm > 175) bpm /= 2
  bpm = Number(bpm.toFixed(1))

  const confidence = Number(Math.max(0, Math.min(1, bestRaw * 1.4)).toFixed(3))

  // Align beat_offset_ms by scanning phase across one beat period
  const beatFrames = (60 * envRate) / bpm
  const steps = Math.max(4, Math.min(48, Math.round(beatFrames)))
  let bestPhaseScore = -Infinity
  let bestPhase = 0
  for (let p = 0; p < steps; p++) {
    const phase = (p / steps) * beatFrames
    let score = 0
    for (let pos = phase; pos < flux.length; pos += beatFrames) {
      const idx = Math.floor(pos)
      if (idx >= 0 && idx < flux.length) score += flux[idx]
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score
      bestPhase = phase
    }
  }

  const beatOffsetMs = Math.round((bestPhase / envRate) * 1000)
  return { bpm, confidence, beatOffsetMs }
}

function goertzelMagnitude(samples, start, len, freq, sampleRate) {
  const omega = (2 * Math.PI * freq) / sampleRate
  const coeff = 2 * Math.cos(omega)
  let s1 = 0
  let s2 = 0
  const end = start + len
  for (let i = start; i < end; i++) {
    const s0 = samples[i] + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  return Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2)
}

function detectMusicalKey(samples, sampleRate) {
  const windowLen = 2048
  if (samples.length < windowLen) {
    return { musical_key: null, mode: null, camelot: null }
  }

  // Sample up to 24 evenly spaced windows across the track for fast CPU efficiency
  const maxWindows = 24
  const step = Math.max(windowLen, Math.floor((samples.length - windowLen) / maxWindows))
  const chroma = new Float64Array(12)

  // Analyze octaves 2..5 (MIDI 36..83, C2..B5)
  const targetFreqs = []
  for (let midi = 36; midi <= 83; midi++) {
    targetFreqs.push({
      pc: midi % 12,
      freq: 440 * Math.pow(2, (midi - 69) / 12),
    })
  }

  let windows = 0
  for (let start = 0; start + windowLen <= samples.length && windows < maxWindows; start += step) {
    windows += 1
    for (let f = 0; f < targetFreqs.length; f++) {
      const { pc, freq } = targetFreqs[f]
      chroma[pc] += Math.sqrt(goertzelMagnitude(samples, start, windowLen, freq, sampleRate))
    }
  }

  let maxChroma = 0
  for (let i = 0; i < 12; i++) {
    if (chroma[i] > maxChroma) maxChroma = chroma[i]
  }
  if (maxChroma <= 1e-6) {
    return { musical_key: null, mode: null, camelot: null }
  }
  for (let i = 0; i < 12; i++) chroma[i] /= maxChroma

  let bestScore = -Infinity
  let bestRoot = 0
  let bestMode = 'major'

  const correlate = (profile, root) => {
    let meanC = 0
    let meanP = 0
    for (let i = 0; i < 12; i++) {
      meanC += chroma[i]
      meanP += profile[i]
    }
    meanC /= 12
    meanP /= 12
    let num = 0
    let denC = 0
    let denP = 0
    for (let i = 0; i < 12; i++) {
      const dc = chroma[(root + i) % 12] - meanC
      const dp = profile[i] - meanP
      num += dc * dp
      denC += dc * dc
      denP += dp * dp
    }
    const denom = Math.sqrt(denC * denP)
    return denom > 1e-9 ? num / denom : 0
  }

  for (let root = 0; root < 12; root++) {
    const maj = correlate(MAJOR_PROFILE, root)
    if (maj > bestScore) {
      bestScore = maj
      bestRoot = root
      bestMode = 'major'
    }
    const min = correlate(MINOR_PROFILE, root)
    if (min > bestScore) {
      bestScore = min
      bestRoot = root
      bestMode = 'minor'
    }
  }

  const musicalKey = `${PITCH_NAMES[bestRoot]} ${bestMode}`
  return {
    musical_key: musicalKey,
    mode: bestMode,
    camelot: toCamelot(musicalKey),
  }
}

function segmentEnergyCurve(energyCurve, barMs, durationMs) {
  if (!Array.isArray(energyCurve) || energyCurve.length === 0 || durationMs <= 0) {
    return []
  }

  const rawLabels = []
  const n = energyCurve.length
  for (let i = 0; i < n; i++) {
    const e = energyCurve[i]
    const prev = i > 0 ? energyCurve[i - 1] : e
    const pos = i / Math.max(1, n - 1)
    let label = 'verse'
    if (i < Math.max(1, Math.floor(n * 0.1)) && e < 0.55) {
      label = 'intro'
    } else if (i >= Math.floor(n * 0.9) && e < 0.55) {
      label = 'outro'
    } else if (e >= 0.72) {
      label = 'drop'
    } else if (e >= 0.45 && e > prev + 0.12) {
      label = 'buildup'
    } else if (e < 0.35 && pos > 0.15 && pos < 0.85) {
      label = 'breakdown'
    }
    rawLabels.push(label)
  }

  const sections = []
  for (let i = 0; i < n; i++) {
    const startMs = Math.round(i * barMs)
    const endMs = i === n - 1 ? durationMs : Math.min(durationMs, Math.round((i + 1) * barMs))
    const label = rawLabels[i]
    const last = sections[sections.length - 1]
    if (last && last.label === label) {
      last.end_ms = endMs
      last._sum += energyCurve[i]
      last._count += 1
      last.energy = Number((last._sum / last._count).toFixed(3))
    } else {
      sections.push({
        label,
        start_ms: startMs,
        end_ms: endMs,
        energy: Number(energyCurve[i].toFixed(3)),
        _sum: energyCurve[i],
        _count: 1,
      })
    }
  }

  return sections.map(({ label, start_ms, end_ms, energy }) => ({
    label,
    start_ms,
    end_ms,
    energy,
  }))
}

export function analyzePcmSamples(samples, sampleRate = TARGET_SAMPLE_RATE) {
  if (!samples || samples.length === 0) {
    throw new Error('Cannot analyze empty audio samples')
  }

  const durationMs = Math.round((samples.length / sampleRate) * 1000)
  const frameCount = Math.max(1, Math.floor(samples.length / HOP_SIZE))
  const envRate = sampleRate / HOP_SIZE
  const rmsEnv = new Float32Array(frameCount)
  const flux = new Float32Array(frameCount)

  let maxRms = 0
  let totalRms = 0
  for (let f = 0; f < frameCount; f++) {
    const start = f * HOP_SIZE
    const end = Math.min(samples.length, start + HOP_SIZE)
    let sumSq = 0
    for (let i = start; i < end; i++) {
      const s = samples[i]
      sumSq += s * s
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start))
    rmsEnv[f] = rms
    totalRms += rms
    if (rms > maxRms) maxRms = rms
    flux[f] = f > 0 ? Math.max(0, rms - rmsEnv[f - 1]) : 0
  }

  const { bpm, confidence, beatOffsetMs } = estimateTempoAndOffset(flux, envRate)
  const { musical_key, mode, camelot } = detectMusicalKey(samples, sampleRate)
  const effectiveBpm = bpm || 120
  const beatsPerBar = 4
  const barMs = (60000 / effectiveBpm) * beatsPerBar

  // Per-bar energy curve capped at 256 points
  const rawBars = Math.max(1, Math.ceil(durationMs / Math.max(250, barMs)))
  const groupFactor = Math.max(1, Math.ceil(rawBars / 256))
  const bucketMs = barMs * groupFactor
  const bucketCount = Math.max(1, Math.min(256, Math.ceil(durationMs / bucketMs)))
  const energyCurve = []

  const normRef = maxRms > 1e-6 ? maxRms : 1
  for (let b = 0; b < bucketCount; b++) {
    const fStart = Math.floor(((b * bucketMs) / 1000) * envRate)
    const fEnd = Math.min(frameCount, Math.max(fStart + 1, Math.floor((((b + 1) * bucketMs) / 1000) * envRate)))
    let sum = 0
    for (let f = fStart; f < fEnd; f++) sum += rmsEnv[f]
    const avg = (sum / Math.max(1, fEnd - fStart)) / normRef
    energyCurve.push(Number(Math.max(0, Math.min(1, avg)).toFixed(3)))
  }

  const overallEnergy = Number(Math.max(0, Math.min(1, (totalRms / frameCount) / normRef)).toFixed(3))
  const sections = segmentEnergyCurve(energyCurve, bucketMs, durationMs)
  const beatgrid = buildBeatgrid(bpm, durationMs, beatOffsetMs, beatsPerBar)

  return {
    duration_ms: durationMs,
    bpm,
    bpm_confidence: confidence,
    beat_offset_ms: beatOffsetMs,
    beats_per_bar: beatsPerBar,
    musical_key,
    camelot,
    mode,
    energy: overallEnergy,
    energy_curve: energyCurve,
    sections,
    beatgrid,
  }
}

export function synthesizeBlueprintFromMetadata({
  bpm = null,
  duration_ms = 210000,
  beat_offset_ms = 0,
  beats_per_bar = 4,
  energy = 0.6,
  musical_key = null,
  mode = null,
} = {}) {
  const safeDur = Math.max(1000, Math.round(Number(duration_ms) || 210000))
  const safeEnergy = Number.isFinite(Number(energy)) ? Math.max(0, Math.min(1, Number(energy))) : 0.6
  const safeBpm = Number.isFinite(Number(bpm)) && Number(bpm) > 20 ? Number(bpm) : null
  const beats = Math.max(1, Math.min(16, Math.round(Number(beats_per_bar) || 4)))
  const barMs = (60000 / (safeBpm || 120)) * beats

  // Build smooth 16-segment synthetic arc when raw audio curve isn't available
  const bucketCount = 16
  const bucketMs = safeDur / bucketCount
  const energyCurve = []
  for (let i = 0; i < bucketCount; i++) {
    const t = i / (bucketCount - 1)
    let mult = 0.85
    if (t < 0.13) mult = 0.45
    else if (t < 0.28) mult = 0.72
    else if (t < 0.38) mult = 0.88
    else if (t < 0.56) mult = 1.15
    else if (t < 0.68) mult = 0.55
    else if (t < 0.88) mult = 1.18
    else mult = 0.42
    energyCurve.push(Number(Math.max(0.05, Math.min(1, safeEnergy * mult)).toFixed(3)))
  }

  const sections = segmentEnergyCurve(energyCurve, bucketMs, safeDur)
  const beatgrid = safeBpm ? buildBeatgrid(safeBpm, safeDur, beat_offset_ms, beats) : { beat_ms: 0, bar_ms: 0, downbeats_ms: [] }
  const normalizedKey = musical_key || null
  const resolvedMode = mode || (normalizedKey?.toLowerCase().includes('minor') ? 'minor' : normalizedKey ? 'major' : null)

  return {
    duration_ms: safeDur,
    bpm: safeBpm,
    bpm_confidence: safeBpm ? 0.7 : 0,
    beat_offset_ms: Math.round(Number(beat_offset_ms) || 0),
    beats_per_bar: beats,
    musical_key: normalizedKey,
    camelot: toCamelot(normalizedKey),
    mode: resolvedMode,
    energy: Number(safeEnergy.toFixed(3)),
    energy_curve: energyCurve,
    sections,
    beatgrid,
    bar_ms: Number(barMs.toFixed(2)),
  }
}
