import { test, expect } from '@playwright/test';
import { createServer } from 'http';
import fs from 'fs';
import path from 'path';

// Every example opens without a connection after one visit, also one nobody
// opened before. The case brings its own server and shuts it down: with
// Playwright's offline switch the service worker still reaches the network,
// and the case passes when it should not.

const DIST = path.join(process.cwd(), 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/** The build, behind the headers the engine needs. */
async function serveDist() {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = path.join(DIST, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
    if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, 'localhost', resolve));
  return {
    address: `http://localhost:${server.address().port}`,
    stop: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}

// One of each kind: a single file, a ZIP, a design with files beside it, one
// drawn with a library, and two that need a part of the app of their own.
// That every other example's files are in the list is held by
// tests/unit/write-offline-files.test.js.
const EXAMPLES = ['cylinder', 'multi-file-box', 'logo-plate', 'library-test', 'braille-sign', 'tactile-map'];

test('after one visit, an example nobody opened yet is drawn with no server at all', async ({
  context,
  page,
}) => {
  test.skip(!fs.existsSync(path.join(DIST, 'sw.js')), 'needs a build in dist (npm run build)');
  test.setTimeout(400_000);
  const server = await serveDist();
  await context.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });

  // The visit: the Main Page, and nothing opened.
  await page.goto(server.address);
  const wanted = JSON.parse(fs.readFileSync(path.join(DIST, 'offline-files.json'), 'utf8'));
  await expect
    .poll(
      () =>
        page.evaluate(async (files) => {
          const found = await Promise.all(files.map((file) => caches.match(file)));
          return files.filter((_file, i) => !found[i]);
        }, wanted),
      { timeout: 120_000, message: 'files not kept yet' }
    )
    .toEqual([]);

  await page.close();
  await server.stop();
  await expect(fetch(server.address)).rejects.toThrow();

  for (const example of EXAMPLES) {
    await test.step(example, async () => {
      const later = await context.newPage();
      await later.goto(`${server.address}/?example=${example}`);
      await expect(later.locator('.param-control').first()).toBeAttached({ timeout: 60_000 });
      await expect(later.locator('.preview-state-indicator')).toHaveClass(/state-current/, {
        timeout: 90_000,
      });
      await expect(later.locator('.error-toast')).toHaveCount(0);
      await later.close();
    });
  }
});
