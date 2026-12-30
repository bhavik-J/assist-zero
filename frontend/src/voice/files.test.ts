// @vitest-environment node
/// <reference types="node" />
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { beforeEach, expect, test, vi } from 'vitest'
import { SHA256, speechFile } from './files'

const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex')
const text = (b: ArrayBuffer) => new TextDecoder().decode(b)
const packed = (s: string) => new Uint8Array(gzipSync(s))
const plain = (s: string) => new Uint8Array(new TextEncoder().encode(s))
const kept = new Map<string, Response>()
const asked: string[] = []
/** What each place answers; anything not listed is out of reach. */
const serve = (own?: Uint8Array<ArrayBuffer>, github?: Uint8Array<ArrayBuffer>, status = 200) => vi.stubGlobal('fetch', async (url: string) => {
  asked.push(url.startsWith('https://raw.githubusercontent.com/bhavik-J/assist-zero/') ? 'GitHub' : url)
  const body = url.startsWith('https:') ? github : own
  if (!body) throw new TypeError('Failed to fetch')
  return new Response(body, { status })
})
const at = (hostname: string) => vi.stubGlobal('location', { hostname })

beforeEach(() => {
  kept.clear(); asked.length = 0
  SHA256['m.gz'] = sha('model')
  at('localhost')
  vi.stubGlobal('caches', { open: async () => ({ match: async (u: string) => kept.get(u)?.clone(), put: async (u: string, r: Response) => { kept.set(u, r) } }) })
})

test('unpacks a file, reports its bytes and fetches it only once', async () => {
  serve(packed('model'))
  const bytes: number[] = []
  expect(text(await speechFile('m.gz', (n) => bytes.push(n)))).toBe('model')
  expect(bytes.reduce((a, b) => a + b, 0)).toBe(packed('model').length)
  expect(text(await speechFile('m.gz'))).toBe('model')
  expect(asked).toEqual(['/speech/m.gz'])
})

test('a hosted site fetches from GitHub, which has no small monthly limit', async () => {
  at('assist-zero.netlify.app')
  serve(packed('model'), packed('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
  expect(asked).toEqual(['GitHub'])
})

test.each([['is out of reach', undefined], ['has another file', packed('something else')]])('the site’s own copy is used when GitHub %s', async (_, github) => {
  at('assist-zero.netlify.app')
  serve(packed('model'), github)
  let bytes = 0
  expect(text(await speechFile('m.gz', (n) => { bytes += n }))).toBe('model')
  expect(asked).toEqual(['GitHub', '/speech/m.gz'])
  expect(bytes).toBe(packed('model').length) // the failed try is not counted
})

test('accepts a file the server has already unpacked', async () => {
  serve(plain('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
})

test.each([
  ['broken off', packed('model').slice(0, 15)],
  ['broken off after the server unpacked it', plain('mod')],
  ['replaced by the app’s own page, as static hosts do for a missing file', plain('<!doctype html>')],
])('a file that is %s is refused and not kept, and the next try works', async (_, body) => {
  serve(body)
  await expect(speechFile('m.gz')).rejects.toThrow()
  expect(kept.size).toBe(0)
  serve(packed('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
})

test('an error page is refused', async () => {
  serve(packed('model'), undefined, 500)
  await expect(speechFile('m.gz')).rejects.toThrow('HTTP 500')
})

test('a kept file from an older version is fetched again', async () => {
  kept.set('/speech/m.gz', new Response('older model'))
  serve(packed('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
  expect(asked).toEqual(['/speech/m.gz'])
})

test('works when the browser cannot keep it', async () => {
  vi.stubGlobal('caches', { open: async () => { throw new Error('not allowed') } })
  serve(packed('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
})

test('the fingerprints are those of the files in public/speech', () => {
  const { 'm.gz': _, ...known } = SHA256
  const real = readdirSync('public/speech').filter((n) => n !== 'LICENSES.md').map((n) => { const b = readFileSync(`public/speech/${n}`); return [n, sha(n.endsWith('.gz') ? gunzipSync(b) : b)] })
  expect(known).toEqual(Object.fromEntries(real))
})

test('ort.wasm.gz matches the installed onnxruntime-web', () => {
  expect(gunzipSync(readFileSync('public/speech/ort.wasm.gz')).equals(readFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'))).toBe(true)
})
