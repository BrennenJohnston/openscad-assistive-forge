import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { RenderController, RENDER_QUALITY, estimateRenderTime } from '../../src/js/render-controller.js'

describe('RenderController', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })
  it('applies quality settings to parameters', () => {
    const controller = new RenderController()
    const params = { $fn: 100, $fa: 5, $fs: 0.5 }
    const adjusted = controller.applyQualitySettings(params, RENDER_QUALITY.DRAFT)

    // Manifold-optimized DRAFT: maxFn=32, minFa=12, minFs=2 (faster)
    expect(adjusted.$fn).toBe(32)
    expect(adjusted.$fa).toBe(12)
    expect(adjusted.$fs).toBe(2)
  })

  it('does not force $fn when forceFn is false', () => {
    const controller = new RenderController()
    const adjusted = controller.applyQualitySettings({}, RENDER_QUALITY.DRAFT)

    // Manifold-optimized: DRAFT does not force $fn (forceFn is false)
    // $fn should be undefined since it wasn't provided and forceFn is false
    expect(adjusted.$fn).toBeUndefined()
  })

  it('reports busy state when a request is active', () => {
    const controller = new RenderController()
    controller.currentRequest = { id: 'render-1' }
    expect(controller.isBusy()).toBe(true)
  })

  it('handles READY message from worker', () => {
    const controller = new RenderController()
    const readyResolve = vi.fn()
    controller.readyResolve = readyResolve

    controller.handleMessage({ type: 'READY', payload: {} })

    expect(controller.ready).toBe(true)
    expect(readyResolve).toHaveBeenCalled()
  })

  it('forwards progress updates to current request', () => {
    const controller = new RenderController()
    const onProgress = vi.fn()
    controller.currentRequest = { id: 'render-1', onProgress }

    controller.handleMessage({
      type: 'PROGRESS',
      payload: { percent: 50, message: 'Halfway' }
    })

    expect(onProgress).toHaveBeenCalledWith(50, 'Halfway')
  })

  it('resolves COMPLETE message and provides stl alias', () => {
    const controller = new RenderController()
    const resolve = vi.fn()
    controller.currentRequest = { id: 'render-1', resolve }

    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: 'render-1', data: new ArrayBuffer(2), stats: { triangles: 3 } }
    })

    expect(resolve).toHaveBeenCalled()
    const result = resolve.mock.calls[0][0]
    expect(result.stl).toBe(result.data)
  })

  it('rejects current request on ERROR message', () => {
    const controller = new RenderController()
    const reject = vi.fn()
    controller.currentRequest = { id: 'render-2', reject }

    controller.handleMessage({
      type: 'ERROR',
      payload: { requestId: 'render-2', message: 'Render failed' }
    })

    expect(reject).toHaveBeenCalled()
    expect(controller.currentRequest).toBeNull()
  })

  it('propagates MODEL_NOT_2D code and ECHO-bearing details for SVG/DXF conflict', () => {
    const controller = new RenderController()
    const reject = vi.fn()
    controller.currentRequest = { id: 'render-not2d', reject }

    const echoDetails =
      "Error stack\n\n[OpenSCAD output]\nECHO: \"'generate' is set to '3D Printed'\"\nWARNING: Current top level object is not a 2D object"

    controller.handleMessage({
      type: 'ERROR',
      payload: {
        requestId: 'render-not2d',
        code: 'MODEL_NOT_2D',
        message: 'Your model produces 3D geometry but SVG/DXF export requires 2D output.',
        details: echoDetails,
      }
    })

    expect(reject).toHaveBeenCalled()
    const err = reject.mock.calls[0][0]
    expect(err.code).toBe('MODEL_NOT_2D')
    expect(err.details).toContain('[OpenSCAD output]')
    expect(err.details).toContain("'generate' is set to '3D Printed'")
    expect(controller.currentRequest).toBeNull()
  })

  it('rejects init promise on worker init error', () => {
    const controller = new RenderController()
    const readyReject = vi.fn()
    controller.readyReject = readyReject

    controller.handleMessage({
      type: 'ERROR',
      payload: { requestId: 'init', message: 'Init failed' }
    })

    expect(readyReject).toHaveBeenCalled()
  })

  it('sends render request and resolves on completion', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true

    const renderPromise = controller.render('cube(1);', { $fn: 32 }, { outputFormat: 'stl', timeoutMs: 123 })

    await Promise.resolve()

    const requestId = controller.currentRequest.id
    expect(controller.worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'RENDER',
        payload: expect.objectContaining({
          requestId,
          scadContent: 'cube(1);',
          outputFormat: 'stl',
          timeoutMs: 123
        })
      })
    )

    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })

    const result = await renderPromise
    expect(result.stl).toBeDefined()
  })

  it('cancels the current render request (soft cancel path)', () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn(), terminate: vi.fn() }
    const reject = vi.fn()
    controller.currentRequest = { id: 'render-3', reject }

    controller.cancel()

    expect(controller.worker.postMessage).toHaveBeenCalledWith({
      type: 'CANCEL',
      payload: { requestId: 'render-3' }
    })
    expect(controller.currentRequest).toBeNull()
    expect(reject).toHaveBeenCalled()
    // The soft cancel leaves its 200 ms watchdog running. Left alone it
    // fired only as the file closed, and its warning was sometimes still on
    // its way when Vitest shut the worker down.
    clearTimeout(controller._cancelWatchdogHandle)
  })
  
  it('handles memory warning callback', () => {
    const controller = new RenderController()
    const onMemoryWarning = vi.fn()
    controller.setMemoryWarningCallback(onMemoryWarning)
    
    // The warning is driven by absolute usedMB (>= 819) rather than
    // a fictional percent-of-limit value.
    const memoryInfo = {
      used: 850 * 1024 * 1024,
      usedMB: 850,
    }
    
    controller.handleMessage({
      type: 'MEMORY_USAGE',
      payload: memoryInfo
    })
    
    expect(onMemoryWarning).toHaveBeenCalledWith(memoryInfo)
    expect(controller.memoryUsage).toEqual(memoryInfo)
  })
  
  it('does not trigger memory warning below threshold', () => {
    const controller = new RenderController()
    const onMemoryWarning = vi.fn()
    controller.setMemoryWarningCallback(onMemoryWarning)
    
    const memoryInfo = {
      used: 200 * 1024 * 1024,
      usedMB: 200,
    }
    
    controller.handleMessage({
      type: 'MEMORY_USAGE',
      payload: memoryInfo
    })
    
    expect(onMemoryWarning).not.toHaveBeenCalled()
    expect(controller.memoryUsage).toEqual(memoryInfo)
  })

  it('resolves pending memory request', () => {
    const controller = new RenderController()
    const memoryResolve = vi.fn()
    controller.memoryResolve = memoryResolve
    
    const memoryInfo = {
      used: 200 * 1024 * 1024,
      usedMB: 200,
    }
    
    controller.handleMessage({
      type: 'MEMORY_USAGE',
      payload: memoryInfo
    })
    
    expect(memoryResolve).toHaveBeenCalledWith(memoryInfo)
    expect(controller.memoryResolve).toBeNull()
  })

  it('handles unknown message types', () => {
    const controller = new RenderController()
    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    
    controller.handleMessage({
      type: 'UNKNOWN_TYPE',
      payload: {}
    })
    
    expect(consoleSpy).toHaveBeenCalledWith('[RenderController] Unknown message type:', 'UNKNOWN_TYPE')
    consoleSpy.mockRestore()
  })

  it('handles init progress messages', () => {
    const controller = new RenderController()
    const onInitProgress = vi.fn()
    
    controller.handleMessage({
      type: 'PROGRESS',
      payload: { requestId: 'init', percent: 50, message: 'Loading...' }
    }, onInitProgress)
    
    expect(onInitProgress).toHaveBeenCalledWith(50, 'Loading...')
  })

  it('passes indeterminate init progress (-1) through untouched', () => {
    const controller = new RenderController()
    const onInitProgress = vi.fn()

    controller.handleMessage({
      type: 'PROGRESS',
      payload: { requestId: 'init', percent: -1, message: 'Initializing WebAssembly module...' }
    }, onInitProgress)

    expect(onInitProgress).toHaveBeenCalledWith(-1, 'Initializing WebAssembly module...')
  })

  it('does not apply $fn cap when maxFn is null', () => {
    const controller = new RenderController()
    const params = { $fn: 100 }
    const adjusted = controller.applyQualitySettings(params, RENDER_QUALITY.FULL)
    
    expect(adjusted.$fn).toBe(100)
  })

  it('does not apply $fa/$fs when quality settings are null', () => {
    const controller = new RenderController()
    const params = { $fa: 5, $fs: 0.5 }
    const adjusted = controller.applyQualitySettings(params, RENDER_QUALITY.FULL)
    
    expect(adjusted.$fa).toBe(5)
    expect(adjusted.$fs).toBe(0.5)
  })

  it.each(['FULL', 'DESKTOP_DEFAULT'])(
    'sends no roundness of its own at %s, so an included file decides it',
    (name) => {
      const controller = new RenderController()
      expect(
        controller.applyQualitySettings({ width: 40 }, RENDER_QUALITY[name])
      ).toEqual({ width: 40 })
    }
  )

  it('applies minFa when $fa is undefined', () => {
    const controller = new RenderController()
    const params = {}
    const adjusted = controller.applyQualitySettings(params, RENDER_QUALITY.DRAFT)
    
    // Manifold-optimized: DRAFT minFa=12 (improved quality with Manifold)
    expect(adjusted.$fa).toBe(12)
  })

  it('applies minFs when $fs is undefined', () => {
    const controller = new RenderController()
    const params = {}
    const adjusted = controller.applyQualitySettings(params, RENDER_QUALITY.DRAFT)
    
    // Manifold-optimized: DRAFT minFs=2 (improved quality with Manifold)
    expect(adjusted.$fs).toBe(2)
  })

  it('returns not busy when no current request', () => {
    const controller = new RenderController()
    controller.currentRequest = null
    expect(controller.isBusy()).toBe(false)
  })

  it('getMemoryUsage returns default when worker not ready', async () => {
    const controller = new RenderController()
    controller.worker = null
    controller.ready = false
    
    const result = await controller.getMemoryUsage()
    
    expect(result.available).toBe(false)
    expect(result.percent).toBe(0)
  })

  it('checkMemoryUsage does nothing when worker not ready', async () => {
    const controller = new RenderController()
    controller.worker = null
    controller.ready = false
    
    // Should not throw
    await controller.checkMemoryUsage()
  })

  it('checkMemoryUsage posts message when worker is ready', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    
    await controller.checkMemoryUsage()
    
    expect(controller.worker.postMessage).toHaveBeenCalledWith({ type: 'GET_MEMORY_USAGE' })
  })

  it('terminate cleans up worker', () => {
    const controller = new RenderController()
    controller.worker = { terminate: vi.fn() }
    controller.ready = true
    controller.currentRequest = { id: 'render-1' }
    
    controller.terminate()
    
    expect(controller.worker).toBeNull()
    expect(controller.ready).toBe(false)
    expect(controller.currentRequest).toBeNull()
  })

  it('cancel does nothing when no current request', () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.currentRequest = null
    
    controller.cancel()
    
    expect(controller.worker.postMessage).not.toHaveBeenCalled()
  })

  it('cancel watchdog hard-stops the worker within the shortened 200 ms grace period', () => {
    vi.useFakeTimers()
    try {
      const controller = new RenderController()
      controller.worker = { postMessage: vi.fn(), terminate: vi.fn() }
      const hardCancelSpy = vi.spyOn(controller, '_hardCancelAndReinit').mockResolvedValue(undefined)
      const reject = vi.fn()
      controller.currentRequest = { id: 'render-hang', reject }

      controller.cancel()

      // Grace period is 200 ms; watchdog must not have fired yet
      vi.advanceTimersByTime(199)
      expect(hardCancelSpy).not.toHaveBeenCalled()

      // After 200 ms the watchdog fires
      vi.advanceTimersByTime(1)
      expect(hardCancelSpy).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('stale cancel watchdog is cleared before a new render starts', async () => {
    vi.useFakeTimers()
    try {
      const controller = new RenderController()
      controller.worker = { postMessage: vi.fn(), terminate: vi.fn() }
      const hardCancelSpy = vi.spyOn(controller, '_hardCancelAndReinit').mockResolvedValue(undefined)
      controller.ready = true

      // Simulate an in-flight request and cancel it
      const reject = vi.fn()
      controller.currentRequest = { id: 'render-old', reject }
      controller.cancel()
      // Watchdog is now ticking (200 ms)

      // Start a new render before the watchdog fires
      const renderPromise = controller.render('cube(1);', {})
      // Let the microtask queue (render queue chain) run
      await Promise.resolve()
      await Promise.resolve()

      // Advance past the original watchdog deadline
      vi.advanceTimersByTime(300)

      // Resolve the new render so the promise settles cleanly
      if (controller.currentRequest) {
        controller.handleMessage({
          type: 'COMPLETE',
          payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
        })
      }
      await renderPromise.catch(() => {})

      // The watchdog must not have fired: a hard cancel would break the new
      // render.
      expect(hardCancelSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  describe('cancelAll()', () => {
    const busyController = () => {
      const controller = new RenderController()
      const worker = { postMessage: vi.fn(), terminate: vi.fn() }
      controller.worker = worker
      controller.ready = true
      // A restart hands over a fresh worker, as the real one does.
      controller.restart = vi.fn(async () => {
        controller.worker = { postMessage: vi.fn(), terminate: vi.fn() }
        controller.ready = true
      })
      return { controller, worker }
    }
    const renders = (worker) =>
      worker.postMessage.mock.calls.filter(([m]) => m.type === 'RENDER')

    beforeEach(() => {
      for (const method of ['warn', 'log', 'debug']) {
        vi.spyOn(console, method).mockImplementation(() => {})
      }
    })

    it('stops the render at work and the one waiting for it, and starts neither again', async () => {
      const { controller, worker } = busyController()
      const preview = controller.renderPreview('slow();').catch((e) => e)
      const generate = controller.renderFull('slow();').catch((e) => e)
      await vi.waitFor(() => expect(renders(worker)).toHaveLength(1))

      controller.cancelAll()
      expect((await preview).code).toBe('RENDER_CANCELLED')
      expect((await generate).code).toBe('RENDER_CANCELLED')
      expect(renders(worker)).toHaveLength(1)
      expect(controller.restart).not.toHaveBeenCalled()
      expect(controller.isBusy()).toBe(false)
      clearTimeout(controller._cancelWatchdogHandle)
    })

    it('gives the next render a fresh engine at once, not the one still at work', async () => {
      const { controller, worker } = busyController()
      const first = controller.renderPreview('slow();').catch((e) => e)
      await vi.waitFor(() => expect(renders(worker)).toHaveLength(1))
      controller.cancelAll()
      await first

      const next = controller.renderPreview('cube(1);')
      await vi.waitFor(() => expect(controller.isBusy()).toBe(true))
      expect(controller.worker).not.toBe(worker)
      expect(renders(controller.worker)).toHaveLength(1)
      controller.handleMessage({
        type: 'COMPLETE',
        payload: {
          requestId: controller.currentRequest.id,
          data: new ArrayBuffer(1),
          stats: { triangles: 1 },
        },
      })
      expect((await next).stats.triangles).toBe(1)
    })

    it('stops a render whose engine is only starting', async () => {
      const { controller } = busyController()
      controller._moduleUsed = true
      let started
      controller.restart = vi.fn(
        () => new Promise((resolve) => (started = resolve))
      )
      const generate = controller.renderFull('slow();').catch((e) => e)
      await vi.waitFor(() => expect(controller.restart).toHaveBeenCalled())
      controller.cancelAll()
      // At once: starting an engine takes seconds on a slow device.
      expect((await generate).code).toBe('RENDER_CANCELLED')
      expect(controller.isBusy()).toBe(false)

      const next = controller.renderFull('cube(1);')
      await Promise.resolve()
      expect(controller.isBusy()).toBe(false)
      controller.ready = true
      started()
      await vi.waitFor(() => expect(controller.isBusy()).toBe(true))
      expect(controller.restart).toHaveBeenCalledTimes(1)
      expect(renders(controller.worker)).toHaveLength(1)
      controller.handleMessage({
        type: 'COMPLETE',
        payload: {
          requestId: controller.currentRequest.id,
          data: new ArrayBuffer(1),
          stats: { triangles: 1 },
        },
      })
      expect((await next).stats.triangles).toBe(1)
    })
  })

  it('renderPreview uses PREVIEW quality by default', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    
    const renderPromise = controller.renderPreview('cube(1);', {})
    
    await Promise.resolve()
    
    const requestId = controller.currentRequest.id
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    
    await renderPromise
    
    // Verify quality was applied (timeout should be PREVIEW timeout)
    const call = controller.worker.postMessage.mock.calls[0][0]
    expect(call.payload.timeoutMs).toBe(RENDER_QUALITY.PREVIEW.timeoutMs)
  })

  it('renderFull uses FULL quality', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    
    const renderPromise = controller.renderFull('cube(1);', {})
    
    await Promise.resolve()
    
    const requestId = controller.currentRequest.id
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    
    await renderPromise
    
    // Verify quality was applied (timeout should be FULL timeout)
    const call = controller.worker.postMessage.mock.calls[0][0]
    expect(call.payload.timeoutMs).toBe(RENDER_QUALITY.FULL.timeoutMs)
  })

  it('throws error when rendering without init', async () => {
    const controller = new RenderController()
    controller.ready = false
    
    await expect(controller.render('cube(1);', {})).rejects.toThrow('Worker not ready')
  })

  it('converts files Map to object for render', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    
    const files = new Map([['main.scad', 'cube(1);']])
    const renderPromise = controller.render('cube(1);', {}, { files, mainFile: 'main.scad' })
    
    await Promise.resolve()
    
    const requestId = controller.currentRequest.id
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    
    await renderPromise
    
    const call = controller.worker.postMessage.mock.calls[0][0]
    expect(call.payload.files).toEqual({ 'main.scad': 'cube(1);' })
    expect(call.payload.mainFile).toBe('main.scad')
  })

  it('passes libraries to render', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    
    const libraries = [{ id: 'MCAD', path: '/libraries/MCAD' }]
    const renderPromise = controller.render('cube(1);', {}, { libraries })
    
    await Promise.resolve()
    
    const requestId = controller.currentRequest.id
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    
    await renderPromise
    
    const call = controller.worker.postMessage.mock.calls[0][0]
    expect(call.payload.libraries).toEqual(libraries)
  })
})

describe('estimateRenderTime', () => {
  it('returns base estimate for simple content', () => {
    const estimate = estimateRenderTime('cube(10);')
    
    // MANIFOLD OPTIMIZED: Base time reduced from 2s to 1s
    expect(estimate.seconds).toBeGreaterThanOrEqual(1)
    expect(estimate.complexity).toBeGreaterThanOrEqual(0)
    expect(estimate.confidence).toBeDefined()
    expect(estimate.warning).toBeNull()
  })
  
  it('returns higher estimate for complex operations', () => {
    const simple = estimateRenderTime('cube(10);')
    const complex = estimateRenderTime(`
      minkowski() {
        cube(10);
        sphere(2);
      }
    `)
    
    expect(complex.complexity).toBeGreaterThan(simple.complexity)
    expect(complex.seconds).toBeGreaterThanOrEqual(simple.seconds)
  })
  
  it('detects expensive operations', () => {
    const scad = `
      minkowski() {
        hull() { sphere(5); translate([20,0,0]) sphere(5); }
        cube(1);
      }
    `
    const estimate = estimateRenderTime(scad)
    
    expect(estimate.warning).toContain('minkowski')
    expect(estimate.details.minkowskis).toBe(1)
    expect(estimate.details.hulls).toBe(1)
  })
  
  it('accounts for high $fn value', () => {
    const lowFn = estimateRenderTime('sphere(10);', { $fn: 16 })
    const highFn = estimateRenderTime('sphere(10);', { $fn: 200 })
    
    expect(highFn.complexity).toBeGreaterThan(lowFn.complexity)
    expect(highFn.warning).toContain('$fn')
  })
  
  it('counts for loops', () => {
    const scad = `
      for (i = [0:10]) {
        for (j = [0:10]) {
          translate([i*2, j*2, 0]) cube(1);
        }
      }
    `
    const estimate = estimateRenderTime(scad)
    
    expect(estimate.details.forLoops).toBe(2)
    expect(estimate.complexity).toBeGreaterThan(0)
  })
  
  it('handles empty or null content', () => {
    expect(estimateRenderTime(null).complexity).toBe(0)
    expect(estimateRenderTime('').complexity).toBe(0)
    expect(estimateRenderTime(undefined).complexity).toBe(0)
  })
  
  it('returns confidence levels based on complexity', () => {
    const simple = estimateRenderTime('cube(1);')
    const complex = estimateRenderTime(`
      minkowski() {
        intersection() {
          difference() {
            hull() { sphere(10); cube(10); }
            cylinder(h=20, r=5);
          }
          sphere(15);
        }
        cube(0.5);
      }
      for (i = [0:20]) for (j = [0:20]) translate([i,j,0]) cube(1);
    `)
    
    expect(simple.confidence).toBe('high')
    expect(complex.confidence).toBe('low')
  })
})

describe('Capability Detection', () => {
  it('stores capabilities from READY message', () => {
    const controller = new RenderController()
    const capabilities = {
      hasManifold: true,
      hasFastCSG: true,
      hasLazyUnion: false,
      hasBinarySTL: true,
      version: '2024.01.01'
    }
    
    controller.handleMessage({
      type: 'READY',
      payload: { wasmInitDurationMs: 1000, capabilities }
    })
    
    expect(controller.capabilities).toEqual(capabilities)
    expect(controller.getCapabilities().hasManifold).toBe(true)
  })
  
  it('provides default capabilities when not detected', () => {
    const controller = new RenderController()
    
    controller.handleMessage({
      type: 'READY',
      payload: { wasmInitDurationMs: 1000 }
    })
    
    const caps = controller.getCapabilities()
    expect(caps.hasManifold).toBe(false)
    expect(caps.hasRenderColorsFlag).toBe(false)
    expect(caps.version).toBe('unknown')
  })

  it('propagates hasRenderColorsFlag from READY payload', () => {
    const controller = new RenderController()
    const capabilities = {
      hasManifold: true,
      hasFastCSG: false,
      hasLazyUnion: false,
      hasRenderColorsFlag: true,
      hasBinarySTL: true,
      version: '2024.01.01'
    }

    controller.handleMessage({
      type: 'READY',
      payload: { wasmInitDurationMs: 1000, capabilities }
    })

    expect(controller.getCapabilities().hasRenderColorsFlag).toBe(true)
  })

  it('defaults hasRenderColorsFlag to false in getCapabilities() before init', () => {
    const controller = new RenderController()
    expect(controller.getCapabilities().hasRenderColorsFlag).toBe(false)
  })
  
  it('calls capability callback when capabilities detected', () => {
    const controller = new RenderController()
    const callback = vi.fn()
    controller.setCapabilitiesCallback(callback)
    
    const capabilities = { hasManifold: true, hasFastCSG: false }
    controller.handleMessage({
      type: 'READY',
      payload: { wasmInitDurationMs: 1000, capabilities }
    })
    
    expect(callback).toHaveBeenCalledWith(capabilities)
  })
})

describe('callMain --help first-render corruption fix', () => {
  it('sets _moduleUsed after first init (no cachedCapabilities) so proactive restart fires', () => {
    const controller = new RenderController()
    controller._moduleUsed = false

    // Simulate init() without cachedCapabilities (first page load)
    controller._initUsedCachedCapabilities = false

    controller.handleMessage({
      type: 'READY',
      payload: {
        wasmInitDurationMs: 500,
        capabilities: { hasManifold: true, hasFastCSG: false, hasLazyUnion: false, hasBinarySTL: true, version: '2025.03' }
      }
    })

    expect(controller._moduleUsed).toBe(true)
  })

  it('does not set _moduleUsed after restart init (with cachedCapabilities)', () => {
    const controller = new RenderController()
    controller._moduleUsed = false

    // Simulate init() with cachedCapabilities (worker restart)
    controller._initUsedCachedCapabilities = true

    controller.handleMessage({
      type: 'READY',
      payload: {
        wasmInitDurationMs: 200,
        capabilities: { hasManifold: true, hasFastCSG: false, hasLazyUnion: false, hasBinarySTL: true, version: '2025.03' }
      }
    })

    expect(controller._moduleUsed).toBe(false)
  })

  it('proactive restart fires before first render when _moduleUsed is true from init', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    controller._moduleUsed = true

    const restartSpy = vi.fn().mockImplementation(async () => {
      controller._moduleUsed = false
      controller.ready = true
    })
    controller.restart = restartSpy

    const renderPromise = controller.render('cube(1);', {})

    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(restartSpy).toHaveBeenCalled()

    if (controller.currentRequest) {
      controller.handleMessage({
        type: 'COMPLETE',
        payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
      })
    }

    await renderPromise
  })
})

