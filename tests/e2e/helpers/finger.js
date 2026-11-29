/**
 * A real finger's drag, sent through the Chrome DevTools Protocol, so
 * Chromium only. A finger's drag fires no click, which a mouse's always
 * does, and its mouse events come after its release. Each step waits a
 * frame: a drag with no time in it is a flick to the browser, whose next tap
 * stops the flick and clicks nothing.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{x: number, y: number}} from - where the finger goes down, on the screen
 * @param {{x: number, y: number}} by - how far it moves before it lifts
 */
export async function fingerDrag(page, from, by, steps = 6) {
  const cdp = await page.context().newCDPSession(page);
  const at = (i) => ({
    x: from.x + (by.x * i) / steps,
    y: from.y + (by.y * i) / steps,
    id: 1,
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [at(0)],
  });
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [at(i)],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await cdp.detach();
}
