/** Plays the app's own voice. One text at a time: newer speech replaces older. */
import { loadOnce } from './loads'
import type { FromTts, ToTts } from './tts.worker'

export type Said = 'spoken' | 'stopped' | 'failed'
type Sound = Pick<Extract<FromTts, { type: 'sound' }>, 'pcm' | 'rate'>

const START_MS = 2000 // no sound by then: this device is too slow for it
const SHORT = 80 // characters: feedback like "Added." comes again and again, so it is kept
const KEEP = 50

export const loadVoice = loadOnce('voice', () => new Worker(new URL('./tts.worker.ts', import.meta.url), { type: 'module' }))

export class AppVoice {
  private readonly worker: Worker
  private readonly makeAudio: () => AudioContext
  private audio: AudioContext | null = null
  private id = 0
  private end: ((r: Said) => void) | null = null
  private readonly kept = new Map<string, Sound[]>()

  constructor(worker: Worker, makeAudio = () => new AudioContext()) { this.worker = worker; this.makeAudio = makeAudio }

  stop(): void { this.end?.('stopped') }

  say(text: string, rate: number): Promise<Said> {
    this.stop()
    const id = ++this.id
    const audio = (this.audio ??= this.makeAudio())
    const key = `${rate}|${text}`
    return new Promise((resolve) => {
      const sounds: Sound[] = []
      const playing = new Set<AudioBufferSourceNode>()
      let next = 0
      let made = false
      const end = (r: Said) => {
        if (this.end !== end) return
        this.end = null
        clearTimeout(timer)
        playing.forEach((s) => { s.onended = null; s.stop() })
        if (!made) this.send({ type: 'stop' })
        resolve(r)
      }
      const timer = setTimeout(end, START_MS, 'failed')
      this.end = end

      const play = (sound: Sound) => {
        clearTimeout(timer)
        const buffer = audio.createBuffer(1, sound.pcm.length, sound.rate)
        buffer.copyToChannel(sound.pcm as Float32Array<ArrayBuffer>, 0)
        const source = audio.createBufferSource()
        source.buffer = buffer
        source.connect(audio.destination)
        source.onended = () => { playing.delete(source); if (made && !playing.size) end('spoken') }
        playing.add(source)
        next = Math.max(next, audio.currentTime)
        source.start(next)
        next += buffer.duration
        sounds.push(sound)
      }
      const done = () => {
        made = true
        if (text.length <= SHORT) {
          this.kept.set(key, sounds)
          if (this.kept.size > KEEP) this.kept.delete(this.kept.keys().next().value!)
        }
        if (!playing.size) end('spoken')
      }
      this.worker.onerror = () => end('failed')
      this.worker.onmessage = ({ data }: MessageEvent<FromTts>) => {
        if (this.end !== end) return
        if (data.type === 'failed') end('failed')
        else if (data.type === 'sound' && data.id === id) play(data)
        else if (data.type === 'done' && data.id === id) done()
      }
      // A browser that blocks sound never resumes, and the timer gives up.
      void (audio.state === 'suspended' ? audio.resume() : Promise.resolve()).then(() => {
        if (this.end !== end || audio.state === 'suspended') return
        const kept = this.kept.get(key)
        if (kept) { kept.forEach(play); done() } else this.send({ type: 'say', id, text, rate })
      })
    })
  }

  private send(m: ToTts) { this.worker.postMessage(m) }
}
