import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { speak, stopSpeaking, setAppVoice } from './tts'

type Fake = { text: string; lang: string; voice: SpeechSynthesisVoice | null; onstart?: () => void; onend?: () => void; onerror?: (e: { error: string }) => void }
let spoken: Fake[]
let synth: { speaking: boolean; pending: boolean; cancel: ReturnType<typeof vi.fn>; speak: (u: Fake) => void; getVoices: () => SpeechSynthesisVoice[] }
const voice = (lang: string, isDefault = false) => ({ lang, default: isDefault, name: lang }) as SpeechSynthesisVoice

beforeEach(() => {
  spoken = []
  synth = { speaking: false, pending: false, cancel: vi.fn(), speak: (u) => { spoken.push(u) }, getVoices: () => [voice('en-US', true)] }
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; lang = ''; rate = 1; voice = null; constructor(t: string) { this.text = t } })
  document.body.innerHTML = '<div id="sr-announcer"></div>'
})
afterEach(() => { setAppVoice(null); vi.unstubAllGlobals(); vi.useRealTimers() })

const opts = { rate: 1, screenReaderMode: false }

describe('speak', () => {
  it('does not cancel when nothing is playing (Chrome drops speech right after cancel)', () => {
    void speak('hello', opts)
    expect(synth.cancel).not.toHaveBeenCalled()
    expect(spoken).toHaveLength(1)
  })

  it('cancels speech that is already playing', () => {
    synth.speaking = true
    void speak('hello', opts)
    expect(synth.cancel).toHaveBeenCalled()
  })

  it('uses the default voice when none matches the language, instead of failing', () => {
    void speak('hello', opts)
    expect(spoken[0].voice?.lang).toBe('en-US')
  })

  it('prefers an Indian English voice', () => {
    synth.getVoices = () => [voice('en-US', true), voice('en-IN')]
    void speak('hello', opts)
    expect(spoken[0].voice?.lang).toBe('en-IN')
  })

  it('gives up and announces the text when speech never starts (Chrome can hang without an error)', async () => {
    vi.useFakeTimers()
    synth.cancel = vi.fn(() => spoken[0].onerror?.({ error: 'canceled' }))
    const done = speak('hello', opts)
    vi.advanceTimersByTime(1900)
    expect(synth.cancel).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(await done).toBe(false)
    expect(synth.cancel).toHaveBeenCalledTimes(1)
    expect(document.getElementById('sr-announcer')?.textContent).toBe('hello')
  })

  it('does not interrupt speech that started in time', async () => {
    vi.useFakeTimers()
    const done = speak('hello', opts)
    spoken[0].onstart?.()
    vi.advanceTimersByTime(10_000)
    expect(synth.cancel).not.toHaveBeenCalled()
    spoken[0].onend?.()
    expect(await done).toBe(true)
  })

  it('does not announce text that was stopped before it started', () => {
    vi.useFakeTimers()
    void speak('hello', opts)
    stopSpeaking()
    vi.advanceTimersByTime(10_000)
    expect(synth.cancel).toHaveBeenCalledTimes(1)
    expect(document.getElementById('sr-announcer')?.textContent).toBe('')
  })

  it('announces the text when the browser cannot speak', async () => {
    vi.useFakeTimers()
    const done = speak('hello', opts)
    spoken[0].onerror?.({ error: 'synthesis-failed' })
    await done
    vi.advanceTimersByTime(50)
    expect(document.getElementById('sr-announcer')?.textContent).toContain('hello')
  })
})

describe("the app's own voice", () => {
  const appVoice = (...results: ('spoken' | 'stopped' | 'failed')[]) => ({ say: vi.fn(async () => results.shift() ?? 'spoken'), stop: vi.fn() })

  it('comes first, and the device stays quiet', async () => {
    const v = appVoice(); setAppVoice(v)
    expect(await speak('hello', { ...opts, rate: 1.5 })).toBe(true)
    expect(v.say).toHaveBeenCalledWith('hello', 1.5); expect(spoken).toHaveLength(0)
    stopSpeaking(); expect(v.stop).toHaveBeenCalled()
  })

  it('hands over to the device when it fails, and for good after the second time', async () => {
    const v = appVoice('failed', 'failed'); setAppVoice(v)
    for (const n of [1, 2]) { const done = speak('hello', opts); await vi.waitFor(() => expect(spoken).toHaveLength(n)); spoken[n - 1].onend?.(); expect(await done).toBe(true) }
    void speak('hello', opts)
    expect(spoken).toHaveLength(3); expect(v.say).toHaveBeenCalledTimes(2)
  })

  it('says nothing more when it was stopped', async () => {
    setAppVoice(appVoice('stopped'))
    expect(await speak('hello', opts)).toBe(true); expect(spoken).toHaveLength(0)
  })

  it('leaves the reading to the screen reader in screen-reader mode', async () => {
    const v = appVoice(); setAppVoice(v)
    await speak('hello', { ...opts, screenReaderMode: true })
    expect(v.say).not.toHaveBeenCalled()
  })
})
