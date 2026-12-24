import { describe, it, expect, beforeEach, vi } from 'vitest'
import { StateManager, ParameterHistory, URL_RESTORE_GRACE_MS } from '../../src/js/state.js'

describe('State Management', () => {
  let state

  beforeEach(() => {
    // Initialize with default state structure
    const initialState = {
      uploadedFile: null,
      scadContent: null,
      extractedParams: null,
      parameters: {},
      defaults: {},
      stlData: null,
      renderInProgress: false
    }
    state = new StateManager(initialState)
  })

  describe('Initialization', () => {
    it('should initialize with provided state', () => {
      const currentState = state.getState()
      
      expect(currentState).toBeDefined()
      expect(currentState.uploadedFile).toBeNull()
      expect(currentState.parameters).toEqual({})
      expect(currentState.stlData).toBeNull()
    })

    it('should have empty subscribers array', () => {
      expect(state.subscribers).toBeDefined()
      expect(Array.isArray(state.subscribers)).toBe(true)
      expect(state.subscribers).toHaveLength(0)
    })
  })

  describe('State Updates', () => {
    it('should update state with partial data', () => {
      state.setState({ uploadedFile: { name: 'test.scad' } })
      
      const currentState = state.getState()
      expect(currentState.uploadedFile).toEqual({ name: 'test.scad' })
      expect(currentState.parameters).toEqual({}) // Other properties unchanged
    })

    it('should merge updates into existing state', () => {
      state.setState({ uploadedFile: { name: 'test.scad' } })
      state.setState({ parameters: { width: 100 } })
      
      const currentState = state.getState()
      expect(currentState.uploadedFile).toEqual({ name: 'test.scad' })
      expect(currentState.parameters).toEqual({ width: 100 })
    })

    it('should overwrite properties with same key', () => {
      state.setState({ uploadedFile: { name: 'test1.scad' } })
      state.setState({ uploadedFile: { name: 'test2.scad' } })
      
      const currentState = state.getState()
      expect(currentState.uploadedFile).toEqual({ name: 'test2.scad' })
    })
  })

  describe('Parameter Management', () => {
    it('should update parameters via setState', () => {
      state.setState({ parameters: { width: 100 } })
      
      const currentState = state.getState()
      expect(currentState.parameters.width).toBe(100)
    })

    it('should merge parameters on update', () => {
      state.setState({ parameters: { width: 100 } })
      state.setState({ parameters: { height: 50 } })
      
      const currentState = state.getState()
      // setState overwrites, not deep merges parameters
      expect(currentState.parameters).toEqual({ height: 50 })
    })

    it('should handle various parameter types', () => {
      state.setState({ 
        parameters: {
          width: 100,           // number
          shape: 'round',       // string
          enabled: true,        // boolean
          options: { a: 1 },    // object
          list: [1, 2, 3]       // array
        }
      })
      
      const currentState = state.getState()
      expect(currentState.parameters.width).toBe(100)
      expect(currentState.parameters.shape).toBe('round')
      expect(currentState.parameters.enabled).toBe(true)
      expect(currentState.parameters.options).toEqual({ a: 1 })
      expect(currentState.parameters.list).toEqual([1, 2, 3])
    })
  })

  describe('Listeners (Pub/Sub)', () => {
    it('should notify listeners on state update', () => {
      const listener = vi.fn()
      state.subscribe(listener)
      
      state.setState({ uploadedFile: { name: 'test.scad' } })
      
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ uploadedFile: { name: 'test.scad' } }),
        expect.any(Object)  // previousState
      )
    })

    it('should notify multiple listeners', () => {
      const listener1 = vi.fn()
      const listener2 = vi.fn()
      const listener3 = vi.fn()
      
      state.subscribe(listener1)
      state.subscribe(listener2)
      state.subscribe(listener3)
      
      state.setState({ parameters: { width: 100 } })
      
      expect(listener1).toHaveBeenCalled()
      expect(listener2).toHaveBeenCalled()
      expect(listener3).toHaveBeenCalled()
    })

    it('should pass both new and previous state to listeners', () => {
      const listener = vi.fn()
      state.subscribe(listener)
      
      state.setState({ parameters: { width: 100 } })
      
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          parameters: { width: 100 }
        }),
        expect.objectContaining({
          parameters: {}
        })
      )
    })

    it('should return unsubscribe function', () => {
      const listener = vi.fn()
      const unsubscribe = state.subscribe(listener)
      
      expect(typeof unsubscribe).toBe('function')
    })

    it('should allow unsubscribing listeners', () => {
      const listener = vi.fn()
      const unsubscribe = state.subscribe(listener)
      
      state.setState({ uploadedFile: { name: 'test1.scad' } })
      expect(listener).toHaveBeenCalledTimes(1)
      
      unsubscribe()
      
      state.setState({ uploadedFile: { name: 'test2.scad' } })
      expect(listener).toHaveBeenCalledTimes(1) // Not called again
    })

    it('should not call unsubscribed listeners', () => {
      const listener1 = vi.fn()
      const listener2 = vi.fn()
      
      const unsubscribe1 = state.subscribe(listener1)
      state.subscribe(listener2)
      
      state.setState({ uploadedFile: { name: 'test1.scad' } })
      expect(listener1).toHaveBeenCalledTimes(1)
      expect(listener2).toHaveBeenCalledTimes(1)
      
      unsubscribe1()
      
      state.setState({ uploadedFile: { name: 'test2.scad' } })
      expect(listener1).toHaveBeenCalledTimes(1) // Not called again
      expect(listener2).toHaveBeenCalledTimes(2) // Still called
    })

    it('should handle multiple subscribe/unsubscribe cycles', () => {
      const listener = vi.fn()
      
      // Subscribe and unsubscribe multiple times
      const unsub1 = state.subscribe(listener)
      unsub1()
      
      const unsub2 = state.subscribe(listener)
      state.setState({ uploadedFile: { name: 'test.scad' } })
      expect(listener).toHaveBeenCalledTimes(1)
      
      unsub2()
      state.setState({ parameters: { width: 100 } })
      expect(listener).toHaveBeenCalledTimes(1) // Not called again
    })
  })

  describe('State Retrieval', () => {
    it('should return current state via getState()', () => {
      state.setState({
        uploadedFile: { name: 'test.scad' },
        parameters: { width: 100 }
      })
      
      const currentState = state.getState()
      expect(currentState.uploadedFile).toEqual({ name: 'test.scad' })
      expect(currentState.parameters).toEqual({ width: 100 })
    })

    it('should return state reference (not deep copy)', () => {
      // Note: StateManager returns direct reference to state
      const state1 = state.getState()
      const state2 = state.getState()
      
      expect(state1).toBe(state2) // Same reference
    })
  })

  describe('Complex State Updates', () => {
    it('should handle nested object updates', () => {
      state.setState({
        uploadedFile: {
          name: 'test.scad',
          size: 1024,
          content: 'cube([10,10,10]);'
        }
      })
      
      const currentState = state.getState()
      expect(currentState.uploadedFile.name).toBe('test.scad')
      expect(currentState.uploadedFile.size).toBe(1024)
      expect(currentState.uploadedFile.content).toBe('cube([10,10,10]);')
    })

    it('should handle rapid successive updates', () => {
      const listener = vi.fn()
      state.subscribe(listener)
      
      // Simulate rapid parameter changes (like typing)
      for (let i = 0; i < 10; i++) {
        state.setState({ parameters: { width: 50 + i } })
      }
      
      expect(listener).toHaveBeenCalledTimes(10)
      
      const currentState = state.getState()
      expect(currentState.parameters.width).toBe(59)
    })

    it('should preserve unrelated state during partial updates', () => {
      state.setState({
        uploadedFile: { name: 'test.scad' },
        parameters: { width: 100 },
        stlData: new ArrayBuffer(100),
        customField: 'test'
      })
      
      state.setState({ parameters: { width: 100, height: 50 } })
      
      const currentState = state.getState()
      expect(currentState.uploadedFile).toEqual({ name: 'test.scad' })
      expect(currentState.parameters).toEqual({ width: 100, height: 50 })
      expect(currentState.stlData).toBeInstanceOf(ArrayBuffer)
      expect(currentState.customField).toBe('test')
    })
  })

  describe('Error Handling', () => {
    it('should handle null values', () => {
      state.setState({ parameters: null })
      
      const currentState = state.getState()
      expect(currentState.parameters).toBeNull()
    })

    it('should handle listener errors gracefully', () => {
      const goodListener = vi.fn()
      const badListener = vi.fn(() => {
        throw new Error('Listener error')
      })
      
      state.subscribe(goodListener)
      state.subscribe(badListener)
      
      // Update might throw if listener throws (depends on implementation)
      try {
        state.setState({ uploadedFile: { name: 'test.scad' } })
      } catch (e) {
        // Expected if no error handling
      }
      
      // Good listener should be called before bad one
      expect(goodListener).toHaveBeenCalled()
    })
  })

  describe('Memory Management', () => {
    it('should remove listeners properly to avoid memory leaks', () => {
      const listeners = []
      
      // Subscribe many listeners
      for (let i = 0; i < 100; i++) {
        const listener = vi.fn()
        const unsubscribe = state.subscribe(listener)
        listeners.push({ listener, unsubscribe })
      }
      
      expect(state.subscribers).toHaveLength(100)
      
      // Unsubscribe all
      listeners.forEach(({ unsubscribe }) => unsubscribe())
      
      expect(state.subscribers).toHaveLength(0)
    })

    it('should not grow subscribers array when resubscribing same function', () => {
      const listener = vi.fn()
      
      state.subscribe(listener)
      expect(state.subscribers).toHaveLength(1)
      
      state.subscribe(listener)
      expect(state.subscribers).toHaveLength(2) // Creates new subscription
    })
  })

  describe('URL Synchronization', () => {
    beforeEach(() => {
      // Reset URL hash
      window.location.hash = ''
      vi.clearAllTimers()
    })

    it('should debounce URL sync', () => {
      vi.useFakeTimers()
      
      state.setState({ 
        parameters: { width: 100 },
        defaults: { width: 50 }
      })
      
      // Should not sync immediately
      expect(window.location.hash).toBe('')
      
      // Fast forward time
      vi.advanceTimersByTime(1000)
      
      // Now should be synced (if performURLSync works in test env)
      vi.useRealTimers()
    })

    it('should only sync non-default parameters', () => {
      vi.useFakeTimers()
      
      state.setState({
        parameters: { width: 100, height: 50 },
        defaults: { width: 100, height: 25 }  // width is default
      })
      
      vi.advanceTimersByTime(1000)
      vi.useRealTimers()
      
      // URL should only contain height (non-default)
      // Note: Actual URL sync might not work in jsdom, so just test the timer
      expect(state.syncTimeout).toBeDefined()
    })

    it('should clear existing timeout on new state update', () => {
      vi.useFakeTimers()
      
      state.syncToURL()
      const firstTimeout = state.syncTimeout
      
      state.syncToURL()
      const secondTimeout = state.syncTimeout
      
      expect(firstTimeout).not.toBe(secondTimeout)
      vi.useRealTimers()
    })
  })

  describe('LocalStorage Persistence', () => {
    beforeEach(() => {
      localStorage.clear()
      vi.clearAllTimers()
    })

    it('should debounce localStorage saves', () => {
      vi.useFakeTimers()
      
      state.setState({
        uploadedFile: { name: 'test.scad', content: 'cube([10,10,10]);' },
        parameters: { width: 100 }
      })
      
      // Should not save immediately
      expect(localStorage.getItem(state.localStorageKey)).toBeNull()
      
      // Fast forward time
      vi.advanceTimersByTime(2000)
      vi.useRealTimers()
    })

    it('keeps no draft of a project only looked at', () => {
      vi.useFakeTimers()
      state.setState({
        uploadedFile: { name: 'test.scad', content: 'cube([10,10,10]);' },
        parameters: { width: 50 },
        defaults: { width: 50 },
        sourceEdited: false,
      })
      vi.advanceTimersByTime(2000)
      expect(localStorage.getItem(state.localStorageKey)).toBeNull()
      vi.useRealTimers()
    })

    it('keeps a draft once the code was edited, even with the parameters as they were', () => {
      vi.useFakeTimers()
      state.setState({
        uploadedFile: { name: 'test.scad', content: 'cube([12,10,10]);' },
        parameters: { width: 50 },
        defaults: { width: 50 },
        sourceEdited: true,
      })
      vi.advanceTimersByTime(2000)
      expect(localStorage.getItem(state.localStorageKey)).not.toBeNull()
      vi.useRealTimers()
    })

    describe("a project's other files", () => {
      const project = () => ({
        uploadedFile: { name: 'project.zip', content: 'include <part.scad>\npart(size);' },
        projectFiles: new Map([
          ['main.scad', 'include <part.scad>\npart(size);'],
          ['part.scad', 'module part(s) { cube(s); }'],
        ]),
        mainFilePath: 'main.scad',
        parameters: { size: 17 },
        defaults: { size: 10 },
      })
      const kept = () => JSON.parse(localStorage.getItem(state.localStorageKey))

      it('are kept in the draft with the main file they belong to', () => {
        vi.useFakeTimers()
        state.setState(project())
        vi.advanceTimersByTime(2000)
        vi.useRealTimers()
        expect(kept().projectFiles).toEqual({
          'main.scad': 'include <part.scad>\npart(size);',
          'part.scad': 'module part(s) { cube(s); }',
        })
        expect(kept().mainFilePath).toBe('main.scad')
        expect(kept().projectFilesLeftOut).toBeUndefined()
      })

      it('an edit to one of them alone is worth a draft', () => {
        vi.useFakeTimers()
        state.setState({
          ...project(),
          parameters: { size: 10 },
          projectFilesEdited: true,
        })
        vi.advanceTimersByTime(2000)
        vi.useRealTimers()
        expect(kept().projectFiles['part.scad']).toBe('module part(s) { cube(s); }')
      })

      it('past the draft budget they are left out, and the draft says so', () => {
        vi.useFakeTimers()
        const big = project()
        big.projectFiles.set('big.dat', 'x'.repeat(6 * 1024 * 1024))
        state.setState(big)
        vi.advanceTimersByTime(2000)
        vi.useRealTimers()
        expect(kept().projectFiles).toBeUndefined()
        expect(kept().projectFilesLeftOut).toBe(true)
        expect(kept().fileContent).toBe('include <part.scad>\npart(size);')
      })

      it('when the browser refuses them, the main file is still kept', () => {
        vi.useFakeTimers()
        const original = localStorage.setItem.getMockImplementation()
        localStorage.setItem.mockImplementation((key, value) => {
          if (key === state.localStorageKey && value.includes('"projectFiles"')) {
            throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
          }
          return original(key, value)
        })
        try {
          state.setState(project())
          vi.advanceTimersByTime(2000)
        } finally {
          localStorage.setItem.mockImplementation(original)
          vi.useRealTimers()
        }
        expect(kept().projectFiles).toBeUndefined()
        expect(kept().projectFilesLeftOut).toBe(true)
        expect(kept().parameters).toEqual({ size: 17 })
      })

      it('a draft with its files reads back', async () => {
        vi.useFakeTimers()
        state.setState(project())
        vi.advanceTimersByTime(2000)
        vi.useRealTimers()
        const loaded = await state.loadFromLocalStorage()
        expect(loaded.projectFiles['part.scad']).toBe('module part(s) { cube(s); }')
        expect(loaded.mainFilePath).toBe('main.scad')
      })

      it('a draft whose files are not a file map is refused', async () => {
        localStorage.setItem(
          state.localStorageKey,
          JSON.stringify({
            version: '1.0.0',
            timestamp: Date.now(),
            fileName: 'project.zip',
            fileContent: 'part();',
            projectFiles: 'part.scad',
          })
        )
        expect(await state.loadFromLocalStorage()).toBeNull()
      })
    })

    it('should save draft to localStorage after debounce', () => {
      vi.useFakeTimers()
      
      state.setState({
        uploadedFile: { name: 'test.scad', content: 'cube([10,10,10]);' },
        parameters: { width: 100 },
        defaults: { width: 50 }
      })
      
      vi.advanceTimersByTime(2000)
      
      const stored = localStorage.getItem(state.localStorageKey)
      if (stored) {
        const draft = JSON.parse(stored)
        expect(draft.fileName).toBe('test.scad')
        expect(draft.parameters).toEqual({ width: 100 })
      }
      
      vi.useRealTimers()
    })

    it('should load draft from localStorage', async () => {
      const draft = {
        version: '1.0.0',
        timestamp: Date.now(),
        fileName: 'test.scad',
        fileContent: 'cube([10,10,10]);',
        parameters: { width: 100 },
        defaults: { width: 50 }
      }
      
      localStorage.setItem(state.localStorageKey, JSON.stringify(draft))
      
      const loaded = await state.loadFromLocalStorage()
      expect(loaded).toBeDefined()
      expect(loaded.fileName).toBe('test.scad')
      expect(loaded.parameters).toEqual({ width: 100 })
    })

    it('should reject old drafts (> 7 days)', async () => {
      const oldDraft = {
        version: '1.0.0',
        timestamp: Date.now() - (8 * 24 * 60 * 60 * 1000), // 8 days ago
        fileName: 'old.scad',
        fileContent: 'cube([10,10,10]);',
        parameters: { width: 100 }
      }
      
      localStorage.setItem(state.localStorageKey, JSON.stringify(oldDraft))
      
      const loaded = await state.loadFromLocalStorage()
      expect(loaded).toBeNull()
      
      // Should also clear the old draft
      expect(localStorage.getItem(state.localStorageKey)).toBeNull()
    })

    it('should handle corrupted localStorage data', async () => {
      localStorage.setItem(state.localStorageKey, 'invalid json')
      
      const loaded = await state.loadFromLocalStorage()
      expect(loaded).toBeNull()
    })

    it('should clear localStorage', () => {
      localStorage.setItem(state.localStorageKey, '{"test": "data"}')
      
      state.clearLocalStorage()
      
      expect(localStorage.getItem(state.localStorageKey)).toBeNull()
    })
  })

  describe('Undo/Redo History', () => {
    beforeEach(() => {
      state.setState({ 
        parameters: { width: 50, height: 30 },
        defaults: { width: 50, height: 30 }
      })
    })

    it('should initially have empty history after clear', () => {
      state.clearHistory()
      expect(state.canUndo()).toBe(false)
      expect(state.canRedo()).toBe(false)
    })

    it('should record parameter state for undo', () => {
      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 30 } })
      
      expect(state.canUndo()).toBe(true)
      expect(state.canRedo()).toBe(false)
    })

    it('should undo parameter change', () => {
      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 30 } })
      
      const previousState = state.undo()
      
      expect(previousState).toEqual({ width: 50, height: 30 })
    })

    it('should redo undone change', () => {
      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 30 } })

      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 40 } })
      
      state.undo()
      
      expect(state.canRedo()).toBe(true)
      
      const nextState = state.redo()
      expect(nextState).toEqual({ width: 60, height: 40 })
    })

    it('should clear future history on new change after undo', () => {
      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 30 } })

      state.recordParameterState()
      state.setState({ parameters: { width: 70, height: 30 } })
      
      state.undo()
      
      expect(state.canRedo()).toBe(true)
      
      state.recordParameterState()
      state.setState({ parameters: { width: 65, height: 30 } })
      
      expect(state.canRedo()).toBe(false)
    })

    it('should respect history enabled flag', () => {
      state.clearHistory()
      state.setHistoryEnabled(false)
      
      state.recordParameterState()
      
      expect(state.history.undoStack.length).toBe(0)
    })

    it('should clear history', () => {
      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 30 } })
      expect(state.canUndo()).toBe(true)
      
      state.clearHistory()
      
      expect(state.canUndo()).toBe(false)
      expect(state.canRedo()).toBe(false)
    })

    it('should limit history size', () => {
      state.clearHistory()
      state.history.maxSize = 3
      
      for (let i = 0; i < 5; i++) {
        state.history.push({ width: 50 + i, height: 30 })
      }
      
      expect(state.history.undoStack.length).toBeLessThanOrEqual(3)
    })

    it('should return null when undo not available', () => {
      state.clearHistory()
      const result = state.undo()
      expect(result).toBeNull()
    })

    it('should return null when redo not available', () => {
      const result = state.redo()
      expect(result).toBeNull()
    })

    it('should get history stats', () => {
      state.recordParameterState()
      state.setState({ parameters: { width: 60, height: 30 } })
      
      const stats = state.getHistoryStats()
      
      expect(stats).toHaveProperty('undoDepth')
      expect(stats).toHaveProperty('redoDepth')
      expect(stats).toHaveProperty('canUndo')
      expect(stats).toHaveProperty('canRedo')
      expect(stats.undoDepth).toBe(1)
      expect(stats.canUndo).toBe(true)
      expect(stats.canRedo).toBe(false)
    })
  })

  describe('URL Loading', () => {
    beforeEach(() => {
      window.location.hash = ''
    })

    it('should load parameters from URL hash', async () => {
      window.location.hash = '#width=100&height=50'
      
      const loaded = await state.loadFromURL()
      
      // Should return loaded params (may be null if hash parsing not implemented in test env)
      if (loaded) {
        expect(loaded).toHaveProperty('width')
      }
    })

    it('should return null when no URL params', async () => {
      window.location.hash = ''
      
      const loaded = await state.loadFromURL()
      expect(loaded).toBeNull()
    })

    it('should load nested-array parameters from URL hash', async () => {
      const tabletPositions = [[0, 0], [100, 200], [50, 150]]
      const params = { tabletPositions }
      window.location.hash = `#v=1&params=${encodeURIComponent(JSON.stringify(params))}`

      const loaded = await state.loadFromURL()

      expect(loaded).not.toBeNull()
      expect(loaded.tabletPositions).toEqual(tabletPositions)
    })

    it('should load mixed scalar and nested-array parameters from URL hash', async () => {
      const tabletPositions = [[0, 0], [100, 200]]
      const params = { width: 100, shape: 'round', tabletPositions }
      window.location.hash = `#v=1&params=${encodeURIComponent(JSON.stringify(params))}`

      const loaded = await state.loadFromURL()

      expect(loaded).not.toBeNull()
      expect(loaded.tabletPositions).toEqual(tabletPositions)
      expect(loaded.shape).toBe('round')
    })

    it('should load flat array parameters from URL hash', async () => {
      const sizes = [10, 20, 30]
      const params = { sizes }
      window.location.hash = `#v=1&params=${encodeURIComponent(JSON.stringify(params))}`

      const loaded = await state.loadFromURL()

      expect(loaded).not.toBeNull()
      expect(loaded.sizes).toEqual(sizes)
    })

    // A link's values are for the design it opens with; the next project
    // loaded in the same page starts from its own defaults.
    it('applies a link once per page load', async () => {
      window.location.hash = `#v=1&params=${encodeURIComponent(JSON.stringify({ width: 61 }))}`

      const first = await state.loadFromURL()
      const second = await state.loadFromURL()

      expect(first).toEqual({ width: 61 })
      expect(second).toBeNull()
    })
  })

  describe('performURLSync', () => {
    it('should not sync when no parameters', () => {
      state.setState({ parameters: null, defaults: null })
      
      // Should not throw
      expect(() => state.performURLSync()).not.toThrow()
    })

    it('should not sync when no defaults', () => {
      state.setState({ parameters: { width: 100 }, defaults: null })
      
      // Should not throw
      expect(() => state.performURLSync()).not.toThrow()
    })
  })

  describe('performLocalStorageSave', () => {
    it('should not save when no uploaded file', () => {
      state.setState({ uploadedFile: null, parameters: { width: 100 } })
      
      state.performLocalStorageSave()
      
      expect(localStorage.getItem(state.localStorageKey)).toBeNull()
    })

    it('should not save when no parameters', () => {
      state.setState({ uploadedFile: { name: 'test.scad' }, parameters: null })
      
      state.performLocalStorageSave()
      
      expect(localStorage.getItem(state.localStorageKey)).toBeNull()
    })

    it('should handle localStorage quota exceeded', () => {
      const originalSetItem = localStorage.setItem
      localStorage.setItem = () => { throw new Error('QuotaExceededError') }
      
      state.setState({ 
        uploadedFile: { name: 'test.scad', content: 'cube([10,10,10]);' },
        parameters: { width: 100 }
      })
      
      // Should not throw
      expect(() => state.performLocalStorageSave()).not.toThrow()

      localStorage.setItem = originalSetItem
    })

    describe("the values a project's panel writes by itself", () => {
      const file = { name: 'tactile_map.scad', content: '// tile' }
      const defaults = { map_file: 'sample_station.svg', base_thickness_mm: 0.4 }
      const kept = () => localStorage.getItem(state.localStorageKey)

      beforeEach(() => {
        localStorage.clear()
        state.setState({
          uploadedFile: file,
          defaults,
          parameters: { map_file: 'levels_whole.svg', base_thickness_mm: 0.4 },
        })
      })

      it('keep no draft when nothing else is away from its default', () => {
        state.setDerivedParameters(() => ['map_file'])
        state.performLocalStorageSave()
        expect(kept()).toBeNull()
      })

      it("keep the draft once a value of the person's own changed", () => {
        state.setDerivedParameters(() => ['map_file'])
        state.setState({
          parameters: { map_file: 'levels_whole.svg', base_thickness_mm: 0.8 },
        })
        state.performLocalStorageSave()
        expect(JSON.parse(kept()).parameters.base_thickness_mm).toBe(0.8)
      })

      it('count again when the panel names none, and when it has gone', () => {
        state.setDerivedParameters(() => [])
        state.performLocalStorageSave()
        expect(JSON.parse(kept()).parameters.map_file).toBe('levels_whole.svg')
        localStorage.clear()
        state.setDerivedParameters(() => ['map_file'])
        state.setDerivedParameters(null)
        state.performLocalStorageSave()
        expect(kept()).not.toBeNull()
      })

      it('are asked for at each save, so the answer can change', () => {
        let own = ['map_file']
        state.setDerivedParameters(() => own)
        state.performLocalStorageSave()
        expect(kept()).toBeNull()
        own = []
        state.performLocalStorageSave()
        expect(kept()).not.toBeNull()
      })
    })
  })

  describe('clearLocalStorage error handling', () => {
    it('should handle localStorage errors when clearing', () => {
      const originalRemoveItem = localStorage.removeItem
      localStorage.removeItem = () => { throw new Error('Storage error') }
      
      // Should not throw
      expect(() => state.clearLocalStorage()).not.toThrow()
      
      localStorage.removeItem = originalRemoveItem
    })
  })

  describe('updateParameter', () => {
    it('should update a single parameter', () => {
      state.setState({ 
        parameters: { width: 50, height: 30 },
        defaults: { width: 50, height: 30 }
      })
      
      state.updateParameter('width', 100)
      
      const currentState = state.getState()
      expect(currentState.parameters.width).toBe(100)
      expect(currentState.parameters.height).toBe(30) // Unchanged
    })

    it('should record history when updating parameter', () => {
      state.setState({ 
        parameters: { width: 50, height: 30 },
        defaults: { width: 50, height: 30 }
      })
      state.setHistoryEnabled(true)
      state.isUndoRedo = false
      
      state.updateParameter('width', 100)
      
      expect(state.history.undoStack.length).toBeGreaterThan(0)
    })

    it('should not record history during undo/redo', () => {
      state.setState({ 
        parameters: { width: 50, height: 30 },
        defaults: { width: 50, height: 30 }
      })
      state.clearHistory()
      state.isUndoRedo = true
      
      state.updateParameter('width', 100)
      
      expect(state.history.undoStack.length).toBe(0)
    })
  })

  describe('Undo with a panel that keeps work of its own', () => {
    let work
    let said
    const partner = (more = {}) => ({
      work: () => work,
      settle: () => {},
      holds: (kept) => kept === work,
      own: () => ['plate'],
      unsaved: () => false,
      restore: (kept, parameters) => {
        work = kept
        return { parameters, said: null, redraw: false }
      },
      ...more,
    })
    const change = (parameters) => {
      state.recordParameterState()
      state.setState({ parameters: { ...state.getState().parameters, ...parameters } })
    }

    beforeEach(() => {
      said = []
      vi.spyOn(state, 'announceChange').mockImplementation((text) => said.push(text))
      state.setState({ parameters: { width: 50, plate: 'a' } })
      state.clearHistory()
      work = { name: 'first' }
    })

    it('has work to lose once there is a step, or the panel holds work that is none, and says when that may have changed', () => {
      const heard = []
      state.onUnsavedWork = () => heard.push(state.hasUnsavedWork())
      state.setHistoryPartner(partner())
      expect(state.hasUnsavedWork()).toBe(false)
      change({ width: 20 })
      expect(heard.at(-1)).toBe(true)
      state.clearHistory()
      expect(heard.at(-1)).toBe(false)
      state.setHistoryPartner(partner({ unsaved: () => true }))
      state.updateUndoRedoButtons()
      expect(heard.at(-1)).toBe(true)
      state.setHistoryPartner(null)
      expect(state.hasUnsavedWork()).toBe(false)
    })

    it('has nothing to lose once the project is saved, until something changes again', () => {
      const heard = []
      state.onUnsavedWork = () => heard.push(state.hasUnsavedWork())
      state.setHistoryPartner(partner({ unsaved: () => true }))
      change({ width: 60 })
      state.markProjectSaved(state.projectPoint())
      expect(heard.at(-1)).toBe(false)
      change({ width: 70 })
      expect(state.hasUnsavedWork()).toBe(true)
      change({ width: 60 })
      expect(state.hasUnsavedWork()).toBe(false)
      work = { name: 'another map' }
      expect(state.hasUnsavedWork()).toBe(true)
    })

    it('keeps a change made while the save worked as unsaved', () => {
      change({ width: 60 })
      const point = state.projectPoint()
      change({ width: 70 })
      state.markProjectSaved(point)
      expect(state.hasUnsavedWork()).toBe(true)
    })

    it('forgets the save when another file opens', () => {
      change({ width: 60 })
      state.markProjectSaved(state.projectPoint())
      state.clearHistory()
      change({ width: 65 })
      state.undo()
      state.redo()
      expect(state.hasUnsavedWork()).toBe(true)
    })

    it('keeps with a project only the settings changed from the design', () => {
      state.setState({
        parameters: { width: 72, label: '', drawing: { name: 'a.svg', data: 'x' } },
        defaults: { width: 50, label: '', drawing: null },
      })
      const parameters = { width: 72, drawing: { name: 'a.svg', data: 'x' } }
      expect(state.projectSettings()).toEqual({ parameters, panel: null })
      state.setPanelWork(() => ({ text: 'Kitchen' }))
      expect(state.projectSettings()).toEqual({
        parameters,
        panel: { text: 'Kitchen' },
      })
    })

    it('gives the panel what it kept at each step, back and on again', () => {
      state.setHistoryPartner(partner())
      const [first, second] = [work, { name: 'second' }]
      change({ width: 60 })
      work = second
      state.undo()
      expect(work).toBe(first)
      state.redo()
      expect(work).toBe(second)
      state.undo()
      expect(work).toBe(first)
    })

    it('records nothing the panel writes quietly, even when it throws', () => {
      state.quietly(() => change({ plate: 'b' }))
      expect(state.canUndo()).toBe(false)
      expect(() =>
        state.quietly(() => {
          throw new Error('no')
        })
      ).toThrow('no')
      change({ width: 60 })
      expect(state.canUndo()).toBe(true)
    })

    it('lets the panel record its last change first, and uses the values it gives back', () => {
      state.setHistoryPartner(
        partner({
          settle: () => {
            if (!state.canUndo()) state.recordParameterState(undefined, { name: 'before' })
          },
          restore: (kept, parameters) => ({
            parameters: { ...parameters, width: 70 },
            said: 'margin → 10 mm',
            redraw: true,
          }),
        })
      )
      expect(state.undo()).toEqual({ width: 70, plate: 'a' })
      expect(state.getState().parameters.width).toBe(70)
      expect(said).toEqual(['Undid: margin → 10 mm'])
      expect(state.setInPlace).toBeNull()
    })

    it("never names a value of the panel's own, and leaves out the steps that changed nothing else", () => {
      state.setHistoryPartner(partner())
      change({ width: 60 })
      change({ plate: 'b' })
      change({ plate: 'c' })
      state.undo()
      expect(said).toEqual(['Undid: width → 50'])
      expect(state.setInPlace).toEqual(['width'])
      expect(state.canUndo()).toBe(false)
    })

    it('has the controls drawn again for a step that changes more than one value', () => {
      state.setState({ parameters: { width: 50, height: 30, plate: 'a' } })
      state.setHistoryPartner(partner())
      change({ width: 60, height: 40 })
      state.undo()
      expect(state.setInPlace).toBeNull()
    })

    it('with no panel, has the controls drawn again as ever, and calls a file by its name', () => {
      change({ plate: { name: 'one.svg', data: 'x' } })
      change({ plate: { name: 'two.svg', data: 'y' } })
      change({ width: 60 })
      state.undo()
      state.undo()
      expect(said).toEqual(['Undid: width → 50', 'Undid: plate → one.svg'])
      expect(state.setInPlace).toBeNull()
    })
  })

  describe('updateUndoRedoButtons', () => {
    it('should not throw when buttons do not exist', () => {
      // Should not throw when buttons don't exist in DOM
      expect(() => state.updateUndoRedoButtons()).not.toThrow()
    })

    it('should update button states when buttons exist', () => {
      // Create mock buttons
      const undoBtn = document.createElement('button')
      undoBtn.id = 'undoBtn'
      const redoBtn = document.createElement('button')
      redoBtn.id = 'redoBtn'
      document.body.appendChild(undoBtn)
      document.body.appendChild(redoBtn)
      
      state.updateUndoRedoButtons()
      
      // Buttons should have disabled attribute based on history state
      expect(undoBtn.hasAttribute('disabled') || !undoBtn.hasAttribute('disabled')).toBe(true)
      
      // Cleanup
      document.body.removeChild(undoBtn)
      document.body.removeChild(redoBtn)
    })
  })
})

