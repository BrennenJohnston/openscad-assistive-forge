/**
 * The beginner tutorial with the keyboard alone: Tab goes from a step's title
 * to the control the step asks for, then to the tutorial's own buttons, and a
 * step that waits says what it waits for.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';

const title = (page) => page.locator('#tutorial-step-title');
const next = (page) => page.locator('#tutorialNextBtn');
const titleText = async (page) => (await title(page).textContent()).trim();

const returningVisitor = (page) =>
  page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });

async function startTutorial(page) {
  await returningVisitor(page);
  await page.addInitScript(() => {
    window.__said = [];
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        const region = (
          target.closest ? target : target.parentElement
        )?.closest?.('[aria-live]:not([aria-live="off"])');
        const text = region?.textContent.trim();
        if (text) window.__said.push(text);
      }
    }).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });
  await page.goto('/');
  await page
    .locator('body[data-wasm-ready="true"]')
    .waitFor({ timeout: 90_000 });
  await page.locator('[data-tutorial="intro"]').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.tutorial-panel')).toBeVisible({
    timeout: 60_000,
  });
  await expect(next(page)).toBeFocused();
}

/** Tab until the element that matches has focus. */
async function tabTo(page, selector, most = 25) {
  const walk = [];
  for (let i = 0; i < most; i += 1) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate((wanted) => {
      const a = document.activeElement;
      return {
        there: a.matches(wanted),
        name: a.id || a.getAttribute('aria-label') || a.textContent.trim(),
      };
    }, selector);
    walk.push(at.name.replace(/\s+/g, ' ').slice(0, 40));
    if (at.there) return walk;
  }
  throw new Error(`Tab never reached ${selector}: ${walk.join(' > ')}`);
}

/** What each waiting step asks for, done with keys. */
const DO = {
  'Expand a parameter group': async (page) => {
    const walk = await tabTo(
      page,
      '.param-group[data-group-id="Dimensions"] > summary'
    );
    expect(walk, 'the first stop after the title').toHaveLength(1);
    await page.keyboard.press('Enter');
  },
  'Adjust a parameter': async (page) => {
    await tabTo(page, '#param-width', 1);
    await tabTo(page, '#param-width-spinbox', 1);
    await page.keyboard.press('Control+a');
    await page.keyboard.type('60');
    await page.keyboard.press('Tab');
  },
  'Save a preset': async (page) => {
    if (!(await page.locator('#presetControls').evaluate((d) => d.open))) {
      await tabTo(page, '#presetControls > summary', 2);
      await page.keyboard.press('Enter');
    }
    await tabTo(page, '#addPresetBtn', 6);
    await page.keyboard.press('Enter');
    await expect(page.locator('.preset-modal #presetName')).toBeFocused();
    await page.keyboard.type('From the tutorial');
    await page.keyboard.press('Enter');
    await expect(page.locator('.preset-modal')).toHaveCount(0);
  },
  'Generate and download your file': async (page) => {
    await tabTo(page, '#primaryActionBtn', 1);
    await page.keyboard.press('Enter');
  },
  'Close the Customizer (mobile)': async (page) => {
    await tabTo(page, '#mobileDrawerToggle', 1);
    await page.keyboard.press('Enter');
  },
  'Help & Examples': async (page) => {
    await tabTo(page, '#featuresGuideBtn', 1);
    await page.keyboard.press('Enter');
  },
  'Features Guide': async (page) => {
    await expect(page.locator('.features-tab').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(next(page)).toBeFocused();
  },
};
/** The step that goes on by itself, once what it asks for is open. */
const GOES_ON = 'Help & Examples';

for (const [name, viewport] of [
  ['a desktop window', { width: 1280, height: 720 }],
  ['an upright phone', { width: 412, height: 915 }],
]) {
  test.describe(`The beginner tutorial by keyboard, in ${name}`, () => {
    test.use({ viewport });

    test('every step can be done and read, to the end', async ({ page }) => {
      test.setTimeout(240_000);
      await startTutorial(page);
      expect(await page.evaluate(() => window.__said.join('\n'))).not.toMatch(
        /of 18\b/
      );

      const done = [];
      for (let i = 0; i < 20; i += 1) {
        const step = await titleText(page);
        done.push(step);
        if (i > 0) {
          if (done[i - 1] !== GOES_ON)
            await expect(title(page), step).toBeFocused();
          const described = await title(page).evaluate((el) =>
            el
              .getAttribute('aria-describedby')
              .split(' ')
              .map((id) => document.getElementById(id).textContent.trim())
          );
          expect(described[0].length, step).toBeGreaterThan(20);
          expect(described[2], step).toMatch(/^Step \d+ of \d+$/);
        }
        if ((await next(page).getAttribute('aria-disabled')) === 'true') {
          expect(Object.keys(DO)).toContain(step);
          const ask = await page.locator('#tutorialRequirement').textContent();
          expect(ask, step).toMatch(/ to continue\.$/);
          await DO[step](page);
          if (step === GOES_ON) {
            await expect(title(page)).toHaveText('Features Guide');
            continue;
          }
          await expect(next(page), step).toHaveAttribute(
            'aria-disabled',
            'false',
            { timeout: 60_000 }
          );
          await expect(page.locator('#tutorialRequirement')).toContainText(
            'Done!'
          );
        }
        const finish =
          (await next(page).getAttribute('aria-label')) === 'Finish';
        if (!(await next(page).evaluate((b) => b === document.activeElement)))
          await tabTo(page, '#tutorialNextBtn');
        await page.keyboard.press('Enter');
        if (finish) break;
        await expect.poll(() => titleText(page)).not.toBe(step);
      }
      expect(done.length, done.join(', ')).toBeGreaterThan(14);
      await expect(page.locator('.tutorial-overlay')).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => document.activeElement.tagName))
        .not.toBe('BODY');
    });
  });
}

