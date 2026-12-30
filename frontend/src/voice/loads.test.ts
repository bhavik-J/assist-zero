// @vitest-environment node
/// <reference types="node" />
import { statSync } from 'node:fs'
import { expect, test } from 'vitest'
import { FILES, getLoads, loadOnce, TOTAL_BYTES } from './loads'

test('the sizes shown to students are the real ones', () => {
  for (const part of ['asr', 'voice'] as const)
    expect(TOTAL_BYTES[part]).toBe(FILES[part].reduce((n, f) => n + statSync(`public/speech/${f}`).size, 0))
})

test('starts one worker, counts its bytes, and tries again after a failure', async () => {
  const made: { onmessage: ((e: { data: unknown }) => void) | null; terminate: () => void; postMessage: () => void }[] = []
  const load = loadOnce('asr', () => { const w = { onmessage: null, terminate() {}, postMessage() {} }; made.push(w); return w as unknown as Worker })
  const first = load()
  expect(load()).toBe(first)
  made[0].onmessage?.({ data: { type: 'bytes', n: 5 } }); made[0].onmessage?.({ data: { type: 'bytes', n: 6 } })
  expect(getLoads().asr).toEqual({ state: 'loading', bytes: 11 })
  made[0].onmessage?.({ data: { type: 'failed', message: 'no memory' } })
  await expect(first).rejects.toThrow('no memory')
  expect(getLoads().asr.state).toBe('failed')
  const second = load()
  made[1].onmessage?.({ data: { type: 'ready' } })
  await second
  expect(getLoads().asr.state).toBe('ready')
})
