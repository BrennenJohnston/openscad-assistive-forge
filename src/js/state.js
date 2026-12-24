/**
 * State Management - Simple pub/sub pattern
 * @license GPL-3.0-or-later
 */

import { announce, announceImmediate } from './announcer.js';
import { getAppPrefKey } from './storage-keys.js';
import { disableKeepingFocus } from './focus-trap.js';
import { STORAGE_LIMITS } from './validation-constants.js';

/**
 * Parameter History Manager for Undo/Redo functionality
 *
 * Undo-stack model: callers push the current state before making a change.
 * The undoStack holds prior snapshots; the redoStack holds snapshots
 * displaced by undo operations. The live application state is always
 * "ahead" of the undoStack top.
 */
export class ParameterHistory {
  constructor(maxSize = 50) {
    this.maxSize = maxSize;
    this.undoStack = [];
    this.redoStack = [];
  }

  /**
   * Record the current state before a change.
   * Clears the redo stack (new branch of history).
   * @param {Object} state - Parameter state to save
   */
  push(state) {
    this.undoStack.push(this.cloneState(state));
    this.redoStack = [];

    if (this.undoStack.length > this.maxSize) {
      this.undoStack.shift();
    }
  }

  /**
   * Undo — restore the most recent snapshot.
   * @param {Object} currentLiveState - The live application state (pushed onto redoStack)
   * @returns {Object|null} Previous state or null if nothing to undo
   */
  undo(currentLiveState) {
    if (!this.canUndo()) return null;
    this.redoStack.push(this.cloneState(currentLiveState));
    return this.undoStack.pop();
  }

  /**
   * Redo — re-apply the most recently undone state.
   * @param {Object} currentLiveState - The live application state (pushed onto undoStack)
   * @returns {Object|null} Next state or null if nothing to redo
   */
  redo(currentLiveState) {
    if (!this.canRedo()) return null;
    this.undoStack.push(this.cloneState(currentLiveState));
    return this.redoStack.pop();
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
  }

  getStats() {
    return {
      undoDepth: this.undoStack.length,
      redoDepth: this.redoStack.length,
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
    };
  }

  /**
   * Deep clone a state object
   * @param {Object} state - State to clone
   * @returns {Object} Cloned state
   */
  cloneState(state) {
    try {
      return JSON.parse(JSON.stringify(state));
    } catch (e) {
      console.warn(
        '[State] Could not serialize state, using shallow clone:',
        e
      );
      return { ...state };
    }
  }
}

export class StateManager {
  constructor(initialState) {
    this.state = initialState;
    this.subscribers = [];
    this.syncTimeout = null;
    this.saveTimeout = null;
    this.localStorageKey = getAppPrefKey('editor-draft');
    this.history = new ParameterHistory();
    this.isUndoRedo = false; // Flag to prevent recording during undo/redo
    this.historyEnabled = true; // Flag to disable during rendering
    this._announceTimeout = null;
    this._announceClearTimeout = null;
    this._createdAt = Date.now();
    this._urlRestoreConsumed = false;
    // A link's values are read by the first project load in a page and by
    // no other: the next project starts from its own defaults.
    this._urlParamsRead = false;
    // Asked at each draft save: the parameters the open project's panel
    // writes by itself.
    this.derivedParameters = null;
    // A project's panel with work of its own for Undo to bring back, what
    // each step of the history kept of it, and whether that panel is writing.
    this.historyPartner = null;
    // The settings and the panel's work as last saved in Saved Projects.
    this.savedPoint = null;
    // Asked at each save: what the open design's own panel keeps with it.
    this.panelWork = null;
    this.partnerWork = new WeakMap();
    this.quietWrites = 0;
    // The parameters the step last shown can set in the controls as they
    // stand; null when it needs the controls drawn again.
    this.setInPlace = null;
    // Whether a connected folder still lacks an edited file; null without one.
    this.unsavedFiles = null;
    // Called as hasUnsavedWork() may have changed.
    this.onUnsavedWork = null;
    // Goes up whenever something a render reads besides the parameters
    // changes: the source, the project files, the main file, the libraries.
    // A generated file is current only for the revision it was made from.
    // Kept outside `state` so it never reaches history, the link or a draft.
    this.renderInputsRevision = 0;
  }