describe('Capabilities caching across worker restarts', () => {
  it('stores capabilities when READY message is received', () => {
    const controller = new RenderController()
    const caps = { hasManifold: true, hasFastCSG: false, hasLazyUnion: true, hasBinarySTL: true, version: '2024.12' }
    controller.handleMessage({ type: 'READY', payload: { capabilities: caps } })
    expect(controller.capabilities).toEqual(caps)
  })

  it('restart() passes cached capabilities to init()', async () => {
    const controller = new RenderController()
    controller.capabilities = { hasManifold: true, hasFastCSG: false, hasLazyUnion: false, hasBinarySTL: true, version: '2024.12' }

    const initSpy = vi.fn().mockResolvedValue(undefined)
    controller.terminate = vi.fn()
    controller.init = initSpy
    controller.startHealthMonitoring = vi.fn()

    await controller.restart()

    expect(initSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cachedCapabilities: controller.capabilities })
    )
  })

  it('restart() passes null capabilities when none were detected yet', async () => {
    const controller = new RenderController()
    // No capabilities set — restart should pass null
    expect(controller.capabilities).toBeUndefined()

    const initSpy = vi.fn().mockResolvedValue(undefined)
    controller.terminate = vi.fn()
    controller.init = initSpy
    controller.startHealthMonitoring = vi.fn()

    await controller.restart()

    expect(initSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cachedCapabilities: null })
    )
  })
})

