/** The real recogniser on this device. Only the microphone is simulated: it plays a recording. */
import { resolve } from 'node:path'
import { chromium, expect, test, type Page } from '@playwright/test'
import { startExam } from './helpers'

async function withMicrophone(recording: string, use: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${resolve('e2e/fixtures', recording)}%noloop`] })
  try { await use(await (await browser.newContext({ baseURL: test.info().project.use.baseURL, permissions: ['microphone'] })).newPage()) } finally { await browser.close() }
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
