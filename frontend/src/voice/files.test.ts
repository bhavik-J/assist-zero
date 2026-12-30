// @vitest-environment node
/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { beforeEach, expect, test, vi } from 'vitest'
import { SIZES, speechFile } from './files'

const kept = new Map<string, Response>()
const serve = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { headers })))
const text = (b: ArrayBuffer) => new TextDecoder().decode(b)

beforeEach(() => {
  kept.clear()
  SIZES['m.gz'] = 5 // 'model'
  vi.stubGlobal('caches', { open: async () => ({ match: async (u: string) => kept.get(u)?.clone(), put: async (u: string, r: Response) => { kept.set(u, r) } }) })
})

test('unpacks a file, reports its bytes and fetches it only once', async () => {
  const packed = new Uint8Array(gzipSync('model'))
  serve(packed)
  const bytes: number[] = []
  expect(text(await speechFile('m.gz', (n) => bytes.push(n)))).toBe('model')
  expect(bytes.reduce((a, b) => a + b, 0)).toBe(packed.length)
  expect(text(await speechFile('m.gz'))).toBe('model')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('accepts a file the server has already unpacked', async () => {
  serve(new TextEncoder().encode('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
})

test('a half-finished download fails and is not kept', async () => {
  const packed = new Uint8Array(gzipSync('model'))
  serve(packed.slice(0, packed.length - 6))
  await expect(speechFile('m.gz')).rejects.toThrow()
  expect(kept.size).toBe(0)
})

test('a half-finished file that the server had unpacked is refused too, and the next try works', async () => {
  serve(new TextEncoder().encode('mod'))
  await expect(speechFile('m.gz')).rejects.toThrow('incomplete')
  expect(kept.size).toBe(0)
  serve(new TextEncoder().encode('model'))
  expect(text(await speechFile('m.gz'))).toBe('model')
})

test('a kept file that does not fit any more is fetched again', async () => {
  kept.set('/speech/m.gz', new Response('old model'))
  serve(new Uint8Array(gzipSync('model')))
  expect(text(await speechFile('m.gz'))).toBe('model')
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('the sizes are those of the real files', () => {
  const { 'm.gz': _, ...sizes } = SIZES
  const real = readdirSync('public/speech').filter((n) => n !== 'LICENSES.md').map((n) => { const b = readFileSync(`public/speech/${n}`); return [n, (n.endsWith('.gz') ? gunzipSync(b) : b).length] })
  expect(sizes).toEqual(Object.fromEntries(real))
})

test('a missing file fails, even when the host answers with the app page', async () => {
  serve(new TextEncoder().encode('<!doctype html>'), { 'content-type': 'text/html; charset=utf-8' })
  await expect(speechFile('m.gz')).rejects.toThrow('m.gz')
  expect(kept.size).toBe(0)
})

test('works when the browser cannot keep it', async () => {
  vi.stubGlobal('caches', { open: async () => { throw new Error('not allowed') } })
  serve(new Uint8Array(gzipSync('model')))
  expect(text(await speechFile('m.gz'))).toBe('model')
})

test('ort.wasm.gz matches the installed onnxruntime-web', () => {
  expect(gunzipSync(readFileSync('public/speech/ort.wasm.gz')).equals(readFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'))).toBe(true)
})