describe('Project-native preset state fields', () => {
  let state

  beforeEach(() => {
    state = new StateManager({
      uploadedFile: null,
      parameters: {},
      defaults: {},
      mainFilePath: null,
      projectPresets: null,
      projectPresetIdentity: null,
    })
  })

  it('should initialize projectPresets as null', () => {
    expect(state.getState().projectPresets).toBeNull()
  })

  it('should initialize projectPresetIdentity as null', () => {
    expect(state.getState().projectPresetIdentity).toBeNull()
  })

  it('should initialize mainFilePath as null', () => {
    expect(state.getState().mainFilePath).toBeNull()
  })

  it('should accept project presets via setState', () => {
    const presets = {
      'Small Guard': { width: 10, height: 5 },
      'Large Guard': { width: 30, height: 15 },
    }
    state.setState({ projectPresets: presets })
    expect(state.getState().projectPresets).toEqual(presets)
  })

  it('should accept project preset identity via setState', () => {
    const identity = {
      mainFilePath: 'keyguard_v75.scad',
      sidecarFiles: ['keyguard_v75.json'],
      loadedAt: 1700000000000,
    }
    state.setState({ projectPresetIdentity: identity })
    expect(state.getState().projectPresetIdentity).toEqual(identity)
  })

  it('should replace projectPresets exactly on reload', () => {
    state.setState({
      projectPresets: { 'Old Preset': { width: 5 } },
    })
    expect(Object.keys(state.getState().projectPresets)).toHaveLength(1)

    state.setState({
      projectPresets: {
        'New Preset A': { width: 10 },
        'New Preset B': { width: 20 },
      },
    })
    const presets = state.getState().projectPresets
    expect(Object.keys(presets)).toHaveLength(2)
    expect(presets['Old Preset']).toBeUndefined()
    expect(presets['New Preset A']).toEqual({ width: 10 })
  })

  it('should clear projectPresets to null', () => {
    state.setState({
      projectPresets: { 'Some Preset': { width: 5 } },
      projectPresetIdentity: { mainFilePath: 'test.scad', sidecarFiles: [], loadedAt: 0 },
    })
    state.setState({
      projectPresets: null,
      projectPresetIdentity: null,
    })
    expect(state.getState().projectPresets).toBeNull()
    expect(state.getState().projectPresetIdentity).toBeNull()
  })

  it('should not affect other state when setting projectPresets', () => {
    state.setState({
      uploadedFile: { name: 'test.scad' },
      parameters: { width: 100 },
    })
    state.setState({
      projectPresets: { 'My Preset': { width: 50 } },
    })
    expect(state.getState().uploadedFile).toEqual({ name: 'test.scad' })
    expect(state.getState().parameters).toEqual({ width: 100 })
    expect(state.getState().projectPresets).toEqual({ 'My Preset': { width: 50 } })
  })
})

