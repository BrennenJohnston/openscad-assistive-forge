/**
 * Display Options Controller
 *
 * Toggles visual helpers in the 3D preview: axes, edges overlay,
 * crosshairs, scale markers, and wireframe mode.  Persists each
 * toggle to localStorage, along with the edge overlay's segment budget.
 *
 * Operates on the PreviewManager's Three.js scene via a lazily
 * obtained reference — no direct Three.js import needed.
 *
 * @license GPL-3.0-or-later
 */

import { getAppPrefKey } from './storage-keys.js';
import {
  readScopedPref,
  writeScopedPref,
  getActiveUiNamespace,
} from './ui-scoped-prefs.js';
import { getUIModeController } from './ui-mode-controller.js';
import { announceImmediate } from './announcer.js';
import {
  buildAxisTickOverlay,
  resolveAxisMarkColor,
} from './axis-tick-overlay.js';
import { buildAxisLinesOverlay } from './axis-lines-overlay.js';

const PREF_PREFIX = 'display-';
/**
 * Forge defaults. Classic's differ for axes and axisMarks (the desktop's
 * out-of-the-box look: black axes with tick marks on) — those live in
 * ui-scoped-prefs.js NAMESPACE_DEFAULTS, which readScopedPref serves when
 * the Classic namespace has no saved value, so each interface keeps its
 * own saved copy of every toggle and neither can overwrite the other's.
 */
const DEFAULTS = {
  axes: false,
  edges: true,
  crosshairs: false,
  wireframe: false,
  axisMarks: false,
  // The model itself: off, the mesh hides so what lies under it (the
  // tactile map's paper on the reference overlay) can be read alone.
  model: true,
};

/**
 * Edge budget is a number, not a boolean, so it lives outside `DEFAULTS`
 * (whose loader coerces every value with `saved === 'true'`).
 */
const EDGE_BUDGET_PREF = 'edgeBudget';
/**
 * A tactile map is told apart by its levels' colors, and its symbols are so
 * small that their edge lines cover them. So Edges is a choice of its own on
 * a map, off until it is turned on there.
 */
const MAP_EDGES_PREF = 'edgesOnMaps';
const DEFAULT_EDGE_BUDGET = 75000;

/**
 * @typedef {'axes'|'edges'|'crosshairs'|'wireframe'|'axisMarks'|'model'} DisplayOption
 */

/**
 * @param {number|string} value
 * @returns {number} A non-negative integer budget, or the default.
 */
function _coerceEdgeBudget(value) {
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_EDGE_BUDGET;
}

/**
 * The edge geometry the edges overlay draws, clipped to a budget. Dense
 * models (keyguards, lithophanes) can produce hundreds of thousands of
 * segments, which both costs GPU memory and visually collapses the model into
 * a dark mass. When over budget the longest segments are kept: silhouettes
 * and structural lines survive while short tessellation facets on cylinders
 * and fillets are dropped. The Alt View's vector look draws the same lines.
 *
 * A big mesh's segments come from the preview's worker at 15 degrees. Another
 * angle is built here for a mesh of up to `buildUpTo` triangles (a 29,000
 * triangle model takes about 60 ms); a bigger one keeps the worker's.
 *
 * @param {Object} T - Three.js module reference
 * @param {Object} sourceGeometry - The mesh geometry to outline
 * @param {{budget: number, thresholdDeg?: number, buildUpTo?: number}}
 *   options - budget 0 keeps every segment
 * @returns {{geometry: Object, total: number, shown: number}}
 */
