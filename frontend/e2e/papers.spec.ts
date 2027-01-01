// The two versions (written, MCQ) and the two modes of written papers. Transcripts are MOCKED, everything else is real.
import { expect, test, type Page } from '@playwright/test'
import { fakeBrowserSpeech, feedback, hold, holdInBrowser, startExam } from './helpers'

const onServer = async (page: Page, sid: string, n = 0): Promise<string> => (await (await page.request.get(`/api/sessions/${sid}/state`)).json()).answers[n].content

test('the first page leads to both versions, and each has its own link and papers', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: /^MCQ exam/ }).click()
  await expect(page).toHaveURL(/\/mcq$/)
  await expect(page.getByRole('heading', { name: /Answer an MCQ exam by voice/ })).toBeVisible()
  await expect(page.locator('#exam-id option')).toHaveText([/MCQ/])
  await page.goBack()
  await page.getByRole('link', { name: /^Written exam/ }).click()
  await expect(page).toHaveURL(/\/written$/)
  await expect(page.locator('#exam-id option')).toHaveText([/Computer Science/, /English/])
  await expect(page.getByText('NORMAL SUBJECT')).toBeVisible()
  await page.locator('#exam-id').selectOption({ label: 'English — Sample Paper (Assist Zero Demo)' })
  await expect(page.getByText('LANGUAGE PAPER')).toBeVisible()
  await page.getByRole('button', { name: 'Start English demo' }).click()
  await expect(page.getByRole('heading', { name: 'Exam approval' })).toBeVisible()
  await expect(page.getByText(/^Terms for approval/)).toHaveCount(0)
})

test('MCQ: options are chosen by voice, keyboard and touch, and help is refused', async ({ page }) => {
  const sid = await startExam(page, 'Ananya Rao', 'mocked', 'MCQ')
  const radio = (letter: string) => page.getByRole('radio', { name: new RegExp(`^${letter}\\.`) })
  await hold(page, 'K', 'option b')
  await expect(feedback(page)).toContainText('Option B chosen: order of log n.')
  await expect(radio('B')).toBeChecked()
  await hold(page, 'D', 'change to option c')  // either key takes a command
  await expect(feedback(page)).toContainText('Changed from B to C: order of n.')
  await hold(page, 'K', 'which option is correct')
  await expect(feedback(page)).toContainText('Scribe mode only. I cannot provide answers or hints.')
  await expect(radio('C')).toBeChecked()

  await radio('C').press('ArrowDown')
  await expect(radio('D')).toBeChecked()
  await expect(radio('D')).toBeFocused()  // saving must not take the focus away
  await expect(feedback(page)).toContainText('Option D chosen: order of n log n.')
  await expect.poll(() => onServer(page, sid)).toBe('D')
  await expect(radio('D')).toBeFocused()

  await hold(page, 'K', 'next question')
  await expect(page.getByText('Question 2 · Multiple choice · 1 mark')).toBeVisible()
  await expect(feedback(page)).toContainText('Option A: Queue. Option B: Stack.')
  await page.getByText('B. Stack').click()
  await expect(radio('B')).toBeChecked()
  await page.reload()  // at once: the choice is kept on this device until the server has it
  await expect(radio('B')).toBeChecked()
  await expect.poll(() => onServer(page, sid, 1)).toBe('B')
  await page.getByRole('button', { name: 'Clear my answer' }).click()
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0)
  await expect.poll(() => onServer(page, sid, 1)).toBe('')

  await expect(page.getByRole('button', { name: 'Question 1, option D' })).toBeVisible()
  await page.getByRole('button', { name: 'Submit exam' }).click()
  await expect(page.getByText('Unattempted: 2, 3, 4, 5, 6, 7, 8, 9, 10.')).toBeVisible()
  await page.getByRole('button', { name: 'Yes, submit' }).click()
  await expect(page.getByText('1 / 10')).toBeVisible()
})