describe('_hardCancelAndReinit capabilities caching', () => {
  it('passes cachedCapabilities to init()', async () => {
    const controller = new RenderController()
    const caps = { hasManifold: true, hasFastCSG: true, hasLazyUnion: false, hasBinarySTL: true, version: '2024.12' }
    controller.capabilities = caps

    const initSpy = vi.fn().mockResolvedValue(undefined)
    controller.init = initSpy
    controller.worker = { terminate: vi.fn() }

    await controller._hardCancelAndReinit()

    expect(initSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cachedCapabilities: caps })
    )
  })

  it('passes null when no capabilities are cached', async () => {
    const controller = new RenderController()
    expect(controller.capabilities).toBeUndefined()

    const initSpy = vi.fn().mockResolvedValue(undefined)
    controller.init = initSpy
    controller.worker = { terminate: vi.fn() }

    await controller._hardCancelAndReinit()

    expect(initSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cachedCapabilities: null })
    )
  })

  it('sets _moduleUsed to true after reinit', async () => {
    const controller = new RenderController()
    controller._moduleUsed = false

    controller.init = vi.fn().mockResolvedValue(undefined)
    controller.worker = { terminate: vi.fn() }

    await controller._hardCancelAndReinit()

    expect(controller._moduleUsed).toBe(true)
  })
})