export function buildEdgeGeometry(
  T,
  sourceGeometry,
  { budget, thresholdDeg = 15, buildUpTo = 0 }
) {
  const position = sourceGeometry?.getAttribute?.('position');
  const triangles = Math.floor(
    (sourceGeometry?.index?.count ?? position?.count ?? 0) / 3
  );
  const buildHere = thresholdDeg !== 15 && triangles <= buildUpTo;
  // A big mesh's segments are computed in the preview's
  // worker and arrive on `userData`; until they do, the overlay is empty
  // rather than the page held for seconds. A small mesh takes three.js'
  // own EdgesGeometry here.
  const ready = buildHere ? null : sourceGeometry?.userData?.edgeSegments;
  if (ready) {
    const geo = new T.BufferGeometry();
    const total = sourceGeometry.userData.edgeTotal ?? ready.length / 6;
    const canClip = T.Float32BufferAttribute && budget > 0;
    let segments = ready;
    let shown = Math.floor(ready.length / 6);
    if (canClip && shown > budget) {
      const clipped = clipSegments(ready, budget);
      segments = clipped.segments;
      shown = clipped.shown;
    }
    geo.setAttribute('position', new T.Float32BufferAttribute(segments, 3));
    return { geometry: geo, total, shown };
  }
  if (!buildHere && sourceGeometry?.userData?.extrasPending) {
    return { geometry: new T.BufferGeometry(), total: 0, shown: 0 };
  }
  const edgesGeo = new T.EdgesGeometry(sourceGeometry, thresholdDeg);

  const edgePositions = edgesGeo.attributes?.position;
  const total = edgePositions ? Math.floor(edgePositions.count / 2) : 0;

  const canClip = T.BufferGeometry && T.Float32BufferAttribute;
  if (!total || budget <= 0 || total <= budget || !canClip) {
    return { geometry: edgesGeo, total, shown: total };
  }

  const src = edgePositions.array;
  const lengthsSq = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const a = i * 6;
    const dx = src[a + 3] - src[a];
    const dy = src[a + 4] - src[a + 1];
    const dz = src[a + 5] - src[a + 2];
    lengthsSq[i] = dx * dx + dy * dy + dz * dz;
  }

  // TypedArray.sort() is numeric by default. The cutoff is the length of
  // the shortest segment we can still afford to keep.
  const cutoff = lengthsSq.slice().sort()[total - budget];

  const kept = new Float32Array(budget * 6);
  let shown = 0;
  for (let i = 0; i < total && shown < budget; i++) {
    if (lengthsSq[i] < cutoff) continue;
    const a = i * 6;
    const o = shown * 6;
    for (let k = 0; k < 6; k++) kept[o + k] = src[a + k];
    shown++;
  }

  const clipped = new T.BufferGeometry();
  clipped.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      shown === budget ? kept : kept.subarray(0, shown * 6),
      3
    )
  );
  edgesGeo.dispose?.();
  return { geometry: clipped, total, shown };
}

/**
 * The longest `budget` segments of a set (the same rule the inline path
 * applies to three.js' segments).
 * @param {Float32Array} src - 6 numbers per segment
 * @param {number} budget
 * @returns {{segments: Float32Array, shown: number}}
 */
function clipSegments(src, budget) {
  const total = Math.floor(src.length / 6);
  const lengthsSq = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const a = i * 6;
    const dx = src[a + 3] - src[a];
    const dy = src[a + 4] - src[a + 1];
    const dz = src[a + 5] - src[a + 2];
    lengthsSq[i] = dx * dx + dy * dy + dz * dz;
  }
  const cutoff = lengthsSq.slice().sort()[total - budget];
  const kept = new Float32Array(budget * 6);
  let shown = 0;
  for (let i = 0; i < total && shown < budget; i++) {
    if (lengthsSq[i] < cutoff) continue;
    const a = i * 6;
    const o = shown * 6;
    for (let k = 0; k < 6; k++) kept[o + k] = src[a + k];
    shown++;
  }
  return {
    segments: shown === budget ? kept : kept.subarray(0, shown * 6),
    shown,
  };
}

const HUMAN_LABELS = {
  axes: 'Axes',
  edges: 'Edges',
  crosshairs: 'Crosshairs',
  wireframe: 'Wireframe',
  axisMarks: 'Axis distance markings',
  model: 'Model',
};

/**
 * DisplayOptionsController manages visual helper toggles in the 3D
 * preview scene.
 */
