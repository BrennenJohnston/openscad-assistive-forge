/**
 * "Save this file for quick access?" comes after a file's first good drawing.
 * Most tests only want it out of the way.
 *
 * @license GPL-3.0-or-later
 */

/**
 * Wait for the question and answer "Not now", or go on once it is clear that
 * none comes: the drawing has ended and nothing followed it.
 * @param {import('@playwright/test').Page} page
 * @param {{timeout?: number, whenAsked?: () => Promise<void>}} [options] -
 *   whenAsked: a look at the question before it is answered
 * @returns {Promise<boolean>} Whether it was asked
 */
export async function dismissSaveQuestion(
  page,
  { timeout = 60_000, whenAsked } = {}
) {
  const notNow = page.locator('#saveProjectNotNow')
  const ended = page.locator(
    '.preview-state-indicator.state-current, .preview-state-indicator.state-error'
  )
  const until = Date.now() + timeout
  let endedAt = 0
  while (Date.now() < until) {
    if (await notNow.isVisible()) {
      await whenAsked?.()
      await notNow.click()
      await notNow.waitFor({ state: 'detached' })
      return true
    }
    if (!(await ended.count())) endedAt = 0
    else if (!endedAt) endedAt = Date.now()
    else if (Date.now() - endedAt > 1000) return false
    await page.waitForTimeout(100)
  }
  return false
}