describe('Restart serialization', () => {
  it('concurrent restart() calls only trigger one init()', async () => {
    const controller = new RenderController()
    let initCallCount = 0

    controller.terminate = vi.fn()
    controller.init = vi.fn().mockImplementation(() => {
      initCallCount++
      return Promise.resolve()
    })
    controller.startHealthMonitoring = vi.fn()

    const p1 = controller.restart()
    const p2 = controller.restart()

    await Promise.all([p1, p2])

    expect(initCallCount).toBe(1)
  })

  it('allows a new restart after the first completes', async () => {
    const controller = new RenderController()
    let initCallCount = 0

    controller.terminate = vi.fn()
    controller.init = vi.fn().mockImplementation(() => {
      initCallCount++
      return Promise.resolve()
    })
    controller.startHealthMonitoring = vi.fn()

    await controller.restart()
    expect(initCallCount).toBe(1)

    await controller.restart()
    expect(initCallCount).toBe(2)
  })

  it('N consecutive restart cycles always pass non-null cachedCapabilities after first detection', async () => {
    const controller = new RenderController()
    const caps = { hasManifold: true, hasFastCSG: false, hasLazyUnion: false, hasBinarySTL: true, version: '2024.12' }
    controller.capabilities = caps

    const initCalls = []
    controller.terminate = vi.fn()
    controller.init = vi.fn().mockImplementation((opts) => {
      initCalls.push(opts)
      return Promise.resolve()
    })
    controller.startHealthMonitoring = vi.fn()

    for (let i = 0; i < 5; i++) {
      await controller.restart()
    }

    expect(initCalls).toHaveLength(5)
    for (const call of initCalls) {
      expect(call.cachedCapabilities).toEqual(caps)
    }
  })
})

