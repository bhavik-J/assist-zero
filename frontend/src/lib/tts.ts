import { AppVoice, loadVoice } from '../voice/appVoice'
import { announce } from './a11y'

export interface SpeakOptions { rate: number; screenReaderMode: boolean }

let appVoice: Pick<AppVoice, 'say' | 'stop'> | null = null
let failures = 0
export function setAppVoice(voice: typeof appVoice) { appVoice = voice; failures = 0 }

/** Gets the app's own voice ready. Until then, and wherever it cannot run, the device's voice speaks. */
export const loadAppVoice = (): Promise<void> => loadVoice().then((worker) => { if (!appVoice && failures < 2) setAppVoice(new AppVoice(worker)) }, () => {})

/** Speak feedback aloud, or hand it to the user's screen reader (via the live region) in screen-reader mode
 *  so the two voices never talk over each other. Resolves when speech ends: false if nothing here could speak
 *  and the text was announced instead. */
export function speak(text: string, o: SpeakOptions): Promise<boolean> {
  if (!text) return Promise.resolve(true)
  if (o.screenReaderMode) { announce(text); return Promise.resolve(true) }
  if (!appVoice) return speakOnDevice(text, o.rate)
  return appVoice.say(text, o.rate).then((said) => {
    if (said !== 'failed') { failures = 0; return true }
    if (++failures === 2) appVoice = null // too slow or broken here: do not make the student wait again
    return speakOnDevice(text, o.rate)
  })
}

function speakOnDevice(text: string, rate: number): Promise<boolean> {
  if (!('speechSynthesis' in window)) { announce(text); return Promise.resolve(false) }
  window.clearTimeout(watchdog)
  // Chrome can silently drop an utterance queued right after cancel(), so only cancel real speech.
  if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  const voices = speechSynthesis.getVoices()
  // Many systems have no en-IN voice; asking for one then fails. Fall back to the browser's default voice.
  u.voice = voices.find((v) => v.lang === 'en-IN') ?? voices.find((v) => v.lang.startsWith('en')) ?? voices.find((v) => v.default) ?? null
  u.lang = u.voice?.lang ?? 'en-IN'
  u.rate = rate
  playing.add(u) // Chrome garbage-collects unreferenced utterances and never fires onend
  return new Promise((resolve) => {
    const finish = (spoken: boolean) => {
      playing.delete(u)
      window.clearTimeout(timer)
      if (!spoken) announce(text)
      resolve(spoken)
    }
    // A stuck Chrome accepts speech but never starts it or reports an error.
    const timer = watchdog = window.setTimeout(() => {
      u.onerror = null // the cancel below is ours, and the text is already announced
      finish(false)
      speechSynthesis.cancel()
    }, START_TIMEOUT_MS)
    u.onstart = () => window.clearTimeout(timer)
    u.onend = () => finish(true)
    // 'interrupted'/'canceled' are our own cancel(); anything else means no audio.
    u.onerror = (e) => finish(e.error === 'interrupted' || e.error === 'canceled')
    speechSynthesis.speak(u)
  })
}

const START_TIMEOUT_MS = 2000
let watchdog: number | undefined
const playing = new Set<SpeechSynthesisUtterance>()

export function stopSpeaking() {
  appVoice?.stop()
  window.clearTimeout(watchdog)
  if ('speechSynthesis' in window) speechSynthesis.cancel()
}
