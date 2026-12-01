/**
 * The build's downloader never opens the file it is about to delete.
 *
 * Opening the write stream before the response and, on a redirect,
 * deleting the destination without waiting and recursing at once would
 * let the recursion's own stream race that delete. On the Linux runners
 * the delete could land second, the redirected download would write into
 * a deleted file, and the script would say "Downloaded font archive" over
 * a file that was not there. The fonts' release URL always redirects.
 *
 * The guard counts the files opened through a redirect: one, for the final
 * 200, and none for the hops. Counting is deterministic where the race is
 * not.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import {
  createWriteStream,
  existsSync,
  readFileSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  downloadFile,
  downloadFileWithRetry,
} from '../../scripts/lib/download-file.mjs';

let server;
let base;
let dir;
const asked = { flaky: 0, denied: 0 };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/flaky') {
      asked.flaky += 1;
      if (asked.flaky <= 2) {
        res.writeHead(401);
        res.end('not now');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end('fonts');
      return;
    }
    if (req.url === '/denied') {
      asked.denied += 1;
      res.writeHead(401);
      res.end('never');
      return;
    }
    if (req.url === '/hop2') {
      res.writeHead(301, { Location: '/hop' });
      res.end();
      return;
    }
    if (req.url === '/hop') {
      res.writeHead(302, { Location: '/file' });
      res.end();
      return;
    }
    if (req.url === '/file') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end('fonts');
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  dir = mkdtempSync(join(tmpdir(), 'download-file-'));
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

describe('a redirect never opens the file it is about to delete', () => {
  it('follows two redirects and opens the file once, for the final 200', async () => {
    const dest = join(dir, 'a.bin');
    let opened = 0;
    await downloadFile(`${base}/hop2`, dest, {
      createWriteStream: (path) => {
        opened += 1;
        return createWriteStream(path);
      },
    });
    expect(readFileSync(dest, 'utf8')).toBe('fonts');
    expect(opened).toBe(1);
  });

  it('a 404 rejects with the status and leaves no file behind', async () => {
    const dest = join(dir, 'b.bin');
    await expect(downloadFile(`${base}/missing`, dest)).rejects.toThrow(
      'HTTP 404'
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(dest)).toBe(false);
  });
});

// GitHub's file link for the fonts answered some CI runners with a 401
// that cleared within seconds; one more try got the file.
describe('a failed download is tried again after a wait', () => {
  it('two 401s and then the file: the third try saves it', async () => {
    const dest = join(dir, 'c.bin');
    const lines = [];
    await downloadFileWithRetry(`${base}/flaky`, dest, {
      waitsMs: [1, 1, 1],
      log: (line) => lines.push(line),
    });
    expect(readFileSync(dest, 'utf8')).toBe('fonts');
    expect(asked.flaky).toBe(3);
    expect(lines).toEqual([
      '  Try 1 of 4 failed (Failed to download: HTTP 401); trying again in 0.001 s',
      '  Try 2 of 4 failed (Failed to download: HTTP 401); trying again in 0.001 s',
    ]);
  });

  it('a link that always refuses fails after the last try, with its status', async () => {
    const dest = join(dir, 'd.bin');
    const lines = [];
    await expect(
      downloadFileWithRetry(`${base}/denied`, dest, {
        waitsMs: [1, 1, 1],
        log: (line) => lines.push(line),
      })
    ).rejects.toThrow('HTTP 401');
    expect(asked.denied).toBe(4);
    expect(lines).toHaveLength(3);
    expect(existsSync(dest)).toBe(false);
  });
});
