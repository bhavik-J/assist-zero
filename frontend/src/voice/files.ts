/** The speech files on our own site (public/speech). Each is fetched once, checked, then kept by the browser. */
const STORE = 'assist-zero-speech-1' // raise the number when a file in public/speech changes

/** Unpacked sizes, so that a download that broke off is never taken for a whole file. */
export const SIZES: Record<string, number> = {
  'asr-en.tzf.gz': 38257705,
  'ort.wasm.gz': 14848852,
  'tinyasr-relaxed.wasm.gz': 881201,
  'tinyasr.wasm.gz': 885977,
  'vad.onnx.gz': 2204103,
  'voice-en.json': 1727,
  'voice-en.onnx.gz': 19349803,
}

export async function speechFile(name: string, onBytes: (n: number) => void = () => {}): Promise<ArrayBuffer> {
  const url = `/speech/${name}`
  const store = 'caches' in globalThis ? await caches.open(STORE).catch(() => null) : null
  const kept = await (await store?.match(url))?.arrayBuffer()
  const whole = kept && await unpack(kept).catch(() => null)
  if (whole?.byteLength === SIZES[name]) { onBytes(kept!.byteLength); return whole }

  const r = await fetch(url)
  // A static host answers a missing file with the app's own page.
  if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw new Error(`${name} is not on the server (HTTP ${r.status}).`)
  const packed = await read(r, onBytes)
  const file = await unpack(packed)
  if (file.byteLength !== SIZES[name]) throw new Error(`${name} arrived incomplete.`)
  await store?.put(url, new Response(packed)).catch(() => {}) // storage full: works now, fetched again next time
  return file
}

async function read(r: Response, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const parts: Uint8Array<ArrayBuffer>[] = []
  const reader = r.body!.getReader()
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    parts.push(next.value)
    onBytes(next.value.byteLength)
  }
  return new Blob(parts).arrayBuffer()
}

async function unpack(b: ArrayBuffer): Promise<ArrayBuffer> {
  const [first, second] = new Uint8Array(b, 0, Math.min(2, b.byteLength))
  if (first !== 0x1f || second !== 0x8b) return b // the server already unpacked it
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