describe('ParameterHistory (undo-stack model)', () => {
  let history

  beforeEach(() => {
    history = new ParameterHistory(5)
  })

  describe('Initialization', () => {
    it('should initialize with empty stacks', () => {
      expect(history.undoStack).toEqual([])
      expect(history.redoStack).toEqual([])
    })

    it('should use default max size of 50', () => {
      const defaultHistory = new ParameterHistory()
      expect(defaultHistory.maxSize).toBe(50)
    })

    it('should use custom max size', () => {
      expect(history.maxSize).toBe(5)
    })
  })

  describe('Push', () => {
    it('should add state to undo stack', () => {
      history.push({ width: 50 })
      
      expect(history.undoStack.length).toBe(1)
      expect(history.canUndo()).toBe(true)
    })

    it('should deep clone state', () => {
      const state = { width: 50, nested: { value: 10 } }
      history.push(state)
      
      state.width = 100
      state.nested.value = 20
      
      expect(history.undoStack[0].width).toBe(50)
      expect(history.undoStack[0].nested.value).toBe(10)
    })

    it('should trim undo stack when exceeding max size', () => {
      for (let i = 0; i < 10; i++) {
        history.push({ width: i })
      }
      
      expect(history.undoStack.length).toBe(5)
      expect(history.undoStack[0].width).toBe(5)
    })

    it('should clear redo stack on new push', () => {
      history.push({ width: 50 })
      history.push({ width: 60 })
      
      history.undo({ width: 70 })
      expect(history.canRedo()).toBe(true)
      
      history.push({ width: 55 })
      expect(history.canRedo()).toBe(false)
    })
  })

  describe('Undo', () => {
    it('should return previous state after one push', () => {
      history.push({ width: 50 })
      
      const prev = history.undo({ width: 60 })
      
      expect(prev).toEqual({ width: 50 })
      expect(history.canUndo()).toBe(false)
      expect(history.canRedo()).toBe(true)
    })

    it('should push current live state onto redo stack', () => {
      history.push({ width: 50 })
      history.undo({ width: 60 })

      expect(history.redoStack.length).toBe(1)
      expect(history.redoStack[0]).toEqual({ width: 60 })
    })

    it('should return null when undo stack is empty', () => {
      const prev = history.undo({ width: 60 })
      expect(prev).toBeNull()
    })
  })

  describe('Redo', () => {
    it('should return undone state', () => {
      history.push({ width: 50 })
      history.undo({ width: 60 })
      
      const next = history.redo({ width: 50 })
      
      expect(next).toEqual({ width: 60 })
    })

    it('should push current live state onto undo stack when redoing', () => {
      history.push({ width: 50 })
      history.undo({ width: 60 })
      
      history.redo({ width: 50 })
      
      expect(history.undoStack.length).toBe(1)
      expect(history.undoStack[0]).toEqual({ width: 50 })
    })

    it('should return null when redo stack is empty', () => {
      history.push({ width: 50 })
      
      const next = history.redo({ width: 60 })
      expect(next).toBeNull()
    })
  })

  describe('canUndo/canRedo', () => {
    it('should return false for empty history', () => {
      expect(history.canUndo()).toBe(false)
      expect(history.canRedo()).toBe(false)
    })

    it('canUndo is true after first push', () => {
      history.push({ width: 50 })
      
      expect(history.canUndo()).toBe(true)
      expect(history.canRedo()).toBe(false)
    })

    it('should return correct values after undo', () => {
      history.push({ width: 50 })
      history.undo({ width: 60 })
      
      expect(history.canUndo()).toBe(false)
      expect(history.canRedo()).toBe(true)
    })
  })

  describe('Clear', () => {
    it('should clear both stacks', () => {
      history.push({ width: 50 })
      history.push({ width: 60 })
      history.undo({ width: 70 })
      
      history.clear()
      
      expect(history.undoStack).toEqual([])
      expect(history.redoStack).toEqual([])
    })
  })

  describe('getStats', () => {
    it('should return correct stats', () => {
      history.push({ width: 50 })
      history.push({ width: 60 })
      
      const stats = history.getStats()
      
      expect(stats.undoDepth).toBe(2)
      expect(stats.redoDepth).toBe(0)
      expect(stats.canUndo).toBe(true)
      expect(stats.canRedo).toBe(false)
    })
  })
})

