/** The real recogniser and the app's own voice on this device. Only the microphone is simulated: it plays a recording. */
import { resolve } from 'node:path'
import { chromium, expect, test, type Page } from '@playwright/test'
import { startExam } from './helpers'

async function withMicrophone(recording: string, run: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${resolve('e2e/fixtures', recording)}%noloop`] })
  try { await run(await (await browser.newContext({ baseURL: test.info().project.use.baseURL, permissions: ['microphone'] })).newPage()) } finally { await browser.close() }
}

test('dictation is recognised on this device: no speech service is asked', async () => {
  await withMicrophone('paging.wav', async (page) => {
    const asked: string[] = []
    page.on('request', (r) => { if (/speech\/token/.test(r.url()) || !r.url().startsWith(test.info().project.use.baseURL!)) asked.push(r.url()) })
    page.on('websocket', (ws) => { if (/client_ws/.test(ws.url())) asked.push(ws.url()) })
    await startExam(page, 'Ananya Rao', 'on this device')
    await expect(page.getByText('On this device', { exact: true })).toBeVisible({ timeout: 20_000 })
    await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.down('KeyD')
    await page.waitForTimeout(4300) // the recording's length
    await page.keyboard.up('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Control')
    await expect(page.locator('#ans-Q1')).toHaveValue('Paging avoids external fragmentation.', { timeout: 15_000 })
    expect(asked.filter((u) => !u.startsWith('blob:') && !u.startsWith('data:'))).toEqual([])
  })
})

const say = async (page: Page, key: 'KeyD' | 'KeyK', ms: number) => {
  await expect(page.getByText('On this device', { exact: true })).toBeVisible({ timeout: 20_000 })
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.down(key)
  await page.waitForTimeout(ms)
  await page.keyboard.up(key); await page.keyboard.up('Shift'); await page.keyboard.up('Control')
}

test('MCQ: "My answer is option C" is recognised on this device', async () => {
  await withMicrophone('option-c.wav', async (page) => {
    await startExam(page, 'Ananya Rao', 'on this device', 'MCQ')
    await say(page, 'KeyK', 2600)
    await expect(page.getByRole('radio', { name: 'C. order of n', exact: true })).toBeChecked({ timeout: 15_000 })
  })
})

test('English paper: a word spelled with "R for rabbit, E for egg, ..." is recognised on this device', async () => {
  await withMicrophone('spell-receive.wav', async (page) => {
    await startExam(page, 'Ananya Rao', 'on this device', 'English')
    await say(page, 'KeyD', 10_500)
    await expect(page.locator('#ans-Q1')).toHaveValue('receive', { timeout: 15_000 })
  })
})

test("the preview speaks with the app's own voice, once the setup page has fetched it", async ({ page }) => {
  await page.addInitScript(() => { // what reaches the loudspeaker
    const w = window as unknown as { played: { seconds: number; loudest: number }[] }
    w.played = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      w.played.push({ seconds: this.buffer!.duration, loudest: this.buffer!.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0) })
      return start.apply(this, args)
    }
  })
  await page.goto('/written')
  await expect(page.getByText('Speech is ready on this device.', { exact: false }).first()).toBeVisible({ timeout: 40_000 })
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { played: unknown[] }).played.length), { timeout: 10_000 }).toBeGreaterThan(0)
  const [first] = await page.evaluate(() => (window as unknown as { played: { seconds: number; loudest: number }[] }).played)
  expect(first.seconds).toBeGreaterThan(1.5); expect(first.loudest).toBeGreaterThan(0.1)
})