test('English paper: no help from keyboard or software, and exact read-back', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => { if (/speech\/token/.test(r.url())) asked.push(r.url()) })
  await fakeBrowserSpeech(page)
  const sid = await startExam(page, 'Ananya Rao', 'mocked', 'English')
  const box = page.locator('#ans-Q1')
  for (const [name, value] of [['spellcheck', 'false'], ['autocorrect', 'off'], ['autocapitalize', 'off'], ['autocomplete', 'off'], ['writingsuggestions', 'false']])
    await expect(box).toHaveAttribute(name, value)

  // Typed words count as the student's own spelling, so text from elsewhere stays out. Their own may be moved.
  const paste = (text: string) => page.evaluate((t) => navigator.clipboard.writeText(t), text).then(() => box.press('Control+V'))
  await page.context().grantPermissions(['microphone', 'clipboard-read', 'clipboard-write'])
  await box.fill('one two')
  await paste(' necessary')
  await expect(box).toHaveValue('one two')
  await box.press('Control+A'); await box.press('Control+X')
  await expect(box).toHaveValue('')
  await box.press('Control+V'); await box.press('Control+V')
  await expect(box).toHaveValue('one twoone two')
  await box.fill('')

  await holdInBrowser(page, 'D', 'Capital letter, ravi went to Delhi, yesterday. Full stop. Next paragraph.')  // some browsers add marks
  await expect(box).toHaveValue('Ravi went to delhi yesterday.\n\n')
  await expect(feedback(page)).toContainText('capital Ravi went to delhi yesterday, full stop, new paragraph')
  await holdInBrowser(page, 'D', 'spell S E P E R A T E')
  await expect(box).toHaveValue('Ravi went to delhi yesterday.\n\nseperate')  // the student's own mistake stays
  await expect(feedback(page)).toContainText('seperate: S, E, P, E, R, A, T, E')
  await holdInBrowser(page, 'D', 'spell FRI event')
  await expect(page.getByRole('alert')).toContainText('I could not make out the letters, so nothing was written.')
  await holdInBrowser(page, 'K', 'delete last word')
  await expect(box).toHaveValue('Ravi went to delhi yesterday.')
  expect(await onServer(page, sid)).toBe('Ravi went to delhi yesterday.')
  expect(asked).toEqual([])  // Wispr Flow is configured in these tests, but it rewrites what was said
})

test('while the last words are worked out, new ones are not lost without a word', async ({ page }) => {
  await fakeBrowserSpeech(page)
  await startExam(page, 'Ananya Rao', 'mocked', 'English')
  const box = page.locator('#ans-Q1')
  await page.evaluate(() => { Object.assign(window, { slowMs: 2500 }) })  // a spelled word on a slow phone
  await holdInBrowser(page, 'D', 'first words')
  await expect(page.getByRole('button', { name: /^Question 2/ })).toBeDisabled()  // the words belong to this question
  await holdInBrowser(page, 'D', 'too early')
  await expect(feedback(page)).toContainText('One moment.')
  await expect(box).toHaveValue('first words')
  await page.evaluate(() => { Object.assign(window, { heard: 'second words' }) })
  const button = page.getByRole('button', { name: 'Hold to dictate' })
  await button.scrollIntoViewIfNeeded()
  const { x, y } = (await button.boundingBox())!
  await page.mouse.move(x + 20, y + 10)
  await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up()
  await expect(feedback(page)).not.toContainText('One moment.')
  await page.mouse.down(); await page.mouse.up()  // the button on the screen answers too, although it is not ready
  await expect(feedback(page)).toContainText('One moment.')
  await expect(box).toHaveValue('first words second words')
  await expect(feedback(page)).not.toContainText('One moment.')
  await page.evaluate(() => { Object.assign(window, { slowMs: 0, startMs: 1000, heard: 'third' }) })  // a phone's microphone
  await page.mouse.down(); await page.mouse.up()  // let go too soon, and pressed again at once
  await page.mouse.down(); await page.waitForTimeout(200); await page.mouse.up()
  await expect(feedback(page)).toContainText('One moment.')
})

test('normal subject: spell check stays on, and marks are written as marks', async ({ page }) => {
  await startExam(page)
  await expect(page.locator('#ans-Q1')).toHaveAttribute('spellcheck', 'true')
  await hold(page, 'D', 'It is a heap, full stop next paragraph, it is fast comma too full stop')
  await expect(page.locator('#ans-Q1')).toHaveValue('It is a heap.\n\nIt is fast, too.')
  await hold(page, 'K', 'next paragraph')  // with the wrong key it is still clear what is meant
  await expect(page.locator('#ans-Q1')).toHaveValue('It is a heap.\n\nIt is fast, too.\n\n')
})