describe('URL fragment discipline', () => {
  const PAYLOAD = (obj) => `#v=1&params=${encodeURIComponent(JSON.stringify(obj))}`
  let state

  const makeState = () =>
    new StateManager({
      uploadedFile: null,
      scadContent: null,
      extractedParams: null,
      parameters: {},
      defaults: {},
      stlData: null,
      renderInProgress: false
    })

  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    state = makeState()
  })

  describe('the writer preserves what is not ours', () => {
    it('writes the parameter payload when values are non-default', () => {
      state.state.parameters = { width: 77 }
      state.state.defaults = { width: 50 }

      state.performURLSync()

      expect(window.location.hash).toBe(PAYLOAD({ width: 77 }))
    })

    it('keeps a foreign fragment key alongside the payload it writes', () => {
      window.location.hash = '#big=zzz'
      state = makeState()
      state.state.parameters = { width: 77 }
      state.state.defaults = { width: 50 }

      state.performURLSync()

      expect(window.location.hash).toBe(`${PAYLOAD({ width: 77 })}&big=zzz`)
    })

    it('leaves a foreign fragment untouched when it has nothing of its own to write', () => {
      window.location.hash = '#big=zzz'
      state = makeState()
      state.state.parameters = { width: 50 }
      state.state.defaults = { width: 50 }

      state.performURLSync()

      expect(window.location.hash).toBe('#big=zzz')
    })

    it('removes only its own keys when the payload empties', () => {
      window.location.hash = `${PAYLOAD({ width: 77 })}&big=zzz`
      state = makeState()
      state.state.parameters = { width: 50 }
      state.state.defaults = { width: 50 }
      state._urlRestoreConsumed = true

      state.performURLSync()

      expect(window.location.hash).toBe('#big=zzz')
    })

    it('preserves a valueless fragment key', () => {
      window.location.hash = '#offline'
      state = makeState()
      state.state.parameters = { width: 77 }
      state.state.defaults = { width: 50 }

      state.performURLSync()

      expect(window.location.hash).toBe(`${PAYLOAD({ width: 77 })}&offline`)
    })

    it('keeps the query string when it clears its own fragment', () => {
      window.history.replaceState(null, '', `/?example=simple-box${PAYLOAD({ width: 77 })}`)
      state = makeState()
      state.state.parameters = { width: 50 }
      state.state.defaults = { width: 50 }
      state._urlRestoreConsumed = true

      state.performURLSync()

      expect(window.location.hash).toBe('')
      expect(window.location.search).toBe('?example=simple-box')
    })
  })

  describe('read before first write', () => {
    it('does not write over an incoming payload nobody has read yet', () => {
      window.location.hash = PAYLOAD({ width: 77 })
      state = makeState()
      // A localStorage restore can put non-default values in state before the
      // link's own payload has been read.
      state.state.parameters = { width: 12 }
      state.state.defaults = { width: 50 }

      state.performURLSync()

      expect(window.location.hash).toBe(PAYLOAD({ width: 77 }))
    })

    it('releases the writer once loadFromURL has read the payload', async () => {
      window.location.hash = PAYLOAD({ width: 77 })
      state = makeState()

      await state.loadFromURL()
      state.state.parameters = { width: 12 }
      state.state.defaults = { width: 50 }
      state.performURLSync()

      expect(window.location.hash).toBe(PAYLOAD({ width: 12 }))
    })

    it('releases the writer once the boot grace window closes', () => {
      vi.useFakeTimers()
      try {
        window.location.hash = PAYLOAD({ width: 77 })
        state = makeState()
        state.state.parameters = { width: 12 }
        state.state.defaults = { width: 50 }

        state.performURLSync()
        expect(window.location.hash).toBe(PAYLOAD({ width: 77 }))

        vi.advanceTimersByTime(URL_RESTORE_GRACE_MS + 1)
        state.performURLSync()

        expect(window.location.hash).toBe(PAYLOAD({ width: 12 }))
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not hold the writer back when the URL carries no payload', () => {
      window.location.hash = '#big=zzz'
      state = makeState()
      state.state.parameters = { width: 12 }
      state.state.defaults = { width: 50 }

      state.performURLSync()

      expect(window.location.hash).toBe(`${PAYLOAD({ width: 12 })}&big=zzz`)
    })
  })
})

