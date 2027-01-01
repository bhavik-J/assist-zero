/** The app's own voice: a Piper model in ONNX Runtime Web, fed with eSpeak NG's sounds. Runs in a worker, needs no page. */
import * as ort from 'onnxruntime-web/wasm'
import { phonemize } from 'phonemizer'

export interface VoiceConfig {
  audio: { sample_rate: number }
  espeak: { voice: string }
  inference: { noise_scale: number; length_scale: number; noise_w: number }
  phoneme_id_map: Record<string, number[]>
}

const LONG = 15 // words

/** A piece is only heard once all of it is made, so text is spoken sentence by sentence. Long sentences also break at
 *  commas, or anywhere if the student dictated none. */
export function chunks(text: string): string[] {
  return text.split(/(?<=[.?!])\s+|\s*\n\s*/).flatMap((sentence) => {
    const words = sentence.split(/\s+/).filter(Boolean)
    const out: string[][] = [[]]
    for (const word of words) {
      const piece = out.at(-1)!
      piece.push(word)
      if (words.length > LONG && (piece.length === LONG || (piece.length > 5 && /[,;:]$/.test(word)))) out.push([])
    }
    return out.map((piece) => piece.join(' ')).filter(Boolean)
  })
}

/** eSpeak NG drops punctuation, but Piper pauses at it: speak around it and put it back. */
export async function sounds(chunk: string, config: VoiceConfig): Promise<string> {
  const parts = chunk.split(/([;:,.!?]+)(?=\s|$)/)
  let out = ''
  for (let i = 0; i < parts.length; i += 2) {
    const words = parts[i].trim()
    if (words) out += (out ? ' ' : '') + (await phonemize(words, config.espeak.voice)).join(' ')
    out += parts[i + 1]?.[0] ?? ''
  }
  return out
}

export function toIds(sound: string, { phoneme_id_map: map }: VoiceConfig): bigint[] {
  const known = [...sound.normalize('NFD')].filter((c) => map[c])
  return [...map['^'], ...map._, ...known.flatMap((c) => [...map[c], ...map._]), ...map.$].map(BigInt)
}

export class Piper {
  readonly sampleRate: number
  private readonly session: ort.InferenceSession
  private readonly config: VoiceConfig

  private constructor(session: ort.InferenceSession, config: VoiceConfig) {
    this.session = session; this.config = config; this.sampleRate = config.audio.sample_rate
  }

  static async load(wasm: ArrayBuffer, model: ArrayBuffer, config: VoiceConfig): Promise<Piper> {
    ort.env.wasm.wasmBinary = wasm
    ort.env.wasm.numThreads = 1 // more would need a cross-origin isolated page
    return new Piper(await ort.InferenceSession.create(model, { executionProviders: ['wasm'] }), config)
  }

  async *say(text: string, rate: number): AsyncGenerator<Float32Array> {
    const { noise_scale, length_scale, noise_w } = this.config.inference
    for (const chunk of chunks(text)) {
      const sound = await sounds(chunk, this.config)
      if (!sound) continue
      const ids = toIds(sound, this.config)
      const { output } = await this.session.run({
        input: new ort.Tensor('int64', BigInt64Array.from(ids), [1, ids.length]),
        input_lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(ids.length)), [1]),
        scales: new ort.Tensor('float32', Float32Array.of(noise_scale, length_scale / rate, noise_w), [3]),
      })
      yield (output.data as Float32Array).slice()
    }
  }
}
