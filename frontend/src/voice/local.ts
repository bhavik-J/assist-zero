/** Speech recognition on this device: the microphone goes to a tinyasr worker in this page, never over the network. */
import type { FromAsr, ToAsr } from './asr.worker'
import { loadOnce } from './loads'
import { captureMicrophone, Packetizer, Resampler } from './pcm'
import { tidy, type SpeechContext } from './tidy'
import { micError, SpeechError, type SpeechProvider, type StartOptions } from './types'

const FINAL_TIMEOUT_MS = 20_000

export const loadAsr = loadOnce('asr', () => new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' }))

export class LocalProvider implements SpeechProvider {
  readonly kind = 'local' as const
  private readonly worker: Worker
  private readonly terms: string[]
  private readonly capture: typeof captureMicrophone
  private context: SpeechContext = { kind: 'prose', sentenceStart: true }
  private stopMic: (() => void) | null = null
  private packetizer = new Packetizer()
  private failed: SpeechError | null = null
  private settle: ((text: string | SpeechError) => void) | null = null

  constructor(worker: Worker, terms: string[], capture: typeof captureMicrophone = captureMicrophone) {
    this.worker = worker; this.terms = terms; this.capture = capture
  }

  async start({ onPartial, context }: StartOptions): Promise<void> {
    if (context) this.context = context
    const fail = (message: string) => {
      this.failed = new SpeechError('provider', `Speech recognition on this device stopped (${message}).`)
      this.settle?.(this.failed)
    }
    this.worker.onerror = (e) => fail(e.message)
    this.worker.onmessage = ({ data }: MessageEvent<FromAsr>) => {
      if (data.type === 'partial') onPartial(data.text)
      else if (data.type === 'final') this.settle?.(data.text)
      else if (data.type === 'failed') fail(data.message)
    }
    this.send({ type: 'start', hints: this.terms })
    let resampler: Resampler | null = null
    try {
      this.stopMic = await this.capture((frames, rate) => {
        resampler ??= new Resampler(rate)
        for (const pcm of this.packetizer.push(resampler.push(frames))) this.send({ type: 'audio', pcm })
      })
    } catch (e) {
      this.abort()
      throw micError(e)
    }
  }

  async stop(): Promise<string> {
    this.stopMic?.(); this.stopMic = null
    const last = this.packetizer.flush()
    if (last) this.send({ type: 'audio', pcm: last })
    const result = this.failed ?? await new Promise<string | SpeechError>((resolve) => {
      const timer = setTimeout(() => resolve(new SpeechError('timeout', 'Speech recognition on this device took too long.')), FINAL_TIMEOUT_MS)
      this.settle = (r) => { clearTimeout(timer); resolve(r) }
      this.send({ type: 'finish' })
    })
    if (result instanceof SpeechError) throw result
    return tidy(result, this.context, this.terms)
  }

  abort(): void {
    this.stopMic?.(); this.stopMic = null
    this.send({ type: 'cancel' })
  }

  private send(m: ToAsr) { this.worker.postMessage(m) }
}