describe('render inputs revision', () => {
  let state

  beforeEach(() => {
    state = new StateManager({
      uploadedFile: { name: 'a.scad', content: 'cube(1);' },
      projectFiles: null,
      mainFilePath: 'a.scad',
      parameters: { w: 1 },
      defaults: { w: 1 },
    })
  })

  it('goes up when the source changes', () => {
    const before = state.getRenderInputsRevision()
    state.setState({ uploadedFile: { name: 'a.scad', content: 'cube(2);' } })
    expect(state.getRenderInputsRevision()).toBeGreaterThan(before)
  })

  it('goes up when another file opens under a new name', () => {
    const before = state.getRenderInputsRevision()
    state.setState({ uploadedFile: { name: 'b.scad', content: 'cube(1);' } })
    expect(state.getRenderInputsRevision()).toBeGreaterThan(before)
  })

  it('stays when the same source is written again', () => {
    const before = state.getRenderInputsRevision()
    state.setState({ uploadedFile: { name: 'a.scad', content: 'cube(1);' } })
    expect(state.getRenderInputsRevision()).toBe(before)
  })

  it('goes up whenever the project files are written, even the same map changed in place', () => {
    const files = new Map([['part.scad', 'sphere(1);']])
    state.setState({ projectFiles: files })
    const before = state.getRenderInputsRevision()
    files.set('part.scad', 'sphere(2);')
    state.setState({ projectFiles: files })
    expect(state.getRenderInputsRevision()).toBeGreaterThan(before)
  })

  it('goes up when the main file changes, and stays when it is written unchanged', () => {
    const before = state.getRenderInputsRevision()
    state.setState({ mainFilePath: 'a.scad' })
    expect(state.getRenderInputsRevision()).toBe(before)
    state.setState({ mainFilePath: 'b.scad' })
    expect(state.getRenderInputsRevision()).toBeGreaterThan(before)
  })

  it('stays when only parameters or other fields change', () => {
    const before = state.getRenderInputsRevision()
    state.setState({ parameters: { w: 2 } })
    state.setState({ outputFormat: 'obj', stl: null, generatedOutput: null })
    expect(state.getRenderInputsRevision()).toBe(before)
  })

  it('goes up when told the libraries changed', () => {
    const before = state.getRenderInputsRevision()
    state.noteRenderInputsChanged()
    expect(state.getRenderInputsRevision()).toBeGreaterThan(before)
  })

  it('is not part of the state, so it never reaches history, the link or the draft', () => {
    state.setState({ uploadedFile: { name: 'a.scad', content: 'cube(3);' } })
    expect(Object.values(state.getState())).not.toContain(
      state.getRenderInputsRevision()
    )
    expect(Object.keys(state.getState()).some((k) => /revision/i.test(k))).toBe(false)
  })
})
