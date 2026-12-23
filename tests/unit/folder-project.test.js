/**
 * Saving a folder's project into its folder: only what the person changed,
 * and never over something changed there meanwhile without asking.
 * @license GPL-3.0-or-later
 */
import { describe, expect, it, vi } from 'vitest';
import { FolderProject, fileBytes } from '../../src/js/folder-project.js';

const PICTURE = 'data:image/png;base64,iVBORw==';

/** A project read from a pretend folder, and the folder. */
function project(files, { presets = {}, failOn = [] } = {}) {
  const disk = new Map(Object.entries(files));
  const writes = [];
  const it = new FolderProject({
    id: 'p1',
    handle: {},
    files,
    presets,
    readFile: async (path) => disk.get(path) ?? null,
    writeFile: async (path, content) => {
      if (failOn.includes(path)) throw new Error('no permission');
      writes.push(path);
      disk.set(path, content);
    },
  });
  return { it, disk, writes };
}

/** The person changes some files. */
function edit(it, changes) {
  for (const [path, content] of Object.entries(changes)) it.edit(path, content);
}

const yes = vi.fn(async () => true);
const no = vi.fn(async () => false);

describe('what Save writes into the folder', () => {
  it('is the edited files, and no other', async () => {
    const { it: open, disk, writes } = project({
      'box.scad': 'width = 50;',
      'openings.txt': 'a',
      'other.txt': 'b',
    });
    edit(open, { 'box.scad': 'width = 80;' });
    const result = await open.write(open.unsaved(), yes);
    expect(result.written).toEqual(['box.scad']);
    expect(writes).toEqual(['box.scad']);
    expect(disk.get('box.scad')).toBe('width = 80;');
    expect(open.unsaved()).toEqual([]);
  });

  it('is nothing when an edit was taken back, or only the line endings differ', () => {
    const { it: open } = project({ 'box.scad': 'a;\r\nb;\r\n' });
    edit(open, { 'box.scad': 'a;\nb;\n' });
    expect(open.unsaved()).toEqual([]);
  });

  it('keeps the line endings the file had', async () => {
    const { it: open, disk } = project({ 'box.scad': 'a;\r\nb;\r\n' });
    edit(open, { 'box.scad': 'a;\nc;\n' });
    await open.write(open.unsaved(), yes);
    expect(disk.get('box.scad')).toBe('a;\r\nc;\r\n');
    expect(open.unsaved()).toEqual([]);
  });

  it('is a picture as its bytes, not as text', async () => {
    const { it: open, disk } = project({ 'box.scad': 'a;' });
    edit(open, { 'logo.png': PICTURE });
    await open.write(open.unsaved(), yes);
    expect([...disk.get('logo.png')]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(fileBytes('data: a text file may begin so')).toBe(
      'data: a text file may begin so'
    );
  });

  it('is not a file the person took out again', () => {
    const { it: open } = project({ 'box.scad': 'a;' });
    edit(open, { 'new.txt': 'n' });
    open.edit('new.txt');
    expect(open.unsaved()).toEqual([]);
  });

  it('asks before it replaces a file changed there, and a no writes nothing', async () => {
    const { it: open, disk, writes } = project({ 'box.scad': 'a;', 'b.txt': 'b' });
    edit(open, { 'box.scad': 'mine;', 'b.txt': 'mine too' });
    disk.set('box.scad', 'theirs;');
    const refused = await open.write(open.unsaved(), no);
    expect(no).toHaveBeenCalledWith(['box.scad']);
    expect(refused.refused).toEqual(['box.scad']);
    expect(writes).toEqual([]);
    expect(open.unsaved()).toHaveLength(2);

    await open.write(open.unsaved(), yes);
    expect(disk.get('box.scad')).toBe('mine;');
  });

  it('gives back what could not be written, still unsaved', async () => {
    const { it: open } = project(
      { 'box.scad': 'a;', 'b.txt': 'b' },
      { failOn: ['box.scad'] }
    );
    edit(open, { 'box.scad': 'mine;', 'b.txt': 'mine too' });
    const { written, failed } = await open.write(open.unsaved(), yes);
    expect(written).toEqual(['b.txt']);
    expect(failed.map((f) => [f.path, f.content])).toEqual([
      ['box.scad', 'mine;'],
    ]);
    expect(open.unsaved().map(([path]) => path)).toEqual(['box.scad']);
  });
});

describe('the presets file beside the design', () => {
  const sets = (disk) => JSON.parse(disk.get('box.json')).parameterSets;
  const sheet = (parameterSets) =>
    JSON.stringify({ parameterSets, fileFormatVersion: '1' });

  it('is made when there is a preset, and not without one', async () => {
    const { it: open, disk } = project({ 'box.scad': 'a;' });
    expect(
      await open.writePresets('box.json', { 'design default values': {} })
    ).toBeNull();
    expect(disk.has('box.json')).toBe(false);
    await open.writePresets('box.json', { Wide: { width: '90' } });
    expect(sets(disk)).toEqual({
      'design default values': {},
      Wide: { width: '90' },
    });
  });

  it('keeps the sets the person did not touch here', async () => {
    const { it: open, disk } = project(
      {
        'box.scad': 'a;',
        'box.json': sheet({ Desk: { width: '10' }, Wide: { width: '95' } }),
      },
      { presets: { Wide: { width: '90' }, Old: { width: '1' } } }
    );
    await open.writePresets('box.json', {
      Wide: { width: '90' },
      Old: { width: '1' },
      New: { width: '70' },
    });
    expect(sets(disk)).toEqual({
      Desk: { width: '10' },
      Wide: { width: '95' },
      Old: { width: '1' },
      New: { width: '70' },
    });
  });

  it('follows a change and a deletion made here', async () => {
    const before = { Wide: { width: '90' }, Old: { width: '1' } };
    const { it: open, disk, writes } = project(
      { 'box.json': sheet({ ...before, Desk: { width: '10' } }) },
      { presets: before }
    );
    const now = { Wide: { width: '99' } };
    await open.writePresets('box.json', now);
    expect(sets(disk)).toEqual({ Wide: { width: '99' }, Desk: { width: '10' } });
    expect(await open.writePresets('box.json', now)).toBeNull();
    expect(writes).toHaveLength(1);
  });

  it('leaves a file that holds something else alone', async () => {
    const { it: open, disk } = project({ 'box.json': '{"name": "box"}' });
    await expect(
      open.writePresets('box.json', { Wide: { width: '90' } })
    ).rejects.toThrow('something other than presets');
    expect(disk.get('box.json')).toBe('{"name": "box"}');
  });
});