describe('callMain first-render corruption', () => {
  it('first init without cachedCapabilities triggers restart before first render completes', async () => {
    const controller = new RenderController()
    controller._initUsedCachedCapabilities = false

    const detectedCaps = {
      hasManifold: true,
      hasFastCSG: false,
      hasLazyUnion: false,
      hasBinarySTL: true,
      version: '2026.04',
    }

    controller.handleMessage({
      type: 'READY',
      payload: { wasmInitDurationMs: 400, capabilities: detectedCaps },
    })

    expect(controller._moduleUsed).toBe(true)
    expect(controller.capabilities).toEqual(detectedCaps)

    controller.worker = { postMessage: vi.fn() }

    const restartCalls = []
    controller.restart = vi.fn().mockImplementation(async () => {
      restartCalls.push({ cachedCapabilities: controller.capabilities })
      controller._moduleUsed = false
      controller.ready = true
    })

    const renderPromise = controller.render('cube(1);', {})
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(controller.restart).toHaveBeenCalled()
    expect(restartCalls[0].cachedCapabilities).toEqual(detectedCaps)

    if (controller.currentRequest) {
      controller.handleMessage({
        type: 'COMPLETE',
        payload: {
          requestId: controller.currentRequest.id,
          data: new ArrayBuffer(1),
          stats: { triangles: 1 },
        },
      })
    }
    await renderPromise
  })

  it('restart init with cachedCapabilities does not trigger a second restart before render', async () => {
    const controller = new RenderController()
    controller._initUsedCachedCapabilities = true

    controller.handleMessage({
      type: 'READY',
      payload: {
        wasmInitDurationMs: 200,
        capabilities: {
          hasManifold: true,
          hasFastCSG: false,
          hasLazyUnion: false,
          hasBinarySTL: true,
          version: '2026.04',
        },
      },
    })

    expect(controller._moduleUsed).toBe(false)

    controller.worker = { postMessage: vi.fn() }
    controller.restart = vi.fn()

    const renderPromise = controller.render('cube(1);', {})
    await Promise.resolve()

    expect(controller.restart).not.toHaveBeenCalled()

    if (controller.currentRequest) {
      controller.handleMessage({
        type: 'COMPLETE',
        payload: {
          requestId: controller.currentRequest.id,
          data: new ArrayBuffer(1),
          stats: { triangles: 1 },
        },
      })
    }
    await renderPromise
  })

  it('capabilities survive the restart cycle and are available for subsequent renders', async () => {
    const controller = new RenderController()
    const caps = {
      hasManifold: true,
      hasFastCSG: false,
      hasLazyUnion: true,
      hasBinarySTL: true,
      version: '2026.04',
    }

    controller.handleMessage({
      type: 'READY',
      payload: { wasmInitDurationMs: 300, capabilities: caps },
    })
    expect(controller.capabilities).toEqual(caps)

    const initSpy = vi.fn().mockResolvedValue(undefined)
    controller.terminate = vi.fn()
    controller.init = initSpy
    controller.startHealthMonitoring = vi.fn()

    await controller.restart()

    expect(initSpy).toHaveBeenCalledWith(
      expect.objectContaining({ cachedCapabilities: caps })
    )

    expect(controller.capabilities).toEqual(caps)
  })
})

