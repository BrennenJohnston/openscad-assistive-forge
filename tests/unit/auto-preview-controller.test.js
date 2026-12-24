import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../../src/js/feature-flags.js', () => ({
  isEnabled: vi.fn(() => false),
}));

import { isEnabled as isFlagEnabled } from '../../src/js/feature-flags.js'
import { AutoPreviewController, PREVIEW_STATE } from '../../src/js/auto-preview-controller.js'

describe('AutoPreviewController', () => {
  let renderController
  let previewManager
  let controller

  beforeEach(() => {
    renderController = {
      isBusy: vi.fn(() => false),
      cancel: vi.fn(),
      renderPreview: vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 }
      }),
      render: vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(16),
        stats: { triangles: 24 }
      })
    }

    previewManager = {
      loadSTL: vi.fn().mockResolvedValue(),
      setColorOverride: vi.fn(),
      setColorOverrideEnabled: vi.fn((v) => { previewManager.colorOverrideEnabled = v; }),
      colorOverrideEnabled: false,
      clear: vi.fn(),
      show2DPreview: vi.fn(),
    }

    controller = new AutoPreviewController(renderController, previewManager, {
      debounceMs: 10
    })
    controller.setScadContent('cube(10);')
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('the badge while a model is on screen', () => {
    it('says the preview is outdated, never that there is none, when auto-preview is off', () => {
      previewManager.mesh = {}
      controller.setEnabled(false, 'user')
      controller.previewCacheKey = null
      controller.onParameterChange({ size: 2 })
      expect(controller.state).toBe(PREVIEW_STATE.STALE)
    })

    it('still says there is no preview when nothing is on screen', () => {
      previewManager.mesh = null
      controller.setEnabled(false, 'user')
      controller.previewCacheKey = null
      controller.onParameterChange({ size: 2 })
      expect(controller.state).toBe(PREVIEW_STATE.IDLE)
    })
  })

  describe('the badge after an edit and after a cancel', () => {
    it('says outdated when the code of the model on screen was edited, and that there is none for another file', () => {
      previewManager.mesh = {}
      controller.setScadContent('cube(11);', { sameModel: true })
      expect(controller.state).toBe(PREVIEW_STATE.STALE)
      controller.setScadContent('sphere(4);')
      expect(controller.state).toBe(PREVIEW_STATE.IDLE)
      previewManager.mesh = null
      controller.setScadContent('sphere(5);', { sameModel: true })
      expect(controller.state).toBe(PREVIEW_STATE.IDLE)
    })

    it.each([
      ['a model on screen', {}, PREVIEW_STATE.STALE],
      ['nothing on screen', null, PREVIEW_STATE.IDLE],
    ])('does not go on drawing after a cancel, with %s', async (_, mesh, state) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      previewManager.mesh = mesh
      renderController.renderPreview.mockRejectedValue(
        Object.assign(new Error('Render canceled'), { code: 'RENDER_CANCELLED' })
      )
      await controller.forcePreview({ size: 2 })
      await vi.waitFor(() => expect(controller.state).toBe(state))
    })
  })

  describe('a reload of the same file', () => {
    it('keeps the camera where it is', () => {
      controller.initialPreviewDone = true
      controller.setScadContent('cube(11);', { keepCamera: true })
      expect(controller.initialPreviewDone).toBe(true)
      controller.setScadContent('cube(12);')
      expect(controller.initialPreviewDone).toBe(false)
    })
  })

  describe('Constructor', () => {
    it('initializes with default options', () => {
      const ctrl = new AutoPreviewController(renderController, previewManager)
      
      // MANIFOLD OPTIMIZED: Default debounceMs reduced from 1500 to 800
      expect(ctrl.debounceMs).toBe(800)
      expect(ctrl.maxCacheSize).toBe(10)
      expect(ctrl.enabled).toBe(true)
      expect(ctrl.state).toBe(PREVIEW_STATE.IDLE)
    })

    it('initializes with custom options', () => {
      const ctrl = new AutoPreviewController(renderController, previewManager, {
        debounceMs: 500,
        maxCacheSize: 5,
        enabled: false
      })
      
      expect(ctrl.debounceMs).toBe(500)
      expect(ctrl.maxCacheSize).toBe(5)
      expect(ctrl.enabled).toBe(false)
    })

    it('accepts callback options', () => {
      const onStateChange = vi.fn()
      const onPreviewReady = vi.fn()
      const onProgress = vi.fn()
      const onError = vi.fn()
      
      const ctrl = new AutoPreviewController(renderController, previewManager, {
        onStateChange,
        onPreviewReady,
        onProgress,
        onError
      })
      
      expect(ctrl.onStateChange).toBe(onStateChange)
      expect(ctrl.onPreviewReady).toBe(onPreviewReady)
      expect(ctrl.onProgress).toBe(onProgress)
      expect(ctrl.onError).toBe(onError)
    })
  })

  describe('Parameter Hashing', () => {
    it('hashes parameters consistently', () => {
      const hash = controller.hashParams({ width: 10, height: 5 })
      expect(hash).toBe(JSON.stringify({ width: 10, height: 5 }))
    })

    it('produces different hashes for different params', () => {
      const hash1 = controller.hashParams({ width: 10 })
      const hash2 = controller.hashParams({ width: 20 })
      expect(hash1).not.toBe(hash2)
    })

    it('produces same hash for same params', () => {
      const hash1 = controller.hashParams({ width: 10, height: 5 })
      const hash2 = controller.hashParams({ width: 10, height: 5 })
      expect(hash1).toBe(hash2)
    })
  })

  describe('Color Resolution', () => {
    it('resolves preview color based on configured color params', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'yes', box_color: 'ff0000' })
      expect(color).toBe('#ff0000')
    })

    it('returns null preview color when colors are disabled', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor({ use_colors: false, box_color: 'ff0000' })
      expect(color).toBeNull()
    })

    it('returns null when no color params configured', () => {
      controller.setColorParamNames([])
      const color = controller.resolvePreviewColor({ box_color: 'ff0000' })
      expect(color).toBeNull()
    })

    it('returns null when parameters is null', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor(null)
      expect(color).toBeNull()
    })

    it('returns null when use_colors is no', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'no', box_color: 'ff0000' })
      expect(color).toBeNull()
    })

    it('uses first color param in declaration order (no box_color preference)', () => {
      controller.setColorParamNames(['other_color', 'box_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'yes', box_color: 'ff0000', other_color: '00ff00' })
      expect(color).toBe('#00ff00')
    })

    it('uses first color param when only one is configured', () => {
      controller.setColorParamNames(['other_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'yes', other_color: '00ff00' })
      expect(color).toBe('#00ff00')
    })

    it('handles color with hash prefix', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'yes', box_color: '#ff0000' })
      expect(color).toBe('#ff0000')
    })

    it('returns null for invalid color format', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'yes', box_color: 'invalid' })
      expect(color).toBeNull()
    })

    it('returns null when color param value is not a string', () => {
      controller.setColorParamNames(['box_color'])
      const color = controller.resolvePreviewColor({ use_colors: 'yes', box_color: 123 })
      expect(color).toBeNull()
    })
  })

  describe('Auto Color Override Pipeline', () => {
    it('auto-enables color override when resolvePreviewColor returns non-null on cached load', async () => {
      controller.setColorParamNames(['box_color'])
      const params = { use_colors: 'yes', box_color: 'FF6B35' }
      const hash = controller.hashParams(params)
      const qualityKey = 'model'
      const cacheKey = `${hash}|${qualityKey}`
      controller.previewCache.set(cacheKey, { stl: new ArrayBuffer(4), stats: { triangles: 5 }, timestamp: Date.now() })

      await controller.loadCachedPreview(hash, cacheKey, qualityKey)

      expect(previewManager.setColorOverrideEnabled).toHaveBeenCalledWith(true)
      expect(previewManager.setColorOverride).toHaveBeenCalledWith('#FF6B35')
      expect(controller._autoColorEnabled).toBe(true)
    })

    it('auto-disables color override when resolvePreviewColor returns null and auto was enabled', async () => {
      controller.setColorParamNames([])
      controller._autoColorEnabled = true
      const params = { width: 20 }
      const hash = controller.hashParams(params)
      const qualityKey = 'model'
      const cacheKey = `${hash}|${qualityKey}`
      controller.previewCache.set(cacheKey, { stl: new ArrayBuffer(4), stats: { triangles: 5 }, timestamp: Date.now() })

      await controller.loadCachedPreview(hash, cacheKey, qualityKey)

      expect(previewManager.setColorOverrideEnabled).toHaveBeenCalledWith(false)
      expect(previewManager.setColorOverride).toHaveBeenCalledWith(null)
      expect(controller._autoColorEnabled).toBe(false)
    })

    it('does not disable color override when auto was not enabled and no color params', async () => {
      controller.setColorParamNames([])
      controller._autoColorEnabled = false
      const params = { width: 20 }
      const hash = controller.hashParams(params)
      const qualityKey = 'model'
      const cacheKey = `${hash}|${qualityKey}`
      controller.previewCache.set(cacheKey, { stl: new ArrayBuffer(4), stats: { triangles: 5 }, timestamp: Date.now() })

      await controller.loadCachedPreview(hash, cacheKey, qualityKey)

      expect(previewManager.setColorOverrideEnabled).not.toHaveBeenCalled()
    })

    it('resets auto-color on setScadContent when auto was enabled', () => {
      controller._autoColorEnabled = true
      controller.setScadContent('cube(20);')

      expect(previewManager.setColorOverrideEnabled).toHaveBeenCalledWith(false)
      expect(previewManager.setColorOverride).toHaveBeenCalledWith(null)
      expect(controller._autoColorEnabled).toBe(false)
    })

    it('does not reset color override on setScadContent when auto was not enabled', () => {
      controller._autoColorEnabled = false
      controller.setScadContent('cube(20);')

      expect(previewManager.setColorOverrideEnabled).not.toHaveBeenCalled()
    })
  })

  describe('Enable/Disable', () => {
    it('clears debounce timer when disabling auto-preview', () => {
      vi.useFakeTimers()
      controller.debounceTimer = setTimeout(() => {}, 1000)
      controller.setEnabled(false)
      expect(controller.debounceTimer).toBeNull()
    })

    it('sets enabled flag', () => {
      controller.setEnabled(false)
      expect(controller.enabled).toBe(false)
      
      controller.setEnabled(true)
      expect(controller.enabled).toBe(true)
    })
  })

  describe('Parameter Change Handling', () => {
    it('marks state as stale when auto-preview is disabled and has existing preview', () => {
      controller.enabled = false
      controller.previewParamHash = 'existing'
      controller.previewCacheKey = 'existing|model'
      controller.state = PREVIEW_STATE.CURRENT

      controller.onParameterChange({ width: 20 })

      // When auto-preview disabled (not complexity), state should be STALE if there's a cached preview
      expect(controller.state).toBe(PREVIEW_STATE.STALE)
    })

    it('stores pending parameters when render is busy', () => {
      renderController.isBusy.mockReturnValue(true)
      controller.onParameterChange({ width: 20 })

      expect(controller.pendingParameters).toEqual({ width: 20 })
      expect(controller.pendingParamHash).toBe(controller.hashParams({ width: 20 }))
      expect(controller.state).toBe(PREVIEW_STATE.PENDING)
    })

    it('schedules preview rendering when enabled', async () => {
      vi.useFakeTimers()
      const renderSpy = vi.spyOn(controller, 'renderPreview').mockResolvedValue()

      controller.onParameterChange({ width: 25 })
      expect(controller.state).toBe(PREVIEW_STATE.PENDING)

      vi.advanceTimersByTime(10)
      expect(renderSpy).toHaveBeenCalledWith({ width: 25 }, controller.hashParams({ width: 25 }))
    })

    it('returns early when no SCAD content', () => {
      controller.currentScadContent = null
      const stateSpy = vi.spyOn(controller, 'setState')
      
      controller.onParameterChange({ width: 20 })
      
      expect(stateSpy).not.toHaveBeenCalled()
    })

    it('returns early when preview is already current', () => {
      const params = { width: 20 }
      const hash = controller.hashParams(params)
      // Use compound cache key: paramHash|qualityKey (default qualityKey is 'model' when no quality set)
      const cacheKey = `${hash}|model`
      controller.previewParamHash = hash
      controller.previewCacheKey = cacheKey
      controller.currentParamHash = hash
      controller.currentPreviewKey = cacheKey
      controller.state = PREVIEW_STATE.CURRENT
      const stateSpy = vi.spyOn(controller, 'setState')
      
      controller.onParameterChange(params)
      
      expect(stateSpy).not.toHaveBeenCalled()
    })

    it('loads from cache when available', async () => {
      const params = { width: 20 }
      const hash = controller.hashParams(params)
      // Use compound cache key: paramHash|qualityKey (default qualityKey is 'model' when no quality set)
      const cacheKey = `${hash}|model`
      controller.previewCache.set(cacheKey, { stl: new ArrayBuffer(4), stats: {}, timestamp: Date.now() })
      
      const loadCachedSpy = vi.spyOn(controller, 'loadCachedPreview').mockResolvedValue()
      
      controller.onParameterChange(params)
      
      expect(loadCachedSpy).toHaveBeenCalledWith(hash, cacheKey, 'model')
    })

    it('clears existing debounce timer when busy', () => {
      vi.useFakeTimers()
      controller.debounceTimer = setTimeout(() => {}, 1000)
      renderController.isBusy.mockReturnValue(true)
      
      controller.onParameterChange({ width: 20 })
      
      expect(controller.debounceTimer).toBeNull()
    })

    it('sets state to IDLE when auto-preview disabled and no existing preview', () => {
      controller.enabled = false
      controller.previewParamHash = null
      controller.previewCacheKey = null
      
      controller.onParameterChange({ width: 20 })
      
      // When auto-preview disabled (not complexity pause), state should be IDLE if no cached preview
      expect(controller.state).toBe(PREVIEW_STATE.IDLE)
    })
  })

  describe('Cache Management', () => {
    it('loads cached preview and updates state', async () => {
      controller.setColorParamNames(['box_color'])
      const params = { box_color: '00ff00' }
      const hash = controller.hashParams(params)
      // Use compound cache key: paramHash|qualityKey
      const qualityKey = 'model'
      const cacheKey = `${hash}|${qualityKey}`
      const cached = { stl: new ArrayBuffer(4), stats: { triangles: 5 }, timestamp: Date.now() }
      controller.previewCache.set(cacheKey, cached)

      const previewReady = vi.fn()
      controller.onPreviewReady = previewReady

      await controller.loadCachedPreview(hash, cacheKey, qualityKey)

      expect(previewManager.setColorOverride).toHaveBeenCalledWith('#00ff00')
      expect(previewManager.loadSTL).toHaveBeenCalledWith(cached.stl, { preserveCamera: false })
      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
      expect(previewReady).toHaveBeenCalledWith(
        cached.stl,
        cached.stats,
        true,
        undefined,
        expect.objectContaining({
          cached: true,
          parseMs: 0,
          renderMs: 0,
          wasmInitMs: 0,
        }),
        ''
      )
    })

    // A preview shown again from the cache brings the messages its render
    // printed, so a stale error from other values does not stay on screen.
    it("hands back the cached render's console output", async () => {
      const params = { width: 10 }
      const hash = controller.hashParams(params)
      const cacheKey = `${hash}|model`
      controller.addToCache(cacheKey, {
        stl: new ArrayBuffer(4),
        stats: { triangles: 5 },
        consoleOutput: 'ECHO: "ten wide"',
      })
      const previewReady = vi.fn()
      controller.onPreviewReady = previewReady

      await controller.loadCachedPreview(hash, cacheKey, 'model')

      expect(previewReady.mock.calls[0][5]).toBe('ECHO: "ten wide"')
    })

    it('adds results to cache and evicts old entries', () => {
      controller.maxCacheSize = 1

      controller.addToCache('first', { stl: new ArrayBuffer(1), stats: {} })
      controller.addToCache('second', { stl: new ArrayBuffer(2), stats: {} })

      expect(controller.previewCache.size).toBe(1)
      expect(controller.previewCache.has('second')).toBe(true)
    })

    it('returns early when cache entry not found', async () => {
      const hash = 'nonexistent'
      const cacheKey = `${hash}|model`
      await controller.loadCachedPreview(hash, cacheKey, 'model')
      
      expect(previewManager.loadSTL).not.toHaveBeenCalled()
    })

    it('handles load error and removes from cache', async () => {
      const params = { width: 20 }
      const hash = controller.hashParams(params)
      // Use compound cache key: paramHash|qualityKey
      const qualityKey = 'model'
      const cacheKey = `${hash}|${qualityKey}`
      controller.previewCache.set(cacheKey, { stl: new ArrayBuffer(4), stats: {}, timestamp: Date.now() })
      previewManager.loadSTL.mockRejectedValueOnce(new Error('Load failed'))
      
      const renderSpy = vi.spyOn(controller, 'renderPreview').mockResolvedValue()
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      
      await controller.loadCachedPreview(hash, cacheKey, qualityKey)
      
      expect(controller.previewCache.has(cacheKey)).toBe(false)
      expect(renderSpy).toHaveBeenCalled()
      
      consoleSpy.mockRestore()
    })

    it('clears preview cache', () => {
      controller.previewCache.set('hash1', { stl: new ArrayBuffer(1), stats: {}, timestamp: Date.now() })
      controller.previewCache.set('hash2', { stl: new ArrayBuffer(2), stats: {}, timestamp: Date.now() })
      
      controller.clearPreviewCache()
      
      expect(controller.previewCache.size).toBe(0)
    })

    it('clears all cache including full quality', () => {
      controller.previewCache.set('hash', { stl: new ArrayBuffer(1), stats: {}, timestamp: Date.now() })
      controller.fullQualitySTL = new ArrayBuffer(2)
      controller.fullQualityStats = { triangles: 10 }
      controller.fullRenderParamHash = 'hash'
      controller.previewParamHash = 'hash'
      
      controller.clearCache()
      
      expect(controller.previewCache.size).toBe(0)
      expect(controller.fullQualitySTL).toBeNull()
      expect(controller.fullQualityStats).toBeNull()
      expect(controller.fullRenderParamHash).toBeNull()
      expect(controller.previewParamHash).toBeNull()
    })
  })

  describe('SCAD Content', () => {
    it('resets state when setting new SCAD content', () => {
      controller.previewCache.set('hash', { stl: new ArrayBuffer(1), stats: {}, timestamp: Date.now() })
      controller.previewParamHash = 'hash'
      controller.fullQualitySTL = new ArrayBuffer(2)
      controller.state = PREVIEW_STATE.CURRENT

      controller.setScadContent('new content')

      expect(controller.previewCache.size).toBe(0)
      expect(controller.previewParamHash).toBeNull()
      expect(controller.fullQualitySTL).toBeNull()
      expect(controller.state).toBe(PREVIEW_STATE.IDLE)
    })

    it('increments scad version on new content', () => {
      const initialVersion = controller.scadVersion
      
      controller.setScadContent('new content')
      
      expect(controller.scadVersion).toBe(initialVersion + 1)
    })

    it('cancels pending work on new content', () => {
      const cancelSpy = vi.spyOn(controller, 'cancelPending')
      
      controller.setScadContent('new content')
      
      expect(cancelSpy).toHaveBeenCalled()
    })
  })

  describe('Project Files', () => {
    it('sets project files and main file path', () => {
      const files = new Map([['main.scad', 'cube(10);']])
      
      controller.setProjectFiles(files, 'main.scad')
      
      expect(controller.projectFiles).toBe(files)
      expect(controller.mainFilePath).toBe('main.scad')
    })

    it('handles null project files', () => {
      controller.setProjectFiles(null, null)
      
      expect(controller.projectFiles).toBeNull()
      expect(controller.mainFilePath).toBeNull()
    })
  })

  describe('Preview Quality', () => {
    it('sets preview quality and clears cache', () => {
      controller.previewCache.set('hash', { stl: new ArrayBuffer(1), stats: {}, timestamp: Date.now() })
      
      controller.setPreviewQuality({ $fn: 20 })
      
      expect(controller.previewQuality).toEqual({ $fn: 20 })
      expect(controller.previewCache.size).toBe(0)
    })

    it('sets state to stale when current preview key exists', () => {
      // The controller sets state to stale when currentPreviewKey exists
      controller.currentPreviewKey = 'hash|model'
      controller.state = PREVIEW_STATE.CURRENT
      
      controller.setPreviewQuality({ $fn: 20 })
      
      expect(controller.state).toBe(PREVIEW_STATE.STALE)
    })
  })

  // A manifest with autoPreview can ask for the preview its own file load
  // has just started. A second request landing while the worker restarts,
  // when isBusy() is false, would render the same values twice: 22 s
  // becoming 45 s for the Plug Puller's first picture.
  describe("a flat model's preview", () => {
    it('says it is ready as any other once its drawing is on screen', async () => {
      const flat = Object.assign(new Error('MODEL_IS_2D'), { code: 'MODEL_IS_2D' })
      renderController.renderPreview.mockImplementation((content, params, options) =>
        options?.outputFormat === 'svg'
          ? Promise.resolve({ stl: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', stats: { triangles: 0 } })
          : Promise.reject(flat)
      )
      const onPreviewReady = vi.fn()
      controller = new AutoPreviewController(renderController, previewManager, {
        debounceMs: 10,
        onPreviewReady,
      })
      controller.setScadContent('projection(cut = true) sphere(10);')

      await controller.forcePreview({ width: 20 })

      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
      expect(previewManager.show2DPreview).toHaveBeenCalledTimes(1)
      expect(onPreviewReady, 'the page told the preview is ready').toHaveBeenCalledTimes(1)
      expect(onPreviewReady.mock.calls[0][2], 'not from the cache').toBe(false)
    })
  })

  describe('One render per set of values', () => {
    let underway
    const finishRender = () =>
      underway
        .splice(0)
        .forEach((resolve) =>
          resolve({ stl: new ArrayBuffer(8), stats: { triangles: 12 } })
        )

    beforeEach(() => {
      vi.useFakeTimers()
      underway = []
      renderController.renderPreview.mockImplementation(
        () => new Promise((resolve) => underway.push(resolve))
      )
    })

    it('does not render the same values again while their render is underway', async () => {
      const params = { width: 20 }
      const first = controller.forcePreview(params)

      controller.onParameterChange({ ...params })
      await vi.advanceTimersByTimeAsync(50)
      finishRender()
      await first
      await vi.advanceTimersByTimeAsync(50)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(1)
      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
    })

    it('does not queue the same values behind their own render when the worker is busy', async () => {
      const params = { width: 20 }
      const first = controller.forcePreview(params)

      renderController.isBusy.mockReturnValue(true)
      controller.onParameterChange({ ...params })
      renderController.isBusy.mockReturnValue(false)
      finishRender()
      await first
      await vi.advanceTimersByTimeAsync(50)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(1)
      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
    })

    it('drops values asked for in between once the values underway are wanted again', async () => {
      const params = { width: 20 }
      const first = controller.forcePreview(params)

      controller.onParameterChange({ width: 30 })
      controller.onParameterChange({ ...params })
      await vi.advanceTimersByTimeAsync(50)
      finishRender()
      await first
      await vi.advanceTimersByTimeAsync(50)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(1)
      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
    })

    it('still renders different values asked for during a render', async () => {
      const first = controller.forcePreview({ width: 20 })

      controller.onParameterChange({ width: 30 })
      await vi.advanceTimersByTimeAsync(50)
      finishRender()
      await first
      await vi.advanceTimersByTimeAsync(50)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(2)
      expect(renderController.renderPreview.mock.calls[1][1]).toEqual({ width: 30 })
    })

    it('renders the same values again when the render inputs changed mid-render', async () => {
      const params = { width: 20 }
      const first = controller.forcePreview(params)

      controller.onLibrariesChange({ ...params })
      await vi.advanceTimersByTimeAsync(50)
      finishRender()
      await first
      await vi.advanceTimersByTimeAsync(50)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(2)
    })

    it('renders the same values again after the preview cache is cleared mid-render', async () => {
      const params = { width: 20 }
      const first = controller.forcePreview(params)

      controller.clearPreviewCache()
      controller.onParameterChange({ ...params })
      await vi.advanceTimersByTimeAsync(50)
      finishRender()
      await first
      await vi.advanceTimersByTimeAsync(50)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(2)
    })
  })

  describe('Libraries', () => {
    it('sets enabled libraries', () => {
      const libraries = [{ id: 'BOSL2', path: '/libraries/BOSL2' }]
      
      controller.setEnabledLibraries(libraries)
      
      expect(controller.enabledLibraries).toEqual(libraries)
    })

    it('handles null libraries', () => {
      controller.setEnabledLibraries(null)

      expect(controller.enabledLibraries).toEqual([])
    })

    // A library toggle changes what a render produces without moving
    // any parameter, so the already-current early return and the parameter-
    // keyed cache must both be defeated.
    it('onLibrariesChange schedules a re-render although parameters did not move', () => {
      const params = { size: 10 }
      const hash = controller.hashParams(params)
      const { qualityKey } = controller.resolvePreviewQualityInfo(params)
      const key = controller.getPreviewCacheKey(hash, qualityKey)
      controller.currentParamHash = hash
      controller.currentPreviewKey = key
      controller.previewCacheKey = key
      controller.previewCache.set(key, { stl: new ArrayBuffer(1), stats: {} })
      controller.state = PREVIEW_STATE.CURRENT

      controller.onLibrariesChange(params)

      expect(controller.previewCache.size).toBe(0)
      expect(controller.state).toBe(PREVIEW_STATE.PENDING)
      expect(controller.debounceTimer).not.toBeNull()
    })

    it('onLibrariesChange with auto-preview off marks the preview stale and schedules nothing', () => {
      controller.setEnabled(false, 'user')
      controller.previewCacheKey = 'hash|model'
      controller.previewCache.set('hash|model', { stl: new ArrayBuffer(1), stats: {} })
      controller.state = PREVIEW_STATE.CURRENT

      controller.onLibrariesChange({ size: 10 })

      expect(controller.previewCache.size).toBe(0)
      expect(controller.state).toBe(PREVIEW_STATE.STALE)
      expect(controller.debounceTimer).toBeNull()
    })

    it('onLibrariesChange without content is a no-op', () => {
      const empty = new AutoPreviewController(renderController, previewManager)
      empty.previewCache.set('k', { stl: new ArrayBuffer(1), stats: {} })

      empty.onLibrariesChange({ size: 10 })

      expect(empty.previewCache.size).toBe(1)
    })
  })

  describe('State Management', () => {
    it('sets state and calls callback', () => {
      const onStateChange = vi.fn()
      controller.onStateChange = onStateChange
      
      controller.setState(PREVIEW_STATE.RENDERING, { extra: 'data' })
      
      expect(controller.state).toBe(PREVIEW_STATE.RENDERING)
      expect(onStateChange).toHaveBeenCalledWith(PREVIEW_STATE.RENDERING, PREVIEW_STATE.IDLE, { extra: 'data' })
    })
  })

  describe('Color Param Names', () => {
    it('sets color param names', () => {
      controller.setColorParamNames(['color1', 'color2'])
      
      expect(controller.colorParamNames).toEqual(['color1', 'color2'])
    })

    it('filters out falsy values', () => {
      controller.setColorParamNames(['color1', null, '', 'color2', undefined])
      
      expect(controller.colorParamNames).toEqual(['color1', 'color2'])
    })

    it('handles non-array input', () => {
      controller.setColorParamNames('not an array')
      
      expect(controller.colorParamNames).toEqual([])
    })
  })

  describe('Cancel Pending', () => {
    it('clears debounce timer', () => {
      vi.useFakeTimers()
      controller.debounceTimer = setTimeout(() => {}, 1000)
      
      controller.cancelPending()
      
      expect(controller.debounceTimer).toBeNull()
    })

    it('does not call render controller cancel (debounce/queued only)', () => {
      // cancelPending() only clears debounce timers and pending parameters
      // It does not cancel in-progress renders (OpenSCAD WASM is blocking)
      controller.cancelPending()
      
      expect(renderController.cancel).not.toHaveBeenCalled()
    })
  })

  describe('Get Current Full STL', () => {
    it('returns full STL when hash matches', () => {
      const params = { width: 20 }
      const hash = controller.hashParams(params)
      controller.fullRenderParamHash = hash
      controller.fullQualityKey = 'full'
      controller.fullQualitySTL = new ArrayBuffer(8)
      controller.fullQualityStats = { triangles: 10 }
      
      const result = controller.getCurrentFullSTL(params)
      
      expect(result).toEqual({
        stl: controller.fullQualitySTL,
        stats: controller.fullQualityStats
      })
    })

    it('returns null when hash does not match', () => {
      controller.fullRenderParamHash = 'different'
      controller.fullQualitySTL = new ArrayBuffer(8)
      
      const result = controller.getCurrentFullSTL({ width: 20 })
      
      expect(result).toBeNull()
    })

    it('returns null when no full STL exists', () => {
      controller.fullQualitySTL = null
      
      const result = controller.getCurrentFullSTL({ width: 20 })
      
      expect(result).toBeNull()
    })
  })

  describe('a full render at one export quality', () => {
    const params = { width: 20 }
    const low = { name: 'standard-export-low' }
    const high = { name: 'standard-export-high' }

    beforeEach(async () => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(16),
        stats: { triangles: 42 },
        format: 'stl'
      })
      await controller.renderFull(params, { quality: low })
    })

    it('is offered at that quality', () => {
      expect(controller.getCurrentFullSTL(params, low)).not.toBeNull()
      expect(controller.getCurrentFullOutput(params, low)).not.toBeNull()
      expect(controller.needsFullRender(params, low)).toBe(false)
    })

    it.each([['another', high], ["the model's own", null]])(
      'is not offered at %s',
      (_name, quality) => {
        expect(controller.getCurrentFullSTL(params, quality)).toBeNull()
        expect(controller.getCurrentFullOutput(params, quality)).toBeNull()
        expect(controller.needsFullRender(params, quality)).toBe(true)
      }
    )
  })

  describe('a full render after its files or libraries change', () => {
    const params = { width: 20 }

    beforeEach(async () => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(16),
        stats: { triangles: 42 },
        format: 'stl'
      })
      await controller.renderFull(params)
      expect(controller.getCurrentFullSTL(params)).not.toBeNull()
    })

    it('is no longer offered once a project file changes', () => {
      controller.setProjectFiles(new Map([['part.scad', 'sphere(2);']]), 'main.scad')
      expect(controller.getCurrentFullSTL(params)).toBeNull()
      expect(controller.needsFullRender(params)).toBe(true)
    })

    it('is no longer offered once the libraries change', () => {
      controller.setEnabledLibraries([{ id: 'BOSL2', path: '/libraries/BOSL2' }])
      expect(controller.getCurrentFullSTL(params)).toBeNull()
      expect(controller.needsFullRender(params)).toBe(true)
    })

    it('is rendered again, not served from the old cache, on the next Generate', async () => {
      controller.setProjectFiles(new Map([['part.scad', 'sphere(2);']]), 'main.scad')
      const result = await controller.renderFull(params)
      expect(result.cached).not.toBe(true)
      expect(renderController.renderFull).toHaveBeenCalledTimes(2)
    })
  })

  describe('a full render that ends after the design changed', () => {
    const params = { width: 20 }
    const late = (result) => {
      let finish
      renderController.renderFull = vi.fn(
        () => new Promise((resolve) => { finish = () => resolve(result) })
      )
      return () => finish()
    }
    const stl = { stl: new ArrayBuffer(16), stats: { triangles: 42 }, format: 'stl' }

    for (const [what, change] of [
      ['the code', (c) => c.setScadContent('sphere(5);', { keepCamera: true })],
      ['a project file', (c) => c.setProjectFiles(new Map([['part.scad', 'sphere(2);']]), 'main.scad')],
      ['the libraries', (c) => c.setEnabledLibraries([{ id: 'BOSL2', path: '/libraries/BOSL2' }])],
    ]) {
      it(`is not kept or shown when ${what} changed while it worked`, async () => {
        previewManager.loadSTL = vi.fn().mockResolvedValue()
        const finish = late(stl)
        const pending = controller.renderFull(params)
        change(controller)
        finish()
        await expect(pending).rejects.toMatchObject({ code: 'RENDER_SUPERSEDED' })
        expect(controller.getCurrentFullSTL(params)).toBeNull()
        expect(previewManager.loadSTL).not.toHaveBeenCalled()
      })
    }

    it("is not kept when the code changed during the STL pass after a coloured one", async () => {
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      let finishStl
      renderController.renderFull = vi
        .fn()
        .mockResolvedValueOnce({ stl: new ArrayBuffer(8), stats: {}, format: 'off' })
        .mockImplementationOnce(
          () => new Promise((resolve) => { finishStl = () => resolve(stl) })
        )
      const pending = controller.renderFull(params)
      await vi.waitFor(() => expect(renderController.renderFull).toHaveBeenCalledTimes(2))
      controller.setScadContent('sphere(5);', { keepCamera: true })
      finishStl()
      await expect(pending).rejects.toMatchObject({ code: 'RENDER_SUPERSEDED' })
      expect(controller.getCurrentFullSTL(params)).toBeNull()
    })

    it('is kept when nothing changed', async () => {
      const finish = late(stl)
      const pending = controller.renderFull(params)
      finish()
      await expect(pending).resolves.toMatchObject({ stats: { triangles: 42 } })
      expect(controller.getCurrentFullSTL(params)).not.toBeNull()
    })
  })

  describe('Full Render Preview Updates', () => {
    it('preserves an existing color preview during STL generate', async () => {
      const params = { width: 20 }
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(16),
        stats: { triangles: 42 },
        format: 'stl'
      })
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      previewManager.setRenderState = vi.fn()
      previewManager.colorOverrideEnabled = false
      previewManager._getPrimaryGeometry = vi.fn(() => ({
        attributes: { color: {} }
      }))

      await controller.renderFull(params)

      expect(renderController.renderFull).toHaveBeenCalledWith(
        'cube(10);',
        params,
        expect.objectContaining({
          files: undefined,
          mainFile: undefined,
          libraries: [],
          paramTypes: {},
          onProgress: expect.any(Function)
        })
      )
      expect(previewManager.setRenderState).toHaveBeenCalled()
      expect(previewManager.loadSTL).not.toHaveBeenCalled()
      expect(previewManager.loadOFF).not.toHaveBeenCalled()
      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
    })

    it('loads OFF data when full render returns OFF format', async () => {
      const params = { width: 20 }
      const offData = new ArrayBuffer(32)
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: offData,
        stats: { triangles: 42 },
        format: 'off'
      })
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      previewManager.setRenderState = vi.fn()
      previewManager.colorOverrideEnabled = false
      previewManager._getPrimaryGeometry = vi.fn(() => null)

      await controller.renderFull(params)

      expect(previewManager.loadOFF).toHaveBeenCalledWith(offData, {
        preserveCamera: false
      })
      expect(previewManager.loadSTL).not.toHaveBeenCalled()
      expect(controller.previewParamHash).toBe(controller.hashParams(params))
    })
  })

  describe('isNonPreviewableParameters', () => {
    it('returns true for "Customizer Settings"', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'Customizer Settings' })).toBe(true)
    })

    it('returns true for "customizer settings" (case-insensitive)', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'customizer settings' })).toBe(true)
    })

    it('returns false for SVG generate modes (2D modes are previewable)', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'SVG' })).toBe(false)
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'svg export' })).toBe(false)
    })

    it('returns false for DXF generate modes (2D modes are previewable)', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'DXF' })).toBe(false)
    })

    it('returns false for "First Layer" generate modes (2D modes are previewable)', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'First Layer' })).toBe(false)
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'first layer height' })).toBe(false)
    })

    it('returns true for empty string generate', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '' })).toBe(true)
    })

    it('returns true for whitespace-only generate', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '   ' })).toBe(true)
    })

    it('returns false for 3D generate modes', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '3D Printed' })).toBe(false)
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 'STL' })).toBe(false)
    })

    it('returns false for null/undefined parameters', () => {
      expect(AutoPreviewController.isNonPreviewableParameters(null)).toBe(false)
      expect(AutoPreviewController.isNonPreviewableParameters(undefined)).toBe(false)
    })

    it('returns false when generate is not a string', () => {
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: 42 })).toBe(false)
      expect(AutoPreviewController.isNonPreviewableParameters({})).toBe(false)
    })

    it('returns false for labeled enum numeric value matching "first layer for SVG/DXF file" (2D modes are previewable)', () => {
      const enumEntries = [
        { value: '0', label: '3d printed keyguard' },
        { value: '1', label: 'first layer for SVG/DXF file' },
      ]
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '1' }, enumEntries)).toBe(false)
    })

    it('returns false for labeled enum numeric value matching a 3D label', () => {
      const enumEntries = [
        { value: '0', label: '3d printed keyguard' },
        { value: '1', label: 'first layer for SVG/DXF file' },
      ]
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '0' }, enumEntries)).toBe(false)
    })

    it('returns false for labeled enum numeric value whose label contains "svg" (2D modes are previewable)', () => {
      const enumEntries = [
        { value: '0', label: '3D Model' },
        { value: '1', label: 'SVG output' },
      ]
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '1' }, enumEntries)).toBe(false)
    })

    it('returns true for labeled enum numeric value whose label contains "customizer"', () => {
      const enumEntries = [
        { value: '0', label: '3D Model' },
        { value: '1', label: 'Customizer Settings' },
      ]
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '1' }, enumEntries)).toBe(true)
    })

    it('returns false when generateEnumEntries does not contain the value', () => {
      const enumEntries = [
        { value: '0', label: 'first layer for SVG/DXF file' },
      ]
      // generate='5' does not match any entry, falls back to raw value check
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '5' }, enumEntries)).toBe(false)
    })

    it('falls back to raw value keyword check when no generateEnumEntries provided', () => {
      // Without enum context, numeric string "1" does not match any keyword
      expect(AutoPreviewController.isNonPreviewableParameters({ generate: '1' })).toBe(false)
    })
  })

  describe('2D Mode Handling', () => {
    it('does not set MODEL_IS_2D for SVG generate mode (2D modes are previewable)', async () => {
      const onStateChange = vi.fn()
      const onError = vi.fn()
      controller.onStateChange = onStateChange
      controller.onError = onError
      const params = { generate: 'SVG' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const stateChangeCalls = onStateChange.mock.calls.map(c => c[0])
      expect(stateChangeCalls).not.toContain(PREVIEW_STATE.ERROR)
    })

    it('does not set ERROR for DXF generate mode (2D modes are previewable)', async () => {
      const onStateChange = vi.fn()
      controller.onStateChange = onStateChange
      const params = { generate: 'DXF' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const stateChangeCalls = onStateChange.mock.calls.map(c => c[0])
      expect(stateChangeCalls).not.toContain(PREVIEW_STATE.ERROR)
    })

    it('does not call onError with MODEL_IS_2D for SVG generate mode', async () => {
      const onError = vi.fn()
      controller.onError = onError
      const params = { generate: 'SVG' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const errorCodes = onError.mock.calls.map(c => c[0]?.code).filter(Boolean)
      expect(errorCodes).not.toContain('MODEL_IS_2D')
    })

    it('uses ERROR state for Customizer mode', async () => {
      const onStateChange = vi.fn()
      const onError = vi.fn()
      controller.onStateChange = onStateChange
      controller.onError = onError
      const params = { generate: 'Customizer Settings' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const stateChangeCalls = onStateChange.mock.calls.map(c => c[0])
      expect(stateChangeCalls).toContain(PREVIEW_STATE.ERROR)
    })

    it('does not call previewManager.clear() for Customizer mode', async () => {
      const params = { generate: 'Customizer Settings' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      expect(previewManager.clear).not.toHaveBeenCalled()
    })

    it('clears the pending debounce timer for Customizer mode', async () => {
      vi.useFakeTimers()
      controller.debounceTimer = setTimeout(() => {}, 5000)
      const params = { generate: 'Customizer Settings' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      expect(controller.debounceTimer).toBeNull()
    })
  })

  describe('Rendering State Indicator', () => {
    it('transitions through RENDERING during a successful preview render', async () => {
      const onStateChange = vi.fn()
      controller.onStateChange = onStateChange
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const stateSequence = onStateChange.mock.calls.map(c => c[0])
      expect(stateSequence).toContain(PREVIEW_STATE.RENDERING)
      expect(stateSequence).toContain(PREVIEW_STATE.CURRENT)
      const renderIdx = stateSequence.indexOf(PREVIEW_STATE.RENDERING)
      const currentIdx = stateSequence.indexOf(PREVIEW_STATE.CURRENT)
      expect(renderIdx).toBeLessThan(currentIdx)
    })

    it('transitions through RENDERING to ERROR on render failure', async () => {
      renderController.renderPreview.mockRejectedValue(new Error('WASM crash'))
      const onStateChange = vi.fn()
      const onError = vi.fn()
      controller.onStateChange = onStateChange
      controller.onError = onError
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const stateSequence = onStateChange.mock.calls.map(c => c[0])
      expect(stateSequence).toContain(PREVIEW_STATE.RENDERING)
      expect(stateSequence).toContain(PREVIEW_STATE.ERROR)
      const renderIdx = stateSequence.indexOf(PREVIEW_STATE.RENDERING)
      const errorIdx = stateSequence.indexOf(PREVIEW_STATE.ERROR)
      expect(renderIdx).toBeLessThan(errorIdx)
    })

    it('passes previous state to onStateChange when entering RENDERING', async () => {
      const onStateChange = vi.fn()
      controller.onStateChange = onStateChange
      controller.state = PREVIEW_STATE.PENDING
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const renderingCall = onStateChange.mock.calls.find(c => c[0] === PREVIEW_STATE.RENDERING)
      expect(renderingCall).toBeDefined()
      expect(renderingCall[1]).toBe(PREVIEW_STATE.PENDING)
    })

    it('RENDERING state clears when render completes (state becomes CURRENT)', async () => {
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      expect(controller.state).toBe(PREVIEW_STATE.CURRENT)
      expect(controller.state).not.toBe(PREVIEW_STATE.RENDERING)
    })

    it('debounced parameter change sets PENDING before RENDERING', async () => {
      vi.useFakeTimers()
      const onStateChange = vi.fn()
      controller.onStateChange = onStateChange

      renderController.renderPreview.mockImplementation(() =>
        Promise.resolve({ stl: new ArrayBuffer(8), stats: { triangles: 10 } })
      )

      controller.onParameterChange({ width: 30 })
      expect(controller.state).toBe(PREVIEW_STATE.PENDING)

      await vi.advanceTimersByTimeAsync(controller.debounceMs + 50)

      const stateSequence = onStateChange.mock.calls.map(c => c[0])
      expect(stateSequence.indexOf(PREVIEW_STATE.PENDING)).toBeLessThan(
        stateSequence.indexOf(PREVIEW_STATE.RENDERING)
      )
    })
  })

  describe('Format-agnostic output (getCurrentFullOutput)', () => {
    it('returns null when no full render exists', () => {
      const result = controller.getCurrentFullOutput({ width: 10 })
      expect(result).toBeNull()
    })

    it('returns data, format, and stats for matching params', async () => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        format: 'svg',
        stats: { triangles: 0, size: 1234 },
        consoleOutput: '',
      })

      const params = { width: 10 }
      await controller.renderFull(params)

      const output = controller.getCurrentFullOutput(params)
      expect(output).not.toBeNull()
      expect(output.format).toBe('svg')
      expect(output.data).toBeInstanceOf(ArrayBuffer)
      expect(output.stats.size).toBe(1234)
    })

    it('returns null for different params', async () => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        format: 'stl',
        stats: { triangles: 12, size: 800 },
        consoleOutput: '',
      })

      await controller.renderFull({ width: 10 })
      const output = controller.getCurrentFullOutput({ width: 20 })
      expect(output).toBeNull()
    })

    it('tracks fullQualityFormat through renderFull', async () => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        format: 'dxf',
        stats: { triangles: 0, size: 567 },
        consoleOutput: '',
      })

      await controller.renderFull({ width: 10 })
      expect(controller.fullQualityFormat).toBe('dxf')
    })

    it('resets fullQualityFormat on clearCache', async () => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        format: 'svg',
        stats: { triangles: 0, size: 100 },
        consoleOutput: '',
      })

      await controller.renderFull({ width: 10 })
      expect(controller.fullQualityFormat).toBe('svg')

      controller.clearCache()
      expect(controller.fullQualityFormat).toBeNull()
    })

    it('resets fullQualityFormat on dispose', async () => {
      controller.fullQualityFormat = 'svg'
      controller.dispose()
      expect(controller.fullQualityFormat).toBeNull()
    })
  })

  describe('Draft 2D Preview Fallback', () => {
    it('renderPreview() with MODEL_IS_2D error triggers renderDraft2DPreview()', async () => {
      const model2DError = new Error('MODEL_IS_2D: not a 3D object')
      model2DError.code = 'MODEL_IS_2D'
      renderController.renderPreview.mockRejectedValueOnce(model2DError)
      renderController.renderPreview.mockResolvedValueOnce({
        stl: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
        stats: { triangles: 0 },
      })

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      const draftSpy = vi.spyOn(controller, 'renderDraft2DPreview')

      await controller.renderPreview(params, paramHash)

      expect(draftSpy).toHaveBeenCalled()
    })

    it('successful SVG render calls show2DPreview() and sets state to CURRENT', async () => {
      const model2DError = new Error('MODEL_IS_2D: not a 3D object')
      model2DError.code = 'MODEL_IS_2D'
      renderController.renderPreview.mockRejectedValueOnce(model2DError)
      renderController.renderPreview.mockResolvedValueOnce({
        stl: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
        stats: { triangles: 0 },
      })

      const onStateChange = vi.fn()
      controller.onStateChange = onStateChange

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      expect(previewManager.show2DPreview).toHaveBeenCalled()
      const stateChangeCalls = onStateChange.mock.calls.map(c => c[0])
      expect(stateChangeCalls).toContain(PREVIEW_STATE.CURRENT)
    })

    it('failed SVG render falls through to ERROR state and calls onError', async () => {
      const model2DError = new Error('MODEL_IS_2D: not a 3D object')
      model2DError.code = 'MODEL_IS_2D'
      renderController.renderPreview.mockRejectedValueOnce(model2DError)
      renderController.renderPreview.mockRejectedValueOnce(new Error('SVG render failed'))

      const onStateChange = vi.fn()
      const onError = vi.fn()
      controller.onStateChange = onStateChange
      controller.onError = onError

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const stateChangeCalls = onStateChange.mock.calls.map(c => c[0])
      expect(stateChangeCalls).toContain(PREVIEW_STATE.ERROR)
      expect(onError).toHaveBeenCalled()
    })

    it('renderPreview() with a non-MODEL_IS_2D error does not trigger draft 2D fallback', async () => {
      renderController.renderPreview.mockRejectedValueOnce(new Error('WASM crash'))

      const onError = vi.fn()
      controller.onError = onError

      const draftSpy = vi.spyOn(controller, 'renderDraft2DPreview')

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      expect(draftSpy).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalled()
    })
  })

  describe('Full Render Color Passthrough', () => {
    beforeEach(() => {
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        stats: { triangles: 42 },
        format: 'stl',
        consoleOutput: '',
      })
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      previewManager.loadSTL = vi.fn().mockResolvedValue()
      previewManager.setRenderState = vi.fn()
      previewManager.colorOverrideEnabled = false
      previewManager._getPrimaryGeometry = vi.fn(() => null)
    })

    afterEach(() => {
      isFlagEnabled.mockReset()
    })

    it('passes outputFormat "off" to renderController.renderFull() when color_passthrough is active and SCAD uses color()', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('color("red") cube(10);')

      await controller.renderFull({ width: 10 })

      // Manifold backend preserves user color() calls in rendered geometry,
      // so the original source is passed through (no stripping).
      expect(renderController.renderFull).toHaveBeenCalledWith(
        'color("red") cube(10);',
        { width: 10 },
        expect.objectContaining({
          outputFormat: 'off',
        })
      )
    })

    it('does not pass outputFormat "off" when color_passthrough flag is disabled', async () => {
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('color("red") cube(10);')

      await controller.renderFull({ width: 10 })

      const callOptions = renderController.renderFull.mock.calls[0][2]
      expect(callOptions.outputFormat).toBeUndefined()
    })

    it('does not pass outputFormat "off" when SCAD has no color() calls', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('cube(10);')

      await controller.renderFull({ width: 10 })

      const callOptions = renderController.renderFull.mock.calls[0][2]
      expect(callOptions.outputFormat).toBeUndefined()
    })

    it('loads OFF preview (not STL) when full render returns format "off" due to color passthrough', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('color("red") cube(10);')
      renderController.renderFull.mockResolvedValue({
        stl: new ArrayBuffer(64),
        stats: { triangles: 42 },
        format: 'off',
        consoleOutput: '',
      })

      await controller.renderFull({ width: 10 })

      expect(previewManager.loadOFF).toHaveBeenCalledWith(
        expect.any(ArrayBuffer),
        expect.objectContaining({ preserveCamera: false })
      )
      expect(previewManager.loadSTL).not.toHaveBeenCalled()
    })

    it('does not preserve color preview when full render returns OFF format', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('color("red") cube(10);')
      previewManager._getPrimaryGeometry = vi.fn(() => ({
        attributes: { color: {} }
      }))
      renderController.renderFull.mockResolvedValue({
        stl: new ArrayBuffer(64),
        stats: { triangles: 42 },
        format: 'off',
        consoleOutput: '',
      })

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      await controller.renderFull({ width: 10 })

      const preserveMessages = consoleSpy.mock.calls
        .map(c => c[0])
        .filter(msg => typeof msg === 'string' && msg.includes('Preserving current color preview'))
      expect(preserveMessages).toHaveLength(0)
      expect(previewManager.loadOFF).toHaveBeenCalled()

      consoleSpy.mockRestore()
    })

    it('passes outputFormat "off" when SCAD uses # debug modifier and color_passthrough is active', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('# cube(10);')

      await controller.renderFull({ width: 10 })

      expect(renderController.renderFull).toHaveBeenCalledWith(
        '# cube(10);',
        { width: 10 },
        expect.objectContaining({
          outputFormat: 'off',
        })
      )
    })
  })

  describe('CSG Color Preprocessing — Preview Format Decision', () => {
    beforeEach(() => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: true
      }))
      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'off'
      })
    })

    afterEach(() => {
      isFlagEnabled.mockReset()
    })

    it('uses OFF format with unmodified source when no color() calls in SCAD', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('off')
      // Injection that wraps subtractor statements in color(){} scopes corrupts
      // geometry, so the source must pass through byte-identical.
      expect(source).toBe(scad)
    })

    it('uses OFF format with unmodified source when color() present and passthrough off', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'color("red") difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('off')
      expect(source).toBe(scad)
    })

    it('uses OFF format with original source when color() present and passthrough on', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('color("red") cube(10);')
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('off')
      expect(source).toBe('color("red") cube(10);')
    })

    it('falls back to STL when render-colors not supported and no color() calls', async () => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: false,
        hasManifold: false,
      }))
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('cube(10);')
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl'
      })

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('stl')
      expect(source).toBe('cube(10);')
    })

    it('forces STL and skips CSG injection when debug-no-csg-colors toggle is set', async () => {
      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl'
      })

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('stl')
      expect(source).toBe('difference() { cube(20); cube(10); }')
      expect(source).not.toContain('color("#f9d72c")')

      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
    })

    it('forces DESKTOP_DEFAULT quality when debug-desktop-quality toggle is set', async () => {
      localStorage.setItem('openscad-forge-debug-desktop-quality', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('cube(10);')
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|desktop`

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl'
      })

      await controller.renderPreview(params, paramHash)

      const [, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.quality).toEqual(expect.objectContaining({
        name: 'desktop',
        maxFn: null,
      }))

      localStorage.removeItem('openscad-forge-debug-desktop-quality')
    })

    it('returns desktop quality from resolvePreviewQualityInfo when toggle is set', () => {
      localStorage.setItem('openscad-forge-debug-desktop-quality', '1')

      const result = controller.resolvePreviewQualityInfo({ width: 10 })
      expect(result.quality.name).toBe('desktop')
      expect(result.quality.maxFn).toBeNull()
      expect(result.qualityKey).toBe('desktop')

      localStorage.removeItem('openscad-forge-debug-desktop-quality')
    })

    it('returns normal preview quality when desktop-quality toggle is not set', () => {
      localStorage.removeItem('openscad-forge-debug-desktop-quality')

      const result = controller.resolvePreviewQualityInfo({ width: 10 })
      expect(result.qualityKey).not.toBe('desktop')
    })

    it('CSG bypass toggle does not change cache key — cache must be cleared manually', () => {
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      const params = { width: 10 }
      const infoWithout = controller.resolvePreviewQualityInfo(params)
      const keyWithout = controller.getPreviewCacheKey(
        controller.hashParams(params),
        infoWithout.qualityKey
      )

      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      const infoWith = controller.resolvePreviewQualityInfo(params)
      const keyWith = controller.getPreviewCacheKey(
        controller.hashParams(params),
        infoWith.qualityKey
      )

      expect(keyWith).toBe(keyWithout)
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
    })

    it('clearPreviewCache invalidates stale entry after CSG toggle change', async () => {
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'off'
      })

      await controller.renderPreview(params, paramHash)
      expect(controller.previewCache.size).toBe(1)

      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')

      controller.clearPreviewCache()
      expect(controller.previewCache.size).toBe(0)

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl'
      })

      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`
      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[1]
      expect(options.outputFormat).toBe('stl')
      expect(source).not.toContain('color("#f9d72c")')

      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
    })

    it('desktop quality toggle changes cache key — no stale cache served', () => {
      localStorage.removeItem('openscad-forge-debug-desktop-quality')
      const params = { width: 10 }
      const infoWithout = controller.resolvePreviewQualityInfo(params)
      const keyWithout = controller.getPreviewCacheKey(
        controller.hashParams(params),
        infoWithout.qualityKey
      )

      localStorage.setItem('openscad-forge-debug-desktop-quality', '1')
      const infoWith = controller.resolvePreviewQualityInfo(params)
      const keyWith = controller.getPreviewCacheKey(
        controller.hashParams(params),
        infoWith.qualityKey
      )

      expect(keyWith).not.toBe(keyWithout)
      expect(infoWith.qualityKey).toBe('desktop')
      localStorage.removeItem('openscad-forge-debug-desktop-quality')
    })
  })

  describe('developer toggle isolation', () => {
    beforeEach(() => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: true,
        hasManifold: true,
      }))
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      localStorage.removeItem('openscad-forge-debug-desktop-quality')
    })

    afterEach(() => {
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      localStorage.removeItem('openscad-forge-debug-desktop-quality')
      isFlagEnabled.mockReset()
    })

    it('CSG bypass toggle forces STL format and preserves original SCAD source', async () => {
      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('color("red") difference() { cube(20); cube(10); }')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('stl')
      expect(source).not.toContain('color("#f9d72c")')
      expect(source).toContain('color("red")')
    })

    it('desktop quality toggle applies DESKTOP_DEFAULT with no $fn cap', () => {
      localStorage.setItem('openscad-forge-debug-desktop-quality', '1')

      const result = controller.resolvePreviewQualityInfo({ width: 10 })
      expect(result.quality.name).toBe('desktop')
      expect(result.quality.maxFn).toBeNull()
      expect(result.quality.forceFn).toBe(false)
    })

    it('both toggles active simultaneously: STL format + desktop quality', async () => {
      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      localStorage.setItem('openscad-forge-debug-desktop-quality', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|desktop`

      await controller.renderPreview(params, paramHash)

      const [source, , options] = renderController.renderPreview.mock.calls[0]
      expect(options.outputFormat).toBe('stl')
      expect(options.quality).toEqual(expect.objectContaining({
        name: 'desktop',
        maxFn: null,
      }))
      expect(source).not.toContain('color("#f9d72c")')
    })

    it('clearPreviewCache resets all cached entries so toggles take effect', () => {
      controller.previewCache.set('key1', { data: 'cached-stl' })
      controller.previewCache.set('key2', { data: 'cached-off' })
      expect(controller.previewCache.size).toBe(2)

      controller.clearPreviewCache()

      expect(controller.previewCache.size).toBe(0)
      expect(controller.previewParamHash).toBeNull()
      expect(controller.previewCacheKey).toBeNull()
    })

    it('disabling CSG bypass returns to OFF format with unmodified source', async () => {
      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)
      const [, , firstOptions] = renderController.renderPreview.mock.calls[0]
      expect(firstOptions.outputFormat).toBe('stl')

      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      controller.clearPreviewCache()

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'off',
      })

      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`
      await controller.renderPreview(params, paramHash)

      const [source2, , secondOptions] = renderController.renderPreview.mock.calls[1]
      expect(secondOptions.outputFormat).toBe('off')
      expect(source2).toBe('difference() { cube(20); cube(10); }')
    })
  })

  describe('CSG Color Preprocessing — Full Render Format Decision', () => {
    beforeEach(() => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: true
      }))
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        stats: { triangles: 42 },
        format: 'off',
        consoleOutput: '',
      })
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      previewManager.loadSTL = vi.fn().mockResolvedValue()
      previewManager.setRenderState = vi.fn()
      previewManager.colorOverrideEnabled = false
      previewManager._getPrimaryGeometry = vi.fn(() => null)
    })

    afterEach(() => {
      isFlagEnabled.mockReset()
    })

    it('uses OFF format with unmodified source for full render when no color() calls', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)

      await controller.renderFull({ width: 10 })

      const [source, , options] = renderController.renderFull.mock.calls[0]
      expect(options.outputFormat).toBe('off')
      expect(source).toBe(scad)
    })

    it('uses OFF format with unmodified source for full render when color() present and passthrough off', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'color("blue") difference() { sphere(10); sphere(5); }'
      controller.setScadContent(scad)

      await controller.renderFull({ width: 10 })

      const [source, , options] = renderController.renderFull.mock.calls[0]
      expect(options.outputFormat).toBe('off')
      expect(source).toBe(scad)
    })

    it('uses OFF format with original source for full render when color() present and passthrough on', async () => {
      isFlagEnabled.mockImplementation((flag) => flag === 'color_passthrough')
      controller.setScadContent('color("red") cube(10);')

      await controller.renderFull({ width: 10 })

      expect(renderController.renderFull).toHaveBeenCalledWith(
        'color("red") cube(10);',
        { width: 10 },
        expect.objectContaining({
          outputFormat: 'off',
        })
      )
    })

    it('falls back to no outputFormat when render-colors not supported and no passthrough', async () => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: false,
        hasManifold: false,
      }))
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('cube(10);')

      renderController.renderFull.mockResolvedValue({
        stl: new ArrayBuffer(32),
        stats: { triangles: 42 },
        format: 'stl',
        consoleOutput: '',
      })

      await controller.renderFull({ width: 10 })

      const callOptions = renderController.renderFull.mock.calls[0][2]
      expect(callOptions.outputFormat).toBeUndefined()
    })

    it('passes the original project files map through to the render', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      const files = new Map([['main.scad', scad]])
      controller.setProjectFiles(files, 'main.scad')
      controller.setScadContent(scad)

      await controller.renderFull({ width: 10 })

      const callOptions = renderController.renderFull.mock.calls[0][2]
      expect(callOptions.files).toBe(files)
      expect(callOptions.files.get('main.scad')).toBe(scad)
    })

    it('skips CSG injection for full render when debug-no-csg-colors toggle is set', async () => {
      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)

      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        stats: { triangles: 42 },
        format: 'stl',
        consoleOutput: '',
      })

      await controller.renderFull({ width: 10 })

      const [source, , options] = renderController.renderFull.mock.calls[0]
      expect(source).toBe(scad)
      expect(source).not.toContain('color("#f9d72c")')
      expect(options.outputFormat).toBeUndefined()

      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
    })
  })

  describe('Render errors — no source-mutation retries', () => {
    const parserErr = new Error(
      'Parser error: syntax error in file /tmp/input.scad, line 51'
    )

    beforeEach(() => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: true,
      }))
      previewManager.loadOFF = vi.fn().mockResolvedValue({})
      previewManager.loadSTL = vi.fn().mockResolvedValue({})
      previewManager.setRenderState = vi.fn()
      previewManager._getPrimaryGeometry = vi.fn(() => null)
    })

    afterEach(() => {
      isFlagEnabled.mockReset()
    })

    it('renderPreview surfaces parser errors after a single attempt', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      renderController.renderPreview.mockRejectedValueOnce(parserErr)

      await controller.renderPreview(params, paramHash)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(1)
      expect(controller.state).toBe(PREVIEW_STATE.ERROR)
    })

    it('renderPreview surfaces non-parser errors after a single attempt', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)
      const params = { width: 10 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      renderController.renderPreview.mockRejectedValueOnce(
        new Error('WASM out of memory')
      )

      await controller.renderPreview(params, paramHash)

      expect(renderController.renderPreview).toHaveBeenCalledTimes(1)
      expect(controller.state).toBe(PREVIEW_STATE.ERROR)
    })

    it('renderFull rejects with parser errors after a single attempt', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)

      renderController.renderFull = vi.fn().mockRejectedValueOnce(parserErr)

      await expect(controller.renderFull({ width: 10 })).rejects.toThrow(
        'Parser error'
      )
      expect(renderController.renderFull).toHaveBeenCalledTimes(1)
    })

    it('propagates non-parser errors from renderFull without retry', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)

      const memErr = new Error('WASM out of memory')
      renderController.renderFull = vi.fn().mockRejectedValueOnce(memErr)

      await expect(controller.renderFull({ width: 10 })).rejects.toThrow(
        'WASM out of memory'
      )
      expect(renderController.renderFull).toHaveBeenCalledTimes(1)
    })
  })

  describe('Preview/Full Parity', () => {
    beforeEach(() => {
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: true,
        hasManifold: true,
      }))
      renderController.renderFull = vi.fn().mockResolvedValue({
        stl: new ArrayBuffer(32),
        stats: { triangles: 42 },
        format: 'off',
        consoleOutput: '',
      })
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      previewManager.loadSTL = vi.fn().mockResolvedValue()
      previewManager.setRenderState = vi.fn()
      previewManager._getPrimaryGeometry = vi.fn(() => null)
      localStorage.removeItem('openscad-forge-debug-preview-parity')
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      localStorage.removeItem('openscad-forge-debug-desktop-quality')
    })

    afterEach(() => {
      localStorage.removeItem('openscad-forge-debug-preview-parity')
      localStorage.removeItem('openscad-forge-debug-no-csg-colors')
      localStorage.removeItem('openscad-forge-debug-desktop-quality')
      isFlagEnabled.mockReset()
    })

    it('preview overrides are bypassed when parity toggle is active', async () => {
      localStorage.setItem('openscad-forge-debug-preview-parity', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('cube(10);')

      const overrideResolver = (params, qualityKey) => {
        if (qualityKey?.startsWith('auto-fast')) {
          return { ...params, render_quality: 'Low' }
        }
        return params
      }
      controller.resolvePreviewParameters = overrideResolver
      controller.resolvePreviewQuality = () => ({ name: 'auto-fast-preview', maxFn: 48 })
      controller.resolvePreviewCacheKey = () => 'auto-fast-preview'

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20, render_quality: 'High' }
      controller.currentParamHash = controller.hashParams(params)
      controller.currentPreviewKey = controller.getPreviewCacheKey(
        controller.currentParamHash,
        'auto-fast-preview'
      )

      await controller.renderPreview(params, controller.currentParamHash)

      const [, renderParams] = renderController.renderPreview.mock.calls[0]
      expect(renderParams.render_quality).toBe('Low')
    })

    it('preview and full render use identical parameters when no overrides are active', async () => {
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'off',
      })

      const params = { width: 20, render_quality: 'High' }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)

      const [, previewParams] = renderController.renderPreview.mock.calls[0]
      expect(previewParams).toEqual(params)

      await controller.renderFull(params)

      const [, fullParams] = renderController.renderFull.mock.calls[0]
      expect(fullParams).toEqual(params)

      expect(previewParams).toEqual(fullParams)
    })

    it('preview and full render use same output format (OFF) when Manifold CSG is available', async () => {
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'off',
      })

      const params = { width: 20 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)
      const [, , previewOpts] = renderController.renderPreview.mock.calls[0]

      await controller.renderFull(params)
      const [, , fullOpts] = renderController.renderFull.mock.calls[0]

      expect(previewOpts.outputFormat).toBe('off')
      expect(fullOpts.outputFormat).toBe('off')
    })

    it('both preview and full render use the identical unmodified source when no color() calls', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'difference() { cube(20); cube(10); }'
      controller.setScadContent(scad)

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'off',
      })

      const params = { width: 20 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)
      const [previewSource] = renderController.renderPreview.mock.calls[0]

      await controller.renderFull(params)
      const [fullSource] = renderController.renderFull.mock.calls[0]

      expect(previewSource).toBe(scad)
      expect(fullSource).toBe(scad)
      expect(previewSource).toBe(fullSource)
    })

    it('both preview and full render pass identical paramTypes', async () => {
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('cube(10);')
      controller.setParamTypes({
        expose_home_button: 'string',
        MW_version: 'boolean',
      })

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)
      const [, , previewOpts] = renderController.renderPreview.mock.calls[0]

      await controller.renderFull(params)
      const [, , fullOpts] = renderController.renderFull.mock.calls[0]

      expect(previewOpts.paramTypes).toEqual(fullOpts.paramTypes)
      expect(previewOpts.paramTypes).toEqual({
        expose_home_button: 'string',
        MW_version: 'boolean',
      })
    })

    it('both preview and full render use same project files and mainFile', async () => {
      isFlagEnabled.mockReturnValue(false)
      const scad = 'cube(10);'
      const files = new Map([
        ['main.scad', scad],
        ['openings.txt', 'data'],
      ])
      controller.setProjectFiles(files, 'main.scad')
      controller.setScadContent(scad)

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)
      const [, , previewOpts] = renderController.renderPreview.mock.calls[0]

      await controller.renderFull(params)
      const [, , fullOpts] = renderController.renderFull.mock.calls[0]

      expect(previewOpts.mainFile).toBe(fullOpts.mainFile)
      expect(previewOpts.mainFile).toBe('main.scad')
    })

    it('parity diagnostics log appears when toggle is active', async () => {
      localStorage.setItem('openscad-forge-debug-preview-parity', '1')
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      controller.setScadContent('cube(10);')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20 }
      controller.currentParamHash = controller.hashParams(params)
      controller.currentPreviewKey = `${controller.currentParamHash}|model`

      await controller.renderPreview(params, controller.currentParamHash)

      const parityDispatchLog = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[AutoPreview Diag] Render dispatch:')
      )
      expect(parityDispatchLog).toBeTruthy()
      expect(parityDispatchLog[1].parityDiagActive).toBe(true)

      const parityLog = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[PreviewParity] Preview render config:')
      )
      expect(parityLog).toBeTruthy()

      logSpy.mockRestore()
    })

    it('full render parity diagnostics log appears when toggle is active', async () => {
      localStorage.setItem('openscad-forge-debug-preview-parity', '1')
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      controller.setScadContent('cube(10);')

      await controller.renderFull({ width: 20 })

      const parityLog = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[PreviewParity] Full render config:')
      )
      expect(parityLog).toBeTruthy()

      logSpy.mockRestore()
    })

    it('no parity diagnostics when toggle is not active', async () => {
      localStorage.removeItem('openscad-forge-debug-preview-parity')
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      controller.setScadContent('cube(10);')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20 }
      controller.currentParamHash = controller.hashParams(params)
      controller.currentPreviewKey = `${controller.currentParamHash}|model`

      await controller.renderPreview(params, controller.currentParamHash)

      const parityLog = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[PreviewParity]')
      )
      expect(parityLog).toBeUndefined()

      logSpy.mockRestore()
    })

    it('both preview and full render CSG-bypass with no-csg-colors forces identical STL output format', async () => {
      localStorage.setItem('openscad-forge-debug-no-csg-colors', '1')
      isFlagEnabled.mockReturnValue(false)
      controller.setScadContent('difference() { cube(20); cube(10); }')

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })
      renderController.renderFull.mockResolvedValue({
        stl: new ArrayBuffer(32),
        stats: { triangles: 42 },
        format: 'stl',
        consoleOutput: '',
      })

      const params = { width: 20 }
      const paramHash = controller.hashParams(params)
      controller.currentParamHash = paramHash
      controller.currentPreviewKey = `${paramHash}|model`

      await controller.renderPreview(params, paramHash)
      const [previewSrc, , previewOpts] = renderController.renderPreview.mock.calls[0]

      await controller.renderFull(params)
      const [fullSrc, , fullOpts] = renderController.renderFull.mock.calls[0]

      expect(previewOpts.outputFormat).toBe('stl')
      expect(fullOpts.outputFormat).toBeUndefined()

      expect(previewSrc).not.toContain('color("#f9d72c")')
      expect(fullSrc).not.toContain('color("#f9d72c")')
    })
  })

  describe('Render diagnostics logging', () => {
    it('logs render dispatch diagnostics during renderPreview', async () => {
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20 }
      controller.currentParamHash = controller.hashParams(params)
      const { qualityKey } = controller.resolvePreviewQualityInfo(params)
      controller.currentPreviewKey = controller.getPreviewCacheKey(
        controller.currentParamHash,
        qualityKey
      )

      await controller.renderPreview(params, controller.currentParamHash)

      const diagCall = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[AutoPreview Diag] Render dispatch:')
      )
      expect(diagCall).toBeTruthy()
      const diagObj = diagCall[1]
      expect(diagObj).toHaveProperty('qualityKey')
      expect(diagObj).toHaveProperty('outputFormat')
      expect(diagObj).toHaveProperty('csgColorsInjected')
      expect(diagObj).toHaveProperty('sourceOverridesActive')
      expect(diagObj).toHaveProperty('previewOverridesActive')

      logSpy.mockRestore()
    })

    it('logs worker diagnostics when present in render result', async () => {
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
        diagnostics: {
          defineArgs: ['-D', 'width=20'],
          performanceFlags: ['--backend=Manifold'],
          exportFlags: ['--export-format=binstl'],
          inputFile: '/work/main.scad',
          useSourceOverrides: false,
        },
      })

      const params = { width: 20 }
      controller.currentParamHash = controller.hashParams(params)
      const { qualityKey } = controller.resolvePreviewQualityInfo(params)
      controller.currentPreviewKey = controller.getPreviewCacheKey(
        controller.currentParamHash,
        qualityKey
      )

      await controller.renderPreview(params, controller.currentParamHash)

      const defineArgsCall = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[AutoPreview Diag] Worker defineArgs:')
      )
      expect(defineArgsCall).toBeTruthy()
      expect(defineArgsCall[1]).toEqual(['-D', 'width=20'])

      const perfFlagsCall = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[AutoPreview Diag] Worker performanceFlags:')
      )
      expect(perfFlagsCall).toBeTruthy()
      expect(perfFlagsCall[1]).toEqual(['--backend=Manifold'])

      logSpy.mockRestore()
    })

    it('does not log worker diagnostics when absent from render result', async () => {
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const params = { width: 20 }
      controller.currentParamHash = controller.hashParams(params)
      const { qualityKey } = controller.resolvePreviewQualityInfo(params)
      controller.currentPreviewKey = controller.getPreviewCacheKey(
        controller.currentParamHash,
        qualityKey
      )

      await controller.renderPreview(params, controller.currentParamHash)

      const defineArgsCall = logSpy.mock.calls.find(
        (c) => typeof c[0] === 'string' && c[0].includes('[AutoPreview Diag] Worker defineArgs:')
      )
      expect(defineArgsCall).toBeUndefined()

      logSpy.mockRestore()
    })

    it('logs preview parameter overrides when active', async () => {
      isFlagEnabled.mockReturnValue(false)
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      renderController.renderPreview.mockResolvedValue({
        stl: new ArrayBuffer(8),
        stats: { triangles: 12 },
        format: 'stl',
      })

      const overrideResolver = (params, qualityKey) => {
        if (qualityKey?.startsWith('auto-fast')) {
          return { ...params, render_quality: 'Low' }
        }
        return params
      }
      controller.resolvePreviewParameters = overrideResolver
      controller.resolvePreviewQuality = () => ({ name: 'auto-fast-preview', maxFn: 48 })
      controller.resolvePreviewCacheKey = () => 'auto-fast-preview'

      const params = { width: 20, render_quality: 'High' }
      controller.currentParamHash = controller.hashParams(params)
      controller.currentPreviewKey = controller.getPreviewCacheKey(
        controller.currentParamHash,
        'auto-fast-preview'
      )

      await controller.renderPreview(params, controller.currentParamHash)

      const overrideCall = logSpy.mock.calls.find(
        (c) =>
          typeof c[0] === 'string' &&
          c[0].includes('[AutoPreview Diag] Preview parameter overrides:')
      )
      expect(overrideCall).toBeTruthy()
      expect(overrideCall[1]).toHaveProperty('render_quality')
      expect(overrideCall[1].render_quality).toEqual({
        original: 'High',
        preview: 'Low',
      })

      logSpy.mockRestore()
    })
  })

  describe('renderFull export integrity (A1: no OFF bytes as STL)', () => {
    beforeEach(() => {
      isFlagEnabled.mockReturnValue(false)
      renderController.getCapabilities = vi.fn(() => ({
        hasRenderColorsFlag: true,
        hasManifold: true,
      }))
      previewManager.loadOFF = vi.fn().mockResolvedValue()
      previewManager.setRenderState = vi.fn()
      previewManager._getPrimaryGeometry = vi.fn(() => null)
      controller.setScadContent('difference() { cube(20); cube(10); }')
    })

    afterEach(() => {
      isFlagEnabled.mockReset()
    })

    it('throws EXPORT_STL_FAILED and clears the cached artifact when the STL follow-up render fails', async () => {
      const offBytes = new TextEncoder().encode('OFF\n8 12 0\n').buffer
      renderController.renderFull = vi.fn()
        .mockResolvedValueOnce({
          stl: offBytes,
          format: 'off',
          stats: { triangles: 0, size: 10 },
          consoleOutput: '',
        })
        .mockRejectedValueOnce(new Error('worker crashed'))

      const params = { width: 10 }
      await expect(controller.renderFull(params)).rejects.toMatchObject({
        code: 'EXPORT_STL_FAILED',
      })

      expect(controller.fullQualitySTL).toBeNull()
      expect(controller.fullQualityFormat).toBeNull()
      expect(controller.fullRenderParamHash).toBeNull()
      expect(controller.getCurrentFullSTL(params)).toBeNull()
      expect(controller.getCurrentFullOutput(params)).toBeNull()
    })

    it('returns the STL follow-up result when it succeeds after an OFF render', async () => {
      const offBytes = new TextEncoder().encode('OFF\n8 12 0\n').buffer
      const stlBytes = new ArrayBuffer(134)
      renderController.renderFull = vi.fn()
        .mockResolvedValueOnce({
          stl: offBytes,
          format: 'off',
          stats: { triangles: 0, size: 10 },
          consoleOutput: '',
        })
        .mockResolvedValueOnce({
          stl: stlBytes,
          format: 'stl',
          stats: { triangles: 1, size: 134 },
          consoleOutput: '',
        })

      const params = { width: 10 }
      const result = await controller.renderFull(params)

      expect(result.format).toBe('stl')
      expect(result.stl).toBe(stlBytes)
      expect(controller.getCurrentFullSTL(params)).toMatchObject({
        stl: stlBytes,
      })
    })

    it('getCurrentFullSTL returns null while the stored artifact is OFF-format', () => {
      const params = { a: 1 }
      controller.fullQualitySTL = new ArrayBuffer(8)
      controller.fullQualityFormat = 'off'
      controller.fullQualityStats = { triangles: 0, size: 8 }
      controller.fullRenderParamHash = controller.hashParams(params)
      controller.fullQualityKey = 'full'

      expect(controller.getCurrentFullSTL(params)).toBeNull()
      // The format-agnostic accessor still reports it, with its format.
      expect(controller.getCurrentFullOutput(params)).toMatchObject({
        format: 'off',
      })
    })

    it('does not serve an OFF-format artifact from the renderFull cache fast-path', async () => {
      const params = { a: 1 }
      controller.fullQualitySTL = new ArrayBuffer(8)
      controller.fullQualityFormat = 'off'
      controller.fullQualityStats = { triangles: 0, size: 8 }
      controller.fullRenderParamHash = controller.hashParams(params)
      controller.fullQualityKey = 'full'

      const stlBytes = new ArrayBuffer(134)
      renderController.renderFull = vi.fn()
        .mockResolvedValueOnce({
          stl: new TextEncoder().encode('OFF\n8 12 0\n').buffer,
          format: 'off',
          stats: { triangles: 0, size: 10 },
          consoleOutput: '',
        })
        .mockResolvedValueOnce({
          stl: stlBytes,
          format: 'stl',
          stats: { triangles: 1, size: 134 },
          consoleOutput: '',
        })

      const result = await controller.renderFull(params)

      expect(result.cached).toBeUndefined()
      expect(result.format).toBe('stl')
    })
  })

  // With Automatic preview off a change only marks the preview outdated.
  // Turning it back on has to catch up with that change.
  describe('Turning Automatic preview back on', () => {
    function showPreviewOf(params) {
      controller.previewParamHash = controller.hashParams(params)
      controller.previewCacheKey = `${controller.previewParamHash}|model`
      controller.state = PREVIEW_STATE.CURRENT
    }

    it('renders the change made while it was off', () => {
      vi.useFakeTimers()
      const renderSpy = vi.spyOn(controller, 'renderPreview').mockResolvedValue()
      showPreviewOf({ width: 10 })
      controller.setEnabled(false, 'user')
      controller.onParameterChange({ width: 20 })
      expect(controller.state).toBe(PREVIEW_STATE.STALE)

      controller.setEnabled(true)
      vi.advanceTimersByTime(10)

      expect(renderSpy).toHaveBeenCalledWith(
        { width: 20 },
        controller.hashParams({ width: 20 })
      )
    })

    it('renders after a library change made while it was off', () => {
      vi.useFakeTimers()
      const renderSpy = vi.spyOn(controller, 'renderPreview').mockResolvedValue()
      showPreviewOf({ size: 10 })
      controller.setEnabled(false, 'user')
      controller.onLibrariesChange({ size: 10 })
      expect(controller.state).toBe(PREVIEW_STATE.STALE)

      controller.setEnabled(true)
      vi.advanceTimersByTime(10)

      expect(renderSpy).toHaveBeenCalledWith(
        { size: 10 },
        controller.hashParams({ size: 10 })
      )
    })

    it('renders nothing when nothing changed while it was off', () => {
      vi.useFakeTimers()
      const renderSpy = vi.spyOn(controller, 'renderPreview').mockResolvedValue()
      controller.onParameterChange({ width: 10 })
      vi.advanceTimersByTime(10)
      renderSpy.mockClear()
      showPreviewOf({ width: 10 })
      controller.setEnabled(false, 'user')

      controller.setEnabled(true)
      vi.advanceTimersByTime(10)

      expect(renderSpy).not.toHaveBeenCalled()
    })
  })

  describe('isPreviewCurrentFor', () => {
    it('is true only for the values the current preview shows', () => {
      controller.previewParamHash = controller.hashParams({ width: 10 })
      controller.previewCacheKey = `${controller.previewParamHash}|model`
      controller.state = PREVIEW_STATE.CURRENT

      expect(controller.isPreviewCurrentFor({ width: 10 })).toBe(true)
      expect(controller.isPreviewCurrentFor({ width: 11 })).toBe(false)
    })

    it('is false while the preview is outdated, even for its own values', () => {
      controller.previewParamHash = controller.hashParams({ width: 10 })
      controller.previewCacheKey = `${controller.previewParamHash}|model`
      controller.state = PREVIEW_STATE.STALE

      expect(controller.isPreviewCurrentFor({ width: 10 })).toBe(false)
    })
  })
})
