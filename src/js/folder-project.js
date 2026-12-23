/**
 * The project open from the connected folder: what the folder holds, what
 * the person has changed here since, and saving the one into the other.
 *
 * Only files the person edited are written. A preset can put another file in
 * a companion's place for as long as it is chosen, and that is no edit.
 *
 * @license GPL-3.0-or-later
 */

/** The set OpenSCAD keeps for the values in the code itself. */
const DEFAULTS_SET = 'design default values';

const withLineFeeds = (text) => text.replace(/\r\n/g, '\n');

/** Whether two contents are the same, line endings aside: the editor has its own. */
function sameContent(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return a === b;
  return a === b || withLineFeeds(a) === withLineFeeds(b);
}

/** The text with the line endings the file had. */
function asItWas(text, before) {
  return typeof before === 'string' && before.includes('\r\n')
    ? withLineFeeds(text).replace(/\n/g, '\r\n')
    : text;
}

/**
 * The bytes of a picture or a mesh, which a project holds as a data URL; text
 * is left as it is.
 * @param {string} content
 * @returns {string|Uint8Array}
 */
export function fileBytes(content) {
  const data = /^data:[^,]*;base64,/.exec(content);
  if (!data) return content;
  return Uint8Array.from(atob(content.slice(data[0].length)), (c) =>
    c.charCodeAt(0)
  );
}

export class FolderProject {
  /**
   * @param {Object} project
   * @param {string} project.id - The saved project's id
   * @param {FileSystemDirectoryHandle} project.handle
   * @param {Object<string, string>} project.files - As read from the folder
   * @param {Object<string, Object>} project.presets - As OpenSCAD keeps them,
   *   by name, when the project was opened
   * @param {(path: string) => Promise<string|null>} project.readFile - What
   *   the folder holds now; null for no such file
   * @param {(path: string, content: string|Uint8Array) => Promise<any>} project.writeFile
   */
  constructor({ id, handle, files, presets, readFile, writeFile }) {
    this.id = id;
    this.handle = handle;
    this.onDisk = new Map(Object.entries(files));
    this.presets = presets;
    this.readFile = readFile;
    this.writeFile = writeFile;
    this.edited = new Map();
  }

  /**
   * The person gave a file this content, or took it out of the project.
   * @param {string} path
   * @param {string} [content] - None for a file taken out: the folder keeps it
   */
  edit(path, content) {
    if (content === undefined) this.edited.delete(path);
    else this.edited.set(path, content);
  }

  /**
   * The edited files that differ from the folder's.
   * @returns {Array<[string, string]>}
   */
  unsaved() {
    return [...this.edited].filter(
      ([path, content]) => !sameContent(content, this.onDisk.get(path))
    );
  }

  /** The folder's file is known to hold this now. */
  noteOnDisk(path, content) {
    this.onDisk.set(path, content);
  }

  /**
   * Write files into the folder. One that something else changed there since
   * it was read is asked about first.
   * @param {Array<[string, string]>} files
   * @param {(paths: string[]) => Promise<boolean>} mayReplace
   * @returns {Promise<{refused: string[], written: string[], failed: Array<{path: string, content: string, error: Error}>}>}
   */
  async write(files, mayReplace) {
    const written = [];
    const failed = [];
    const changedThere = [];
    const due = [];
    for (const [path, content] of files) {
      try {
        const there = await this.readFile(path);
        if (
          there !== null &&
          !sameContent(there, this.onDisk.get(path)) &&
          !sameContent(there, content)
        ) {
          changedThere.push(path);
        }
        due.push([path, asItWas(content, there)]);
      } catch (error) {
        failed.push({ path, content, error });
      }
    }
    if (changedThere.length > 0 && !(await mayReplace(changedThere))) {
      return { refused: changedThere, written, failed: [] };
    }
    for (const [path, content] of due) {
      try {
        await this.writeFile(path, fileBytes(content));
        this.noteOnDisk(path, content);
        written.push(path);
      } catch (error) {
        failed.push({ path, content, error });
      }
    }
    return { refused: [], written, failed };
  }

  /**
   * Write the presets into the file OpenSCAD keeps beside the design. Sets
   * the person did not touch here stay as that file has them.
   * @param {string} path
   * @param {Object<string, Object>} presets - As OpenSCAD keeps them, by name
   * @returns {Promise<string|null>} The new text; null when nothing changed
   * @throws When the file holds something else, or cannot be written
   */
  async writePresets(path, presets) {
    const before = this.presets;
    const names = Object.keys(presets).filter((n) => n !== DEFAULTS_SET);
    const gone = Object.keys(before).filter(
      (n) => n !== DEFAULTS_SET && !Object.hasOwn(presets, n)
    );
    if (names.length === 0 && gone.length === 0) return null;

    const there = await this.readFile(path);
    const file =
      there === null ? { fileFormatVersion: '1' } : parsePresets(there);
    if (!file) throw new Error('that file holds something other than presets');
    const sets =
      there === null ? { [DEFAULTS_SET]: {} } : { ...file.parameterSets };

    let changed = false;
    const text = (set) => JSON.stringify(set);
    for (const name of names) {
      const mine = text(presets[name]);
      const known = Object.hasOwn(sets, name);
      const touched =
        !Object.hasOwn(before, name) || text(before[name]) !== mine;
      if (known && (!touched || text(sets[name]) === mine)) continue;
      sets[name] = presets[name];
      changed = true;
    }
    for (const name of gone) {
      if (!Object.hasOwn(sets, name)) continue;
      delete sets[name];
      changed = true;
    }
    let content = null;
    if (changed) {
      content = JSON.stringify({ ...file, parameterSets: sets }, null, 4);
      await this.writeFile(path, content);
      this.noteOnDisk(path, content);
    }
    this.presets = presets;
    return content;
  }
}

/** @returns {{parameterSets: Object}|null} null when it is no presets file */
function parsePresets(text) {
  try {
    const file = JSON.parse(text);
    const sets = file?.parameterSets;
    return sets && typeof sets === 'object' && !Array.isArray(sets)
      ? file
      : null;
  } catch {
    return null;
  }
}
