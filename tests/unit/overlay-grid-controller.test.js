/**
 * Auto-rotate's switch in Preview Settings & Info: it owns the state, drives
 * the preview, keeps the saved preference, and gives way to reduced motion.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { initOverlayGridController } from '../../src/js/overlay-grid-controller.js'

function previewManagerStub() {
  return {
    setAutoRotate: vi.fn(),
    setAutoRotateSpeed: vi.fn(),
    isAutoRotateEnabled: vi.fn(() => false),
  }
}

function setReducedMotion(matches) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes('prefers-reduced-motion') ? matches : false,
    media: query,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

describe('Auto-rotate switch', () => {
  let pm

  beforeEach(() => {
    localStorage.clear()
    setReducedMotion(false)
    document.body.innerHTML = `
      <label class="toggle-switch">
        <input type="checkbox" id="autoRotateSetting" />
        <span class="toggle-label">Auto-rotate</span>
      </label>
      <input type="range" id="rotationSpeedInput" min="0.1" max="3" step="0.1" value="0.5" />
      <span id="rotationSpeedValue">0.5°/s</span>
    `
    pm = previewManagerStub()
  })

  it('turns the preview rotating on and off and keeps the choice', () => {
    initOverlayGridController({ getPreviewManager: () => pm, updateStatus: vi.fn() })
    const toggle = document.getElementById('autoRotateSetting')

    toggle.checked = true
    toggle.dispatchEvent(new Event('change'))
    expect(pm.setAutoRotate).toHaveBeenLastCalledWith(true)
    expect(localStorage.setItem).toHaveBeenCalledWith(expect.stringContaining('auto-rotate'), 'true')

    toggle.checked = false
    toggle.dispatchEvent(new Event('change'))
    expect(pm.setAutoRotate).toHaveBeenLastCalledWith(false)
  })

  it('stays off when the person prefers reduced motion', () => {
    setReducedMotion(true)
    initOverlayGridController({ getPreviewManager: () => pm, updateStatus: vi.fn() })
    const toggle = document.getElementById('autoRotateSetting')

    toggle.checked = true
    toggle.dispatchEvent(new Event('change'))
    expect(pm.setAutoRotate).not.toHaveBeenCalledWith(true)
    expect(toggle.checked).toBe(false)
  })

  it('shows the saved choice once the preview connects', () => {
    initOverlayGridController({ getPreviewManager: () => pm, updateStatus: vi.fn() })
      .setAutoRotation(true)
    expect(document.getElementById('autoRotateSetting').checked).toBe(true)
  })
})

// The speed slider says what the model does: three.js turns 6 degrees a
// second for each unit the slider stores, and the preview starts at the
// speed the slider shows.
describe('Auto-rotate speed', () => {
  let pm

  beforeEach(() => {
    localStorage.clear()
    setReducedMotion(false)
    document.body.innerHTML = `
      <input type="checkbox" id="autoRotateSetting" />
      <input type="range" id="rotationSpeedInput" min="0.1" max="3" step="0.1" value="0.5" />
      <span id="rotationSpeedValue">0.5°/s</span>
    `
    pm = {
      ...previewManagerStub(),
      getGridSize: vi.fn(() => ({ widthMm: 220, heightMm: 220 })),
      setOverlayOpacity: vi.fn(),
      setOverlaySize: vi.fn(),
      overlayConfig: {},
    }
  })

  it('shows and says the speed in real degrees per second', () => {
    initOverlayGridController({ getPreviewManager: () => pm, updateStatus: vi.fn() })
    const slider = document.getElementById('rotationSpeedInput')
    expect(document.getElementById('rotationSpeedValue').textContent).toBe('3.0°/s')
    expect(slider.getAttribute('aria-valuetext')).toBe('3 degrees per second')

    slider.value = '1.5'
    slider.dispatchEvent(new Event('input'))
    expect(document.getElementById('rotationSpeedValue').textContent).toBe('9.0°/s')
    expect(slider.getAttribute('aria-valuetext')).toBe('9 degrees per second')
  })

  it('starts the preview at the speed the slider shows', () => {
    const ctrl = initOverlayGridController({ getPreviewManager: () => pm, updateStatus: vi.fn() })
    ctrl.connectPreviewManager(pm)
    expect(pm.setAutoRotateSpeed).toHaveBeenCalledWith(0.5)
  })
})

describe('The grid size list', () => {
  const list = () => document.getElementById('gridPresetSelect')

  function connect(size, own = []) {
    const pm = {
      ...previewManagerStub(),
      overlayConfig: {},
      getGridSize: () => size,
      getGridOpacity: () => 100,
      loadCustomGridPresets: () => own,
      setOverlayOpacity: vi.fn(),
      setOverlaySize: vi.fn(),
    }
    let current = null
    const controller = initOverlayGridController({
      getPreviewManager: () => current,
      updateStatus: vi.fn(),
    })
    current = pm
    controller.connectPreviewManager(pm)
  }

  beforeEach(() => {
    localStorage.clear()
    setReducedMotion(false)
    document.body.innerHTML = `
      <select id="gridPresetSelect">
        <option value="220x220">220</option>
        <option value="300x300">300</option>
        <option value="custom">Custom</option>
      </select>
      <span id="gridSizeDims" hidden></span>
      <input id="gridWidthInput" /><input id="gridHeightInput" />
    `
  })

  it('shows the remembered printer', () => {
    connect({ widthMm: 300, heightMm: 300 })
    expect(list().value).toBe('300x300')
    expect(document.getElementById('gridSizeDims').hidden).toBe(true)
  })

  it('shows a size of the person\'s own by its name', () => {
    connect({ widthMm: 180, heightMm: 170 }, [
      { name: 'My printer', widthMm: 180, heightMm: 170 },
    ])
    expect(list().value).toBe('user:My printer')
  })

  it('shows Custom, with its boxes, for any other size', () => {
    connect({ widthMm: 123, heightMm: 45 })
    expect(list().value).toBe('custom')
    expect(document.getElementById('gridSizeDims').hidden).toBe(false)
    expect(document.getElementById('gridWidthInput').value).toBe('123')
  })
})
