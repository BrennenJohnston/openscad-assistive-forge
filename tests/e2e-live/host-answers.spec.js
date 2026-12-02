/**
 * How the deployed host answers a path it does not have. A code file under
 * /assets/ answers "not found", marked never to keep: an update spreading
 * over the host leaves a page's new file missing for some seconds, and an
 * answer the browser kept would stand in for that file long after it came.
 * Any other address opens the app.
 *
 * Run by hand against a deployed preview (see playwright.live.config.js).
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

test('a code file the host does not have answers not found, never kept', async ({
  request,
}) => {
  const answer = await request.get('/assets/never-there.js');
  expect(answer.status()).toBe(404);
  expect(answer.headers()['content-type']).toContain('text/html');
  expect(answer.headers()['cache-control']).toBe('no-store');
});

test('an address the site does not have opens the app', async ({ request }) => {
  const answer = await request.get('/somewhere/else');
  expect(answer.status()).toBe(200);
  expect(await answer.text()).toContain('id="mainInterface"');
});