  /** @returns {number} The revision of everything a render reads but the parameters. */
  getRenderInputsRevision() {
    return this.renderInputsRevision;
  }

  /** For render inputs that live outside the state, such as the libraries. */
  noteRenderInputsChanged() {
    this.renderInputsRevision += 1;
  }

  /**
   * Whether these updates change what a render reads. Project files always
   * count: their Map is changed in place and written back as the same object.
   * @param {Object} prev
   * @param {Object} updates
   * @returns {boolean}
   */
  updatesRenderInputs(prev, updates) {
    if ('projectFiles' in updates) return true;
    if (
      'mainFilePath' in updates &&
      updates.mainFilePath !== prev.mainFilePath
    ) {
      return true;
    }
    if ('uploadedFile' in updates) {
      const before = prev.uploadedFile;
      const after = updates.uploadedFile;
      return before?.content !== after?.content || before?.name !== after?.name;
    }
    return false;
  }

  subscribe(callback) {
    this.subscribers.push(callback);
    return () => {
      this.subscribers = this.subscribers.filter((cb) => cb !== callback);
    };
  }

  setState(updates) {
    const prevState = this.state;
    if (updates && this.updatesRenderInputs(prevState || {}, updates)) {
      this.renderInputsRevision += 1;
    }
    this.state = { ...this.state, ...updates };
    this.subscribers.forEach((cb) => cb(this.state, prevState));
    this.syncToURL();
    this.saveToLocalStorage();
  }

  getState() {
    return this.state;
  }

  isManifestProject() {
    return this.state.manifestOrigin !== null;
  }

  syncToURL() {
    // Debounce URL updates to avoid excessive history entries
    if (this.syncTimeout) {
      clearTimeout(this.syncTimeout);
    }

    this.syncTimeout = setTimeout(() => {
      this.performURLSync();
    }, 1000); // 1 second debounce
  }

  /**
   * True while an incoming link still carries a parameter payload nobody has
   * read yet. Writing in that window would serialize this session's
   * pre-restore values over the sender's, destroying the link.
   * @returns {boolean}
   */
  isURLRestorePending() {
    if (this._urlRestoreConsumed) {
      return false;
    }
    if (!hasURLParamPayload(window.location.hash)) {
      this._urlRestoreConsumed = true;
      return false;
    }
    // Backstop: several load paths set state.defaults without ever calling
    // loadFromURL(), and a payload nobody has read by now is one nobody will.
    // Without this the writer would stay silent for the rest of the session.
    if (Date.now() - this._createdAt > URL_RESTORE_GRACE_MS) {
      this._urlRestoreConsumed = true;
      return false;
    }
    return true;
  }

  /**
   * The parameters that differ from the loaded model's defaults. Short URLs
   * are the point: a link carries what the sender changed, nothing else.
   * @returns {Object|null} Non-default values, or null with nothing loaded
   */
  collectNonDefaultParameters() {
    if (!this.state.parameters || !this.state.defaults) {
      return null;
    }
    const nonDefaultParams = {};
    for (const [key, value] of Object.entries(this.state.parameters)) {
      if (this.state.defaults[key] !== value) {
        nonDefaultParams[key] = value;
      }
    }
    return nonDefaultParams;
  }

  /**
   * The fragment a shared link should carry so it opens with the values on
   * screen. Built by the same serializer the address bar uses, so a copied
   * link and the address bar can never mean different things.
   * @returns {string} `#v=1&params=...`, or '' when nothing differs
   */
  getShareFragment() {
    const nonDefaultParams = this.collectNonDefaultParameters();
    if (!nonDefaultParams) return '';
    return serializeURLParams(nonDefaultParams);
  }

  performURLSync() {
    // Only sync if we have parameters to save
    const nonDefaultParams = this.collectNonDefaultParameters();
    if (!nonDefaultParams) {
      return;
    }

    if (this.isURLRestorePending()) {
      return;
    }

    // Build URL hash, carrying any fragment keys that are not ours
    const currentHash = window.location.hash;
    const hash = serializeURLParams(nonDefaultParams, currentHash);

    // Update URL without triggering page reload. An empty hash is written as
    // an explicit path+query so the query string survives the clear.
    if (hash !== currentHash) {
      const nextUrl =
        hash === ''
          ? `${window.location.pathname}${window.location.search}`
          : hash;
      window.history.replaceState(null, '', nextUrl);
    }
  }

