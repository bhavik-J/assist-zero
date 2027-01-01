/** How far the speech files are. The setup page shows this; the sizes are checked in loads.test.ts. */
export type Part = 'asr' | 'voice'
export interface Load { state: 'idle' | 'loading' | 'ready' | 'failed'; bytes: number }

export const FILES: Record<Part, string[]> = {
  asr: ['tinyasr-relaxed.wasm.gz', 'asr-en.tzf.gz', 'vad.onnx.gz'],
  voice: ['ort.wasm.gz', 'voice-en.onnx.gz', 'voice-en.json'],
}
export const TOTAL_BYTES: Record<Part, number> = { asr: 35_634_774, voice: 16_987_054 }

let loads: Record<Part, Load> = { asr: { state: 'idle', bytes: 0 }, voice: { state: 'idle', bytes: 0 } }
const listeners = new Set<() => void>()

export const getLoads = () => loads
export const subscribeLoads = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export function setLoad(part: Part, change: Partial<Load>) {
  loads = { ...loads, [part]: { ...loads[part], ...change } }
  listeners.forEach((fn) => fn())
}

type FromWorker = { type: 'bytes'; n: number } | { type: 'ready' } | { type: 'failed'; message: string }

/** Starts a speech worker, once per page. Resolves when it is ready; after a failure the next call tries again. */
export function loadOnce(part: Part, make: () => Worker): () => Promise<Worker> {
  let loading: Promise<Worker> | null = null
  return () => (loading ??= new Promise<Worker>((resolve, reject) => {
    setLoad(part, { state: 'loading', bytes: 0 })
    const worker = make()
    const fail = (message: string) => { worker.terminate(); loading = null; setLoad(part, { state: 'failed' }); reject(new Error(message)) }
    worker.onerror = (e) => fail(e.message || 'the browser stopped it')
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === 'bytes') setLoad(part, { bytes: loads[part].bytes + data.n })
      else if (data.type === 'failed') fail(data.message)
      else if (data.type === 'ready') { setLoad(part, { state: 'ready' }); resolve(worker) }
    }
    worker.postMessage({ type: 'load' })
  }))
}