export class DisplayOptionsController {
  /**
   * @param {Object} [options]
   * @param {Function} [options.getPreviewManager] - () => PreviewManager
   * @param {Function} [options.getThree]          - () => THREE module ref
   */
  constructor(options = {}) {
    this.getPreviewManager = options.getPreviewManager || (() => null);
    this.getThree = options.getThree || (() => null);

    /** @type {Record<DisplayOption, boolean>} */
    this.state = { ...DEFAULTS };

    /** @type {boolean} Whether the model on show is a tactile map. */
    this._onMap = false;

    /** @type {number} Max edge segments to draw; 0 means unlimited. */
    this._edgeBudget = DEFAULT_EDGE_BUDGET;
    /** @type {{ total: number, shown: number }} Last edge overlay build. */
    this._edgeStats = { total: 0, shown: 0 };

    /** @type {Object|null} The PreviewManager we are currently subscribed to */
    this._connectedPm = null;
    /** @type {boolean} Re-entrancy guard for connectPreviewManager() */
    this._connecting = false;
    /** @type {Object|null} Three.js AxesHelper instance */
    this._axesOverlay = null;
    /** @type {Object|null} Three.js LineSegments for edges overlay */
    this._edgesOverlay = null;
    /** @type {Object|null} The crosshairs' lines */
    this._crosshairs = null;
    /** @type {{ group: Object, dispose: () => void }|null} Axis tick overlay */
    this._axisTickOverlay = null;
  }

  init() {
    this._loadPreferences();
    this._wireControls();
    this._syncControls();

    // The live swap: entering or leaving Classic crosses a
    // preference-namespace boundary, so the controller drops the old
    // interface's state and picks up the target's own saved copy.
    // Simplified<->Standard flips share the forge namespace and change
    // nothing here.
    this._lastNamespace = getActiveUiNamespace();
    getUIModeController().subscribe(() => {
      const ns = getActiveUiNamespace();
      if (ns === this._lastNamespace) return;
      this._lastNamespace = ns;
      this.reloadForNamespace();
    });

    // The PreviewManager does not exist until the first model loads, so this
    // is usually a no-op here; file-handler.js connects us once it is built.
    if (!this.connectPreviewManager()) {
      this._applyAll();
    }
  }

  /**
   * Re-read every display option from the (new) active namespace and apply
   * only what actually changed — scene overlays, checkboxes, and one
   * display-option-change event per changed option so the View menu, the
   * Classic camera bar and the drawer all agree (a surface that only learns
   * about its own clicks would lie). Deliberately silent: the mode switch
   * already announces itself, and two or three toggle announcements would
   * talk over it.
   */
  reloadForNamespace() {
    const before = { ...this.state };
    const budgetBefore = this._edgeBudget;
    this._loadPreferences();
    this._syncControls();

    for (const key of Object.keys(this.state)) {
      if (this.state[key] === before[key]) continue;
      this._apply(key);
      if (key === 'edges') this._updateEdgeBudgetStatus();
      document.dispatchEvent(
        new CustomEvent('display-option-change', {
          detail: { option: key, enabled: this.state[key] },
        })
      );
    }
    if (this._edgeBudget !== budgetBefore && this.state.edges) {
      this._apply('edges');
      this._updateEdgeBudgetStatus();
    }
  }

  /**
   * The model on show is a tactile map, or is one no longer: Edges takes the
   * choice made for that kind of model, said by no one.
   * @param {boolean} onMap
   */
  setOnMap(onMap) {
    if (this._onMap === Boolean(onMap)) return;
    this._onMap = Boolean(onMap);
    this.reloadForNamespace();
  }