  async loadFromURL() {
    if (this._urlParamsRead) return null;
    this._urlParamsRead = true;
    const params = await deserializeURLParams();
    // The payload has now been read, however it turned out; the writer is free.
    this._urlRestoreConsumed = true;
    if (params && Object.keys(params).length > 0) {
      // Merge URL params with current parameters
      this.setState({
        parameters: { ...this.state.parameters, ...params },
      });
      return params;
    }
    return null;
  }

  /**
   * A project's panel names the parameters it writes by itself. They are no
   * change of the person's, so no draft is kept for them alone. The answer
   * is asked for at each save: it changes once the person has work of their
   * own in the panel.
   *
   * @param {(() => string[])|null} names - null when the panel has gone
   */
  setDerivedParameters(names) {
    this.derivedParameters = names;
  }

  saveToLocalStorage() {
    // Debounce saves to avoid excessive writes
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
    }

    this.saveTimeout = setTimeout(() => {
      this.performLocalStorageSave();
    }, 2000); // 2 second debounce
  }

  performLocalStorageSave() {
    // Check if localStorage is available
    if (!isLocalStorageAvailable()) {
      return;
    }

    // Only save if we have meaningful data
    if (!this.state.uploadedFile || !this.state.parameters) {
      return;
    }
    // A draft is worth a question on the next visit only once something
    // changed: a parameter away from its default, or an edit to the code or
    // to one of the project's other files.
    const defaults = this.state.defaults || {};
    const derived = new Set(this.derivedParameters?.() || []);
    const parameterChanged = Object.keys(defaults).some(
      (k) =>
        !derived.has(k) &&
        JSON.stringify(this.state.parameters[k]) !== JSON.stringify(defaults[k])
    );
    if (
      !parameterChanged &&
      this.state.sourceEdited !== true &&
      this.state.projectFilesEdited !== true
    ) {
      return;
    }

    try {
      const draft = {
        version: '1.0.0',
        timestamp: Date.now(),
        fileName: this.state.uploadedFile.name,
        fileContent: this.state.uploadedFile.content,
        parameters: this.state.parameters,
        defaults: this.state.defaults,
        manifestOrigin: this.state.manifestOrigin || null,
        mainFilePath: this.state.mainFilePath || null,
        panel: this.panelWork?.() ?? null,
      };

      // A project of several files needs them all to open again. Past the
      // draft budget, or when the browser refuses them, the draft keeps the
      // main file and says the others were left out.
      const files =
        this.state.projectFiles instanceof Map &&
        this.state.projectFiles.size > 0
          ? Object.fromEntries(this.state.projectFiles)
          : null;
      if (files) {
        const whole = JSON.stringify({ ...draft, projectFiles: files });
        if (whole.length <= STORAGE_LIMITS.MAX_DRAFT_SIZE) {
          try {
            localStorage.setItem(this.localStorageKey, whole);
            console.log('Draft saved to localStorage');
            return;
          } catch (error) {
            console.warn(
              'The draft with its project files did not fit; keeping the main file:',
              error
            );
          }
        }
        draft.projectFilesLeftOut = true;
      }

      localStorage.setItem(this.localStorageKey, JSON.stringify(draft));
      console.log('Draft saved to localStorage');
    } catch (error) {
      console.error('Failed to save draft to localStorage:', error);
      // Might be quota exceeded or other storage error
    }
  }

  async loadFromLocalStorage() {
    if (!isLocalStorageAvailable()) {
      return null;
    }

    try {
      const stored = localStorage.getItem(this.localStorageKey);
      if (!stored) return null;

      const draft = JSON.parse(stored);

      // Validate draft with Ajv
      const { validateDraftState } = await import('./validation-schemas.js');
      const isValid = validateDraftState(draft);
      if (!isValid) {
        console.warn(
          '[LocalStorage] Invalid draft state, clearing:',
          validateDraftState.errors
        );
        this.clearLocalStorage();
        return null;
      }

      // Check if draft is recent (within 7 days)
      const age = Date.now() - (draft.timestamp || 0);
      const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 days

      if (age > maxAge) {
        console.log('Draft is too old, ignoring');
        this.clearLocalStorage();
        return null;
      }

      console.log('Found draft from localStorage:', draft.fileName);
      return draft;
    } catch (error) {
      console.error('Failed to load draft from localStorage:', error);
      return null;
    }
  }

  clearLocalStorage() {
    if (!isLocalStorageAvailable()) {
      return;
    }

    try {
      localStorage.removeItem(this.localStorageKey);
      console.log('Draft cleared from localStorage');
    } catch (error) {
      console.error('Failed to clear localStorage:', error);
    }
  }

  /**
   * A project's panel (the Tactile Map Designer) keeps work the parameters do
   * not carry: each step of the history keeps it too, and Undo and Redo give
   * it back to the panel.
   *
   * `work()` is what a step keeps, which the panel never changes afterwards;
   * `settle()` records a change of its own not recorded yet; `holds()` says
   * whether a step's work and parameters are those in use, for what the panel
   * keeps; `own()` names the parameters the panel writes by itself;
   * `unsaved()` says whether it holds work that is no step of the history;
   * `restore()` takes a kept work back (none for a step from before the
   * panel) with the parameters of its step, and answers with the parameters
   * as they should be, the change in words, and whether the controls have to
   * be drawn again to show it.
   *
   * @param {{work: () => object, settle: () => void, holds: (work: object|undefined, parameters: Object) => boolean, own: () => string[], unsaved: () => boolean, restore: (work: object|undefined, parameters: Object) => {parameters: Object, said: string|null, redraw: boolean}}|null} partner - null when the panel has gone
   */
  setHistoryPartner(partner) {
    this.historyPartner = partner;
  }

  /**
   * Make a panel's own writes: no step of the person's, so none is recorded.
   * @param {Function} write
   */
  quietly(write) {
    this.quietWrites += 1;
    try {
      return write();
    } finally {
      this.quietWrites -= 1;
    }
  }

  /**
   * Record current parameter state to history
   * Call this before making parameter changes
   * @param {Object} [parameters] - The parameters before the change
   * @param {object} [work] - The panel's work before the change
   */
  recordParameterState(
    parameters = this.state.parameters,
    work = this.historyPartner?.work()
  ) {
    if (this.isUndoRedo || this.quietWrites || !this.historyEnabled) return;

    if (parameters && Object.keys(parameters).length > 0) {
      this.history.push(parameters);
      this.keepWork(this.history.undoStack, work);
      this.updateUndoRedoButtons();
    }
  }

  /** The step just put on a stack keeps the panel's work with it. */
  keepWork(stack, work) {
    if (work) this.partnerWork.set(stack[stack.length - 1], work);
  }

  /**
   * Have the panel record its last change, and leave out the steps that
   * changed nothing after all, such as a picture converted again as it was.
   */
  settleHistory() {
    const partner = this.historyPartner;
    if (!partner) return;
    partner.settle();
    const { undoStack } = this.history;
    for (let step = undoStack.at(-1); step; step = undoStack.at(-1)) {
      if (!partner.holds(this.partnerWork.get(step), step)) return;
      if (this.changedParameters(this.state.parameters, step).length) return;
      undoStack.pop();
      this.updateUndoRedoButtons();
    }
  }

  /**
   * Show a step of the history: its parameters, and the panel's work with it.
   * @param {Object} step - The parameters as the history kept them
   * @param {string} verb - What is announced: Undid or Redid
   * @returns {Object} The parameters now in use
   */
  showStep(step, verb) {
    const live = this.state.parameters;
    this.isUndoRedo = true;
    const back = this.historyPartner?.restore(this.partnerWork.get(step), step);
    const parameters = back?.parameters || step;
    this.setState({ parameters });

    const changed = this.changedParameters(live, parameters);
    this.setInPlace =
      back && !back.redraw && changed.length <= 1 ? changed : null;
    const [name] = changed;
    const value = parameters[name];
    const said =
      back?.said ||
      (name && `${name.replace(/_/g, ' ')} → ${value?.name ?? value}`);
    if (said) this.announceChange(`${verb}: ${said}`);

    this.updateUndoRedoButtons();
    this.isUndoRedo = false;

    return parameters;
  }

  /**
   * Update a single parameter value with history tracking
   * @param {string} name - Parameter name
   * @param {*} value - New value
   */
  updateParameter(name, value) {
    // Record current state before change (unless during undo/redo)
    if (!this.isUndoRedo && this.historyEnabled) {
      this.recordParameterState();
    }

    const newParameters = { ...this.state.parameters, [name]: value };
    this.setState({ parameters: newParameters });
    this.updateUndoRedoButtons();
  }

  /**
   * Undo last parameter change
   * @returns {Object|null} Previous parameters or null
   */
  undo() {
    this.settleHistory();
    const work = this.historyPartner?.work();
    const previousState = this.history.undo(this.state.parameters);
    if (!previousState) return null;
    this.keepWork(this.history.redoStack, work);
    return this.showStep(previousState, 'Undid');
  }

  /**
   * Redo previously undone parameter change
   * @returns {Object|null} Next parameters or null
   */
  redo() {
    this.settleHistory();
    const work = this.historyPartner?.work();
    const nextState = this.history.redo(this.state.parameters);
    if (!nextState) return null;
    this.keepWork(this.history.undoStack, work);
    return this.showStep(nextState, 'Redid');
  }

  /**
   * Check if undo is available
   * @returns {boolean}
   */
  canUndo() {
    return this.history.canUndo();
  }

  /**
   * Check if redo is available
   * @returns {boolean}
   */
  canRedo() {
    return this.history.canRedo();
  }

  /**
   * Whether closing the project would lose work: a change Undo can take
   * back, or work in the panel that is no step of it.
   * @returns {boolean}
   */
  hasUnsavedWork() {
    if (this.unsavedFiles?.()) return true;
    if (this.savedPoint && this.matchesSavedPoint()) return false;
    return this.canUndo() || Boolean(this.historyPartner?.unsaved());
  }

  /**
   * A design's own panel (the braille translation, the map maker) says what
   * a saved project and a draft keep of it, as plain data.
   * @param {(() => Object|null)|null} take - null when the panel has gone
   */
  setPanelWork(take) {
    this.panelWork = take;
  }

  /**
   * What a saved project keeps: the settings changed from the design's own,
   * and its panel's work. The other settings follow the design, so a linked
   * file edited elsewhere still decides them.
   * @returns {{parameters: Object, panel: Object|null}}
   */
  projectSettings() {
    const { parameters = {}, defaults = {} } = this.state;
    return {
      parameters: Object.fromEntries(
        Object.entries(parameters).filter(
          ([name, value]) =>
            JSON.stringify(value) !== JSON.stringify(defaults[name])
        )
      ),
      panel: this.panelWork?.() ?? null,
    };
  }

  /** The settings, and a panel's work, as they stand when a save starts. */
  projectPoint() {
    return {
      parameters: this.state.parameters,
      work: this.historyPartner?.work(),
      choices: this.historyPartner?.choices?.(),
    };
  }

  /**
   * The project was saved as it stood at `point`. Taken before the save, so
   * a change made while it worked stays unsaved.
   * @param {{parameters: Object, work: object|undefined}} point
   */
  markProjectSaved(point) {
    this.savedPoint = point;
    this.updateUndoRedoButtons();
  }

  /** Whether the settings, and a panel's work, are still as last saved. */
  matchesSavedPoint() {
    const { parameters, work, choices } = this.savedPoint;
    const partner = this.historyPartner;
    // What the panel writes by itself follows its work, compared below.
    const own = new Set(partner?.own() || []);
    const names = Object.keys({ ...parameters, ...this.state.parameters });
    if (
      names.some(
        (name) =>
          !own.has(name) &&
          JSON.stringify(parameters[name]) !==
            JSON.stringify(this.state.parameters[name])
      )
    )
      return false;
    return (
      !partner ||
      (partner.holds(work, parameters) &&
        JSON.stringify(choices) === JSON.stringify(partner.choices?.()))
    );
  }

  /**
   * Clear undo/redo history (e.g., on new file upload)
   */
  clearHistory() {
    this.history.clear();
    this.savedPoint = null;
    this.updateUndoRedoButtons();
  }

  /**
   * Enable/disable history recording (disable during rendering)
   * @param {boolean} enabled
   */
  setHistoryEnabled(enabled) {
    this.historyEnabled = enabled;
    this.updateUndoRedoButtons();
  }

  /**
   * Get history statistics
   * @returns {Object}
   */
  getHistoryStats() {
    return this.history.getStats();
  }

  /**
   * The names of the parameters that differ between two states, but those a
   * panel writes by itself.
   * @param {Object} prevState - Previous parameters
   * @param {Object} newState - New parameters
   * @returns {string[]}
   */
  changedParameters(prevState, newState) {
    const own = this.historyPartner?.own() || [];
    return Object.keys(newState).filter(
      (name) =>
        !own.includes(name) &&
        JSON.stringify(prevState[name]) !== JSON.stringify(newState[name])
    );
  }

  /**
   * Update undo/redo button states
   */
  updateUndoRedoButtons() {
    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');

    const canUndo = this.canUndo() && this.historyEnabled;
    const canRedo = this.canRedo() && this.historyEnabled;

    // Enable before disabling: the step that turns one button off (the last
    // change undone, say) turns its partner on, and a focused button that
    // disables itself hands focus to that partner rather than the page body.
    // The two stand side by side: a phone's drawer, whose head stays put as
    // its controls scroll, would scroll to its top for the hand-over.
    const still = { preventScroll: true };
    if (undoBtn && canUndo) undoBtn.disabled = false;
    if (redoBtn && canRedo) redoBtn.disabled = false;
    if (undoBtn && !canUndo)
      disableKeepingFocus(undoBtn, canRedo ? redoBtn : null, still);
    if (redoBtn && !canRedo)
      disableKeepingFocus(redoBtn, canUndo ? undoBtn : null, still);

    undoBtn?.setAttribute('aria-disabled', String(!canUndo));
    redoBtn?.setAttribute('aria-disabled', String(!canRedo));
    this.onUnsavedWork?.();
  }

  /**
   * Announce changes to screen readers via centralized announcer.
   * Delegates to shared announcer.js utility for consistent behavior.
   * @param {string} message
   * @param {boolean} debounce - Whether to debounce (for rapid updates like sliders)
   * @param {Object} [options] - As announce() takes them (its source)
   */
  announceChange(message, debounce = false, options) {
    // Debounced (default 350 ms) for rapid updates; immediate for discrete
    // actions. Options only when given: most callers name no source.
    const say = debounce ? announce : announceImmediate;
    if (options) say(message, options);
    else say(message);
  }
}

