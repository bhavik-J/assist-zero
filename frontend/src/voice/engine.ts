/** Voice engine: picks a provider and exposes a truthful connection state. In this order: tinyasr on this device, Wispr
 *  Flow if the server has its key, the browser's own recogniser.
 *  CONNECTING  getting the first of them ready
 *  LIVE        this device or Wispr Flow is ready
 *  FALLBACK    browser Web Speech in use (the others are not ready, or failed: reason in `detail`)
 *  OFFLINE     no network, or no speech recognition usable here - typing still works
 *  ERROR       a blocking problem the student must fix (e.g. microphone permission denied); Retry re-runs init */
import { api } from '../lib/api'
import { LocalProvider, loadAsr } from './local'
import type { SpeechContext } from './tidy'
import { SpeechError, type EngineStatus, type SpeechConfig, type SpeechProvider, type WisprToken } from './types'
import { webSpeechCtor, WebSpeechProvider } from './webspeech'
import { WisprProvider } from './wispr'

type MakeLocal = (terms: string[]) => SpeechProvider

export interface EngineDeps {
  fetchConfig: () => Promise<SpeechConfig>
  loadLocal: () => Promise<MakeLocal>
  mintToken: () => Promise<WisprToken>
  makeWispr: (getToken: () => Promise<WisprToken>) => SpeechProvider
  makeWebSpeech: (lang: string) => SpeechProvider
  hasWebSpeech: () => boolean
  isOnline: () => boolean
}

export function defaultDeps(sid: string): EngineDeps {
  return {
    // A server that is not updated yet sends no terms.
    fetchConfig: async () => ({ terms: [], ...await api<Omit<SpeechConfig, 'terms'>>(`/sessions/${sid}/speech/config`) }),
    loadLocal: async () => { const worker = await loadAsr(); return (terms) => new LocalProvider(worker, terms) },
    mintToken: () => api<WisprToken>(`/sessions/${sid}/speech/token`, { method: 'POST' }),
    makeWispr: (getToken) => new WisprProvider(getToken),
    makeWebSpeech: (lang) => new WebSpeechProvider(lang),
    hasWebSpeech: () => webSpeechCtor() !== null,
    isOnline: () => navigator.onLine,
  }
}

const LOCAL_GRACE_MS = 5000 // on later visits the files are unpacked by then

export class VoiceEngine {
  status: EngineStatus = { state: 'CONNECTING', provider: null, detail: 'Starting the voice engine…' }
  config: SpeechConfig | null = null
  private listeners = new Set<(s: EngineStatus) => void>()
  private token: { value: WisprToken; until: number } | null = null
  private active: SpeechProvider | null = null
  private local: MakeLocal | null = null
  private attempt = 0

  private readonly deps: EngineDeps
  constructor(deps: EngineDeps) { this.deps = deps }

  subscribe(fn: (s: EngineStatus) => void): () => void {
    this.listeners.add(fn); fn(this.status)
    return () => { this.listeners.delete(fn) }
  }

  private set(state: EngineStatus['state'], provider: EngineStatus['provider'], detail: string) {
    this.status = { state, provider, detail }
    this.listeners.forEach((fn) => fn(this.status))
  }

  private async getToken(): Promise<WisprToken> {
    if (this.token && Date.now() < this.token.until) return this.token.value
    const value = await this.deps.mintToken()
    this.token = { value, until: Date.now() + Math.max(30, value.expires_in - 60) * 1000 }
    return value
  }

  private fallback(reason: string) {
    if (!this.deps.isOnline()) this.set('OFFLINE', null, 'No network connection. Keyboard typing still works; voice resumes when the connection returns.')
    else if (this.deps.hasWebSpeech()) this.set('FALLBACK', 'webspeech', `Browser speech recognition in use. ${reason}`)
    else this.set('OFFLINE', null, `No speech service available in this browser. ${reason} Keyboard typing still works.`)
  }

