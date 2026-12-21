/**
 * Backups when the ZIP code did not load: each says what stopped and the
 * way back, never the browser's words with the file's address.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi } from 'vitest';

// The browser's words reach the same catch a failed import does; a factory
// that throws is wrapped in the test runner's own words instead.
vi.mock('jszip', () => ({
  get default() {
    throw new TypeError(
      'Failed to fetch dynamically imported module: https://example.org/assets/jszip.min-AbC123.js'
    );
  },
}));
vi.mock('../../src/js/saved-projects-manager.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getProject: vi.fn(async () => ({
    id: 'project-1',
    name: 'Charm',
    kind: 'scad',
    content: 'cube(1);',
  })),
  listFolders: vi.fn(async () => []),
  listSavedProjects: vi.fn(async () => []),
}));

const {
  exportProjectsBackup,
  exportSingleProject,
  importProjectsBackup,
} = await import('../../src/js/storage-manager.js');

const sentence = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

describe('a backup whose ZIP code did not load', () => {
  it('says the backup was not made', async () => {
    const result = await exportProjectsBackup();
    expect(result.success).toBe(false);
    expect(result.notLoaded).toBe(true);
    expect(result.error).toBe(sentence('the backup was not made'));
  });

  it('names the project that was not exported', async () => {
    const result = await exportSingleProject('project-1');
    expect(result.success).toBe(false);
    expect(result.notLoaded).toBe(true);
    expect(result.error).toBe(sentence('Charm was not exported'));
  });

  it('says the backup was not read', async () => {
    const result = await importProjectsBackup(new Blob(['PK']));
    expect(result.success).toBe(false);
    expect(result.notLoaded).toBe(true);
    expect(result.errors).toEqual([sentence('the backup was not read')]);
  });
});
