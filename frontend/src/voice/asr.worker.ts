/** Runs tinyasr beside the page, so recognising speech never freezes the exam. */
import { speechFile } from './files'
import { Tinyasr } from './tinyasr'

export type ToAsr = { type: 'load' } | { type: 'start'; hints: string[] } | { type: 'audio'; pcm: Float32Array } | { type: 'finish' } | { type: 'cancel' }
export type FromAsr = { type: 'bytes'; n: number } | { type: 'ready' } | { type: 'failed'; message: string } | { type: 'partial'; text: string } | { type: 'final'; text: string }

let asr: Tinyasr
const post = (m: FromAsr) => postMessage(m)

async function load() {
  const bytes = (n: number) => post({ type: 'bytes', n })
  const [relaxed, model, vad] = await Promise.all(['tinyasr-relaxed.wasm.gz', 'asr-en.tzf.gz', 'vad.onnx.gz'].map((f) => speechFile(f, bytes)))
  // The faster build needs relaxed SIMD, which not every browser has.
  asr = Tinyasr.load(WebAssembly.validate(relaxed) ? relaxed : await speechFile('tinyasr.wasm.gz'), model, vad)
}

onmessage = async ({ data: m }: MessageEvent<ToAsr>) => {
  try {
    if (m.type === 'load') { await load(); post({ type: 'ready' }) }
    else if (m.type === 'start') asr.start(m.hints)
    else if (m.type === 'audio') post({ type: 'partial', text: asr.push(m.pcm) })
    else if (m.type === 'finish') post({ type: 'final', text: asr.finish() })
    else asr.cancel()
  } catch (e) { post({ type: 'failed', message: (e as Error).message }) }
}
