/**
 * Write dist/offline-files.json: the files the service worker keeps on the
 * first visit, so that every example opens without a connection.
 * @license GPL-3.0-or-later
 *
 * The worker keeps what a page asks for. An example nobody opened, and the
 * part of the app only it needs, were never asked for; and what a page asked
 * for before the worker was in charge, the engine for one, passed it by. The
 * built files carry their hash in their names, so the list is made after the
 * build.
 */

import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'fs';
import path from 'path';
import { engineFileUrl } from '../src/worker/engine-url.js';

export const OFFLINE_FILES_NAME = 'offline-files.json';

/** What the examples and the app's own parts need, by folder. */
const WANTED = [
  { folder: 'assets', keep: (name) => /\.(js|css)$/.test(name) },
  {
    folder: 'examples',
    // Not on any card: the template for new tiles and the benchmarks.
    keep: (name) => !/^(_template|benchmarks)\//.test(name),
  },
  {
    // The library example is drawn with it. The other libraries are kept once
    // a design has used them.
    folder: 'libraries/MCAD',
    keep: (name) => name === 'manifest.json' || name === 'archive.zip',
  },
  { folder: 'data', keep: () => true },
  { folder: 'fonts', keep: (name) => name.endsWith('.ttf') },
  { folder: 'liblouis', keep: (name) => !name.endsWith('.txt') },
  { folder: 'wasm/liblouis', keep: (name) => name.endsWith('.wasm') },
  { folder: 'wasm/potrace', keep: (name) => name.endsWith('.wasm') },
];

/**
 * @param {string} distDir - Build output directory
 * @returns {string[]} the addresses written
 * @throws when a folder is missing or gives nothing: a list that lost its
 *   examples would only be noticed offline
 */
export function writeOfflineFiles(distDir) {
  const engine = '/wasm/openscad-official';
  const integrity = JSON.parse(
    readFileSync(path.join(distDir, engine, 'INTEGRITY.json'), 'utf-8')
  );
  const files = [
    `${engine}/INTEGRITY.json`,
    `${engine}/openscad.js`,
    engineFileUrl(engine, integrity),
  ];
  for (const { folder, keep } of WANTED) {
    const root = path.join(distDir, ...folder.split('/'));
    if (!existsSync(root)) throw new Error(`[offline] ${root} not found`);
    const found = readdirSync(root, { recursive: true })
      .map(String)
      .filter((name) => statSync(path.join(root, name)).isFile())
      .map((name) => name.replaceAll(path.sep, '/'))
      .filter(keep)
      .map((name) => `/${folder}/${name}`);
    if (found.length === 0) throw new Error(`[offline] nothing in ${root}`);
    files.push(...found.sort());
  }
  writeFileSync(
    path.join(distDir, OFFLINE_FILES_NAME),
    `${JSON.stringify(files, null, 2)}\n`,
    'utf-8'
  );
  return files;
}