/**
 * The URL fragment is a `&`-joined key=value list. Our parameter payload owns
 * exactly these two keys; every other key in the fragment belongs to whoever
 * put it there and has to survive our writes.
 */
const URL_PARAM_HASH_KEYS = ['v', 'params'];

/**
 * How long after boot the writer keeps its hands off an unread payload.
 * @see StateManager#isURLRestorePending
 */
export const URL_RESTORE_GRACE_MS = 15000;

/**
 * Split a URL fragment into ordered [key, rawValue] pairs. A bare key (no `=`)
 * keeps a null value so it can be written back exactly as it arrived.
 * @param {string} hash - Fragment, with or without the leading '#'
 * @returns {Array<[string, string|null]>}
 */
function splitHashEntries(hash) {
  const raw = (hash || '').replace(/^#/, '');
  if (!raw) return [];
  return raw.split('&').map((entry) => {
    const eq = entry.indexOf('=');
    return eq === -1
      ? [entry, null]
      : [entry.slice(0, eq), entry.slice(eq + 1)];
  });
}

/**
 * Rebuild a fragment from ordered [key, rawValue] pairs.
 * @param {Array<[string, string|null]>} entries
 * @returns {string} Fragment including '#', or '' when there is nothing to write
 */
function joinHashEntries(entries) {
  if (entries.length === 0) return '';
  return `#${entries
    .map(([key, value]) => (value === null ? key : `${key}=${value}`))
    .join('&')}`;
}

/**
 * Check whether a fragment carries a parameter payload.
 * @param {string} hash
 * @returns {boolean}
 */
function hasURLParamPayload(hash) {
  return splitHashEntries(hash).some(([key]) => key === 'params');
}

/**
 * Serialize parameters to a URL hash, preserving fragment keys that are not
 * ours.
 * @param {Object} params - Parameters object
 * @param {string} [currentHash] - The fragment currently on the URL
 * @returns {string} URL hash string
 */
function serializeURLParams(params, currentHash = '') {
  const foreign = splitHashEntries(currentHash).filter(
    ([key]) => !URL_PARAM_HASH_KEYS.includes(key)
  );

  if (!params || Object.keys(params).length === 0) {
    return joinHashEntries(foreign);
  }

  try {
    const json = JSON.stringify(params);
    const encoded = encodeURIComponent(json);
    return joinHashEntries([['v', '1'], ['params', encoded], ...foreign]);
  } catch (error) {
    console.error('Failed to serialize URL params:', error);
    return joinHashEntries(foreign);
  }
}

/**
 * Deserialize parameters from URL hash
 * @returns {Object|null} Parameters object or null if invalid
 */
async function deserializeURLParams() {
  const hash = window.location.hash;
  if (!hash || !hash.includes('params=')) {
    return null;
  }

  try {
    // Extract params value from hash
    const match = hash.match(/params=([^&]*)/);
    if (!match) return null;

    const encoded = match[1];
    const json = decodeURIComponent(encoded);
    const params = JSON.parse(json);

    // Validate params with Ajv.
    // The schema only accepts scalar (string) values, so array-valued parameters
    // (e.g. nested tablet position data: [[x,y], ...]) must be partitioned out
    // before validation and merged back in afterward.
    // Widening urlParamValueSchema in validation-schemas.js to accept
    // array types natively would make this split unnecessary.
    const arrayParams = {};
    const scalarParams = {};
    for (const [k, v] of Object.entries(params)) {
      if (Array.isArray(v)) {
        arrayParams[k] = v;
      } else {
        scalarParams[k] = v;
      }
    }

    const { validateUrlParams } = await import('./validation-schemas.js');
    const validation = validateUrlParams(scalarParams);

    if (!validation.valid) {
      console.warn('[URL Params] Validation failed:', validation.errors);
      // Return sanitized scalars merged with array params.
      return { ...validation.sanitized, ...arrayParams };
    }

    return { ...scalarParams, ...arrayParams };
  } catch (error) {
    console.error('Failed to deserialize URL params:', error);
    return null;
  }
}

/**
 * Check if localStorage is available and working
 * @returns {boolean} True if localStorage is available
 */
function isLocalStorageAvailable() {
  try {
    const test = '__localStorage_test__';
    localStorage.setItem(test, test);
    localStorage.removeItem(test);
    return true;
  } catch (_e) {
    return false;
  }
}

// Initial state
const initialState = {
  uploadedFile: null,
  schema: null,
  parameters: {},
  defaults: {},
  rendering: false,
  lastRenderTime: null,
  // Format-agnostic generated output record.
  // { data: ArrayBuffer|string, format: string, stats: Object, paramsHash: string }
  generatedOutput: null,
  // Legacy aliases — readers should prefer generatedOutput when non-null.
  stl: null,
  stlStats: null,
  outputFormat: null,
  expandedGroups: [],
  error: null,
  // Libraries
  detectedLibraries: [], // Libraries detected in current .scad file
  enabledLibraries: [], // Libraries currently enabled
  // Manifest origin tracking (set when project loaded via ?manifest= link)
  manifestOrigin: null, // { url, name, author, loadedAt } or null
  // Path to the main .scad file within the project (set by handleFile)
  mainFilePath: null,
  // Project-native presets from sidecar JSON (behind project_presets flag)
  // { presetName: { param: value, ... }, ... } or null when unused
  projectPresets: null,
  // Identity of the currently loaded project presets (for staleness checks)
  // { mainFilePath: string, sidecarFiles: string[], loadedAt: number } or null
  projectPresetIdentity: null,
  // Project-scoped companion alias map (behind project_presets flag)
  // Map<presetName, { aliases|openingsPath, resolution }> or null
  projectCompanionMap: null,
};

export const stateManager = new StateManager(initialState);
