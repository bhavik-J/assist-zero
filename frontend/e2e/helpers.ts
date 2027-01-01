import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import { APPROVAL, DB_FILE, PASSCODE, SCRIPT_FILE } from '../playwright.config'

export { PASSCODE }

/** Without the speech files the app moves on to Wispr Flow, which these tests mock. local-speech.spec.ts keeps them. */
const noLocalSpeech = (page: Page) => page.route((url) => url.pathname.startsWith('/speech/'), (r) => r.abort())

type Speech = 'mocked' | 'on this device'
type Paper = 'normal subject' | 'English' | 'MCQ'

/** Candidate setup through the UI up to the invigilator's approval. Returns the exam session id. */
export async function setupFrozen(page: Page, name = 'Ananya Rao', speech: Speech = 'mocked', paper: Paper = 'normal subject'): Promise<string> {
  if (speech === 'mocked') await noLocalSpeech(page)
  await page.goto(paper === 'MCQ' ? '/mcq' : '/written')
  if (paper === 'English') await page.locator('#exam-id').selectOption('ENGLISH-SAMPLE-2026')
  await page.getByLabel('Candidate name').fill(name)
  await page.getByRole('button', { name: /continue to dictionary/i }).click()
  await page.waitForURL(/\/setup\/.+\/dictionary/)
  const sid = page.url().split('/').at(-2)!
  await page.getByLabel('Approval passcode').fill(APPROVAL)
  await page.getByRole('button', { name: /^approve/i }).click()
  await expect(page.getByRole('heading', { name: /^(Dictionary frozen|Exam approved)$/ })).toBeVisible()
  return sid
}

export async function startExam(page: Page, name?: string, speech?: Speech, paper?: Paper): Promise<string> {
  const sid = await setupFrozen(page, name, speech, paper)
  await page.getByRole('link', { name: 'Go to exam console' }).click()
  await page.getByRole('button', { name: 'Start exam' }).click()
  await expect(page.getByText(/^Question 1 · (Essay|Multiple choice)/)).toBeVisible()
  await expect(page.getByText('CONNECTING', { exact: true })).toBeHidden({ timeout: 20_000 })  // voice ignores the keys until then
  return sid
}

/** MOCKED speech: the next utterance's transcript comes from the mock Wispr server; the audio path is real. */
export async function press(page: Page, letter: 'D' | 'K', transcript: string) {
  writeFileSync(SCRIPT_FILE, transcript)
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.down(`Key${letter}`)
}

export async function hold(page: Page, letter: 'D' | 'K', transcript: string) {
  await press(page, letter, transcript)
  await page.waitForTimeout(1100)
  await page.keyboard.up(`Key${letter}`); await page.keyboard.up('Shift'); await page.keyboard.up('Control')
}

/** MOCKED browser recogniser, for language papers: they never use Wispr Flow. Call before startExam, then use holdInBrowser.
 *  window.slowMs: how long it works on the last words. window.startMs: how long the microphone takes to start. */
export const fakeBrowserSpeech = (page: Page) => page.addInitScript(() => {
  class Fake {
    onstart?: () => void; onend?: () => void; onresult?: (e: unknown) => void
    start() { setTimeout(() => this.onstart?.(), (window as unknown as { startMs: number }).startMs) }
    stop() {
      this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: (window as unknown as { heard: string }).heard }], { isFinal: true })] })
      setTimeout(() => this.onend?.(), (window as unknown as { slowMs: number }).slowMs)
    }
    abort() {}
  }
  Object.assign(window, { SpeechRecognition: Fake, webkitSpeechRecognition: Fake, heard: '', slowMs: 0, startMs: 0 })
})

export async function holdInBrowser(page: Page, letter: 'D' | 'K', transcript: string) {
  await page.evaluate((heard) => { Object.assign(window, { heard }) }, transcript)
  await press(page, letter, '')
  await page.waitForTimeout(200)
  await page.keyboard.up(`Key${letter}`); await page.keyboard.up('Shift'); await page.keyboard.up('Control')
}

/** Moves this exam's deadline on the server to `seconds` from now. A reload syncs the on-screen timer to it. */
export function endsIn(sid: string, seconds: number) {
  execFileSync('python3', ['-c', `import sqlite3,datetime as d;c=sqlite3.connect(${JSON.stringify(DB_FILE)});c.execute("UPDATE exam_sessions SET ends_at=? WHERE id=?",((d.datetime.now(d.timezone.utc)+d.timedelta(seconds=${seconds})).strftime('%Y-%m-%d %H:%M:%S.%f'),${JSON.stringify(sid)}));c.commit()`])
}

export const feedback = (page: Page) => page.getByText('Assist Zero:', { exact: true }).locator('..')

export async function invigilatorLogin(page: Page) {
  await page.goto('/invigilator')
  await page.getByLabel('Invigilator passcode').fill(PASSCODE)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Invigilator dashboard' })).toBeVisible()
}