  /**
   * Subscribe to the PreviewManager's post-load event so overlays (edges,
   * wireframe) are rebuilt whenever a model is loaded, and to its theme
   * change event so the axis tick overlay and the edges overlay pick
   * up new theme colors.
   *
   * Idempotent and safe to call at any time: the PreviewManager is created
   * lazily on first file load, long after `init()` runs.
   *
   * @param {Object} [pm] - PreviewManager; defaults to the injected getter.
   * @returns {boolean} True if a new manager was connected (state applied).
   */
  connectPreviewManager(pm = this.getPreviewManager()) {
    if (!pm || pm === this._connectedPm || this._connecting) return false;

    this._connecting = true;
    try {
      this._unsubscribeFrom(this._connectedPm);
      this._connectedPm = pm;

      if (pm.addPostLoadListener) {
        if (!this._boundRefresh) {
          this._boundRefresh = () => this.refreshOverlays();
        }
        pm.addPostLoadListener(this._boundRefresh);
      }
      if (pm.addThemeChangeListener) {
        if (!this._boundThemeRefresh) {
          this._boundThemeRefresh = () => this.refreshThemeSensitiveOverlays();
        }
        pm.addThemeChangeListener(this._boundThemeRefresh);
      }
      // The axis overlays are functions of the camera distance (the
      // desktop's showScalemarkers rebuilds per frame; ours rebuild when
      // the zoom actually moves). Orbit and pan keep the target distance,
      // so this only fires real rebuilds while zooming.
      if (pm.controls?.addEventListener) {
        if (!this._boundZoomRefresh) {
          this._boundZoomRefresh = () => this._queueZoomRebuild();
        }
        pm.controls.addEventListener('change', this._boundZoomRefresh);
      }

      this._applyAll();
    } finally {
      this._connecting = false;
    }
    return true;
  }

  /** @param {Object|null} pm @private */
  _unsubscribeFrom(pm) {
    if (!pm) return;
    if (pm.removePostLoadListener && this._boundRefresh) {
      pm.removePostLoadListener(this._boundRefresh);
    }
    if (pm.removeThemeChangeListener && this._boundThemeRefresh) {
      pm.removeThemeChangeListener(this._boundThemeRefresh);
    }
    if (pm.controls?.removeEventListener && this._boundZoomRefresh) {
      pm.controls.removeEventListener('change', this._boundZoomRefresh);
    }
  }

  /**
   * Camera distance to the orbit target — desktop `Camera::zoomValue()`,
   * the number every axis overlay dimension derives from.
   * @param {Object} pm
   * @returns {number|null}
   * @private
   */
  _cameraDistanceMm(pm) {
    const cam = pm?.camera;
    if (!cam?.position) return null;
    const target = pm?.controls?.target;
    const base =
      target && typeof cam.position.distanceTo === 'function'
        ? cam.position.distanceTo(target)
        : typeof cam.position.length === 'function'
          ? cam.position.length()
          : null;
    if (base == null) return null;
    // Orthographic zoom scales the frustum, not the position — desktop's
    // one viewer_distance drives both projections, so the effective
    // distance here is the base divided by that zoom (zoom 2 ≙ half the
    // visible world ≙ half the distance).
    if (pm.getProjectionMode?.() === 'orthographic' && pm.orthoCamera) {
      return base / (pm.orthoCamera.zoom || 1);
    }
    return base;
  }

  /** Coalesce controls 'change' bursts to one rebuild check per frame. @private */
  _queueZoomRebuild() {
    if (this._zoomRebuildQueued) return;
    this._zoomRebuildQueued = true;
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (fn) => setTimeout(fn, 16);
    raf(() => {
      this._zoomRebuildQueued = false;
      this._rebuildForZoom();
    });
  }