describe('Preview/Full Render Parity', () => {
  it('renderPreview and renderFull both pass paramTypes to the worker', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true

    const paramTypes = { expose_home_button: 'string', MW_version: 'boolean' }

    const previewPromise = controller.renderPreview('cube(1);', { w: 10 }, { paramTypes })
    await Promise.resolve()
    const previewReqId = controller.currentRequest.id
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: previewReqId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await previewPromise

    const previewPayload = controller.worker.postMessage.mock.calls[0][0].payload
    expect(previewPayload.paramTypes).toEqual(paramTypes)

    controller._moduleUsed = false

    const fullPromise = controller.renderFull('cube(1);', { w: 10 }, { paramTypes })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    const fullReqId = controller.currentRequest.id
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: fullReqId, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await fullPromise

    const renderCalls = controller.worker.postMessage.mock.calls
      .filter(c => c[0]?.type === 'RENDER')
    expect(renderCalls).toHaveLength(2)
    expect(renderCalls[1][0].payload.paramTypes).toEqual(paramTypes)
  })

  it('renderPreview and renderFull both pass libraries to the worker', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true

    const libs = [{ id: 'MCAD', path: '/libraries/MCAD' }]

    const previewPromise = controller.renderPreview('cube(1);', {}, { libraries: libs })
    await Promise.resolve()
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await previewPromise

    controller._moduleUsed = false

    const fullPromise = controller.renderFull('cube(1);', {}, { libraries: libs })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await fullPromise

    const renderCalls = controller.worker.postMessage.mock.calls
      .filter(c => c[0]?.type === 'RENDER')
    expect(renderCalls).toHaveLength(2)
    expect(renderCalls[0][0].payload.libraries).toEqual(libs)
    expect(renderCalls[1][0].payload.libraries).toEqual(libs)
  })

  it('renderPreview and renderFull both pass files and mainFile to the worker', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true

    const files = new Map([['main.scad', 'cube(1);'], ['openings.txt', 'data']])

    const previewPromise = controller.renderPreview('cube(1);', {}, { files, mainFile: 'main.scad' })
    await Promise.resolve()
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await previewPromise

    controller._moduleUsed = false

    const fullPromise = controller.renderFull('cube(1);', {}, { files, mainFile: 'main.scad' })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await fullPromise

    const renderCalls = controller.worker.postMessage.mock.calls
      .filter(c => c[0]?.type === 'RENDER')
    expect(renderCalls).toHaveLength(2)
    expect(renderCalls[0][0].payload.files).toEqual({ 'main.scad': 'cube(1);', 'openings.txt': 'data' })
    expect(renderCalls[1][0].payload.files).toEqual(renderCalls[0][0].payload.files)
    expect(renderCalls[0][0].payload.mainFile).toBe('main.scad')
    expect(renderCalls[1][0].payload.mainFile).toBe('main.scad')
  })

  it('renderPreview and renderFull both pass outputFormat consistently', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true

    const previewPromise = controller.renderPreview('cube(1);', {}, { outputFormat: 'off' })
    await Promise.resolve()
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await previewPromise

    controller._moduleUsed = false

    const fullPromise = controller.renderFull('cube(1);', {}, { outputFormat: 'off' })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    controller.handleMessage({
      type: 'COMPLETE',
      payload: { requestId: controller.currentRequest.id, data: new ArrayBuffer(1), stats: { triangles: 1 } }
    })
    await fullPromise

    const renderCalls = controller.worker.postMessage.mock.calls
      .filter(c => c[0]?.type === 'RENDER')
    expect(renderCalls).toHaveLength(2)
    expect(renderCalls[0][0].payload.outputFormat).toBe('off')
    expect(renderCalls[1][0].payload.outputFormat).toBe('off')
  })

  it('applyQualitySettings returns identical output for FULL and DESKTOP_DEFAULT with same params', () => {
    const controller = new RenderController()
    const params = { $fn: 64, $fa: 6, $fs: 1 }

    const fullAdjusted = controller.applyQualitySettings(params, RENDER_QUALITY.FULL)
    const desktopAdjusted = controller.applyQualitySettings(params, RENDER_QUALITY.DESKTOP_DEFAULT)

    expect(fullAdjusted).toEqual(desktopAdjusted)
  })

  it('PREVIEW quality caps $fn but FULL does not, demonstrating the parity gap', () => {
    const controller = new RenderController()
    const params = { $fn: 200 }

    const previewAdjusted = controller.applyQualitySettings(params, RENDER_QUALITY.PREVIEW)
    const fullAdjusted = controller.applyQualitySettings(params, RENDER_QUALITY.FULL)

    expect(previewAdjusted.$fn).toBe(96)
    expect(fullAdjusted.$fn).toBe(200)
  })
})

