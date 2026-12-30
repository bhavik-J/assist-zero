/** The speech files (public/speech). Each is fetched once, checked, then kept by the browser. */
const OWN = '/speech/'
/** They are 53 MB per student, and the free plans of our hosts switch a site off after a few GB a month. GitHub serves
 *  the same files from our public repository, so a hosted site asks there first. */
const GITHUB = 'https://raw.githubusercontent.com/bhavik-J/assist-zero/2250f89c65c3ca7c4df942e510239456ad9e14ae/frontend/public/speech/'
const LOCAL = ['localhost', '127.0.0.1', '[::1]']

/** Fingerprints of the unpacked files, so nothing damaged, outdated or swapped is ever used or kept. */
export const SHA256: Record<string, string> = {
  'asr-en.tzf.gz': '78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69',
  'ort.wasm.gz': '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
  'tinyasr-relaxed.wasm.gz': '02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d',
  'tinyasr.wasm.gz': 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7',
  'vad.onnx.gz': 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31',
  'voice-en.json': '821f5034e64cf53c09addae84e3a1fc6ae3c0ace7a3e8b72df01ba1f9c2d27d0',
  'voice-en.onnx.gz': '2e390818b07a426469f204a2e9c865d9c3f612af58f32839f646bc1010078574',
}

export async function speechFile(name: string, onBytes: (n: number) => void = () => {}): Promise<ArrayBuffer> {
  const key = OWN + name
  const store = 'caches' in globalThis ? await caches.open('assist-zero-speech').catch(() => null) : null
  const kept = await (await store?.match(key))?.arrayBuffer()
  const keptFile = kept && await checked(name, kept).catch(() => null)
  if (keptFile) { onBytes(kept.byteLength); return keptFile }

  let problem: unknown
  for (const source of LOCAL.includes(location.hostname) ? [OWN] : [GITHUB, OWN]) {
    let got = 0
    try {
      const packed = await download(source + name, (n) => { got += n; onBytes(n) })
      const file = await checked(name, packed)
      await store?.put(key, new Response(packed)).catch(() => {}) // storage full: works now, fetched again next time
      return file
    } catch (e) {
      problem = e
      onBytes(-got)
    }
  }
  throw problem
}

async function download(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${url} answered HTTP ${r.status}.`)
  const parts: Uint8Array<ArrayBuffer>[] = []
  const reader = r.body!.getReader()
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    parts.push(next.value)
    onBytes(next.value.byteLength)
  }
  return new Blob(parts).arrayBuffer()
}

async function checked(name: string, packed: ArrayBuffer): Promise<ArrayBuffer> {
  const [first, second] = new Uint8Array(packed, 0, Math.min(2, packed.byteLength))
  // Without these two bytes it is not a gzip file: the server has already unpacked it.
  const file = first === 0x1f && second === 0x8b
    ? await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : packed
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', file))].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hash !== SHA256[name]) throw new Error(`${name} is damaged or incomplete.`)
  return file
}
