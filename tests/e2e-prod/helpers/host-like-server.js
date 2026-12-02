import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// A local server over the built `dist` that answers the way the host does:
// the headers of `public/_headers` by path; for a path it does not have, the
// nearest `404.html` up the path's folders (404, never kept), else the app's
// own page under that path's headers. A catch-all rewrite in
// `public/_redirects` answers every missing path with the app's page, a
// missing /assets/ file too, under the year-long cache header of a real one,
// and the browser keeps it. `vite preview` answers no-cache, so it cannot
// show what a deploy that is still spreading does to a page.

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.scad': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
};

/** The rules of a `_headers` file: a path pattern and its header lines. */
export function readHeaderRules(file) {
  const rules = [];
  let rule = null;
  for (const line of readFileSync(file, 'utf-8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      rule = { pattern: line.trim(), headers: [] };
      rules.push(rule);
      continue;
    }
    const at = line.indexOf(':');
    if (rule && at !== -1) {
      rule.headers.push([line.slice(0, at).trim(), line.slice(at + 1).trim()]);
    }
  }
  return rules;
}

function patternMatches(pattern, pathname) {
  const escaped = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`).test(pathname);
}

/** Every rule that matches applies; a header named twice is joined with a comma, as the host does. */
export function headersFor(rules, pathname) {
  const out = {};
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, pathname)) continue;
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      out[key] =
        out[key] && key !== 'content-type' ? `${out[key]}, ${value}` : value;
    }
  }
  return out;
}

/** Whether a `_redirects` file rewrites every path to the app's page. */
export function rewritesAll(file) {
  if (!existsSync(file)) return false;
  return readFileSync(file, 'utf-8')
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .some(
      ([from, to, status]) =>
        from === '/*' && to === '/index.html' && status === '200'
    );
}

/** The nearest `404.html` at or above a missing path's folder, inside root. */
function notFoundPageFor(root, pathname) {
  for (
    let dir = path.dirname(path.join(root, pathname));
    dir.startsWith(root);
    dir = path.dirname(dir)
  ) {
    const page = path.join(dir, '404.html');
    if (existsSync(page)) return page;
    if (dir === root) break;
  }
  return null;
}

/**
 * @returns {Promise<{url: string, missing: (name: string, ms: number) => void,
 *   requests: Array<{name: string, answer: 'file'|'not-found'|'page', at: number}>,
 *   close: () => Promise<void>}>}
 */
export async function startHostLike({
  root = path.join(process.cwd(), 'dist'),
  headersFile = path.join(process.cwd(), 'public', '_headers'),
  redirectsFile = path.join(process.cwd(), 'public', '_redirects'),
} = {}) {
  const rules = readHeaderRules(headersFile);
  const catchAll = rewritesAll(redirectsFile);
  const appPage = readFileSync(path.join(root, 'index.html'));
  const absentUntil = new Map();
  const requests = [];

  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(
      new URL(req.url, 'http://host').pathname
    );
    let file = path.join(root, pathname);
    if (!file.startsWith(root)) {
      res.writeHead(400).end();
      return;
    }
    if (pathname.endsWith('/')) file = path.join(file, 'index.html');
    const name = path.basename(pathname);
    const absent = (absentUntil.get(name) ?? 0) > Date.now();
    const found = !absent && existsSync(file) && statSync(file).isFile();
    const notFound = found || catchAll ? null : notFoundPageFor(root, pathname);
    requests.push({
      name,
      answer: found ? 'file' : notFound ? 'not-found' : 'page',
      at: Date.now(),
    });

    if (notFound) {
      const body = readFileSync(notFound);
      res.writeHead(404, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': String(body.length),
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    const headers = headersFor(rules, pathname);
    headers['content-type'] = found
      ? (headers['content-type'] ??
        TYPES[path.extname(file)] ??
        'application/octet-stream')
      : 'text/html; charset=utf-8';
    const body = found ? readFileSync(file) : appPage;
    headers['content-length'] = String(body.length);
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  return {
    url: `http://localhost:${port}`,
    missing(name, ms) {
      absentUntil.set(name, Date.now() + ms);
    },
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
