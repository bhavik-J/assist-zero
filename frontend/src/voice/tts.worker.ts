/** Runs the app's voice beside the page, so making speech never freezes the exam. */
import { speechFile } from './files'
import { Piper, type VoiceConfig } from './piper'

export type ToTts = { type: 'load' } | { type: 'say'; id: number; text: string; rate: number } | { type: 'stop' }
export type FromTts = { type: 'bytes'; n: number } | { type: 'ready' } | { type: 'failed'; message: string }
  | { type: 'sound'; id: number; pcm: Float32Array; rate: number } | { type: 'done'; id: number }

let voice: Piper
let current = 0
const post = (m: FromTts, move: Transferable[] = []) => postMessage(m, { transfer: move })

async function load() {
  const [wasm, model, config] = await Promise.all(['ort.wasm.gz', 'voice-en.onnx.gz', 'voice-en.json'].map((f) => speechFile(f, (n) => post({ type: 'bytes', n }))))
  voice = await Piper.load(wasm, model, JSON.parse(new TextDecoder().decode(config)) as VoiceConfig)
  for await (const _ of voice.say('Ready.', 1)); // the first run is slow: get it over with
}

async function say(id: number, text: string, rate: number) {
  current = id
  for await (const pcm of voice.say(text, rate)) {
    if (current !== id) return
    post({ type: 'sound', id, pcm, rate: voice.sampleRate }, [pcm.buffer])
  }
  post({ type: 'done', id })
}

onmessage = async ({ data: m }: MessageEvent<ToTts>) => {
  try {
    if (m.type === 'load') { await load(); post({ type: 'ready' }) }
    else if (m.type === 'say') await say(m.id, m.text, m.rate)
    else current = 0
  } catch (e) { post({ type: 'failed', message: (e as Error).message }) }
}