  async init(): Promise<void> {
    const attempt = ++this.attempt
    this.local = null
    this.set('CONNECTING', null, 'Getting speech recognition ready…')
    try {
      this.config = await this.deps.fetchConfig()
    } catch (e) {
      this.set('ERROR', null, (e as Error).message); return
    }
    if (attempt !== this.attempt) return
    if (!this.deps.isOnline()) { this.fallback(''); return }
    const takeOver = (make: MakeLocal) => { if (attempt === this.attempt) { this.local = make; this.goLocal() } }
    let reason = 'Speech recognition on this device is still loading.'
    const loading = this.deps.loadLocal()
    const make = await Promise.race([
      loading.catch((e: Error) => { reason = `Speech recognition could not start on this device (${e.message}).`; return null }),
      new Promise<null>((resolve) => { setTimeout(resolve, LOCAL_GRACE_MS, null) }),
    ])
    if (make) { takeOver(make); return }
    // Too slow or not possible here: the next engine works until this device is ready.
    if (attempt === this.attempt) await this.connect(reason)
    loading.then(takeOver, () => {})
  }

  /** This device takes over, but never in the middle of a recording. */
  private goLocal() {
    if (this.local && !this.active && this.status.state !== 'ERROR')
      this.set('LIVE', 'local', 'Speech recognition runs on this device. Your voice does not leave it.')
  }

  /** Wispr Flow if the server has its key, else the browser. */
  private async connect(reason: string): Promise<void> {
    if (this.config?.wispr !== 'CONFIGURED') { this.fallback(reason); return }
    this.set('CONNECTING', 'wispr', 'Connecting to Wispr Flow…')
    try {
      this.token = null
      await this.getToken()
      this.set('LIVE', 'wispr', 'Wispr Flow real-time transcription ready.')
    } catch (e) {
      this.fallback(`Wispr Flow unavailable: ${(e as Error).message}`)
    }
  }

  /** `failed` stopped working: moves on to the engine after it. */
  private async next(failed: SpeechProvider, message: string): Promise<void> {
    if (failed.kind === 'local') { this.local = null; await this.connect(message) }
    else this.fallback(failed.kind === 'wispr' ? `Wispr Flow failed (${message}).` : message)
  }

  setOnline(online: boolean) {
    if (!online) this.set('OFFLINE', null, 'No network connection. Keyboard typing still works; voice resumes when the connection returns.')
    else if (this.status.state === 'OFFLINE') void this.init()
  }

  get busy() { return this.active !== null }

  /** Begin one utterance. Throws SpeechError if no provider can start; answers are never affected. */
  async begin(onPartial: (t: string) => void, context?: SpeechContext): Promise<void> {
    if (this.active) return
    const { state, provider } = this.status
    if (state === 'OFFLINE' || state === 'ERROR' || state === 'CONNECTING' || !this.config)
      throw new SpeechError('unsupported', this.status.detail)
    const p = provider === 'local' && this.local ? this.local(this.config.terms)
      : provider === 'wispr' ? this.deps.makeWispr(() => this.getToken()) : this.deps.makeWebSpeech(this.config.web_speech_lang)
    this.active = p
    try {
      await p.start({ onPartial, context })
    } catch (e) {
      this.active = null
      const err = e instanceof SpeechError ? e : new SpeechError('provider', String(e))
      if (err.code === 'mic-denied' || err.code === 'no-mic') { this.set('ERROR', null, err.message); throw err }
      await this.next(p, err.message)
      // The next engine starts for this same utterance.
      if (p.kind !== 'webspeech' && (this.status.provider === 'wispr' || this.status.state === 'FALLBACK')) return this.begin(onPartial, context)
      throw err
    }
  }

  /** End the utterance and return the final transcript ('' if nothing was heard). */
  async end(): Promise<string> {
    const p = this.active
    if (!p) return ''
    try {
      return await p.stop()
    } catch (e) {
      const err = e instanceof SpeechError ? e : new SpeechError('provider', String(e))
      if (p.kind !== 'webspeech') void this.next(p, err.message)
      throw new SpeechError(err.code, `${err.message} Nothing was added; please say it again. Your answers are safe.`)
    } finally {
      this.active = null
      if (this.status.provider !== 'local') this.goLocal()
    }
  }

  abort() { this.active?.abort(); this.active = null }
}
