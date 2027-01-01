// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beforeAll, expect, test } from 'vitest'
import { Resampler } from './pcm'
import { chunks, Piper, sounds, toIds, type VoiceConfig } from './piper'
import { Tinyasr } from './tinyasr'

const file = (name: string) => { const b = gunzipSync(readFileSync(`public/speech/${name}.gz`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }
const config = JSON.parse(readFileSync('public/speech/voice-en.json', 'utf8')) as VoiceConfig

test('gives the model exactly the sounds that Piper itself does', async () => {
  // e2e/fixtures/piper-ids.json was made with piper-tts 1.9.3.
  for (const { text, ids } of JSON.parse(readFileSync('e2e/fixtures/piper-ids.json', 'utf8')) as { text: string; ids: number[][] }[])
    expect((await Promise.all(chunks(text).map((c) => sounds(c, config)))).map((s) => toIds(s, config).map(Number)), text).toEqual(ids)
})

test('speaks in short pieces, so the first words come quickly', () => {
  expect(chunks('Question 1. Explain deadlock.\n10 marks')).toEqual(['Question 1.', 'Explain deadlock.', '10 marks'])
  expect(chunks('It is 17.4 ms, not 6.2.')).toEqual(['It is 17.4 ms, not 6.2.'])
  expect(chunks('Write a function that returns the index of the target in the sorted list, or -1 if it is absent.'))
    .toEqual(['Write a function that returns the index of the target in the sorted list,', 'or -1 if it is absent.'])
  const dictated = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ') // no punctuation at all
  expect(chunks(dictated).map((c) => c.split(' ').length)).toEqual([15, 15, 10])
  expect(chunks(dictated).join(' ')).toBe(dictated)
  expect(chunks(' \n ')).toEqual([])
})

let voice: Piper
// Piper varies its delivery a little each time; without that these tests always get the same recording.
const steady = { ...config, inference: { ...config.inference, noise_scale: 0, noise_w: 0 } }
beforeAll(async () => { voice = await Piper.load(file('ort.wasm'), file('voice-en.onnx'), steady) }, 60_000)

async function say(text: string, rate: number) {
  const parts: Float32Array[] = []
  for await (const pcm of voice.say(text, rate)) parts.push(pcm)
  return parts
}

test('what it says can be understood: tinyasr writes it down again', async () => {
  const [pcm] = await say('Explain the necessary conditions for deadlock.', 1)
  const asr = Tinyasr.load(file('tinyasr.wasm'), file('asr-en.tzf'), file('vad.onnx'))
  asr.start([]); asr.push(new Resampler(voice.sampleRate).push(pcm)); asr.push(new Float32Array(16000))
  expect(asr.finish()).toMatch(/explain the necessary conditions for deadlock/i)
}, 60_000)

test('double speed takes about half the time', async () => {
  const seconds = async (rate: number) => (await say('Explain the necessary conditions for deadlock.', rate)).reduce((n, p) => n + p.length, 0) / voice.sampleRate
  const [normal, double] = [await seconds(1), await seconds(2)]
  expect(double / normal).toBeGreaterThan(0.35); expect(double / normal).toBeLessThan(0.65)
}, 60_000)
