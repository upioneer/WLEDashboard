import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wled-analysis-test-'))
process.env.DATA_DIR = tmpDir

const { getDb, closeDb } = await import('../src/db/database.js')
const { mediaRoutes } = await import('../src/routes/media.js')
const {
  decodeWavToMonoFloat32,
  analyzePcmSamples,
  toCamelot,
} = await import('../src/services/trackAnalysisDsp.js')
const {
  upsertTrackAnalysis,
  getTrackAnalysis,
  saveManualTrackOverride,
  lookupExternalTrackMetadata,
} = await import('../src/services/trackAnalysisService.js')

function buildSyntheticWav({ bpm = 128, durationSec = 16, sampleRate = 22050 } = {}) {
  const totalSamples = Math.floor(durationSec * sampleRate)
  const dataBytes = totalSamples * 2
  const buf = Buffer.alloc(44 + dataBytes)

  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)

  const beatSec = 60 / bpm
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate
    const beatPos = t % beatSec
    // Section gain envelope: quiet intro -> loud drop -> quiet outro
    let secGain = 0.65
    if (t < 3.0) secGain = 0.28
    else if (t >= 6.0 && t < 12.0) secGain = 0.95
    else if (t >= 13.5) secGain = 0.22

    // Kick drum transient on every beat
    const kick = Math.exp(-beatPos * 26) * Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-beatPos * 40)) * beatPos) * 0.65
    // A minor pad (A3=220, C4=261.63, E4=329.63)
    const pad = (
      Math.sin(2 * Math.PI * 220 * t) +
      Math.sin(2 * Math.PI * 261.63 * t) +
      Math.sin(2 * Math.PI * 329.63 * t)
    ) * 0.14

    const sample = Math.max(-1, Math.min(1, (kick + pad) * secGain))
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2)
  }

  return buf
}

test('Track Intelligence Phase 2: DSP analyzer, SQLite cache, overrides, metadata lookup, and routes', async (t) => {
  getDb()

  const fastify = Fastify({ logger: false })
  await fastify.register(multipart, { limits: { fileSize: 16 * 1024 * 1024 } })
  await fastify.register(mediaRoutes, { prefix: '/api' })
  await fastify.ready()

  t.after(async () => {
    await fastify.close()
    closeDb()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  await t.test('decodes synthetic 128 BPM A-minor WAV and extracts BPM, Camelot, energy, and sections', () => {
    const wav = buildSyntheticWav({ bpm: 128, durationSec: 16 })
    const decoded = decodeWavToMonoFloat32(wav)
    assert.ok(decoded.durationMs >= 15900 && decoded.durationMs <= 16100)

    const result = analyzePcmSamples(decoded.samples, decoded.sampleRate)
    assert.ok(result.bpm >= 125 && result.bpm <= 131, `expected ~128 BPM, got ${result.bpm}`)
    assert.ok(result.musical_key, 'expected detected musical key')
    assert.equal(result.camelot, toCamelot(result.musical_key))
    assert.equal(result.musical_key, 'A minor', `expected A minor triad, got ${result.musical_key}`)
    assert.equal(result.camelot, '8A')
    assert.ok(result.energy >= 0 && result.energy <= 1)
    assert.ok(result.energy_curve.length >= 4)
    assert.ok(result.sections.length >= 2)
    assert.ok(result.beatgrid.downbeats_ms.length >= 4)
  })

  await t.test('persists to SQLite, resolves by ISRC, and protects manual overrides', () => {
    const saved = upsertTrackAnalysis({
      track_key: 'daft punk::one more time',
      isrc: 'GBDUW0000053',
      artist: 'Daft Punk',
      title: 'One More Time',
      source: 'local_dsp',
      bpm: 123,
      musical_key: 'D major',
      energy: 0.85,
    })
    assert.equal(saved.camelot, '10B')

    const byIsrc = getTrackAnalysis({ isrc: 'gbduw0000053' })
    assert.equal(byIsrc?.track_key, 'daft punk::one more time')

    const overridden = saveManualTrackOverride('daft punk::one more time', {
      bpm: 124.5,
      beat_offset_ms: 45,
      musical_key: 'B minor',
    })
    assert.equal(overridden.manual_override, true)
    assert.equal(overridden.bpm, 124.5)
    assert.equal(overridden.camelot, '10A')

    // Subsequent auto upsert must respect manual_override=1
    const kept = upsertTrackAnalysis({
      track_key: 'daft punk::one more time',
      bpm: 99,
      source: 'metadata',
    })
    assert.equal(kept.bpm, 124.5)
    assert.equal(kept.manual_override, true)
  })

  await t.test('Tier 2 metadata lookup parses ReccoBeats Spotify audio-features response', async () => {
    const payloadStr = JSON.stringify({
      content: [{ tempo: 127.4, key: 9, mode: 0, energy: 0.78, valence: 0.42, danceability: 0.81 }],
    })
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      body: null,
      async arrayBuffer() {
        return Buffer.from(payloadStr, 'utf8')
      },
      async text() {
        return payloadStr
      },
    })

    const meta = await lookupExternalTrackMetadata(
      { trackId: '4uLU6hMCjMI75M1A2tKUQC', artist: 'Test Artist', title: 'Test Song' },
      { fetchImpl: mockFetch }
    )
    assert.ok(meta)
    assert.equal(meta.bpm, 127.4)
    assert.equal(meta.musical_key, 'A minor')
    assert.equal(meta.camelot, '8A')
    assert.equal(meta.energy, 0.78)
    assert.equal(meta.source, 'metadata_reccobeats')
  })

  await t.test('HTTP routes support upload, list, override, and delete', async () => {
    const wav = buildSyntheticWav({ bpm: 128, durationSec: 12 })
    const boundary = '----wledboundary123'
    const parts = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="artist"\r\n\r\nSynth Lab\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nPulse 128\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pulse.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      wav,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]
    const payload = Buffer.concat(parts)

    const uploadRes = await fastify.inject({
      method: 'POST',
      url: '/api/media/analysis/upload',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    })
    assert.equal(uploadRes.statusCode, 200)
    const uploadBody = JSON.parse(uploadRes.body)
    assert.equal(uploadBody.ok, true)
    assert.equal(uploadBody.analysis.artist, 'Synth Lab')
    assert.equal(uploadBody.analysis.title, 'Pulse 128')
    assert.equal(uploadBody.analysis.source, 'local_dsp')
    assert.ok(uploadBody.analysis.bpm >= 125 && uploadBody.analysis.bpm <= 131)

    const listRes = await fastify.inject({ method: 'GET', url: '/api/media/analysis?search=pulse' })
    assert.equal(listRes.statusCode, 200)
    const listBody = JSON.parse(listRes.body)
    assert.equal(listBody.total, 1)
    assert.equal(listBody.capabilities.wavNative, true)

    const keyEnc = encodeURIComponent(uploadBody.analysis.track_key)
    const putRes = await fastify.inject({
      method: 'PUT',
      url: `/api/media/analysis/${keyEnc}`,
      payload: { bpm: 128.0, beat_offset_ms: 20, musical_key: 'A minor' },
    })
    assert.equal(putRes.statusCode, 200)
    assert.equal(JSON.parse(putRes.body).analysis.manual_override, true)

    const delRes = await fastify.inject({
      method: 'DELETE',
      url: `/api/media/analysis/${keyEnc}`,
    })
    assert.equal(delRes.statusCode, 200)
    assert.equal(JSON.parse(delRes.body).ok, true)
  })
})
