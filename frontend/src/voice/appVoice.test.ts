// The voice itself is tested in piper.test.ts; here a stand-in worker and audio device are used.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppVoice } from './appVoice'
import type { FromTts, ToTts } from './tts.worker'

function setup(state: AudioContextState = 'running') {
  const sent: ToTts[] = []
  const started: { at: number; length: number; onended: (() => void) | null; stop: () => void }[] = []
  const worker = { onmessage: null as ((e: { data: FromTts }) => void) | null, onerror: null, postMessage(m: ToTts) { sent.push(m) } }
  const audio = {
    state, currentTime: 0, destination: {}, resume: vi.fn(async () => {}),
    createBuffer: (_c: number, length: number, rate: number) => ({ length, duration: length / rate, copyToChannel() {} }),
    createBufferSource: () => { const s = { buffer: null as { length: number } | null, onended: null as (() => void) | null, connect() {}, stop: vi.fn(() => s.onended?.()),
      start(at: number) { started.push(Object.assign(s, { at, length: s.buffer!.length })) } }; return s },
  }
  const voice = new AppVoice(worker as unknown as Worker, () => audio as unknown as AudioContext)
  const reply = (m: Record<string, unknown>) => worker.onmessage?.({ data: { id: (sent.at(-1) as { id: number }).id, rate: 22050, ...m } as FromTts })
  return { voice, sent, started, audio, reply }
}
const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('plays the pieces one after the other and ends with the last one', async () => {
  const t = setup()
  const said = t.voice.say('One. Two.', 1)
  await flush()
  expect(t.sent).toEqual([{ type: 'say', id: 1, text: 'One. Two.', rate: 1 }])
  t.reply({ type: 'sound', pcm: new Float32Array(22050) }); t.reply({ type: 'sound', pcm: new Float32Array(11025) }); t.reply({ type: 'done' })
  expect(t.started.map((s) => s.at)).toEqual([0, 1])
  let done = ''
  void said.then((r) => { done = r })
  t.started[0].onended?.(); await flush(); expect(done).toBe('')
  t.started[1].onended?.(); await flush(); expect(done).toBe('spoken')
})

it('repeats short feedback without making it again', async () => {
  const t = setup()
  const first = t.voice.say('Added.', 1); await flush()
  t.reply({ type: 'sound', pcm: new Float32Array(100) }); t.reply({ type: 'done' }); t.started[0].onended?.()
  await first
  const again = t.voice.say('Added.', 1); await flush()
  expect(t.sent).toHaveLength(1); expect(t.started).toHaveLength(2)
  t.started[1].onended?.(); expect(await again).toBe('spoken')
  void t.voice.say('Added.', 2); await flush()
  expect(t.sent).toHaveLength(2) // another speed is another recording
})

it('stops at once, also when newer speech replaces it', async () => {
  const t = setup()
  const first = t.voice.say('A long question.', 1); await flush()
  t.reply({ type: 'sound', pcm: new Float32Array(22050) })
  const second = t.voice.say('Added.', 1)
  expect(await first).toBe('stopped'); expect(t.started[0].stop).toHaveBeenCalled()
  await flush(); t.voice.stop()
  expect(await second).toBe('stopped')
  t.reply({ type: 'sound', pcm: new Float32Array(10) }) // arrives too late
  expect(t.started).toHaveLength(1)
})

it('fails when no sound comes in time, when the voice breaks, or when the browser blocks sound', async () => {
  const slow = setup(); const a = slow.voice.say('Hello.', 1)
  await vi.advanceTimersByTimeAsync(2100); expect(await a).toBe('failed'); expect(slow.sent.at(-1)).toEqual({ type: 'stop' })
  const broken = setup(); const b = broken.voice.say('Hello.', 1); await flush()
  broken.reply({ type: 'failed', message: 'x' }); expect(await b).toBe('failed')
  const blocked = setup('suspended'); const c = blocked.voice.say('Hello.', 1)
  await vi.advanceTimersByTimeAsync(2100); expect(await c).toBe('failed'); expect(blocked.audio.resume).toHaveBeenCalled(); expect(blocked.started).toHaveLength(0)
})
