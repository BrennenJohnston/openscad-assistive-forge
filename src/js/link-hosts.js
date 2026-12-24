/**
 * The hosts a link may bring a project or a drawing from.
 *
 * They are the hosts the site's connect-src allows, and nothing else: the
 * policy is enforced by the browser before any request is sent, so this list
 * only decides whether the person gets a sentence or a silent refusal.
 *
 * @license GPL-3.0-or-later
 */

export const ALLOWED_HOSTS = [
  'raw.githubusercontent.com',
  'media.githubusercontent.com',
];
export const ALLOWED_HOST_SUFFIXES = ['.github.io', '.gitlab.io', '.pages.dev'];

/**
 * Whether a host is one Forge may fetch from: the page's own origin, or one
 * of the allowed hosts.
 * @param {string} hostname
 * @param {string} [origin] - The page's origin, e.g. https://forge.example
 * @returns {boolean}
 */
export function hostAllowed(hostname, origin = '') {
  const host = String(hostname || '').toLowerCase();
  if (!host) return false;
  if (origin) {
    try {
      if (new URL(origin).hostname.toLowerCase() === host) return true;
    } catch {
      // An origin that is not a URL allows nothing extra.
    }
  }
  if (ALLOWED_HOSTS.includes(host)) return true;
  return ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
