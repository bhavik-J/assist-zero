/** tinyasr (https://github.com/dkaraush/tinyasr): speech recognition in WebAssembly, on one thread. Runs in a worker and
 *  needs no page. Uses its recording mode, fed while the student talks: its live mode costs ten times the work. */
interface Exports {
  memory: WebAssembly.Memory
  tinyasr_alloc(n: number): number
  tinyasr_dealloc(p: number, n: number): void
  tinyasr_load(model: number, modelLen: number, vad: number, vadLen: number, err: number, errLen: number): number
  tinyasr_file_new(models: number, lang: number, beam: number, err: number, errLen: number): number
  tinyasr_file_set_context(file: number, title: number, description: number, caption: number, weight: number): void
  tinyasr_file_push(file: number, pcm: number, n: number): void
  tinyasr_file_finish(file: number): void
  tinyasr_file_next(file: number): number
  tinyasr_file_free(file: number): void
}

const RATE = 16000
const BEAM = 4
const HINT_WEIGHT = 3 // the default (1.5) still misses many technical words
const KEPT = 30 * RATE // 2 MB: a longer recording gets no second try
const SILENT = 0.02 // louder than a quiet room

/** What a student says for the letters of a word. Listening for exactly this gets more words right than listening for anything. */
const SPELLING = `apple ball cat dog egg fish goat hat ink jug kite lion mango nest orange pen queen rabbit sun tiger umbrella van watch
  xray yellow zebra`.split(/\s+/).map((word) => `${word[0].toUpperCase()} for ${word}`)
const SPELLING_WEIGHT = 2 // a stronger hint adds letters that nobody said
export const SPELLED = /^(?:capital letter\W+)?spell\b/i

export class Tinyasr {
  private readonly x: Exports
  private readonly models: number
  private file = 0
  private hints: string[] = []
  private words: string[] = []
  private heard: Float32Array[] | null = null // while a second try is possible

  private constructor(x: Exports, models: number) { this.x = x; this.models = models }

  static load(wasm: ArrayBuffer, model: ArrayBuffer, vad: ArrayBuffer): Tinyasr {
    const x = new WebAssembly.Instance(new WebAssembly.Module(wasm), { env: { now: () => performance.now() / 1000 } }).exports as unknown as Exports
    const models = withBytes(x, new Uint8Array(model), (m) => withBytes(x, new Uint8Array(vad), (v) =>
      checked(x, (err, n) => x.tinyasr_load(m, model.byteLength, v, vad.byteLength, err, n))))
    return new Tinyasr(x, models)
  }

  /** `hints`: names to listen for, most useful first (tinyasr uses up to 32 rare words of them). */
  start(hints: string[]): void {
    this.cancel()
    this.hints = hints
    this.heard = []
    this.open()
  }

  /** 16 kHz mono. Returns the words finished so far. */
  push(pcm: Float32Array): string {
    if (!this.file) return ''
    this.heard?.push(pcm.slice())
    if (this.heard && length(this.heard) > KEPT) this.heard = null
    this.feed(pcm)
    return this.words.join(' ')
  }

  finish(): string {
    if (!this.file) return ''
    let text = this.close()
    const all = join(this.heard ?? [])
    const peak = all.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    // A very short phrase sometimes comes back empty. Louder and with silence around it, it is usually heard.
    if (!text && peak > SILENT) text = this.again(join([new Float32Array(RATE / 2), all.map((v) => (v * 0.9) / peak), new Float32Array(RATE)]))
    if (SPELLED.test(text)) {
      const letters = this.again(all, SPELLING, SPELLING_WEIGHT)
      if (SPELLED.test(letters)) text = letters
    }
    this.heard = null
    return text
  }

  cancel(): void {
    if (this.file) this.x.tinyasr_file_free(this.file)
    this.file = 0
    this.heard = null
  }

  private again(pcm: Float32Array, hints?: string[], weight?: number): string {
    this.open(hints, weight)
    this.feed(pcm)
    return this.close()
  }

  private open(hints = this.hints, weight = HINT_WEIGHT): void {
    const { x } = this
    this.words = []
    this.file = withText(x, 'en', (lang) => checked(x, (err, n) => x.tinyasr_file_new(this.models, lang, BEAM, err, n)))
    if (hints.length) withText(x, hints.join(', '), (p) => x.tinyasr_file_set_context(this.file, p, 0, 0, weight))
  }

  private feed(pcm: Float32Array): void {
    withBytes(this.x, new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength), (p) => this.x.tinyasr_file_push(this.file, p, pcm.length))
    this.drain()
  }

  private close(): string {
    this.x.tinyasr_file_finish(this.file)
    this.drain()
    this.x.tinyasr_file_free(this.file)
    this.file = 0
    return this.words.join(' ').trim()
  }

  private drain(): void {
    for (let p = this.x.tinyasr_file_next(this.file); p; p = this.x.tinyasr_file_next(this.file))
      this.words.push(...(JSON.parse(textAt(this.x, p)) as { text: string }[]).map((w) => w.text))
  }
}

const length = (parts: Float32Array[]) => parts.reduce((n, p) => n + p.length, 0)

function join(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(length(parts))
  parts.reduce((at, p) => { out.set(p, at); return at + p.length }, 0)
  return out
}

// tinyasr's memory can move whenever it grows, so every access takes a fresh view.
function withBytes<T>(x: Exports, bytes: Uint8Array, run: (p: number) => T): T {
  const p = x.tinyasr_alloc(bytes.length)
  new Uint8Array(x.memory.buffer).set(bytes, p)
  try { return run(p) } finally { x.tinyasr_dealloc(p, bytes.length) }
}

const withText = <T>(x: Exports, text: string, run: (p: number) => T): T => withBytes(x, new TextEncoder().encode(`${text}\0`), run)

function textAt(x: Exports, p: number): string {
  const memory = new Uint8Array(x.memory.buffer)
  return new TextDecoder().decode(memory.subarray(p, memory.indexOf(0, p)))
}

/** Runs a call that returns 0 on failure and leaves the reason in a buffer. */
const checked = (x: Exports, call: (err: number, n: number) => number): number => withBytes(x, new Uint8Array(512), (err) => {
  const result = call(err, 512)
  if (!result) throw new Error(`tinyasr: ${textAt(x, err) || 'could not start'}`)
  return result
})
