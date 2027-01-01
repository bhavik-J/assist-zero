import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { invigilatorLogin, setupFrozen, startExam } from './helpers'

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'wcag2aaa']

async function scan(page: Page, label: string) {
  // color-contrast-enhanced (AAA 7:1) is disabled by default in axe; tag selection alone does not enable it.
  const r = await new AxeBuilder({ page }).withTags(TAGS).options({ rules: { 'color-contrast-enhanced': { enabled: true } } }).analyze()
  const v = r.violations.map((x) => `${label}: ${x.id} (${x.impact}) ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)
  expect(v, v.join('\n')).toEqual([])
}

async function noHorizontalScroll(page: Page, label: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(over, `${label} overflows horizontally by ${over}px at phone width`).toBeLessThanOrEqual(0)
}

test('setup page passes axe (WCAG 2.2 AA + AAA contrast) in all three themes', async ({ page }) => {
  await page.goto('/written')
  await expect(page.getByLabel('Candidate name')).toBeVisible()
  for (const theme of ['dark', 'high', 'light']) {
    await page.getByLabel('Contrast theme').selectOption(theme)
    await scan(page, `setup/${theme}`)
  }
})

test('dictionary, console, Q2–Q4 and invigilator pages pass axe', async ({ page, browser }) => {
  await setupFrozen(page)
  await scan(page, 'dictionary-frozen')
  await page.getByRole('link', { name: 'Go to exam console' }).click()
  await expect(page.getByRole('button', { name: 'Start exam' })).toBeVisible()
  await scan(page, 'console-start')
  await page.getByRole('button', { name: 'Start exam' }).click()
  await expect(page.getByText('Question 1 · Essay')).toBeVisible()
  await scan(page, 'console-q1')
  for (const n of [2, 3, 4]) {
    await page.getByRole('button', { name: new RegExp(`^Question ${n}`) }).click()
    await expect(page.getByText(new RegExp(`^Question ${n} ·`))).toBeVisible()
    await scan(page, `console-q${n}`)
  }
  const inv = await (await browser.newContext()).newPage()
  await inv.goto('/invigilator')
  await expect(inv.getByLabel('Invigilator passcode')).toBeVisible()  // not the loading message
  await scan(inv, 'invigilator-login')
  await invigilatorLogin(inv)
  await scan(inv, 'invigilator-list')
  await inv.getByRole('link', { name: /Open/ }).first().click()
  await expect(inv.getByText(/Live audit feed/)).toBeVisible()
  await scan(inv, 'invigilator-detail')
})

test('start page, MCQ and English screens pass axe and fit a small phone', async ({ browser }) => {
  const phone = async () => (await browser.newContext({ viewport: { width: 360, height: 640 } })).newPage()
  const page = await phone()
  const check = async (p: Page, label: string) => { await scan(p, label); await noHorizontalScroll(p, label) }
  await page.goto('/')
  await expect(page.getByRole('link', { name: /^MCQ exam/ })).toBeVisible()
  await check(page, 'start')
  for (const paper of ['MCQ', 'English'] as const) {
    const p = await phone()
    await startExam(p, 'Ananya Rao', 'mocked', paper)
    await p.getByText('What you can say').click()
    await check(p, paper)
    for (const name of paper === 'MCQ' ? ['Previous', 'Read', 'Next', 'Hold to speak'] : ['Previous', 'Read', 'Next', 'Dictate', 'Command'])
      await reachable(p.getByRole('button', { name, exact: true }).last())
    if (paper === 'MCQ') await reachable(p.getByText('D. order of n log n'))
  }
})

/** The free Netlify plan pins this badge over the corner of every page, above everything, and does not allow hiding it. */
const addNetlifyBadge = (page: Page) => page.evaluate(() => {
  const badge = Object.assign(document.createElement('iframe'), { id: 'nl-badge-frame', title: 'Powered by Netlify' })
  badge.style.cssText = 'position:fixed;bottom:0;right:0;width:201px;height:64px;border:0;z-index:2147483645'
  document.body.append(badge)
})

/** Would a press on the lower right corner, the part nearest the badge, reach it? Scrolls like a user would. */
async function reachable(target: Locator) {
  const { width, height } = (await target.boundingBox())!
  await target.click({ trial: true, timeout: 3000, position: { x: width - 8, y: height - 8 } })
}

test("small phone: Netlify's badge leaves the setup button free", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 360, height: 640 } })).newPage()
  await page.goto('/written')
  await page.getByLabel('Candidate name').fill('Ananya Rao')
  await addNetlifyBadge(page)
  await reachable(page.getByRole('button', { name: /continue to dictionary/i }))
})

test("small phone: the exam buttons fit, stay clear of Netlify's badge and keep their place in Blindfold mode", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 360, height: 640 } })).newPage()
  await startExam(page)
  await addNetlifyBadge(page)
  const bar = ['Previous', 'Read', 'Next', 'Dictate', 'Command'].map((name) => page.getByRole('button', { name, exact: true }))
  for (const font of ['x-large', 'normal']) {
    await page.evaluate((size) => { document.documentElement.dataset.font = size }, font)
    for (const button of bar) {
      await reachable(button)
      const spare = await button.evaluate((b) => {
        const label = document.createRange()
        label.selectNodeContents(b)
        const [l, box] = [label.getBoundingClientRect(), b.getBoundingClientRect()]
        return Math.min(l.left - box.left, box.right - l.right)
      })
      expect(spare, `space beside "${await button.innerText()}" at font size ${font}`).toBeGreaterThanOrEqual(2)
    }
  }
  await reachable(page.getByText('All changes saved.'))  // the end of the page is not hidden behind the buttons
  const places = () => Promise.all(bar.map((button) => button.boundingBox()))
  const before = await places()
  await page.getByRole('button', { name: 'Blindfold' }).click()
  for (const button of bar) await reachable(button)
  expect(await places()).toEqual(before)  // a blind student finds them where they were
  for (const [width, height] of [[360, 640], [640, 360]]) {  // upright and sideways
    await page.setViewportSize({ width, height })
    const [exit, top] = [(await page.getByRole('button', { name: /exit blindfold/i }).boundingBox())!, (await places())[0]!.y]
    expect(exit.y >= 0 && exit.y + exit.height <= top, `the way out is in view above the buttons at ${width}x${height}`).toBe(true)
  }
})

test('phone width (375px): no horizontal page scroll on any screen', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 375, height: 800 } })).newPage()
  await page.goto('/written')
  await noHorizontalScroll(page, 'setup')
  const sid = await startExam(page)
  for (const n of [1, 2, 3, 4]) {
    await page.getByRole('button', { name: new RegExp(`^Question ${n}`) }).click()
    await expect(page.getByText(new RegExp(`^Question ${n} ·`))).toBeVisible()
    await noHorizontalScroll(page, `console-q${n}`)
  }
  expect(sid).toBeTruthy()
})