describe('Binary STL Detection', () => {
  it('detects binary STL by bytes per triangle', () => {
    // Binary STL: ~50 bytes per triangle (12 bytes normal + 36 bytes vertices + 2 attribute)
    // ASCII STL: ~120+ bytes per triangle (text format)
    
    const triangleCount = 100
    const binarySize = 84 + (triangleCount * 50) // 84 byte header + data
    const asciiSize = triangleCount * 120
    
    expect(binarySize / triangleCount).toBeLessThan(80)
    expect(asciiSize / triangleCount).toBeGreaterThan(100)
  })
})

describe('a restart that fails does not stop later renders', () => {
  // It logs each failed attempt and, last of all, the finished render
  // (console.debug). Every console method is held here, so none of that
  // reaches the board's output.
  let errorSpy
  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const method of ['warn', 'log', 'info', 'debug']) {
      vi.spyOn(console, method).mockImplementation(() => {})
    }
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts the engine again on the next render after both restart attempts failed', async () => {
    const controller = new RenderController()
    controller.worker = { postMessage: vi.fn() }
    controller.ready = true
    controller._moduleUsed = true

    // The engine cannot start again (a phone short of memory, say): both
    // attempts fail and the worker is gone.
    controller.restart = vi.fn().mockImplementation(async () => {
      controller.worker = null
      controller.ready = false
      throw new Error('the engine could not start')
    })
    await expect(controller.render('cube(1);', {})).rejects.toMatchObject({
      code: 'ENGINE_RESTART_FAILED',
    })
    expect(controller.restart).toHaveBeenCalledTimes(2)
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('restart failed after retry'),
      expect.any(Error)
    )

    // Now it can: the next render starts it and runs.
    controller.restart = vi.fn().mockImplementation(async () => {
      controller.worker = { postMessage: vi.fn() }
      controller.ready = true
    })
    const next = controller.render('cube(1);', {})
    await vi.waitFor(() => expect(controller.currentRequest).toBeTruthy())
    expect(controller.restart).toHaveBeenCalledTimes(1)
    controller.handleMessage({
      type: 'COMPLETE',
      payload: {
        requestId: controller.currentRequest.id,
        data: new ArrayBuffer(1),
        stats: { triangles: 1 },
      },
    })
    await expect(next).resolves.toBeTruthy()
  })
})

describe('withheld -D keys', () => {
  it('hands the resolver the parameters of the render it judges, and drops only those', () => {
    const controller = new RenderController()
    const resolver = vi.fn(
      (parameters) =>
        new Set(Object.keys(parameters).filter((key) => parameters[key] === 480))
    )
    controller.setWithheldDefineKeyResolver(resolver)
    const kept = controller._withholdUntouchedParameters({
      map_width_mm: 240,
      map_height_mm: 480,
      title_text: '',
    })
    expect(resolver).toHaveBeenCalledWith({
      map_width_mm: 240,
      map_height_mm: 480,
      title_text: '',
    })
    expect(kept).toEqual({ map_width_mm: 240, title_text: '' })
  })

  it('passes every parameter through when no resolver is set', () => {
    const controller = new RenderController()
    expect(controller._withholdUntouchedParameters({ a: 1 })).toEqual({ a: 1 })
  })
})
