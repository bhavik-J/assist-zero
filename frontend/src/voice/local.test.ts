// The recogniser itself is tested in tinyasr.test.ts; here a stand-in worker answers.
import { expect, it, vi } from 'vitest'
import type { FromAsr, ToAsr } from './asr.worker'
import { LocalProvider } from './local'

function setup(answer: FromAsr | null = { type: 'final', text: 'Paging avoids, fragmentation.' }) {
  const sent: ToAsr[] = []
  const worker = { onmessage: null as ((e: { data: FromAsr }) => void) | null, onerror: null as ((e: { message: string }) => void) | null,
    postMessage(m: ToAsr) { sent.push(m); if (m.type === 'finish' && answer) queueMicrotask(() => worker.onmessage?.({ data: answer })) } }
  const stopMic = vi.fn()
  let frames: (f: Float32Array, rate: number) => void = () => {}
  const capture = vi.fn(async (on: typeof frames) => { frames = on; return stopMic })
  return { sent, worker, stopMic, capture, speak: (n: number) => frames(new Float32Array(n), 16000), provider: new LocalProvider(worker as unknown as Worker, ['Dijkstra'], capture) }
}

it('streams the microphone to the recogniser and returns the words as spoken', async () => {
  const t = setup()
  const partial = vi.fn()
  await t.provider.start({ onPartial: partial, context: { kind: 'plain', sentenceStart: false } })
  t.speak(16000); t.speak(8000)
  t.worker.onmessage?.({ data: { type: 'partial', text: 'Paging' } })
  expect(partial).toHaveBeenCalledWith('Paging')
  expect(await t.provider.stop()).toBe('paging avoids fragmentation')
  expect(t.sent.map((m) => m.type)).toEqual(['start', 'audio', 'audio', 'finish'])
  expect(t.sent[0]).toEqual({ type: 'start', hints: ['Dijkstra'] })
  expect(t.stopMic).toHaveBeenCalled()
})

it('reports a denied microphone and leaves the recogniser ready for the next try', async () => {
  const t = setup()
  t.capture.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
  await expect(t.provider.start({ onPartial: () => {} })).rejects.toMatchObject({ code: 'mic-denied' })
  expect(t.sent.at(-1)).toEqual({ type: 'cancel' })
})

it('gives up when the recogniser fails or never answers', async () => {
  const failed = setup({ type: 'failed', message: 'out of memory' })
  await failed.provider.start({ onPartial: () => {} })
  await expect(failed.provider.stop()).rejects.toMatchObject({ code: 'provider' })

  vi.useFakeTimers()
  const silent = setup(null)
  await silent.provider.start({ onPartial: () => {} })
  const stopped = expect(silent.provider.stop()).rejects.toMatchObject({ code: 'timeout' })
  await vi.advanceTimersByTimeAsync(30_000)
  await stopped
  vi.useRealTimers()
})