test.describe('The beginner tutorial, its card', () => {
  async function toStep(page, wanted) {
    for (let i = 0; i < 16 && (await titleText(page)) !== wanted; i += 1) {
      const step = await titleText(page);
      if ((await next(page).getAttribute('aria-disabled')) === 'true')
        await DO[step](page);
      await expect(next(page)).toHaveAttribute('aria-disabled', 'false');
      await next(page).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => titleText(page)).not.toBe(step);
    }
    await expect(title(page)).toHaveText(wanted);
    await expect(title(page)).toBeFocused();
  }

  test('Next, on a step that waits, says what it waits for', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await startTutorial(page);
    await toStep(page, 'Expand a parameter group');
    await tabTo(page, '#tutorialNextBtn');
    await expect(next(page)).toHaveAccessibleDescription(
      'Open Dimensions to continue.'
    );
    await page.evaluate(() => (window.__said = []));
    await page.keyboard.press('Enter');
    await expect
      .poll(() => page.evaluate(() => window.__said))
      .toContain('Open Dimensions to continue.');
    await expect(title(page)).toHaveText('Expand a parameter group');
  });

  test('minimizing and bringing it back keeps the keyboard', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await startTutorial(page);
    await tabTo(page, '.tutorial-minimize');
    await page.keyboard.press('Enter');
    await expect(page.locator('.tutorial-restore')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(title(page)).toBeFocused();
  });

  test('leaving it goes to a control that is there', async ({ page }) => {
    test.setTimeout(150_000);
    await startTutorial(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.tutorial-overlay')).toHaveCount(0);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const a = document.activeElement;
          return a !== document.body && a.checkVisibility();
        })
      )
      .toBe(true);
  });

  for (const [width, height] of [
    [1280, 720],
    [1920, 935],
    [844, 390],
  ]) {
    test(`leaves the width's control in sight, ${width} x ${height}`, async ({
      page,
    }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width, height });
      await startTutorial(page);
      await toStep(page, 'Adjust a parameter');
      await expect
        .poll(() =>
          page.evaluate(() => {
            const middleOf = (el) => {
              const r = el.getBoundingClientRect();
              return document.elementFromPoint(
                r.left + r.width / 2,
                r.top + r.height / 2
              );
            };
            const box = document.getElementById('param-width-spinbox');
            const control = box.closest('.param-control');
            const header = document.querySelector('#paramPanel .panel-header');
            return {
              box: middleOf(box) === box,
              header:
                control.getBoundingClientRect().top >=
                header.getBoundingClientRect().bottom - 1,
            };
          })
        )
        .toEqual({ box: true, header: true });
    });
  }

  for (const [width, height] of [
    [1280, 720],
    [844, 390],
    [412, 810],
  ])
    test(`a step title's focus ring has room on every side, ${width} x ${height}`, async ({
      page,
    }) => {
      test.setTimeout(150_000);
      await page.setViewportSize({ width, height });
      await startTutorial(page);
      await toStep(page, 'The 3 main areas');
      const room = await page.evaluate(() => {
        const heading = document.getElementById('tutorial-step-title');
        const style = getComputedStyle(heading);
        const ring =
          parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const box = document
          .querySelector('.tutorial-body')
          .getBoundingClientRect();
        const r = heading.getBoundingClientRect();
        return [r.top - box.top, r.left - box.left, box.right - r.right].map(
          (gap) => gap - ring
        );
      });
      // The card may still be settling by a fraction of a pixel.
      for (const gap of room) expect(gap).toBeGreaterThan(-0.5);
    });

  test("the Help dialog's tabs draw their focus ring inside", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await returningVisitor(page);
    await page.goto('/?example=simple-box');
    await expect(page.locator('#mainInterface')).toBeVisible({
      timeout: 60_000,
    });
    await page.locator('#featuresGuideBtn').focus();
    await page.keyboard.press('Enter');
    await tabTo(page, '.features-tab', 4);
    const [width, offset] = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return [parseFloat(style.outlineWidth), parseFloat(style.outlineOffset)];
    });
    expect(width).toBeGreaterThan(0);
    expect(offset).toBe(-width);
  });
});
