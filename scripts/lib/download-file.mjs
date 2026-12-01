/**
 * Download a file to a path, following redirects, opening the file only
 * when the final response is a 200.
 *
 * The old downloader in scripts/download-wasm.js opened the write stream
 * before the response arrived and, on a redirect, deleted the destination
 * without waiting and recursed at once. The recursion opened the same path
 * again, and the two operations raced on the file system thread pool. When
 * the delete landed second (Linux, the CI runners) the redirected download
 * wrote into a deleted file, 'finish' fired, the script printed "Downloaded
 * font archive", and the checksum read found nothing. The release URL for
 * the fonts always redirects, so every Linux build ran that race. Windows
 * never showed it: deleting an open file fails there, and the error was
 * swallowed.
 *
 * Here nothing touches the destination until a 200 arrives, and a redirect
 * or an error status drains its body and moves on.
 *
 * @license GPL-3.0-or-later
 */

import http from 'node:http';
import https from 'node:https';
import { createWriteStream as fsCreateWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';

const MAX_REDIRECTS = 10;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

// GitHub's file links answered about a third of the CI runners' requests
// with a 401 on 2026-11-30, and a request a few seconds later got the file.
const RETRY_WAITS_MS = [5000, 15000, 30000];

/**
 * @param {string} url - http(s) URL to fetch
 * @param {string} dest - Destination file path
 * @param {object} [options]
 * @param {typeof fsCreateWriteStream} [options.createWriteStream] - The
 *   stream opener, injectable so a test can count the files opened
 * @param {number} [options.redirectsLeft]
 * @returns {Promise<void>}
 */
export function downloadFile(url, dest, options = {}) {
  const {
    createWriteStream = fsCreateWriteStream,
    redirectsLeft = MAX_REDIRECTS,
  } = options;
  const client = url.startsWith('http:') ? http : https;

  return new Promise((resolve, reject) => {
    const request = client.get(url, (response) => {
      const { statusCode, headers } = response;

      if (REDIRECTS.has(statusCode)) {
        response.resume();
        if (!headers.location) {
          reject(new Error(`Redirect without a location from ${url}`));
          return;
        }
        if (redirectsLeft <= 0) {
          reject(new Error(`Too many redirects from ${url}`));
          return;
        }
        const next = new URL(headers.location, url).href;
        downloadFile(next, dest, {
          ...options,
          redirectsLeft: redirectsLeft - 1,
        }).then(resolve, reject);
        return;
      }

      if (statusCode !== 200) {
        response.resume();
        reject(new Error(`Failed to download: HTTP ${statusCode}`));
        return;
      }

      const file = createWriteStream(dest);
      const fail = (err) => {
        file.destroy();
        unlink(dest).catch(() => {});
        reject(err);
      };
      file.on('error', fail);
      response.on('error', fail);
      response.pipe(file);
      file.on('finish', () => {
        file.close((err) => (err ? fail(err) : resolve()));
      });
    });

    request.on('error', (err) => {
      unlink(dest).catch(() => {});
      reject(err);
    });
  });
}

/**
 * downloadFile, tried again after each wait in `waitsMs` when it fails.
 * Every failed try is logged; the last one's error is thrown.
 *
 * @param {string} url
 * @param {string} dest
 * @param {object} [options] - downloadFile's options, and:
 * @param {number[]} [options.waitsMs] - The wait before each further try
 * @param {(line: string) => void} [options.log]
 * @returns {Promise<void>}
 */
export async function downloadFileWithRetry(url, dest, options = {}) {
  const { waitsMs = RETRY_WAITS_MS, log = console.warn, ...rest } = options;
  const tries = waitsMs.length + 1;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await downloadFile(url, dest, rest);
      return;
    } catch (error) {
      if (attempt === tries) throw error;
      const waitMs = waitsMs[attempt - 1];
      log(
        `  Try ${attempt} of ${tries} failed (${error.message}); ` +
          `trying again in ${waitMs / 1000} s`
      );
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
