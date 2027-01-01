// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { beforeAll, expect, test } from 'vitest'
import { SPELLED, Tinyasr } from './tinyasr'

// The real engine and model from public/speech, and recordings made with the app's own voice.
const file = (name: string) => { const b = gunzipSync(readFileSync(`public/speech/${name}.gz`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }
const recording = (name: string) => { const b = readFileSync(`e2e/fixtures/${name}.wav`); return Float32Array.from(new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) >> 1), (v) => v / 32768) }
let asr: Tinyasr
beforeAll(() => { asr = Tinyasr.load(file('tinyasr.wasm'), file('asr-en.tzf'), file('vad.onnx')) }, 30_000)

test('writes down a recording that arrives in pieces', () => {
  const pcm = recording('paging')
  asr.start(['paging'])
  for (let i = 0; i < pcm.length; i += 16000) asr.push(pcm.subarray(i, i + 16000))
  expect(asr.finish().toLowerCase()).toMatch(/^paging avoids external fragmentation[.,]? full stop/)
})

test('silence is nothing, and the next recording starts clean', () => {
  asr.start([])
  asr.push(new Float32Array(16000))
  expect(asr.finish()).toBe('')
  asr.start([])
  asr.push(recording('low'))
  expect(asr.finish().toLowerCase()).toMatch(/^low equals (0|zero)/)
})

test('returns what is finished while the student is still talking', () => {
  const pcm = recording('paging')
  asr.start([])
  asr.push(pcm); asr.push(new Float32Array(32000))
  expect(asr.push(pcm).toLowerCase()).toContain('paging avoids')
  expect(asr.finish().toLowerCase().match(/paging/g)).toHaveLength(2)
})

test('a damaged model is refused with a reason', () => {
  expect(() => Tinyasr.load(file('tinyasr.wasm'), new ArrayBuffer(64), file('vad.onnx'))).toThrow()
})

test('a long recording is not kept in memory', () => {
  const kept = () => (asr as unknown as { heard: Float32Array[] | null }).heard
  asr.start([])
  asr.push(new Float32Array(29 * 16000))
  expect(kept()).toHaveLength(1) // may need a second try
  asr.push(new Float32Array(2 * 16000))
  expect(kept()).toBeNull()
  expect(asr.finish()).toBe('')
})

test('a word that is spelled "R for rabbit, E for egg" is heard as exactly that', () => {
  const pcm = recording('spell-receive')
  asr.start([])
  for (let i = 0; i < pcm.length; i += 16000) asr.push(pcm.subarray(i, i + 16000))
  const heard = asr.finish()
  expect(heard).toMatch(/^spell .*rabbit.* egg.* cat.* egg.* ink.* van.* egg/i)
  expect(heard).not.toMatch(/e4|eephor/i) // how "E for" comes back without the second try
})

test.each([['Spell off a rabbit.', true], ['Capital letter, spell off a rabbit.', true], ['They can spell.', false]])('"%s" is listened to a second time: %s', (heard, again) => {
  expect(SPELLED.test(heard)).toBe(again)
})
