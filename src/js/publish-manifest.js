/**
 * Publish Manifest Builder
 *
 * Turns the loaded project's state into a `forge-manifest.json` object for the
 * Publish dialog. Pure and DOM-free so the shape it emits can be pinned by
 * tests.
 *
 * The result is validated by the caller with the loader's own
 * `validateManifest`, so this module and the loader can never drift apart
 * without something going red.
 *
 * @license GPL-3.0-or-later
 */

import { hostAllowed } from './link-hosts.js';

/**
 * Build a forge manifest describing the currently loaded project.
 *
 * @param {Object} input
 * @param {string} [input.uploadName] - Name of the file the user loaded. For a
 *   ZIP project this is the ARCHIVE name, which is why it is never used as
 *   files.main.
 * @param {string|null} [input.mainFilePath] - Path of the main .scad file
 *   inside the project (state.mainFilePath).
 * @param {Map<string, *>|null} [input.projectFiles] - The project's files.
 * @param {string|null} [input.presetName] - Currently selected preset, if any.
 * @param {{defaultMode: string, hiddenPanelsInBasic: string[]}|null} [input.uiModePrefs]
 * @param {string[]} [input.registryHiddenDefaults] - Panel ids hidden by
 *   default in basic mode, so an unchanged set is not emitted.
 * @param {boolean|null} [input.asBundle] - Override the bundle decision. The
 *   downloadable archive ships the project UNPACKED beside its manifest, so it
 *   needs the loose-file shape even though the project arrived as a ZIP.
 * @returns {Object} A forge-manifest object
 */
export function buildProjectManifest({
  uploadName = 'design.scad',
  mainFilePath = null,
  projectFiles = null,
  presetName = null,
  uiModePrefs = null,
  registryHiddenDefaults = [],
  asBundle = null,
} = {}) {
  const name = uploadName || 'design.scad';
  // As in presetModelKey (main.js), a project's identity is the main .scad
  // path inside it, never the archive that delivered it.
  const mainPath = mainFilePath || name;
  const isBundle =
    asBundle === null ? name.toLowerCase().endsWith('.zip') : asBundle;

  const manifest = {
    forgeManifest: '1.0',
    name: name.replace(/\.(scad|zip)$/i, ''),
    files: isBundle ? { bundle: name, main: mainPath } : { main: mainPath },
  };

  // A bundle carries its own files. Listing them beside it would ask the
  // author to host the same content twice, and the loader ignores companions
  // when files.bundle is set.
  if (!isBundle && projectFiles && projectFiles.size > 0) {
    const companions = [];
    const presets = [];

    for (const filePath of projectFiles.keys()) {
      if (filePath === mainPath) continue;

      if (filePath.toLowerCase().endsWith('.json')) {
        presets.push(filePath);
      } else {
        // Secondary .scad files are companions too (included via use/include)
        companions.push(filePath);
      }
    }

    if (companions.length > 0) {
      manifest.files.companions = companions;
    }
    if (presets.length > 0) {
      manifest.files.presets = presets.length === 1 ? presets[0] : presets;
    }
  }

  manifest.defaults = {
    autoPreview: true,
  };

  if (presetName && presetName !== 'design default values') {
    manifest.defaults.preset = presetName;
  }

  if (uiModePrefs) {
    if (uiModePrefs.defaultMode && uiModePrefs.defaultMode !== 'standard') {
      manifest.defaults.uiMode = uiModePrefs.defaultMode;
    }
    const hidden = uiModePrefs.hiddenPanelsInBasic || [];
    // Copy before sorting: these arrays belong to the ui-mode controller.
    const changed =
      JSON.stringify([...hidden].sort()) !==
      JSON.stringify([...registryHiddenDefaults].sort());
    if (changed) {
      manifest.defaults.hiddenPanels = hidden;
    }
  }

  return manifest;
}

/**
 * Read the address a person gives for their hosted files, and say what is
 * wrong with one that no link could open.
 *
 * The likeliest slip is the address of the repository's page on github.com,
 * which serves pages and not files. Its files have an address of their own
 * that follows from it, so that one is used, and said.
 *
 * @param {string} text
 * @returns {{base: string|null, note: string}} base: the folder's address,
 *   with a slash at its end, or null when there is none to use
 */
export function readPublishAddress(text) {
  const typed = String(text || '').trim();
  if (!typed) return { base: null, note: '' };

  let url;
  try {
    url = new URL(typed);
  } catch {
    return {
      base: null,
      note: 'This is not a whole web address. It starts with https://.',
    };
  }
  if (url.protocol !== 'https:') {
    return { base: null, note: 'The address has to start with https://.' };
  }

  const host = url.hostname.toLowerCase();
  let parts = url.pathname.split('/').filter(Boolean);
  // The address of one of the files: its folder is what is asked for.
  if (/\.(json|scad|zip)$/i.test(parts.at(-1) || ''))
    parts = parts.slice(0, -1);

  if (host === 'github.com' || host === 'www.github.com') {
    if (parts.length < 2) {
      return {
        base: null,
        note: 'This is a page on GitHub, not a repository. The address needs your user name and the repository.',
      };
    }
    const [user, repo, kind, branch, ...folders] = parts;
    const inside = ['tree', 'blob', 'raw'].includes(kind) && branch;
    const path = [
      user,
      repo.replace(/\.git$/, ''),
      inside ? branch : 'HEAD',
      ...(inside ? folders : []),
    ].join('/');
    const base = `https://raw.githubusercontent.com/${path}/`;
    return {
      base,
      note: `That is the page of the repository. Its files are at ${base}, so the link uses that address.`,
    };
  }

  if (!hostAllowed(host)) {
    return {
      base: null,
      note: `Forge may not open files from ${host}. Host the project on GitHub, GitLab Pages or Cloudflare Pages.`,
    };
  }

  if (host === 'raw.githubusercontent.com' && parts.length < 3) {
    return {
      base: null,
      note: 'The address needs your user name, the repository and the branch, such as https://raw.githubusercontent.com/user/repo/main/.',
    };
  }
  return {
    base: `${url.origin}/${parts.map((part) => `${part}/`).join('')}`,
    note: '',
  };
}