  /** @private */
  _rebuildForZoom() {
    const pm = this.getPreviewManager();
    if (!pm?.scene) return;
    const distance = this._cameraDistanceMm(pm);
    if (!distance) return;
    this._placeCrosshairs(pm);
    // 0.5% is invisible at these sizes; anything larger re-derives the
    // whole overlay from the new distance, exactly as the desktop would.
    const stale = (built) =>
      typeof built === 'number' && Math.abs(distance - built) / built >= 0.005;
    if (this.state.axisMarks && stale(this._axisTickOverlay?.distanceMm)) {
      this._tearDownAxisTickOverlay();
      this._applyAxisMarks(pm);
    }
    if (this.state.axes && stale(this._axesOverlay?.distanceMm)) {
      this._tearDownAxesOverlay();
      this._applyAxes(pm);
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** @param {DisplayOption} option */
  toggle(option) {
    if (!(option in this.state)) return;
    this.set(option, !this.state[option]);
  }

  /**
   * @param {DisplayOption} option
   * @param {boolean} enabled
   */
  set(option, enabled, { announce = true } = {}) {
    if (!(option in this.state)) return;
    this.state[option] = enabled;
    this._savePref(option, enabled);
    this._apply(option);
    this._syncCheckbox(option);
    if (option === 'edges') this._updateEdgeBudgetStatus();

    // Several surfaces show the same flag — the View menu, the Classic 3D
    // view toolbar, the camera panel. Without this they only learned about
    // their own clicks, so toggling from the menu left the toolbar button's
    // aria-pressed stale and a screen reader reporting the wrong state.
    document.dispatchEvent(
      new CustomEvent('display-option-change', {
        detail: { option, enabled },
      })
    );

    // Silent only for the Classic first-entry stamp: two or three of these in
    // one go would talk over the mode change the user actually asked for. Every
    // user-driven call still speaks.
    if (!announce) return;
    const label =
      HUMAN_LABELS[option] || option.charAt(0).toUpperCase() + option.slice(1);
    announceImmediate(`${label} ${enabled ? 'shown' : 'hidden'}`);
  }

  /** @param {DisplayOption} option  @returns {boolean} */
  get(option) {
    return !!this.state[option];
  }

  /**
   * Re-apply overlays after the mesh changes (call from main.js
   * after a successful render).
   */
  refreshOverlays() {
    // A manager connected for the first time here has already had every
    // overlay applied, so rebuilding them again would be wasted work.
    if (this.connectPreviewManager()) return;
    this._apply('edges');
    this._apply('wireframe');
    // A new mesh arrives visible; a hidden model stays hidden.
    this._apply('model');
    // Any path that replaces or clears scene content loses axes and ticks,
    // so they are re-applied here along with what a mesh swap invalidates.
    // Both are idempotent re-adds (getObjectByName guards), so the common
    // case costs nothing.
    this._apply('axes');
    this._apply('axisMarks');
  }

  /** @returns {number} Max edge segments drawn; 0 means unlimited. */
  getEdgeBudget() {
    return this._edgeBudget;
  }

  /**
   * Set the maximum number of edge segments the overlay may draw. When the
   * model has more, the longest (most structurally prominent) ones win.
   * @param {number|string} value - Segment cap, or 0 for unlimited.
   */
  setEdgeBudget(value) {
    this._edgeBudget = _coerceEdgeBudget(value);
    writeScopedPref(
      getAppPrefKey(PREF_PREFIX + EDGE_BUDGET_PREF),
      String(this._edgeBudget)
    );
    this._syncEdgeBudgetSelect();
    this._apply('edges');
    this._updateEdgeBudgetStatus();
    announceImmediate(this._describeEdgeStats());
  }

  /**
   * Re-apply theme-sensitive overlays. The axis tick overlay reads its
   * color from the active theme's `--color-text-primary` token at
   * build time, and the edges overlay reads the theme's edge color from
   * PREVIEW_COLORS, so a theme switch rebuilds both to stay legible.
   */
  refreshThemeSensitiveOverlays() {
    if (this.state.edges) {
      this._apply('edges');
    }
    if (this.state.axisMarks) {
      // Rebuild from scratch so the new theme color is applied.
      this._tearDownAxisTickOverlay();
      this._apply('axisMarks');
    }
    if (this.state.axes) {
      // The axis lines resolve the same theme color as the ticks,
      // so they rebuild on the same events.
      this._tearDownAxesOverlay();
      this._apply('axes');
    }
    if (this.state.crosshairs) this._apply('crosshairs');
  }

  // ---------------------------------------------------------------------------
  // Preference persistence
  // ---------------------------------------------------------------------------

  _loadPreferences() {
    for (const key of Object.keys(DEFAULTS)) {
      const saved = readScopedPref(this._prefKey(key));
      if (saved !== null) this.state[key] = saved === 'true';
      else this.state[key] = this._mapEdges(key) ? false : DEFAULTS[key];
    }
    const savedBudget = readScopedPref(
      getAppPrefKey(PREF_PREFIX + EDGE_BUDGET_PREF)
    );
    this._edgeBudget =
      savedBudget !== null
        ? _coerceEdgeBudget(savedBudget)
        : DEFAULT_EDGE_BUDGET;
  }

  /** @param {string} key @param {boolean} val */
  _savePref(key, val) {
    writeScopedPref(this._prefKey(key), String(val));
  }

  /** Whether an option is Edges on a map, which has its own choice. */
  _mapEdges(key) {
    return key === 'edges' && this._onMap;
  }

  /** @param {string} key */
  _prefKey(key) {
    return getAppPrefKey(
      PREF_PREFIX + (this._mapEdges(key) ? MAP_EDGES_PREF : key)
    );
  }

  // ---------------------------------------------------------------------------
  // DOM control wiring
  // ---------------------------------------------------------------------------

  _wireControls() {
    for (const key of Object.keys(DEFAULTS)) {
      const cb = document.getElementById(`display-${key}`);
      if (cb) {
        cb.addEventListener('change', (e) => {
          this.set(
            /** @type {DisplayOption} */ (key),
            /** @type {HTMLInputElement} */ (e.target).checked
          );
        });
      }
    }

    const budgetSelect = document.getElementById('edgeBudgetSelect');
    if (budgetSelect) {
      budgetSelect.addEventListener('change', (e) => {
        this.setEdgeBudget(/** @type {HTMLSelectElement} */ (e.target).value);
      });
    }
  }

  _syncControls() {
    this._syncCheckboxes();
    this._syncEdgeBudgetSelect();
    this._updateEdgeBudgetStatus();
  }

  _syncCheckboxes() {
    for (const key of Object.keys(this.state)) {
      this._syncCheckbox(key);
    }
  }

  /** @param {string} key */
  _syncCheckbox(key) {
    const cb = /** @type {HTMLInputElement|null} */ (
      document.getElementById(`display-${key}`)
    );
    if (cb) cb.checked = this.state[key];
  }

  _syncEdgeBudgetSelect() {
    const select = /** @type {HTMLSelectElement|null} */ (
      document.getElementById('edgeBudgetSelect')
    );
    if (select) select.value = String(this._edgeBudget);
  }

  /**
   * Human-readable summary of the last edge overlay build, used for both
   * the drawer readout and the screen-reader announcement.
   * @returns {string}
   */
  _describeEdgeStats() {
    if (!this.state.edges) return 'Edges hidden';
    const { total, shown } = this._edgeStats;
    if (!total) return 'No model loaded';
    if (shown >= total) {
      return `Showing all ${total.toLocaleString()} edges`;
    }
    return `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} edges`;
  }

  _updateEdgeBudgetStatus() {
    const status = document.getElementById('edgeBudgetStatus');
    if (status) status.textContent = this._describeEdgeStats();
  }

  // ---------------------------------------------------------------------------
  // Scene manipulation
  // ---------------------------------------------------------------------------

  _applyAll() {
    for (const key of Object.keys(this.state)) {
      this._apply(key);
    }
  }

  /** @param {string} option */
  _apply(option) {
    const pm = this.getPreviewManager();
    if (!pm?.scene) return;
    // Self-heal if a manager appeared (or was replaced) through a path that
    // never called connectPreviewManager(). The guard keeps the _applyAll()
    // inside connectPreviewManager() from bouncing back here.
    if (pm !== this._connectedPm && !this._connecting) {
      this.connectPreviewManager(pm);
      return;
    }

    switch (option) {
      case 'axes':
        this._applyAxes(pm);
        break;
      case 'edges':
        this._applyEdges(pm);
        break;
      case 'crosshairs':
        this._applyCrosshairs(pm);
        break;
      case 'wireframe':
        this._applyWireframe(pm);
        break;
      case 'axisMarks':
        this._applyAxisMarks(pm);
        break;
      case 'model':
        this._applyModel(pm);
        break;
    }
  }

  _applyAxisMarks(pm) {
    const T = this.getThree();
    if (!T) return;

    if (this.state.axisMarks) {
      if (!this._axisTickOverlay) {
        try {
          this._axisTickOverlay = buildAxisTickOverlay(T, {
            themeKey: pm.currentTheme,
            distanceMm: this._cameraDistanceMm(pm) ?? undefined,
          });
        } catch (err) {
          // Not just log and return: then the option would read as on, the
          // camera-bar button as pressed, and nothing would be drawn. If the
          // overlay cannot be built, the control has to stop claiming
          // otherwise.
          console.error(
            '[DisplayOptions] Failed to build axis tick overlay:',
            err
          );
          this.state.axisMarks = false;
          // Deliberately not persisted: writing the preference off here would
          // turn the overlay off for good after one failed build. In-memory
          // off keeps the controls honest for this session; the saved
          // preference stays intact so the next session (or a manual
          // re-toggle) retries the build.
          this._syncCheckbox('axisMarks');
          document.dispatchEvent(
            new CustomEvent('display-option-change', {
              detail: { option: 'axisMarks', enabled: false },
            })
          );
          announceImmediate('Axis distance markings are unavailable');
          return;
        }
      }
      const group = this._axisTickOverlay.group;
      if (group && !pm.scene.getObjectByName(group.name)) {
        pm.scene.add(group);
      }
    } else {
      this._tearDownAxisTickOverlay();
    }
  }

  _tearDownAxisTickOverlay() {
    if (!this._axisTickOverlay) return;
    const pm = this.getPreviewManager();
    if (pm?.scene && this._axisTickOverlay.group) {
      pm.scene.remove(this._axisTickOverlay.group);
    }
    try {
      this._axisTickOverlay.dispose?.();
    } catch (err) {
      console.warn('[DisplayOptions] Axis tick overlay dispose error:', err);
    }
    this._axisTickOverlay = null;
  }

  _applyAxes(pm) {
    const T = this.getThree();
    if (this.state.axes) {
      if (!this._axesOverlay && T) {
        // Was AxesHelper(50): positive halves only, and 50mm short of where
        // the tick overlay puts its outermost marks, so ticks at -200..-50
        // and +100..+200 had no line under them at all.
        this._axesOverlay = buildAxisLinesOverlay(T, {
          themeKey: pm.currentTheme,
          distanceMm: this._cameraDistanceMm(pm) ?? undefined,
        });
      }
      if (this._axesOverlay && !pm.scene.getObjectByName('__displayAxes')) {
        pm.scene.add(this._axesOverlay.group);
      }
    } else if (this._axesOverlay) {
      pm.scene.remove(this._axesOverlay.group);
    }
    this._syncAxisTriad(pm);
  }

  _tearDownAxesOverlay() {
    if (!this._axesOverlay) return;
    const pm = this.getPreviewManager();
    if (pm?.scene) {
      pm.scene.remove(this._axesOverlay.group);
    }
    this._axesOverlay.dispose?.();
    this._axesOverlay = null;
  }

  /**
   * The corner triad follows the Axes toggle exactly as the desktop's
   * smallaxes follow Show Axes, and its letters wear the same
   * scheme-resolved color as the axis lines and ticks.
   * @param {Object} pm
   * @private
   */
  _syncAxisTriad(pm) {
    if (typeof pm?.setAxisTriad !== 'function') return;
    pm.setAxisTriad({
      visible: this.state.axes,
      letterColorHex: resolveAxisMarkColor(pm.currentTheme).hex,
    });
  }

  _applyEdges(pm) {
    const T = this.getThree();
    this._removeEdgesOverlay();
    this._edgeStats = { total: 0, shown: 0 };

    if (this.state.edges && pm.mesh?.geometry && T) {
      const edgesGeo = this._buildEdgeGeometry(T, pm.mesh.geometry);
      const mat = new T.LineBasicMaterial({
        color:
          typeof pm.getThemeEdgeColor === 'function'
            ? pm.getThemeEdgeColor()
            : 0x333333,
      });
      this._edgesOverlay = new T.LineSegments(edgesGeo, mat);
      this._edgesOverlay.name = '__displayEdges';
      // Parented to the mesh so it inherits every transform (recenter,
      // auto-bed, rotation centering); a scene-parented copy of the transform
      // would desync whenever the mesh moved afterwards.
      pm.mesh.add(this._edgesOverlay);
    }

    this._updateEdgeBudgetStatus();
  }

  /**
   * Build the edge geometry for `sourceGeometry`, clipped to the current
   * edge budget (see buildEdgeGeometry), and keep its counts for the
   * budget's status line.
   *
   * @param {Object} T - Three.js module reference
   * @param {Object} sourceGeometry - The mesh geometry to outline
   * @returns {Object} A BufferGeometry of line segments
   * @private
   */
  _buildEdgeGeometry(T, sourceGeometry) {
    const built = buildEdgeGeometry(T, sourceGeometry, {
      budget: this._edgeBudget,
    });
    this._edgeStats = { total: built.total, shown: built.shown };
    return built.geometry;
  }

  /** Detach and dispose the edges overlay (parented to the mesh). */
  _removeEdgesOverlay() {
    if (!this._edgesOverlay) return;
    this._edgesOverlay.parent?.remove(this._edgesOverlay);
    this._edgesOverlay.geometry?.dispose();
    this._edgesOverlay.material?.dispose();
    this._edgesOverlay = null;
  }

  /**
   * Four short diagonals through the point the camera turns on, as the
   * desktop draws them: an eighth of the camera's distance to each side.
   * Lines a fixed meter long passed behind the camera, and none was drawn.
   * @param {Object} pm
   * @private
   */
  _applyCrosshairs(pm) {
    this._removeCrosshairs();
    const T = this.getThree();
    if (!this.state.crosshairs || !T) return;

    const points = [];
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) points.push(-x, -y, -1, x, y, 1);
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    // Drawn over the model: the point is inside it as often as not.
    const material = new T.LineBasicMaterial({
      color: resolveAxisMarkColor(pm.currentTheme).hex,
      depthTest: false,
      transparent: true,
    });
    this._crosshairs = new T.LineSegments(geometry, material);
    this._crosshairs.name = '__displayCrosshairs';
    this._crosshairs.renderOrder = 10;
    this._placeCrosshairs(pm);
    pm.scene.add(this._crosshairs);
  }

  /** The cross follows the point the camera turns on, and the zoom. @private */
  _placeCrosshairs(pm) {
    if (!this._crosshairs) return;
    const target = pm.controls?.target;
    if (target) this._crosshairs.position.copy(target);
    const reach = (this._cameraDistanceMm(pm) ?? 200) / 8;
    this._crosshairs.scale.set(reach, reach, reach);
  }

  /** @private */
  _removeCrosshairs() {
    if (!this._crosshairs) return;
    this._crosshairs.parent?.remove(this._crosshairs);
    this._crosshairs.geometry.dispose();
    this._crosshairs.material.dispose();
    this._crosshairs = null;
  }

  _applyWireframe(pm) {
    if (pm.mesh?.material) {
      pm.mesh.material.wireframe = !!this.state.wireframe;
    }
  }

  _applyModel(pm) {
    if (pm.mesh) {
      pm.mesh.visible = !!this.state.model;
    }
  }

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  dispose() {
    const pm = this.getPreviewManager();
    this._unsubscribeFrom(this._connectedPm || pm);
    this._connectedPm = null;
    if (pm?.scene) {
      if (this._axesOverlay) pm.scene.remove(this._axesOverlay.group);
    }
    if (typeof pm?.setAxisTriad === 'function') {
      pm.setAxisTriad({ visible: false });
    }
    this._removeEdgesOverlay();
    this._removeCrosshairs();
    this._tearDownAxisTickOverlay();
    this._axesOverlay?.dispose?.();
    this._axesOverlay = null;
    this._boundRefresh = null;
    this._boundThemeRefresh = null;
    this._boundZoomRefresh = null;
  }
}

// Singleton
let instance = null;

/** @param {Object} [options] @returns {DisplayOptionsController} */
export function getDisplayOptionsController(options = {}) {
  if (!instance) instance = new DisplayOptionsController(options);
  return instance;
}

/**
 * The controller once the app has made it, else null. A panel that only
 * reads and sets an option calls this, so it never makes one without the
 * app's options.
 *
 * @returns {DisplayOptionsController|null}
 */
export function existingDisplayOptionsController() {
  return instance;
}

export function resetDisplayOptionsController() {
  if (instance) instance.dispose();
  instance = null;
}
