import { dataUrlToText } from '../../src/js/svg-text-encoding.js';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { extractParameters } from '../../src/js/parser.js';
import {
  renderParameterUI,
  setLimitsUnlocked,
  setParameterValue,
  areLimitsUnlocked,
  getAllDefaults,
  getDefaultValue,
  resetParameter,
  updateDependentParameters,
  setGalleryOptions,
  clearGalleryOptions,
  setEditorDoorExclusions,
  setModelFileReader,
  appendUserSvgToGallery,
  getSvgPrepMetadata,
  setSvgPrepMetadata,
  clearSvgPrepMetadata,
  isAspectCompanionParam,
  findLayerParams,
  layerSurfaces,
  findSilhouetteParams,
  findOffsetParam,
  findPlateParams,
  isLayerCompanionParam,
  reportHolePlacement,
} from '../../src/js/ui-generator.js';
import { loadSvgGeometry } from '../../src/js/svg-geometry.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isEnabled } from '../../src/js/feature-flags.js';
import { stateManager } from '../../src/js/state.js';
import * as uiGenerator from '../../src/js/ui-generator.js';
import { createSvgPrepWorkspace } from '../../src/js/svg-preparer-workspace.js';
import {
  analyzeSvg,
  prepareSvg,
  measureSvgAspect,
} from '../../src/js/svg-preparer.js';

vi.mock('../../src/js/feature-flags.js', () => ({
  isEnabled: vi.fn(() => false),
}));

vi.mock('../../src/js/svg-preparer.js', () => ({
  prepareSvg: vi.fn((svg) => svg),
  needsPreparation: vi.fn(() => false),
  measureSvgAspect: vi.fn(() => 1),
  parseSvgElements: vi.fn(() => []),
  classifyElements: vi.fn((els) => els),
  flattenLayers: vi.fn(() => []),
  flattenSilhouette: vi.fn(() => null),
  LAYER_EMIT_CAP: 3,
  analyzeSvg: vi.fn(() => ({
    status: 'ready',
    recommendation: 'pass_through',
    elements: [],
    warnings: [],
  })),
}));

// The editor itself is not under test here. A drawing whose recommendation is
// `open_editor` makes the host open the real workspace by itself, and the real
// workspace reads the svg-preparer module that is mocked above - which would
// surface as an unhandled rejection in any test that uses the recommendation
// the app actually emits. Only the workspace factory is stubbed,
// with what the host calls on it; the module's other exports stay real.
vi.mock('../../src/js/svg-preparer-workspace.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createSvgPrepWorkspace: vi.fn(() => ({
      open: vi.fn(),
      setDesignWidthMm: vi.fn(),
      close: vi.fn(),
      dismiss: vi.fn(),
      destroy: vi.fn(),
      getRoleOverrides: vi.fn(() => null),
      getOffsetOverrides: vi.fn(() => null),
      getDeletedIndices: vi.fn(() => null),
      getLayerAssignments: vi.fn(() => ({
        layers: [],
        limit: 0,
        problems: [],
      })),
      getPlan: vi.fn(() => null),
      getRingEngine: vi.fn(() => null),
    })),
  };
});

const buildParams = ({ groups = null, params = [] }) => {
  const resolvedGroups = groups || [
    { id: 'General', label: 'General', order: 0 },
  ];
  const parameters = {};
  params.forEach((param, index) => {
    const groupId = param.group || resolvedGroups[0].id;
    parameters[param.name] = {
      order: index,
      group: groupId,
      description: '',
      ...param,
    };
  });
  return { groups: resolvedGroups, parameters };
};

describe('UI Generator', () => {
  let container;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (container?.parentNode) {
      document.body.removeChild(container);
    }
  });

  describe('Number Parameters', () => {
    it('renders a slider control when uiType is slider', () => {
      const schema = buildParams({
        groups: [{ id: 'Dimensions', label: 'Dimensions', order: 0 }],
        params: [
          {
            name: 'width',
            type: 'number',
            default: 50,
            minimum: 10,
            maximum: 100,
            step: 1,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');
      const spinbox = container.querySelector('.slider-spinbox');
      expect(slider).toBeTruthy();
      expect(slider.min).toBe('10');
      expect(slider.max).toBe('100');
      expect(slider.value).toBe('50');
      // The value is in an editable spinbox, not a read-only output
      expect(spinbox).toBeTruthy();
      expect(spinbox.value).toBe('50');
    });

    it('calls onChange with updated values when slider changes', () => {
      const schema = buildParams({
        groups: [{ id: 'Dimensions', label: 'Dimensions', order: 0 }],
        params: [
          {
            name: 'height',
            type: 'number',
            default: 40,
            minimum: 10,
            maximum: 80,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');
      slider.value = 70;
      slider.dispatchEvent(new Event('input'));

      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ height: 70 });
    });

    it('spinbox step is independent from slider step for integer ranges', () => {
      // Item 10 desktop parity: [0:50:10000] slider steps by 50, spinbox must step by 1
      const schema = buildParams({
        groups: [{ id: 'Dimensions', label: 'Dimensions', order: 0 }],
        params: [
          {
            name: 'width',
            type: 'integer',
            default: 5000,
            minimum: 0,
            maximum: 10000,
            step: 50,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');
      const spinbox = container.querySelector('.slider-spinbox');
      expect(slider).toBeTruthy();
      expect(spinbox).toBeTruthy();
      // Slider step should be the annotation step (50)
      expect(slider.step).toBe('50');
      // Spinbox step must be 1 for integers (desktop OpenSCAD parity)
      expect(spinbox.step).toBe('1');
    });

    it('spinbox step is "any" for float ranges', () => {
      // Item 10 desktop parity: float spinbox accepts precise decimal input
      const schema = buildParams({
        groups: [{ id: 'Settings', label: 'Settings', order: 0 }],
        params: [
          {
            name: 'tolerance',
            type: 'number',
            default: 2.5,
            minimum: 0,
            maximum: 10,
            step: 0.5,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');
      const spinbox = container.querySelector('.slider-spinbox');
      expect(slider).toBeTruthy();
      expect(spinbox).toBeTruthy();
      // Slider step should be the annotation step (0.5)
      expect(slider.step).toBe('0.5');
      // Spinbox step must be "any" for floats (accepts precise values like 3.14)
      expect(spinbox.step).toBe('any');
    });

    it('spinbox has correct inputmode for integers and floats', () => {
      const schema = buildParams({
        groups: [{ id: 'Dims', label: 'Dims', order: 0 }],
        params: [
          {
            name: 'int_param',
            type: 'integer',
            default: 50,
            minimum: 0,
            maximum: 100,
            step: 10,
            uiType: 'slider',
          },
          {
            name: 'float_param',
            type: 'number',
            default: 1.5,
            minimum: 0,
            maximum: 5,
            step: 0.1,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const spinboxes = container.querySelectorAll('.slider-spinbox');
      expect(spinboxes.length).toBe(2);
      // Integer should use numeric inputmode
      expect(spinboxes[0].getAttribute('inputmode')).toBe('numeric');
      // Float should use decimal inputmode
      expect(spinboxes[1].getAttribute('inputmode')).toBe('decimal');
    });

    it('spinbox accepts arbitrary typed values not constrained by slider step', () => {
      // Typing 1234 into a [0:50:10000] spinbox must work
      const schema = buildParams({
        groups: [{ id: 'Dims', label: 'Dims', order: 0 }],
        params: [
          {
            name: 'length',
            type: 'integer',
            default: 5000,
            minimum: 0,
            maximum: 10000,
            step: 50,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const spinbox = container.querySelector('.slider-spinbox');
      expect(spinbox).toBeTruthy();
      // Simulate typing an arbitrary value
      spinbox.value = '1234';
      spinbox.dispatchEvent(new Event('change', { bubbles: true }));
      // onChange should receive the exact typed value, not rounded to step 50
      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ length: 1234 });
    });

    it('renders a number input when uiType is input and type is number', () => {
      const schema = buildParams({
        groups: [{ id: 'Settings', label: 'Settings', order: 0 }],
        params: [
          {
            name: 'count',
            type: 'number',
            default: 5,
            uiType: 'input',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const input = container.querySelector('input[type="number"]');
      expect(input).toBeTruthy();
      expect(input.value).toBe('5');
    });
  });

  describe('Text Parameters', () => {
    it('renders a text input when uiType is input and type is string', () => {
      const schema = buildParams({
        groups: [{ id: 'Text', label: 'Text', order: 0 }],
        params: [
          {
            name: 'label',
            type: 'string',
            default: 'Hello',
            uiType: 'input',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const input = container.querySelector('input[type="text"]');
      expect(input).toBeTruthy();
      expect(input.value).toBe('Hello');
    });

    it('updates values when text input changes', () => {
      const schema = buildParams({
        params: [
          {
            name: 'message',
            type: 'string',
            default: 'test',
            uiType: 'input',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const input = container.querySelector('input[type="text"]');
      input.value = 'new message';
      input.dispatchEvent(new Event('change'));

      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ message: 'new message' });
    });
  });

  describe('Enum Parameters', () => {
    it('renders a select dropdown for uiType select', () => {
      const schema = buildParams({
        params: [
          {
            name: 'shape',
            type: 'string',
            default: 'circle',
            enum: ['circle', 'square', 'triangle'],
            uiType: 'select',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const select = container.querySelector('select');
      expect(select).toBeTruthy();
      expect(select.value).toBe('circle');
      expect(select.options.length).toBe(3);
    });

    it('calls onChange when dropdown value changes', () => {
      const schema = buildParams({
        params: [
          {
            name: 'shape',
            type: 'string',
            default: 'circle',
            enum: ['circle', 'square'],
            uiType: 'select',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const select = container.querySelector('select');
      select.value = 'square';
      select.dispatchEvent(new Event('change'));

      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ shape: 'square' });
    });
  });

  describe('Toggle Parameters', () => {
    it('renders a toggle switch for uiType toggle', () => {
      const schema = buildParams({
        params: [
          {
            name: 'enabled',
            type: 'string',
            default: 'yes',
            enum: ['yes', 'no'],
            uiType: 'toggle',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox).toBeTruthy();
      expect(checkbox.checked).toBe(true);
      expect(checkbox.getAttribute('aria-checked')).toBe('true');
    });

    it('updates values when toggle changes', () => {
      const schema = buildParams({
        params: [
          {
            name: 'enabled',
            type: 'string',
            default: 'no',
            enum: ['yes', 'no'],
            uiType: 'toggle',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const checkbox = container.querySelector('input[type="checkbox"]');
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));

      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ enabled: 'yes' });
    });

    it('renders toggle for boolean type parameters (true/false)', () => {
      const schema = buildParams({
        params: [
          {
            name: 'rounded',
            type: 'boolean',
            default: true,
            uiType: 'toggle',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox).toBeTruthy();
      expect(checkbox.checked).toBe(true);
      expect(checkbox.getAttribute('aria-checked')).toBe('true');
    });

    it('returns true/false strings for boolean type toggles', () => {
      const schema = buildParams({
        params: [
          {
            name: 'rounded',
            type: 'boolean',
            default: true,
            uiType: 'toggle',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const checkbox = container.querySelector('input[type="checkbox"]');
      // Toggle off (was true, now false)
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change'));

      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ rounded: 'false' });
    });

    it('handles boolean default value of false', () => {
      const schema = buildParams({
        params: [
          {
            name: 'solid',
            type: 'boolean',
            default: false,
            uiType: 'toggle',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const checkbox = container.querySelector('input[type="checkbox"]');
      expect(checkbox).toBeTruthy();
      expect(checkbox.checked).toBe(false);
      expect(checkbox.getAttribute('aria-checked')).toBe('false');

      // Toggle on
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));

      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls[0][0]).toEqual({ solid: 'true' });
    });
  });

  describe('Color and File Parameters', () => {
    it('renders a color picker when uiType is color', () => {
      const schema = buildParams({
        params: [
          {
            name: 'color',
            type: 'color',
            default: '#FF0000',
            uiType: 'color',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const colorInput = container.querySelector('input[type="color"]');
      expect(colorInput).toBeTruthy();
      expect(colorInput.value.toLowerCase()).toBe('#ff0000');
    });

    it('renders a file upload control when uiType is file', () => {
      const schema = buildParams({
        params: [
          {
            name: 'logo',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['png', 'jpg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const fileInput = container.querySelector('input[type="file"]');
      expect(fileInput).toBeTruthy();
      expect(fileInput.accept).toBe('.png,.jpg,.jpeg');
    });

    // A rebuilt file control whose default is a file object (the shape a
    // saved plate value travels in) must not print "[object Object]" as its
    // status line. The name is the honest text; anything else says no file.
    it('a file control with an object default shows the file name, never [object Object]', () => {
      const schema = buildParams({
        params: [
          {
            name: 'plate_file',
            type: 'file',
            default: { name: 'sketch4_plate_1.svg' },
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      renderParameterUI(schema, container, vi.fn(), {});
      const info = container.querySelector('.file-info');
      expect(info.textContent).toBe('sketch4_plate_1.svg');
    });

    it('a file control with a nameless object default says no file selected', () => {
      const schema = buildParams({
        params: [
          {
            name: 'plate_file',
            type: 'file',
            default: { size: 12 },
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      renderParameterUI(schema, container, vi.fn(), {});
      const info = container.querySelector('.file-info');
      expect(info.textContent).toBe('No file selected');
    });
  });

  describe('Groups and Labels', () => {
    it('creates collapsible groups with correct labels', () => {
      const schema = buildParams({
        groups: [
          { id: 'GroupA', label: 'Group A', order: 0 },
          { id: 'GroupB', label: 'Group B', order: 1 },
        ],
        params: [
          {
            name: 'param1',
            type: 'number',
            default: 10,
            uiType: 'input',
            group: 'GroupA',
          },
          {
            name: 'param2',
            type: 'string',
            default: 'test',
            uiType: 'input',
            group: 'GroupB',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const groups = container.querySelectorAll('details.param-group');
      const summaries = container.querySelectorAll('summary');
      expect(groups.length).toBe(2);
      expect(
        summaries[0].querySelector('.param-group-label')?.textContent ??
          summaries[0].textContent.replace(/✕$/, '')
      ).toBe('Group A');
      expect(
        summaries[1].querySelector('.param-group-label')?.textContent ??
          summaries[1].textContent.replace(/✕$/, '')
      ).toBe('Group B');
    });

    it('skips groups with no parameters', () => {
      const schema = buildParams({
        groups: [
          { id: 'Empty', label: 'Empty Group', order: 0 },
          { id: 'Filled', label: 'Filled Group', order: 1 },
        ],
        params: [
          {
            name: 'param',
            type: 'number',
            default: 2,
            uiType: 'input',
            group: 'Filled',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const summaries = Array.from(container.querySelectorAll('summary')).map(
        (el) =>
          el.querySelector('.param-group-label')?.textContent ??
          el.textContent.replace(/✕$/, '')
      );
      expect(summaries).toEqual(['Filled Group']);
    });

    it('does not render parameters for groups not listed', () => {
      const schema = buildParams({
        groups: [{ id: 'Visible', label: 'Visible', order: 0 }],
        params: [
          {
            name: 'visible_param',
            type: 'number',
            default: 10,
            uiType: 'input',
            group: 'Visible',
          },
          {
            name: 'hidden_param',
            type: 'number',
            default: 99,
            uiType: 'input',
            group: 'Hidden',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      expect(container.textContent).toContain('visible param');
      expect(container.textContent).not.toContain('hidden param');
    });

    it('formats parameter names by replacing underscores with spaces', () => {
      const schema = buildParams({
        params: [
          {
            name: 'palm_loop_height',
            type: 'number',
            default: 30,
            uiType: 'input',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const label = container.querySelector('label');
      expect(label.textContent).toContain('palm loop height');
    });
  });

  describe('Dial labels from the tile (@label)', () => {
    const labelledSchema = () =>
      buildParams({
        groups: [{ id: 'Design', label: 'Design', order: 0 }],
        params: [
          {
            name: 'design_scale',
            label: 'Scale',
            type: 'number',
            default: 60,
            uiType: 'slider',
            min: 10,
            max: 110,
            step: 5,
            group: 'Design',
          },
          {
            name: 'design_style',
            label: 'Style',
            type: 'string',
            default: 'raised',
            uiType: 'select',
            enum: ['raised', 'engraved'],
            group: 'Design',
          },
          {
            name: 'design_up_down',
            type: 'number',
            default: 0,
            uiType: 'input',
            group: 'Design',
          },
        ],
      });

    it('shows the label instead of the parameter name', () => {
      renderParameterUI(labelledSchema(), container, vi.fn(), {});

      const scale = container.querySelector(
        '.param-control[data-param-name="design_scale"]'
      );
      expect(scale.querySelector('label').textContent).toBe('Scale');
    });

    it('falls back to the spaced parameter name when there is no label', () => {
      renderParameterUI(labelledSchema(), container, vi.fn(), {});

      const upDown = container.querySelector(
        '.param-control[data-param-name="design_up_down"]'
      );
      expect(upDown.querySelector('label').textContent).toBe('design up down');
    });

    it('names the slider and its spinbox by the label', () => {
      renderParameterUI(labelledSchema(), container, vi.fn(), {});

      const scale = container.querySelector(
        '.param-control[data-param-name="design_scale"]'
      );
      const slider = scale.querySelector('input[type="range"]');
      const spinbox = scale.querySelector('input[type="number"]');
      expect(slider.getAttribute('aria-label')).toBe('Scale slider');
      expect(spinbox.getAttribute('aria-label')).toContain('Scale value');
    });

    it('names a select by the label', () => {
      renderParameterUI(labelledSchema(), container, vi.fn(), {});

      const style = container.querySelector(
        '.param-control[data-param-name="design_style"]'
      );
      expect(style.querySelector('select').getAttribute('aria-label')).toBe(
        'Select Style'
      );
    });

    it('keeps the parameter name searchable', () => {
      renderParameterUI(labelledSchema(), container, vi.fn(), {});

      const scale = container.querySelector(
        '.param-control[data-param-name="design_scale"]'
      );
      expect(scale).not.toBeNull();
      expect(scale.dataset.paramName).toBe('design_scale');
    });
  });

  describe('Accessibility and Defaults', () => {
    it('sets aria-label for sliders', () => {
      const schema = buildParams({
        params: [
          {
            name: 'width',
            type: 'number',
            default: 50,
            minimum: 0,
            maximum: 100,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');
      // Slider aria-label contains parameter name
      expect(slider.getAttribute('aria-label')).toContain('width');
      expect(slider.getAttribute('aria-label')).toContain('slider');
      // The browser reports a slider's own value and range. An attribute
      // would win over them and stay behind when the slider moves.
      expect(slider.value).toBe('50');
      for (const name of ['aria-valuenow', 'aria-valuemin', 'aria-valuemax']) {
        expect(slider.hasAttribute(name), name).toBe(false);
      }
    });

    it('includes help tooltips when descriptions are provided', () => {
      const schema = buildParams({
        params: [
          {
            name: 'width',
            type: 'number',
            default: 50,
            minimum: 0,
            maximum: 100,
            uiType: 'slider',
            description: 'The width of the object',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const helpButton = container.querySelector('.param-help-button');
      expect(helpButton).toBeTruthy();
      expect(helpButton.getAttribute('aria-label')).toContain('Help for width');
    });

    it('uses initial values instead of defaults when provided', () => {
      const schema = buildParams({
        params: [
          {
            name: 'width',
            type: 'number',
            default: 50,
            minimum: 0,
            maximum: 100,
            uiType: 'slider',
          },
          {
            name: 'name',
            type: 'string',
            default: 'default',
            uiType: 'input',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {
        width: 75,
        name: 'custom',
      });

      const slider = container.querySelector('input[type="range"]');
      const textInput = container.querySelector('input[type="text"]');
      expect(slider.value).toBe('75');
      expect(textInput.value).toBe('custom');
    });
  });

  describe('Limits Management', () => {
    it('tracks unlock state via setLimitsUnlocked and areLimitsUnlocked', () => {
      // Initially should be false (reset state)
      setLimitsUnlocked(false);
      expect(areLimitsUnlocked()).toBe(false);

      setLimitsUnlocked(true);
      expect(areLimitsUnlocked()).toBe(true);

      setLimitsUnlocked(false);
      expect(areLimitsUnlocked()).toBe(false);
    });

    it('unlocks slider limits when setLimitsUnlocked(true) is called', () => {
      const schema = buildParams({
        params: [
          {
            name: 'value',
            type: 'number',
            default: 50,
            minimum: 10,
            maximum: 100,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');
      expect(slider.min).toBe('10');
      expect(slider.max).toBe('100');

      setLimitsUnlocked(true);

      // Limits should be expanded
      expect(parseFloat(slider.min)).toBeLessThan(10);
      expect(parseFloat(slider.max)).toBeGreaterThan(100);

      setLimitsUnlocked(false);

      // Limits should be restored
      expect(slider.min).toBe('10');
      expect(slider.max).toBe('100');
    });

    it('clamps slider value when limits are restored', () => {
      const schema = buildParams({
        params: [
          {
            name: 'test_value',
            type: 'number',
            default: 50,
            minimum: 10,
            maximum: 100,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const slider = container.querySelector('input[type="range"]');

      // Unlock and set value outside normal range
      setLimitsUnlocked(true);
      slider.value = 150;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(onChange.mock.lastCall[0].test_value).toBe(150);

      // Now restore limits - value should be clamped, in both boxes and in use
      setLimitsUnlocked(false);
      expect(parseFloat(slider.value)).toBeLessThanOrEqual(100);
      expect(container.querySelector('.slider-spinbox').value).toBe('100');
      expect(onChange.mock.lastCall[0].test_value).toBe(100);
    });

    describe('a typed number', () => {
      const range = { type: 'number', default: 50, minimum: 10, maximum: 100, unit: 'mm' };
      const setUp = (param) => {
        const onChange = vi.fn();
        renderParameterUI(
          buildParams({ params: [{ name: 'width', ...param }] }),
          container,
          onChange,
          {}
        );
        const box = container.querySelector('input[type="number"]');
        return {
          box,
          onChange,
          type(value) {
            box.value = value;
            box.dispatchEvent(new Event('input', { bubbles: true }));
            box.dispatchEvent(new Event('change', { bubbles: true }));
          },
          note: () => container.querySelector('.param-limit-note')?.textContent,
        };
      };

      it.each(['slider', 'input'])('is held to the limit, and the line under the box says so (%s)', (uiType) => {
        const { box, onChange, type, note } = setUp({ ...range, uiType });

        type('500');
        expect(box.value).toBe('100');
        expect(onChange.mock.lastCall[0].width).toBe(100);
        expect(note()).toBe('The highest value is 100 mm, so 500 became 100.');
        expect(document.querySelectorAll('.param-control.out-of-range')).toHaveLength(0);

        type('3');
        expect(onChange.mock.lastCall[0].width).toBe(10);
        expect(note()).toBe('The lowest value is 10 mm, so 3 became 10.');

        type('70');
        expect(onChange.mock.lastCall[0].width).toBe(70);
        expect(note()).toBeUndefined();
        expect(box.getAttribute('aria-describedby') || '').not.toContain('limit-note');
      });

      it.each(['slider', 'input'])('is said once: the line is read with the box only after it was left (%s)', (uiType) => {
        vi.useFakeTimers();
        try {
          const { box, type } = setUp({ ...range, uiType });
          const described = () => (box.getAttribute('aria-describedby') || '').includes('limit-note');

          // Left with Tab: the box has let go of the focus already.
          type('500');
          expect(described()).toBe(false);
          vi.advanceTimersByTime(1000);
          expect(described()).toBe(true);

          // Enter: somebody is still in the box, however long.
          box.focus();
          expect(document.activeElement).toBe(box);
          type('3');
          vi.advanceTimersByTime(5000);
          expect(described()).toBe(false);
          box.blur();
          expect(described()).toBe(false);
          vi.advanceTimersByTime(1000);
          expect(described()).toBe(true);

          // A line that is gone again is never tied.
          type('500');
          type('70');
          vi.advanceTimersByTime(5000);
          expect(described()).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      });

      it.each(['slider', 'input'])('that was cleared comes back, and nothing changes (%s)', (uiType) => {
        const { box, onChange, type, note } = setUp({ ...range, uiType });
        type('70');
        onChange.mockClear();
        type('');
        expect(box.value).toBe('70');
        expect(onChange).not.toHaveBeenCalled();
        expect(note()).toBe('A number is needed here, so it is 70 again.');
      });

      it('for a whole-number setting shows the number that is used', () => {
        const { box, onChange, type, note } = setUp({ ...range, type: 'integer', uiType: 'input' });
        type('20.7');
        expect(box.value).toBe('20');
        expect(onChange.mock.lastCall[0].width).toBe(20);
        expect(note()).toBe('Only whole numbers work here, so 20.7 became 20.');
      });

      it('goes past the limit when the limits are unlocked, or when the design itself starts there', () => {
        const locked = setUp({ ...range, default: 5, uiType: 'slider' });
        locked.type('70');
        locked.type('5');
        expect(locked.onChange.mock.lastCall[0].width).toBe(5);

        setLimitsUnlocked(true);
        const free = setUp({ ...range, uiType: 'slider' });
        free.type('150');
        expect(free.onChange.mock.lastCall[0].width).toBe(150);
        expect(free.note()).toBeUndefined();
        setLimitsUnlocked(false);
      });

      it('set by the app itself is left alone', () => {
        const { box, onChange, note } = setUp({ ...range, uiType: 'input' });
        setParameterValue('width', 130);
        expect(box.value).toBe('130');
        expect(onChange.mock.lastCall[0].width).toBe(130);
        expect(note()).toBeUndefined();
      });

      it('in a list of numbers is held to the limit of its own box', () => {
        const { box, onChange, type, note } = setUp({
          type: 'vector',
          uiType: 'vector',
          default: [20, 30],
          minimum: 0,
          maximum: 50,
          components: [{ value: 20, label: 'X' }, { value: 30, label: 'Y' }],
        });
        type('80');
        expect(box.value).toBe('50');
        expect(onChange.mock.lastCall[0].width).toEqual([50, 30]);
        expect(note()).toBe('The highest value is 50, so 80 became 50.');
        type('');
        expect(box.value).toBe('50');
        expect(onChange.mock.lastCall[0].width).toEqual([50, 30]);
      });
    });

    it('unlocks number input limits when setLimitsUnlocked(true) is called', () => {
      const schema = buildParams({
        params: [
          {
            name: 'count',
            type: 'number',
            default: 5,
            minimum: 1,
            maximum: 10,
            uiType: 'input',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const numberInput = container.querySelector('input[type="number"]');
      expect(numberInput.min).toBe('1');
      expect(numberInput.max).toBe('10');

      setLimitsUnlocked(true);

      // Min/max should be removed
      expect(numberInput.hasAttribute('min')).toBe(false);
      expect(numberInput.hasAttribute('max')).toBe(false);

      setLimitsUnlocked(false);

      // Limits should be restored
      expect(numberInput.min).toBe('1');
      expect(numberInput.max).toBe('10');
    });
  });

  describe('Default Values', () => {
    it('stores and retrieves default values via getAllDefaults and getDefaultValue', () => {
      const schema = buildParams({
        params: [
          { name: 'width', type: 'number', default: 100, uiType: 'input' },
          { name: 'label', type: 'string', default: 'test', uiType: 'input' },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const defaults = getAllDefaults();
      expect(defaults.width).toBe(100);
      expect(defaults.label).toBe('test');

      expect(getDefaultValue('width')).toBe(100);
      expect(getDefaultValue('label')).toBe('test');
      expect(getDefaultValue('nonexistent')).toBeUndefined();
    });
  });

  describe('Parameter Reset', () => {
    it('resets a slider parameter to its default value', () => {
      const schema = buildParams({
        params: [
          {
            name: 'height',
            type: 'number',
            default: 25,
            minimum: 0,
            maximum: 50,
            uiType: 'slider',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, { height: 40 });

      const slider = container.querySelector('input[type="range"]');
      expect(slider.value).toBe('40');

      const result = resetParameter('height', onChange);

      expect(result).toBe(25);
      expect(slider.value).toBe('25');
    });

    it('resets a select parameter to its default value', () => {
      const schema = buildParams({
        params: [
          {
            name: 'shape',
            type: 'string',
            default: 'circle',
            enum: ['circle', 'square', 'triangle'],
            uiType: 'select',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, { shape: 'square' });

      const select = container.querySelector('select');
      expect(select.value).toBe('square');

      resetParameter('shape', onChange);

      expect(select.value).toBe('circle');
    });

    it('returns undefined when resetting non-existent parameter', () => {
      const schema = buildParams({
        params: [
          { name: 'width', type: 'number', default: 50, uiType: 'input' },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const result = resetParameter('nonexistent', onChange);
      expect(result).toBeUndefined();
    });
  });

  describe('Dependent Parameters', () => {
    it('updates dependent parameter visibility when parent changes', () => {
      const schema = buildParams({
        params: [
          {
            name: 'mode',
            type: 'string',
            default: 'simple',
            enum: ['simple', 'advanced'],
            uiType: 'select',
          },
          {
            name: 'detail_level',
            type: 'number',
            default: 5,
            minimum: 1,
            maximum: 10,
            uiType: 'slider',
            dependency: {
              parameter: 'mode',
              operator: '==',
              value: 'advanced',
            },
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const detailControl = container.querySelector(
        '[data-param-name="detail_level"]'
      );

      // Initially hidden (mode is 'simple') - uses .hidden class per UI_STANDARDS.md
      expect(detailControl.classList.contains('hidden')).toBe(true);

      // Change mode to advanced
      updateDependentParameters('mode', 'advanced');

      // Should now be visible
      expect(detailControl.classList.contains('hidden')).toBe(false);
    });

    it('handles != operator in dependencies', () => {
      const schema = buildParams({
        params: [
          {
            name: 'type',
            type: 'string',
            default: 'basic',
            enum: ['basic', 'none'],
            uiType: 'select',
          },
          {
            name: 'options',
            type: 'number',
            default: 3,
            uiType: 'input',
            dependency: { parameter: 'type', operator: '!=', value: 'none' },
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const optionsControl = container.querySelector(
        '[data-param-name="options"]'
      );

      // Initially visible (type != none) - no .hidden class
      expect(optionsControl.classList.contains('hidden')).toBe(false);

      // Change type to 'none'
      updateDependentParameters('type', 'none');

      // Should now be hidden - uses .hidden class per UI_STANDARDS.md
      expect(optionsControl.classList.contains('hidden')).toBe(true);
    });

    it('shows a setting while one of several conditions holds', () => {
      const schema = buildParams({
        params: [
          { name: 'holes', type: 'string', default: 'no', uiType: 'input' },
          { name: 'mount', type: 'string', default: 'desk', uiType: 'input' },
          {
            name: 'screw',
            type: 'number',
            default: 4,
            uiType: 'input',
            dependency: {
              parameter: 'holes',
              operator: '==',
              value: 'yes',
              or: [{ parameter: 'mount', operator: '==', value: 'screws' }],
            },
          },
        ],
      });
      renderParameterUI(schema, container, vi.fn(), {});
      const hidden = () =>
        container
          .querySelector('[data-param-name="screw"]')
          .classList.contains('hidden');

      expect(hidden()).toBe(true);
      updateDependentParameters('mount', 'screws');
      expect(hidden()).toBe(false);
      updateDependentParameters('holes', 'yes');
      updateDependentParameters('mount', 'desk');
      expect(hidden()).toBe(false);
      updateDependentParameters('holes', 'no');
      expect(hidden()).toBe(true);
    });
  });

  describe('Unit Display', () => {
    it('displays unit suffix in slider when parameter has unit', () => {
      const schema = buildParams({
        params: [
          {
            name: 'width',
            type: 'number',
            default: 50,
            minimum: 10,
            maximum: 100,
            uiType: 'slider',
            unit: 'mm',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      // Value is in the editable spinbox input
      const spinbox = container.querySelector('.slider-spinbox');
      expect(spinbox).toBeTruthy();
      expect(spinbox.value).toBe('50');
      // Unit is displayed as a separate label
      const unitLabel = container.querySelector('.slider-unit');
      expect(unitLabel).toBeTruthy();
      expect(unitLabel.textContent).toBe('mm');
    });

    it('displays degree symbol for angle parameters', () => {
      const schema = buildParams({
        params: [
          {
            name: 'rotation_angle',
            type: 'number',
            default: 45,
            minimum: 0,
            maximum: 360,
            uiType: 'slider',
            unit: '°',
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      // Value is in the editable spinbox input
      const spinbox = container.querySelector('.slider-spinbox');
      expect(spinbox).toBeTruthy();
      expect(spinbox.value).toBe('45');
      // Unit (degree symbol) is displayed as a separate label
      const unitLabel = container.querySelector('.slider-unit');
      expect(unitLabel).toBeTruthy();
      expect(unitLabel.textContent).toBe('°');
    });
  });

  describe('SVG Gallery Picker', () => {
    afterEach(() => {
      clearGalleryOptions();
    });

    it('renders gallery when galleryOptions are registered for a file param', () => {
      setGalleryOptions('design_file', [
        { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
        { file: 'star.svg', label: 'Star', url: '/examples/star.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg', 'png', 'jpg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const gallery = container.querySelector('.svg-gallery');
      expect(gallery).toBeTruthy();

      const listbox = gallery.querySelector('[role="listbox"]');
      expect(listbox).toBeTruthy();

      const options = gallery.querySelectorAll('[role="option"]');
      expect(options.length).toBe(2);
      expect(options[0].title).toBe('Heart');
      expect(options[1].title).toBe('Star');
    });

    it('does not render gallery when no galleryOptions are registered', () => {
      const schema = buildParams({
        params: [
          {
            name: 'logo_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const gallery = container.querySelector('.svg-gallery');
      expect(gallery).toBeFalsy();
    });

    it('gallery options have accessible labels and thumbnails', () => {
      setGalleryOptions('design_file', [
        { file: 'flower.svg', label: 'Flower', url: '/examples/flower.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const option = container.querySelector('[role="option"]');
      expect(option).toBeTruthy();
      expect(option.getAttribute('aria-selected')).toBe('false');

      const thumb = option.querySelector('img');
      expect(thumb).toBeTruthy();
      expect(thumb.alt).toBe('Flower');
      expect(thumb.src).toContain('/examples/flower.svg');

      const label = option.querySelector('.svg-gallery-label');
      expect(label).toBeTruthy();
      expect(label.textContent).toBe('Flower');
    });

    it('gallery listbox has proper ARIA attributes', () => {
      setGalleryOptions('design_file', [
        { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const listbox = container.querySelector('[role="listbox"]');
      expect(listbox).toBeTruthy();
      expect(listbox.getAttribute('aria-labelledby')).toBe(
        'gallery-heading-design_file'
      );
      expect(listbox.getAttribute('tabindex')).toBe('0');

      const heading = container.querySelector('#gallery-heading-design_file');
      expect(heading).toBeTruthy();
      expect(heading.textContent).toBe('Choose a design');
    });

    it('clearGalleryOptions removes gallery on re-render', () => {
      setGalleryOptions('design_file', [
        { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});
      expect(container.querySelector('.svg-gallery')).toBeTruthy();

      clearGalleryOptions();
      renderParameterUI(schema, container, onChange, {});
      expect(container.querySelector('.svg-gallery')).toBeFalsy();
    });

    it('gallery options support keyboard navigation', () => {
      setGalleryOptions('design_file', [
        { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
        { file: 'star.svg', label: 'Star', url: '/examples/star.svg' },
        { file: 'moon.svg', label: 'Moon', url: '/examples/moon.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const listbox = container.querySelector('[role="listbox"]');
      expect(listbox).toBeTruthy();

      // Navigate right
      listbox.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
      const options = container.querySelectorAll('[role="option"]');
      expect(options[0].getAttribute('aria-selected')).toBe('true');

      // Navigate right again
      listbox.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
      expect(options[0].getAttribute('aria-selected')).toBe('false');
      expect(options[1].getAttribute('aria-selected')).toBe('true');

      // Navigate to end
      listbox.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true })
      );
      expect(options[2].getAttribute('aria-selected')).toBe('true');

      // Navigate to home
      listbox.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
      );
      expect(options[0].getAttribute('aria-selected')).toBe('true');
    });

    it('appendUserSvgToGallery creates exactly one "Your uploads" heading for multiple uploads', () => {
      setGalleryOptions('design_file', [
        { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      appendUserSvgToGallery('design_file', {
        file: 'upload1.svg',
        label: 'Upload 1',
        url: '/uploads/upload1.svg',
        userUpload: true,
      });
      appendUserSvgToGallery('design_file', {
        file: 'upload2.svg',
        label: 'Upload 2',
        url: '/uploads/upload2.svg',
        userUpload: true,
      });
      appendUserSvgToGallery('design_file', {
        file: 'upload3.svg',
        label: 'Upload 3',
        url: '/uploads/upload3.svg',
        userUpload: true,
      });

      const gallery = container.querySelector('.svg-gallery');
      const headings = gallery.querySelectorAll('.svg-gallery-user-heading');
      expect(headings.length).toBe(1);
      expect(headings[0].textContent).toBe('Your uploads');

      const userListboxes = gallery.querySelectorAll(
        '.svg-gallery-user-listbox'
      );
      expect(userListboxes.length).toBe(1);

      const userOptions = userListboxes[0].querySelectorAll('[role="option"]');
      expect(userOptions.length).toBe(3);
    });

    describe('the mark on the design the model shows', () => {
      const DRAWING = '<svg><path d="M0 0h9v9z"/></svg>';
      const chosen = () =>
        [...container.querySelectorAll('[role="option"][aria-selected="true"]')]
          .map((option) => option.title);
      const giveFile = (name) => {
        const input = container.querySelector('input[type="file"]');
        Object.defineProperty(input, 'files', {
          value: [new File([DRAWING], name, { type: 'image/svg+xml' })],
          configurable: true,
        });
        input.dispatchEvent(new Event('change'));
      };
      const taken = (onChange, name) =>
        vi.waitFor(
          () =>
            expect(onChange.mock.calls.at(-1)?.[0].design_file?.name).toBe(name),
          { timeout: 5000 }
        );
      let onChange;

      const render = (values = {}) => {
        onChange = vi.fn();
        renderParameterUI(
          buildParams({
            params: [
              {
                name: 'design_file',
                type: 'file',
                default: 'heart.svg',
                uiType: 'file',
                acceptedExtensions: ['svg', 'jpg'],
              },
            ],
          }),
          container,
          onChange,
          values
        );
      };

      beforeEach(() => {
        setGalleryOptions('design_file', [
          { file: 'svg-library/heart.svg', label: 'Heart', url: '/heart.svg' },
          { file: 'svg-library/star.svg', label: 'Star', url: '/star.svg' },
        ]);
        vi.stubGlobal(
          'fetch',
          vi.fn(async () => ({ ok: true, text: async () => DRAWING }))
        );
      });
      afterEach(() => {
        vi.unstubAllGlobals();
        clearGalleryOptions();
      });

      it("leaves the gallery when the person's own file is used", async () => {
        render();
        expect(chosen()).toEqual(['Heart']);
        giveFile('mine.svg');
        await taken(onChange, 'mine.svg');
        expect(chosen()).toEqual([]);
        const list = container.querySelector('[role="listbox"]');
        expect(list.hasAttribute('aria-activedescendant')).toBe(false);
      });

      it("leaves the gallery's Heart for a file of the same name", async () => {
        render();
        giveFile('heart.svg');
        await taken(onChange, 'heart.svg');
        expect(chosen()).toEqual([]);
      });

      it('goes to the upload once the file is among them, and back to a pick', async () => {
        render();
        giveFile('mine.svg');
        await taken(onChange, 'mine.svg');
        appendUserSvgToGallery('design_file', {
          file: 'mine.svg',
          label: 'mine',
          url: '/mine.svg',
          userUpload: true,
        });
        expect(chosen()).toEqual(['mine']);
        container.querySelector('[title="Star"]').click();
        await taken(onChange, 'star.svg');
        expect(chosen()).toEqual(['Star']);
      });

      it('goes back to the design the model starts with when the file is cleared', async () => {
        render();
        container.querySelector('[title="Star"]').click();
        await taken(onChange, 'star.svg');
        container.querySelector('.file-clear-button').click();
        expect(chosen()).toEqual(['Heart']);
      });

      it('follows the design in use when the controls are built again', () => {
        render({ design_file: { name: 'star.svg', data: 'data:,', size: 1 } });
        expect(chosen()).toEqual(['Star']);
        render({ design_file: { name: 'mine.svg', data: 'data:,', size: 1 } });
        expect(chosen()).toEqual([]);
      });

      it('the file window shows photos under both of their endings', () => {
        render();
        expect(container.querySelector('input[type="file"]').accept).toBe(
          '.svg,.jpg,.jpeg'
        );
      });
    });

    it('appendUserSvgToGallery deduplicates by file name and userUpload flag', () => {
      setGalleryOptions('design_file', [
        { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
      ]);

      const schema = buildParams({
        params: [
          {
            name: 'design_file',
            type: 'file',
            default: '',
            uiType: 'file',
            acceptedExtensions: ['svg'],
          },
        ],
      });
      const onChange = vi.fn();

      renderParameterUI(schema, container, onChange, {});

      const svgOpt = {
        file: 'upload1.svg',
        label: 'Upload 1',
        url: '/uploads/upload1.svg',
        userUpload: true,
      };
      appendUserSvgToGallery('design_file', svgOpt);
      appendUserSvgToGallery('design_file', svgOpt);

      const userListbox = container.querySelector('.svg-gallery-user-listbox');
      const userOptions = userListbox.querySelectorAll('[role="option"]');
      expect(userOptions.length).toBe(1);
    });
  });

  // ── Phase 4a — SVG preparation integration ─────────────────────────────

  describe('SVG preparation editor integration', () => {
    const svgFileSchema = buildParams({
      params: [
        {
          name: 'svg_file',
          type: 'file',
          default: '',
          uiType: 'file',
          acceptedExtensions: ['svg'],
        },
      ],
    });

    const nonSvgFileSchema = buildParams({
      params: [
        {
          name: 'stl_file',
          type: 'file',
          default: '',
          uiType: 'file',
          acceptedExtensions: ['stl'],
        },
      ],
    });

    it('refuses a drawing over 20 MB at once, and takes a smaller copy after it', async () => {
      const read = vi.spyOn(FileReader.prototype, 'readAsDataURL');
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});
      const input = container.querySelector('input[type="file"]');
      const info = container.querySelector('.file-info');
      const give = (size) => {
        const file = new File(['<svg><path d="M0 0h1v1z"/></svg>'], 'big.svg', {
          type: 'image/svg+xml',
        });
        if (size) Object.defineProperty(file, 'size', { value: size });
        Object.defineProperty(input, 'files', {
          value: [file],
          configurable: true,
        });
        input.dispatchEvent(new Event('change'));
      };

      give(22 * 1024 * 1024);
      expect(info.textContent).toBe(
        'big.svg is larger than 20 MB. Save a smaller copy and try again.'
      );
      expect(info.classList.contains('file-info--error')).toBe(true);
      expect(read).not.toHaveBeenCalled();
      expect(onChange).not.toHaveBeenCalled();

      give();
      await vi.waitFor(() => expect(onChange).toHaveBeenCalled(), {
        timeout: 5000,
      });
      expect(info.textContent).toMatch(/^big\.svg \(/);
      expect(info.classList.contains('file-info--error')).toBe(false);
      read.mockRestore();
    });

    it('SVG file control contains a status card element', () => {
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const statusCard = container.querySelector('.svg-prep-status');
      expect(statusCard).toBeTruthy();
    });

    it('status card is hidden by default', () => {
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const statusCard = container.querySelector('.svg-prep-status');
      expect(statusCard.style.display).toBe('none');
    });

    it('status card has proper ARIA attributes', () => {
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const statusCard = container.querySelector('.svg-prep-status');
      expect(statusCard.getAttribute('role')).toBe('status');
      expect(statusCard.getAttribute('aria-live')).toBe('polite');
    });

    it('SVG file control contains a workspace container', () => {
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const wsContainer = container.querySelector(
        '.svg-prep-workspace-container'
      );
      expect(wsContainer).toBeTruthy();
    });

    it('the editor is built when it is opened, not when the control is', () => {
      // The editor lives in the preview area and is built on the first "Open
      // the drawing editor", so a person who never opens it never pays for it.
      // That the editor exists, is a region, and starts hidden is pinned on the
      // surface itself in tests/unit/drawing-editor.test.js.
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});
      expect(
        container.querySelector('.svg-prep-workspace-container')
      ).toBeTruthy();
      expect(container.querySelector('.svg-prep-workspace')).toBeNull();
    });

    it('non-SVG file control does not include a workspace container', () => {
      const onChange = vi.fn();
      renderParameterUI(nonSvgFileSchema, container, onChange, {});

      const wsContainer = container.querySelector(
        '.svg-prep-workspace-container'
      );
      expect(wsContainer).toBeFalsy();
    });

    it('status card is present even for non-SVG file controls', () => {
      const onChange = vi.fn();
      renderParameterUI(nonSvgFileSchema, container, onChange, {});

      const statusCard = container.querySelector('.svg-prep-status');
      expect(statusCard).toBeTruthy();
      expect(statusCard.style.display).toBe('none');
    });

    it('old Prepare SVG button is removed (Phase 4b)', () => {
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const prepBtn = container.querySelector('.file-prepare-svg-button');
      expect(prepBtn).toBeNull();
    });
  });

  // ── SVG prep metadata persistence ────────────────────────────────────

  describe('SVG prep metadata storage', () => {
    afterEach(() => {
      clearSvgPrepMetadata();
    });

    it('getSvgPrepMetadata returns null for unknown file', () => {
      expect(getSvgPrepMetadata('unknown.svg')).toBeNull();
    });

    it('setSvgPrepMetadata stores and retrieves metadata', () => {
      const meta = {
        rawSvg: '<svg></svg>',
        preparedSvg: '<svg>prep</svg>',
        prepOverrides: ['foreground', 'hole'],
        prepAnalysis: { elementCount: 2 },
      };
      setSvgPrepMetadata('test.svg', meta);
      expect(getSvgPrepMetadata('test.svg')).toEqual(meta);
    });

    it('setSvgPrepMetadata with null clears metadata', () => {
      setSvgPrepMetadata('test.svg', { rawSvg: '<svg/>' });
      setSvgPrepMetadata('test.svg', null);
      expect(getSvgPrepMetadata('test.svg')).toBeNull();
    });

    it('clearSvgPrepMetadata removes all entries', () => {
      setSvgPrepMetadata('a.svg', { rawSvg: 'a' });
      setSvgPrepMetadata('b.svg', { rawSvg: 'b' });
      clearSvgPrepMetadata();
      expect(getSvgPrepMetadata('a.svg')).toBeNull();
      expect(getSvgPrepMetadata('b.svg')).toBeNull();
    });

    it('clearGalleryOptions also clears SVG prep metadata', () => {
      setSvgPrepMetadata('test.svg', { rawSvg: '<svg/>' });
      clearGalleryOptions();
      expect(getSvgPrepMetadata('test.svg')).toBeNull();
    });

    it('metadata entries are independent per filename', () => {
      const meta1 = { rawSvg: '<svg>1</svg>', preparedSvg: null };
      const meta2 = { rawSvg: '<svg>2</svg>', preparedSvg: '<svg>2p</svg>' };
      setSvgPrepMetadata('one.svg', meta1);
      setSvgPrepMetadata('two.svg', meta2);

      expect(getSvgPrepMetadata('one.svg')).toEqual(meta1);
      expect(getSvgPrepMetadata('two.svg')).toEqual(meta2);

      setSvgPrepMetadata('one.svg', null);
      expect(getSvgPrepMetadata('one.svg')).toBeNull();
      expect(getSvgPrepMetadata('two.svg')).toEqual(meta2);
    });

    it('overwriting metadata replaces the previous entry', () => {
      setSvgPrepMetadata('test.svg', { rawSvg: 'old' });
      setSvgPrepMetadata('test.svg', {
        rawSvg: 'new',
        prepOverrides: ['ignore'],
      });

      const stored = getSvgPrepMetadata('test.svg');
      expect(stored.rawSvg).toBe('new');
      expect(stored.prepOverrides).toEqual(['ignore']);
    });
  });

  describe('Edit button in needs_review and unsupported status cards', () => {
    const svgFileSchema = buildParams({
      params: [
        {
          name: 'design_file',
          type: 'file',
          default: '',
          uiType: 'file',
          acceptedExtensions: ['svg'],
        },
      ],
    });

    beforeEach(() => {
      vi.mocked(isEnabled).mockReturnValue(true);
      vi.mocked(prepareSvg).mockImplementation((svg) => svg);
    });

    afterEach(() => {
      vi.mocked(isEnabled).mockReturnValue(false);
      vi.mocked(analyzeSvg).mockReset();
      vi.mocked(prepareSvg).mockReset();
    });

    async function uploadSvg(
      fileInput,
      svgContent = '<svg><path/><circle/></svg>',
      { until = 'card' } = {}
    ) {
      const file = new File([svgContent], 'test.svg', {
        type: 'image/svg+xml',
      });
      Object.defineProperty(fileInput, 'files', {
        value: [file],
        configurable: true,
      });
      // The drawing tools load with the first picture, which on a busy
      // machine outlasts any fixed pause; wait for the upload's own result,
      // a filled status card or, with until: 'editor', the editor opening.
      const factory = vi.mocked(createSvgPrepWorkspace);
      const opens = () =>
        factory.mock.results.reduce(
          (n, r) => n + (r.value?.open?.mock.calls.length ?? 0),
          0
        );
      const opensBefore = opens();
      fileInput.dispatchEvent(new Event('change'));
      await vi.waitFor(
        () => {
          const done =
            until === 'editor'
              ? opens() > opensBefore
              : container.querySelector(
                  '.svg-prep-status-badge, .svg-prep-edit-btn'
                );
          if (!done) throw new Error('the upload has not finished');
        },
        { timeout: 8000, interval: 20 }
      );
    }

    it('shows Edit button for needs_review status', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'needs_review',
        recommendation: 'needs_review',
        elements: [{ type: 'path' }, { type: 'circle' }],
        warnings: [],
      });

      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput);

      const statusCard = container.querySelector('.svg-prep-status');
      const editBtn = statusCard.querySelector('.svg-prep-edit-btn');
      expect(editBtn).toBeTruthy();
      expect(editBtn.getAttribute('aria-label')).toBe(
        'Open the drawing editor'
      );
      // Not "Edit": the name says what it opens, and on a stencil tile what it
      // opens is the whole task.
      expect(editBtn.textContent).toBe('Open the drawing editor');

      const badge = statusCard.querySelector('.svg-prep-status-badge');
      expect(badge.dataset.level).toBe('review');
    });

    it('shows Edit button for unsupported status', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'unsupported',
        recommendation: 'unsupported',
        elements: [{ type: 'text' }],
        warnings: ['Contains text elements'],
      });

      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput);

      const statusCard = container.querySelector('.svg-prep-status');
      const editBtn = statusCard.querySelector('.svg-prep-edit-btn');
      expect(editBtn).toBeTruthy();
      expect(editBtn.getAttribute('aria-label')).toBe(
        'Open the drawing editor'
      );

      const warnings = statusCard.querySelector('.svg-prep-status-warnings');
      expect(warnings).toBeTruthy();
      expect(warnings.textContent).toContain('Contains text elements');
    });

    it('Edit button has semantic button element with correct attributes', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'needs_review',
        recommendation: 'needs_review',
        elements: [{ type: 'path' }],
        warnings: [],
      });

      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput);

      const editBtn = container.querySelector('.svg-prep-edit-btn');
      expect(editBtn.tagName).toBe('BUTTON');
      expect(editBtn.type).toBe('button');
      expect(editBtn.classList.contains('btn')).toBe(true);
      expect(editBtn.classList.contains('btn-ghost')).toBe(true);
    });

    // ── The way back into the editor ──────────────────────────────────────
    //
    // After Apply (or Close) the status card must still offer "Open the
    // drawing editor", or a person who had applied once could never get back
    // in to change one more shape. `auto_prepare` is downgraded to
    // `open_editor` when the flatten prediction outruns the budget, leaving
    // `status` at 'ready', so updateStatusCard needs a branch for that
    // pairing too.

    it('a ready drawing sent to the editor for its size still offers the editor', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }, { type: 'path' }, { type: 'path' }],
        warnings: [],
      });

      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput);

      const statusCard = container.querySelector('.svg-prep-status');
      const editBtn = statusCard.querySelector('.svg-prep-edit-btn');
      expect(editBtn, 'the card must offer the editor').toBeTruthy();
      const badge = statusCard.querySelector('.svg-prep-status-badge');
      expect(badge, 'the card must say what the drawing is').toBeTruthy();
      expect(badge.dataset.level).toBe('review');
      // The things in the list are shapes, and "elements" is a code word.
      expect(badge.textContent).toBe('Needs review (3 shapes)');
    });

    it('a drawing prepared in the editor says so, and offers the editor again', async () => {
      const raw = '<svg><path/><circle/></svg>';
      // What Apply leaves behind: the raw drawing and the prepared one, under
      // the file's name. A saved project reopens through this same path.
      setSvgPrepMetadata('test.svg', {
        rawSvg: raw,
        preparedSvg: '<svg><path/></svg>',
        prepOverrides: ['foreground', 'ignore'],
      });
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }, { type: 'circle' }],
        warnings: [],
      });

      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});

      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput, raw);

      const statusCard = container.querySelector('.svg-prep-status');
      const badge = statusCard.querySelector('.svg-prep-status-badge');
      expect(badge.textContent).toBe('Prepared in the drawing editor.');
      expect(badge.dataset.level).toBe('ready');
      expect(statusCard.querySelector('.svg-prep-edit-btn')).toBeTruthy();
      setSvgPrepMetadata('test.svg', null);
    });

    // ── A draft of the charm, drawn without emitting ──────────────────────
    //
    // The editor's charm view asks the host for a draft; the host builds the
    // file object and the companions exactly as Apply would and hands them to
    // the app's draft renderer, and nothing goes through onChange: no state
    // change, no undo entry, no project flag until Apply.

    it('on a charm host with an app behind it, the editor gets a draft renderer that draws what Apply would emit and writes nothing', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }],
        warnings: [],
      });
      const drawDraft = vi.fn();
      uiGenerator.setDraftRenderer?.(drawDraft);
      try {
        const onChange = vi.fn();
        renderParameterUI(svgFileSchema, container, onChange, {});
        const fileInput = container.querySelector('input[type="file"]');
        await uploadSvg(fileInput, undefined, { until: 'editor' });

        const factory = vi.mocked(createSvgPrepWorkspace);
        const stub =
          factory.mock.results[factory.mock.results.length - 1].value;
        expect(stub.open).toHaveBeenCalled();
        const options = stub.open.mock.calls[0][2];
        expect(
          typeof options.onDraftRender,
          'the editor must be offered a draft renderer'
        ).toBe('function');

        onChange.mockClear();
        options.onDraftRender('<svg><path d="M0 0h1v1z"/></svg>', null);

        expect(drawDraft).toHaveBeenCalledTimes(1);
        const [name, value, extra] = drawDraft.mock.calls[0];
        expect(name).toBe(fileInput.id.replace(/^param-/, ''));
        expect(value.name).toBe('test.svg');
        expect(value.type).toBe('image/svg+xml');
        expect(value.data.startsWith('data:image/svg+xml;base64,')).toBe(true);
        expect(extra === null || typeof extra === 'object').toBe(true);
        expect(onChange).not.toHaveBeenCalled();
      } finally {
        uiGenerator.setDraftRenderer?.(null);
      }
    });

    it('with no draft renderer set (no app behind the host), the editor is offered none', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }],
        warnings: [],
      });
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});
      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput, undefined, { until: 'editor' });
      const factory = vi.mocked(createSvgPrepWorkspace);
      const stub = factory.mock.results[factory.mock.results.length - 1].value;
      const options = stub.open.mock.calls[0][2];
      expect(options.onDraftRender).toBeUndefined();
    });

    // ── The width the charm host knows ─────────────────────────────────────
    //
    // The model echoes the box it fits a design into; the host applies the
    // design's own aspect and hands the editor the width it will print at,
    // so the too-thin measure and the advisory speak of the real size. A
    // width that arrives while the editor is open reaches it.

    it("with the model's fit box known, the editor opens at the design's printed width", async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }],
        warnings: [],
      });
      uiGenerator.setDesignFitBoxMm?.({ w: 11.97, h: 9.3 });
      vi.mocked(measureSvgAspect).mockReturnValue(1.339);
      try {
        renderParameterUI(svgFileSchema, container, vi.fn(), {});
        const fileInput = container.querySelector('input[type="file"]');
        // The drawn content is what the model's resize fits, so its aspect
        // decides: 600 by 448 is 1.339, wider than the box's 1.287, and the
        // width is the box's width.
        await uploadSvg(
          fileInput,
          '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="448" viewBox="0 0 600 448"><path d="M0,0h600v448h-600z"/></svg>',
          { until: 'editor' }
        );
        const factory = vi.mocked(createSvgPrepWorkspace);
        const stub =
          factory.mock.results[factory.mock.results.length - 1].value;
        const options = stub.open.mock.calls[0][2];
        expect(options.designWidthKnown).toBe(true);
        expect(options.designWidthMm).toBeCloseTo(11.97, 2);

        // The charm is re-rendered smaller: the box shrinks and the open
        // editor hears the new width.
        uiGenerator.setDesignFitBoxMm?.({ w: 6, h: 9.3 });
        expect(stub.setDesignWidthMm).toHaveBeenCalledWith(6);

        // Every render says the box again. The same box is not news, so a
        // width the person typed into the editor is left alone.
        stub.setDesignWidthMm.mockClear();
        uiGenerator.setDesignFitBoxMm?.({ w: 6, h: 9.3 });
        expect(stub.setDesignWidthMm).not.toHaveBeenCalled();
      } finally {
        uiGenerator.setDesignFitBoxMm?.(null);
        vi.mocked(measureSvgAspect).mockReturnValue(1);
      }
    });

    // ── The crop, owned by the host ────────────────────────────────────────
    //
    // The editor says the rectangle; the host crops the drawing it holds,
    // emits the result the way a chosen file is emitted, and reopens the
    // editor on it with Undo crop offered. Undo puts the drawing back.

    it('the charm host offers Crop, clips the drawing to the rectangle, emits it and reopens with Undo crop; Undo restores', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }],
        warnings: [],
      });
      const onChange = vi.fn();
      renderParameterUI(svgFileSchema, container, onChange, {});
      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(
        fileInput,
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 224"><rect x="0" y="0" width="300" height="224"/></svg>',
        { until: 'editor' }
      );
      const factory = vi.mocked(createSvgPrepWorkspace);
      const stub = factory.mock.results[factory.mock.results.length - 1].value;
      const first = stub.open.mock.calls[0][2];
      expect(typeof first.onCrop).toBe('function');
      expect(first.cropUndoable).toBeUndefined();

      onChange.mockClear();
      await first.onCrop(
        { x: 0, y: 0, width: 300, height: 112 },
        { top: 0, bottom: 50, left: 0, right: 0 }
      );
      await new Promise((r) => setTimeout(r, 0));
      expect(stub.open).toHaveBeenCalledTimes(2);
      const second = stub.open.mock.calls[1][2];
      expect(second.cropUndoable).toBe(true);
      expect(typeof second.onUndoCrop).toBe('function');
      expect(second.openedSentence).toBe('Cropped. 1 shape.');
      // The control's change handler gets a name-to-value map.
      const valueOf = (calls) =>
        calls
          .map((c) =>
            c[0] && typeof c[0] === 'object' ? Object.values(c[0])[0] : null
          )
          .find((v) => v && v.data);
      const emitted = valueOf(onChange.mock.calls);
      expect(emitted).toBeDefined();
      expect(dataUrlToText(emitted.data)).toContain('viewBox="0 0 300 112"');

      onChange.mockClear();
      second.onUndoCrop();
      await new Promise((r) => setTimeout(r, 0));
      expect(stub.open).toHaveBeenCalledTimes(3);
      const third = stub.open.mock.calls[2][2];
      expect(third.cropUndoable).toBeUndefined();
      expect(third.openedSentence).toBe('Crop undone. 1 shape.');
      const restored = valueOf(onChange.mock.calls);
      expect(restored).toBeDefined();
      expect(dataUrlToText(restored.data)).toContain('viewBox="0 0 300 224"');
    });

    it('with no box known, the editor keeps its own default and says so', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'open_editor',
        elements: [{ type: 'path' }],
        warnings: [],
      });
      renderParameterUI(svgFileSchema, container, vi.fn(), {});
      const fileInput = container.querySelector('input[type="file"]');
      await uploadSvg(fileInput, undefined, { until: 'editor' });
      const factory = vi.mocked(createSvgPrepWorkspace);
      const stub = factory.mock.results[factory.mock.results.length - 1].value;
      const options = stub.open.mock.calls[0][2];
      expect(options.designWidthKnown).toBe(false);
      expect(options.designWidthMm).toBeUndefined();
    });
  });
});

import {
  setCustomizerFileId,
  getOpenGroupIdsFromDOM,
} from '../../src/js/ui-generator.js';

describe('UI Generator — F5 group collapse defaults', () => {
  let container;
  const threeGroupSchema = () => ({
    groups: [
      { id: 'Tablet', label: 'Tablet', order: 0 },
      { id: 'Grid Info', label: 'Grid Info', order: 1 },
      { id: 'Mounting', label: 'Mounting', order: 2 },
    ],
    parameters: {
      width: {
        name: 'width',
        order: 0,
        group: 'Tablet',
        type: 'number',
        default: 100,
        uiType: 'input',
      },
      cell_size: {
        name: 'cell_size',
        order: 0,
        group: 'Grid Info',
        type: 'number',
        default: 24,
        uiType: 'input',
      },
      mount_kind: {
        name: 'mount_kind',
        order: 0,
        group: 'Mounting',
        type: 'string',
        default: 'velcro',
        uiType: 'input',
      },
    },
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    localStorage.clear();
    setCustomizerFileId(null);
  });

  afterEach(() => {
    if (container?.parentNode) document.body.removeChild(container);
    setCustomizerFileId(null);
    localStorage.clear();
  });

  it('collapses every group on a fresh render with no stored state', () => {
    renderParameterUI(threeGroupSchema(), container, vi.fn(), {});
    const details = container.querySelectorAll('details.param-group');
    expect(details.length).toBe(3);
    details.forEach((d) => expect(d.open).toBe(false));
  });

  it('renders only the explicit openGroupIds when provided', () => {
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        openGroupIds: new Set(['Grid Info']),
      }
    );
    const byGroup = Array.from(
      container.querySelectorAll('details.param-group')
    ).reduce((acc, d) => {
      acc[d.dataset.groupId] = d.open;
      return acc;
    }, {});
    expect(byGroup).toEqual({
      Tablet: false,
      'Grid Info': true,
      Mounting: false,
    });
  });

  it('treats an explicit empty Set as "all collapsed"', () => {
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        openGroupIds: new Set(),
      }
    );
    container
      .querySelectorAll('details.param-group')
      .forEach((d) => expect(d.open).toBe(false));
  });

  it('uses stored state when useStoredState is true and a fileId is active', () => {
    setCustomizerFileId('keyguard.scad');
    localStorage.setItem(
      'openscad-forge-customizer-groups-keyguard.scad',
      JSON.stringify({ open: ['Tablet', 'Mounting'] })
    );
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        useStoredState: true,
      }
    );
    const open = getOpenGroupIdsFromDOM(container);
    expect([...open].sort()).toEqual(['Mounting', 'Tablet']);
  });

  it('falls back to all-collapsed when useStoredState is true but nothing is stored', () => {
    setCustomizerFileId('keyguard.scad');
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        useStoredState: true,
      }
    );
    container
      .querySelectorAll('details.param-group')
      .forEach((d) => expect(d.open).toBe(false));
  });

  it('preserves the current DOM open state on a re-render with no options', () => {
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        openGroupIds: new Set(['Grid Info']),
      }
    );
    expect(getOpenGroupIdsFromDOM(container).has('Grid Info')).toBe(true);

    renderParameterUI(threeGroupSchema(), container, vi.fn(), {});
    expect([...getOpenGroupIdsFromDOM(container)]).toEqual(['Grid Info']);
  });

  it('persists user toggles to localStorage when a fileId is active', () => {
    setCustomizerFileId('keyguard.scad');
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        useStoredState: true,
      }
    );

    const tablet = container.querySelector(
      'details.param-group[data-group-id="Tablet"]'
    );
    tablet.open = true;
    tablet.dispatchEvent(new Event('toggle'));

    const raw = localStorage.getItem(
      'openscad-forge-customizer-groups-keyguard.scad'
    );
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw).open).toEqual(['Tablet']);
  });

  it('does not persist toggles when no fileId is active', () => {
    setCustomizerFileId(null);
    renderParameterUI(threeGroupSchema(), container, vi.fn(), {});
    const tablet = container.querySelector(
      'details.param-group[data-group-id="Tablet"]'
    );
    tablet.open = true;
    tablet.dispatchEvent(new Event('toggle'));
    expect(localStorage.length).toBe(0);
  });

  it('forwards toggles to the optional onGroupToggle callback', () => {
    const cb = vi.fn();
    renderParameterUI(
      threeGroupSchema(),
      container,
      vi.fn(),
      {},
      {
        onGroupToggle: cb,
      }
    );
    const tablet = container.querySelector(
      'details.param-group[data-group-id="Tablet"]'
    );
    tablet.open = true;
    tablet.dispatchEvent(new Event('toggle'));
    expect(cb).toHaveBeenCalledWith('Tablet', true);
  });

  it('getOpenGroupIdsFromDOM returns an empty set on a null container', () => {
    expect(getOpenGroupIdsFromDOM(null).size).toBe(0);
  });
});

describe('Aspect companion parameters', () => {
  let container;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (container?.parentNode) document.body.removeChild(container);
    vi.mocked(measureSvgAspect).mockReset();
  });

  const schema = () =>
    buildParams({
      params: [
        {
          name: 'design_file',
          type: 'file',
          default: '',
          uiType: 'file',
          acceptedExtensions: ['svg', 'png', 'jpg'],
        },
        {
          name: 'design_file_aspect',
          type: 'number',
          default: 1,
          uiType: 'input',
        },
        { name: 'design_scale', type: 'number', default: 100, uiType: 'input' },
      ],
    });

  async function uploadFile(fileInput, name, content, type) {
    const file = new File([content], name, { type });
    Object.defineProperty(fileInput, 'files', {
      value: [file],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  it('isAspectCompanionParam recognizes only real companions', () => {
    const { parameters } = schema();
    expect(isAspectCompanionParam('design_file_aspect', parameters)).toBe(true);
    expect(isAspectCompanionParam('design_scale', parameters)).toBe(false);
    expect(isAspectCompanionParam('orphan_aspect', parameters)).toBe(false);
  });

  it('renders no control for the companion but keeps its value', () => {
    const onChange = vi.fn();
    const values = renderParameterUI(schema(), container, onChange, {});
    expect(values.design_file_aspect).toBe(1);
    expect(container.querySelector('#param-design_file_aspect')).toBeFalsy();
    expect(container.querySelector('#param-design_scale')).toBeTruthy();
  });

  it('uploading an SVG commits the file and its measured aspect in one snapshot', async () => {
    vi.mocked(measureSvgAspect).mockReturnValue(2.5);
    const onChange = vi.fn();
    renderParameterUI(schema(), container, onChange, {});

    const fileInput = container.querySelector('input[type="file"]');
    await uploadFile(
      fileInput,
      'wide.svg',
      '<svg><rect width="10" height="4"/></svg>',
      'image/svg+xml'
    );

    const last = onChange.mock.calls.at(-1)[0];
    expect(last.design_file).toMatchObject({ name: 'wide.svg' });
    expect(last.design_file_aspect).toBe(2.5);
    // No snapshot may pair the new file with a stale aspect
    for (const call of onChange.mock.calls) {
      const v = call[0];
      if (v.design_file && typeof v.design_file === 'object') {
        expect(v.design_file_aspect).toBe(2.5);
      }
    }
  });

  it('clearing the file resets the companion to its declared default', async () => {
    vi.mocked(measureSvgAspect).mockReturnValue(3);
    const onChange = vi.fn();
    renderParameterUI(schema(), container, onChange, {});

    const fileInput = container.querySelector('input[type="file"]');
    await uploadFile(
      fileInput,
      'tall.svg',
      '<svg><rect width="4" height="12"/></svg>',
      'image/svg+xml'
    );
    expect(onChange.mock.calls.at(-1)[0].design_file_aspect).toBe(3);

    container.querySelector('.file-clear-button').click();
    const cleared = onChange.mock.calls.at(-1)[0];
    expect(cleared.design_file).toBeNull();
    expect(cleared.design_file_aspect).toBe(1);
  });

  it('an unmeasurable design falls back to the declared default', async () => {
    vi.mocked(measureSvgAspect).mockReturnValue(null);
    const onChange = vi.fn();
    renderParameterUI(schema(), container, onChange, {});

    const fileInput = container.querySelector('input[type="file"]');
    await uploadFile(fileInput, 'odd.svg', '<svg></svg>', 'image/svg+xml');
    expect(onChange.mock.calls.at(-1)[0].design_file_aspect).toBe(1);
  });

  it('a file param without a companion never calls the measurer', async () => {
    const bare = buildParams({
      params: [
        {
          name: 'logo_file',
          type: 'file',
          default: '',
          uiType: 'file',
          acceptedExtensions: ['svg'],
        },
      ],
    });
    const onChange = vi.fn();
    renderParameterUI(bare, container, onChange, {});

    const fileInput = container.querySelector('input[type="file"]');
    await uploadFile(
      fileInput,
      'plain.svg',
      '<svg><circle r="5"/></svg>',
      'image/svg+xml'
    );
    expect(vi.mocked(measureSvgAspect)).not.toHaveBeenCalled();
    expect(onChange.mock.calls.at(-1)[0].logo_file).toMatchObject({
      name: 'plain.svg',
    });
  });
});

// ── Per-layer companions through every emit path ────────────────────────────

describe('per-layer design companions', () => {
  const fileParam = (name) => ({
    name,
    uiType: 'file',
    type: 'string',
    default: '',
    group: 'General',
  });
  const numParam = (name) => ({
    name,
    uiType: 'number',
    type: 'number',
    default: 1,
    group: 'General',
  });

  describe('layerSurfaces', () => {
    it('stacks raised layers up from the face and engraved ones down, as the model does', () => {
      const values = {
        design_layer_1_depth: 0.8,
        design_layer_1_style: 'raised',
        design_layer_2_depth: '1.0',
        design_layer_2_style: 'engraved',
        design_layer_3_depth: 0.6,
        design_layer_3_style: 'raised',
      };
      expect(layerSurfaces('design', values, 3)).toEqual([
        { mm: 0.8, way: 'up' },
        { mm: 1, way: 'in' },
        { mm: 1.4, way: 'up' },
      ]);
    });

    it('gives no height to a layer whose model does not declare one', () => {
      expect(layerSurfaces('logo', { logo_layer_1_depth: 0.8 }, 2)).toEqual([
        null,
        null,
      ]);
    });
  });

  describe('findLayerParams', () => {
    it('finds the layer files a layered tile declares', () => {
      const parameters = {
        design_file: fileParam('design_file'),
        design_layer_1: fileParam('design_layer_1'),
        design_layer_1_aspect: numParam('design_layer_1_aspect'),
        design_layer_2: fileParam('design_layer_2'),
        design_layer_2_aspect: numParam('design_layer_2_aspect'),
      };
      const found = findLayerParams(parameters.design_file, parameters);
      expect(found.map((f) => f.file.name)).toEqual([
        'design_layer_1',
        'design_layer_2',
      ]);
      expect(found[0].aspect.name).toBe('design_layer_1_aspect');
      expect(found[1].layer).toBe(2);
    });

    it('finds nothing for an ordinary tile, so nothing below it ever runs', () => {
      const parameters = { design_file: fileParam('design_file') };
      expect(findLayerParams(parameters.design_file, parameters)).toEqual([]);
    });

    it('stops at the first gap rather than skipping one', () => {
      // design_layer_2 without design_layer_1 is a malformed model, and
      // guessing which pass the person meant would build the wrong stack.
      const parameters = {
        design_file: fileParam('design_file'),
        design_layer_2: fileParam('design_layer_2'),
      };
      expect(findLayerParams(parameters.design_file, parameters)).toEqual([]);
    });

    it('never looks past the cap of three', () => {
      const parameters = { design_file: fileParam('design_file') };
      for (let n = 1; n <= 5; n++) {
        parameters[`design_layer_${n}`] = fileParam(`design_layer_${n}`);
      }
      expect(findLayerParams(parameters.design_file, parameters)).toHaveLength(
        3
      );
    });

    it('survives a missing parameter table', () => {
      expect(findLayerParams(null, {})).toEqual([]);
      expect(findLayerParams(fileParam('design_file'), null)).toEqual([]);
    });
  });

  describe('isLayerCompanionParam', () => {
    const parameters = {
      design_file: fileParam('design_file'),
      design_layer_1: fileParam('design_layer_1'),
      design_layer_1_aspect: numParam('design_layer_1_aspect'),
      wall_thickness: numParam('wall_thickness'),
    };

    it('recognises a layer file and its aspect', () => {
      expect(isLayerCompanionParam('design_layer_1', parameters)).toBe(true);
      expect(isLayerCompanionParam('design_layer_1_aspect', parameters)).toBe(
        true
      );
    });

    it('leaves ordinary parameters alone', () => {
      expect(isLayerCompanionParam('wall_thickness', parameters)).toBe(false);
      expect(isLayerCompanionParam('design_file', parameters)).toBe(false);
      // No design_file to hang off: not a companion, just a name.
      expect(isLayerCompanionParam('other_layer_1', parameters)).toBe(false);
    });
  });

  describe('the Offset a drawing is thickened by', () => {
    // Read from the models themselves, because the name pairs with the file
    // control's: design_file with design_offset, logo_file with logo_offset.
    const modelParams = (file) => {
      const { parameters } = extractParameters(
        readFileSync(resolve('public/examples', file), 'utf8')
      );
      return parameters;
    };

    it('is found beside the file it thickens, with its steps and its most', () => {
      const charm = modelParams('q-charm/q_charm.scad');
      const charmOffset = findOffsetParam(charm.design_file, charm);
      expect(charmOffset.name).toBe('design_offset');
      expect(Number(charmOffset.step)).toBe(0.05);
      expect(Number(charmOffset.maximum)).toBe(1.5);
      const plate = modelParams('logo-plate/logo_plate.scad');
      const plateOffset = findOffsetParam(plate.logo_file, plate);
      expect(plateOffset.name).toBe('logo_offset');
      // The same steps as the charms', so Thicken lines sets what is needed
      // rather than rounding up to the next 0.2 mm.
      expect(Number(plateOffset.step)).toBe(0.05);
    });

    it('is absent where there is none', () => {
      const parameters = { design_file: fileParam('design_file') };
      expect(findOffsetParam(parameters.design_file, parameters)).toBeNull();
      expect(findOffsetParam(null, null)).toBeNull();
    });
  });

  describe('the outline companion', () => {
    it('is found when a model can take its shape from the design', () => {
      const parameters = {
        design_file: fileParam('design_file'),
        design_silhouette: fileParam('design_silhouette'),
        design_silhouette_aspect: numParam('design_silhouette_aspect'),
      };
      const found = findSilhouetteParams(parameters.design_file, parameters);
      expect(found.file.name).toBe('design_silhouette');
      expect(found.aspect.name).toBe('design_silhouette_aspect');
    });

    it('is absent for a model that cannot', () => {
      const parameters = { design_file: fileParam('design_file') };
      expect(
        findSilhouetteParams(parameters.design_file, parameters)
      ).toBeNull();
      expect(findSilhouetteParams(null, null)).toBeNull();
    });

    it('gets a value but no control, like the other companions', () => {
      const params = buildParams({
        params: [
          fileParam('design_file'),
          fileParam('design_silhouette'),
          numParam('design_silhouette_aspect'),
        ],
      });
      const el = document.createElement('div');
      document.body.appendChild(el);
      renderParameterUI(params, el, vi.fn(), {});
      expect(el.querySelector('#param-design_file')).toBeTruthy();
      expect(el.querySelector('#param-design_silhouette')).toBeNull();
      expect(el.querySelector('#param-design_silhouette_aspect')).toBeNull();
      el.remove();
    });
  });

  describe('the stencil plates', () => {
    it('are found when a tile builds them', () => {
      const parameters = {
        design_file: fileParam('design_file'),
        stencil_plate_1: fileParam('stencil_plate_1'),
        stencil_plate_2: fileParam('stencil_plate_2'),
        stencil_plate_3: fileParam('stencil_plate_3'),
      };
      expect(findPlateParams(parameters).map((p) => p.plate)).toEqual([
        1, 2, 3,
      ]);
    });

    it('stop at the first gap rather than skipping one', () => {
      const parameters = {
        stencil_plate_1: fileParam('stencil_plate_1'),
        stencil_plate_3: fileParam('stencil_plate_3'),
      };
      expect(findPlateParams(parameters)).toHaveLength(1);
    });

    it('are absent for an ordinary tile', () => {
      expect(
        findPlateParams({ design_file: fileParam('design_file') })
      ).toEqual([]);
      expect(findPlateParams(null)).toEqual([]);
    });

    it('get a value but no control: the app writes them', () => {
      const params = buildParams({
        params: [
          fileParam('design_file'),
          fileParam('stencil_plate_1'),
          fileParam('stencil_plate_2'),
        ],
      });
      const el = document.createElement('div');
      document.body.appendChild(el);
      renderParameterUI(params, el, vi.fn(), {});
      expect(el.querySelector('#param-design_file')).toBeTruthy();
      expect(el.querySelector('#param-stencil_plate_1')).toBeNull();
      expect(el.querySelector('#param-stencil_plate_2')).toBeNull();
      el.remove();
    });
  });

  describe('the six emit paths', () => {
    it('every one of them goes through the single funnel', () => {
      // The six paths are upload, raster trace, editor Apply, editor Keep,
      // gallery pick, and clear-to-default. Rather than testing six sites and
      // hoping a seventh is never added, this pins the structure that makes
      // all of them correct: the file control reports a value in exactly one
      // place, and that place attaches the aspect and the layer companions in
      // the same state update.
      const source = readFileSync(
        resolve(process.cwd(), 'src/js/ui-generator.js'),
        'utf8'
      );
      const start = source.indexOf('function createFileControl(');
      expect(start).toBeGreaterThan(-1);
      const end = source.indexOf('\nfunction ', start + 10);
      const body = source.slice(start, end === -1 ? source.length : end);

      const direct = body.match(/onChange\(\s*param\.name/g) || [];
      expect(direct).toHaveLength(1);

      const emitStart = body.indexOf('function emitFileValue(');
      const emitEnd = body.indexOf('\n  }', emitStart);
      const emitBody = body.slice(emitStart, emitEnd);
      expect(emitBody).toContain('onChange(param.name');
      // The companions are built in one place for the emit and for a
      // draft render, so a draft draws exactly what Apply would emit - and
      // the draft never reports a value.
      expect(emitBody).toContain('buildEmissionExtra');
      const extraStart = body.indexOf('function buildEmissionExtra(');
      const extraEnd = body.indexOf('\n  }', extraStart);
      const extraBody = body.slice(extraStart, extraEnd);
      expect(extraBody).toContain('buildLayerCompanions');
      const draftStart = body.indexOf('function handleEditorDraft(');
      expect(draftStart).toBeGreaterThan(-1);
      const draftEnd = body.indexOf('\n  }', draftStart);
      const draftBody = body.slice(draftStart, draftEnd);
      expect(draftBody).toContain('buildEmissionExtra');
      expect(draftBody).not.toContain('onChange(');

      // And the six callers really are six.
      const calls = body.match(/emitFileValue\(/g) || [];
      expect(calls.length).toBeGreaterThanOrEqual(7); // 6 calls + the definition
    });
  });

  describe('in the rendered UI', () => {
    it('gives layer companions a value but no control', () => {
      const params = buildParams({
        params: [
          fileParam('design_file'),
          numParam('design_file_aspect'),
          fileParam('design_layer_1'),
          numParam('design_layer_1_aspect'),
        ],
      });
      const el = document.createElement('div');
      document.body.appendChild(el);
      renderParameterUI(params, el, vi.fn(), {});

      expect(el.querySelector('#param-design_file')).toBeTruthy();
      expect(el.querySelector('#param-design_layer_1')).toBeNull();
      expect(el.querySelector('#param-design_layer_1_aspect')).toBeNull();
      el.remove();
    });
  });
});

// ── A layer file's aspect is its canvas's, not its content's ──────────────
describe('layerCanvasAspect', () => {
  it('reads width over height from the normalized canvas the model fits', async () => {
    const { layerCanvasAspect } = await import('../../src/js/ui-generator.js');
    const layer2 =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="62.5mm" viewBox="0 0 100 62.5">' +
      '<g transform="translate(-10,-20) scale(2)"><path d="M40 40 H50 V45 H40 Z" fill="black"/></g></svg>';
    // The content is a 10 x 5 bar (aspect 2); the canvas is 100 x 62.5 (1.6).
    expect(layerCanvasAspect(layer2)).toBeCloseTo(1.6, 6);
    expect(
      layerCanvasAspect(
        '<svg viewBox="0 0 100 100"><path d="M0 0h1v1z"/></svg>'
      )
    ).toBe(1);
    expect(layerCanvasAspect('<svg><path d="M0 0h1v1z"/></svg>')).toBeNull();
    expect(layerCanvasAspect('')).toBeNull();
  });
});

// The charm model cuts its outline from the drawing only for the "design"
// shape. On a circle or a heart the drawing decorates a round body, so a hole
// measured against the drawing's outline would be warned about for nothing.
describe('the hole warning follows the shape the model cuts', () => {
  // A drawing that fills only the canvas's bottom-left corner: a hole near
  // the top is outside it.
  const corner =
    '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" ' +
    'viewBox="0 0 100 100"><path d="M0 80 H20 V100 H0 Z" fill="black"/></svg>';
  const outline = {
    name: 'outline.svg',
    data: `data:image/svg+xml;base64,${btoa(corner)}`,
  };
  const params = buildParams({
    params: [
      {
        name: 'design_silhouette',
        uiType: 'file',
        type: 'string',
        default: '',
      },
      { name: 'charm_width', uiType: 'number', type: 'number', default: 40 },
    ],
  });
  const valuesFor = (charm_shape) => ({
    design_silhouette: outline,
    charm_shape,
    charm_width: 40,
    hole_diameter: 4,
    attachment_type: 'keychain',
    attachment_x: 0,
    attachment_y: 0,
  });

  let el;
  beforeEach(async () => {
    await loadSvgGeometry();
    el = document.createElement('div');
    document.body.appendChild(el);
    renderParameterUI(params, el, vi.fn(), {});
  });
  afterEach(() => el.remove());

  const warning = () => el.querySelector('.hole-placement-warning');

  it('warns when the drawing is the outline', () => {
    reportHolePlacement(valuesFor('design'), params.parameters);
    expect(warning().hidden).toBe(false);
  });

  it('says nothing on a circle, whatever the drawing', () => {
    reportHolePlacement(valuesFor('circle'), params.parameters);
    expect(warning().hidden).toBe(true);
  });

  it('takes the warning back when the shape changes to a circle', () => {
    reportHolePlacement(valuesFor('design'), params.parameters);
    reportHolePlacement(valuesFor('circle'), params.parameters);
    expect(warning().hidden).toBe(true);
  });
});

// A pointer press focuses the button before its click. The focus used to
// open the tip and the click then closed it, so the mouse never saw it.
describe('the "?" help button', () => {
  let el;
  let button;
  const expanded = () => button.getAttribute('aria-expanded');
  const press = () => {
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    button.focus();
    button.click();
  };

  beforeEach(() => {
    el = document.createElement('div');
    document.body.appendChild(el);
    renderParameterUI(
      buildParams({
        params: [
          {
            name: 'width',
            type: 'number',
            default: 50,
            minimum: 0,
            maximum: 100,
            uiType: 'slider',
            description: 'The width of the object',
          },
        ],
      }),
      el,
      vi.fn(),
      {}
    );
    button = el.querySelector('.param-help-button');
  });
  afterEach(() => el.remove());

  it('opens with a pointer press', () => {
    press();
    expect(expanded()).toBe('true');
  });

  it('closes with a second pointer press', () => {
    press();
    press();
    expect(expanded()).toBe('false');
  });

  it('opens when the keyboard reaches it, and Escape closes it', () => {
    button.focus();
    expect(expanded()).toBe('true');
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(expanded()).toBe('false');
  });
});

// The drawing editor's door: one on every file control that takes a drawing,
// standing whatever the control holds, and one in the Customizer's sticky
// header that opens the first control's editor from anywhere on the tile.
describe('the drawing editor door', () => {
  let container;
  let headerDoor;
  const designSchema = () =>
    buildParams({
      params: [
        {
          name: 'design_file',
          type: 'file',
          default: '',
          uiType: 'file',
          acceptedExtensions: ['svg', 'png'],
        },
      ],
    });
  const opensSoFar = () =>
    vi
      .mocked(createSvgPrepWorkspace)
      .mock.results.reduce(
        (n, r) => n + (r.value?.open?.mock.calls.length ?? 0),
        0
      );

  beforeEach(() => {
    vi.mocked(isEnabled).mockReturnValue(true);
    headerDoor = document.createElement('button');
    headerDoor.id = 'editorDoorBtn';
    headerDoor.className = 'btn hidden';
    document.body.appendChild(headerDoor);
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    vi.mocked(isEnabled).mockReturnValue(false);
    vi.mocked(analyzeSvg).mockReset();
    clearGalleryOptions();
    setEditorDoorExclusions([]);
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('stands on the control before any file, and the header shows its button', () => {
    renderParameterUI(designSchema(), container, vi.fn(), {});
    const door = container.querySelector('.svg-prep-door');
    expect(door.hidden).toBe(false);
    expect(door.textContent).toBe('Open the drawing editor');
    expect(headerDoor.classList.contains('hidden')).toBe(false);
  });

  it('leaves the header empty for a tile with no drawing control', () => {
    renderParameterUI(
      buildParams({
        params: [
          { name: 'width', type: 'number', default: 1, uiType: 'number' },
        ],
      }),
      container,
      vi.fn(),
      {}
    );
    expect(headerDoor.classList.contains('hidden')).toBe(true);
  });

  it('is kept out of the header for a parameter the tile names, until the name is cleared', () => {
    setEditorDoorExclusions(['design_file']);
    renderParameterUI(designSchema(), container, vi.fn(), {});
    expect(headerDoor.classList.contains('hidden')).toBe(true);
    expect(container.querySelector('.svg-prep-door').hidden).toBe(false);
    setEditorDoorExclusions([]);
    expect(headerDoor.classList.contains('hidden')).toBe(false);
  });

  // A map's shapes are classed one by one in the map's own editor: this
  // control hands its drawing over as it is.
  describe('for a parameter the tile names', () => {
    const DRAWING = '<svg><path d="M0 0h9v9z"/><path d="M1 1h2v2z"/></svg>';
    const verdict = (status, recommendation, warnings = []) => ({
      status,
      recommendation,
      elements: [{ pathData: 'M0 0h9v9z' }, { pathData: 'M1 1h2v2z' }],
      warnings,
      unsupportedFeatures: [],
    });

    async function choose(onChange) {
      setEditorDoorExclusions(['design_file']);
      renderParameterUI(designSchema(), container, onChange, {});
      const fileInput = container.querySelector('input[type="file"]');
      Object.defineProperty(fileInput, 'files', {
        value: [new File([DRAWING], 'plan.svg', { type: 'image/svg+xml' })],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change'));
      await vi.waitFor(
        () =>
          expect(onChange.mock.calls.at(-1)?.[0].design_file?.name).toBe(
            'plan.svg'
          ),
        { timeout: 5000 }
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    beforeEach(() => {
      vi.mocked(prepareSvg).mockClear();
      vi.mocked(prepareSvg).mockReturnValue('<svg><path d="merged"/></svg>');
    });

    afterEach(() => {
      vi.mocked(prepareSvg).mockImplementation((svg) => svg);
    });

    it.each([
      ['needs a look', 'needs_review', 'open_editor'],
      ['would be merged', 'ready', 'auto_prepare'],
      ['is ready', 'ready', 'pass_through'],
    ])(
      'keeps a drawing that %s as it is: no editor, no merge, no card',
      async (_, status, recommendation) => {
        vi.mocked(analyzeSvg).mockReturnValue(verdict(status, recommendation));
        const onChange = vi.fn();
        const before = opensSoFar();
        await choose(onChange);
        const value = onChange.mock.calls.at(-1)[0].design_file;
        expect(dataUrlToText(value.data)).toBe(DRAWING);
        expect(prepareSvg).not.toHaveBeenCalled();
        expect(opensSoFar()).toBe(before);
        expect(container.querySelector('.svg-prep-status').style.display).toBe(
          'none'
        );
      }
    );

    it("says a chosen file is on its way, and keeps it when a host's own file is read after it", async () => {
      vi.mocked(analyzeSvg).mockReturnValue(verdict('ready', 'pass_through'));
      const readers = [];
      vi.stubGlobal(
        'FileReader',
        class {
          readAsDataURL(file) {
            readers.push({ file, done: this });
          }
        }
      );
      try {
        setEditorDoorExclusions(['design_file']);
        const onChange = vi.fn();
        renderParameterUI(designSchema(), container, onChange, {});
        const fileInput = container.querySelector('input[type="file"]');
        const control = fileInput.closest('.param-control--file');
        const hand = (name) => {
          Object.defineProperty(fileInput, 'files', {
            value: [new File([DRAWING], name, { type: 'image/svg+xml' })],
            configurable: true,
          });
          fileInput.dispatchEvent(new Event('change'));
        };
        fileInput.dataset.forgeFromHost = '1';
        hand('levels_whole.svg');
        expect(control.dataset.picture).toBeUndefined();
        hand('plan.svg');
        expect(control.dataset.picture).toBe('arriving');
        await vi.waitFor(() => expect(readers).toHaveLength(2));
        const read = (name) => {
          const { done } = readers.find((r) => r.file.name === name);
          return done.onload({
            target: { result: `data:image/svg+xml;base64,${btoa(DRAWING)}` },
          });
        };
        await read('plan.svg');
        expect(control.dataset.picture).toBeUndefined();
        await read('levels_whole.svg');
        expect(
          onChange.mock.calls.map(([values]) => values.design_file?.name)
        ).toEqual(['plan.svg']);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("a host's file made from the chosen one leaves its name on the control; any other host's file shows its own", async () => {
      vi.mocked(analyzeSvg).mockReturnValue(verdict('ready', 'pass_through'));
      const onChange = vi.fn();
      await choose(onChange);
      const label = () => container.querySelector('.file-info').textContent;
      expect(label()).toMatch(/^plan\.svg/);
      const fileInput = container.querySelector('input[type="file"]');
      const hand = async (name, keep) => {
        Object.defineProperty(fileInput, 'files', {
          value: [new File([DRAWING], name, { type: 'image/svg+xml' })],
          configurable: true,
        });
        fileInput.dataset.forgeFromHost = '1';
        if (keep) fileInput.dataset.forgeKeepName = '1';
        fileInput.dispatchEvent(new Event('change'));
        await vi.waitFor(() =>
          expect(onChange.mock.calls.at(-1)[0].design_file.name).toBe(name)
        );
      };
      await hand('levels_whole.svg', true);
      expect(label()).toMatch(/^plan\.svg/);
      // The word is for that one file.
      await hand('levels_again.svg', false);
      expect(label()).toMatch(/^levels_again\.svg/);
    });

    it("a chosen file is a step for Undo, a host's own file none", async () => {
      vi.mocked(analyzeSvg).mockReturnValue(verdict('ready', 'pass_through'));
      stateManager.clearHistory();
      stateManager.setState({ parameters: { design_file: null } });
      const onChange = vi.fn((values) => {
        stateManager.recordParameterState();
        stateManager.setState({ parameters: values });
      });
      await choose(onChange);
      const steps = () => stateManager.getHistoryStats().undoDepth;
      expect(steps()).toBe(1);
      const fileInput = container.querySelector('input[type="file"]');
      Object.defineProperty(fileInput, 'files', {
        value: [
          new File([DRAWING], 'levels_whole.svg', { type: 'image/svg+xml' }),
        ],
        configurable: true,
      });
      fileInput.dataset.forgeFromHost = '1';
      fileInput.dispatchEvent(new Event('change'));
      await vi.waitFor(() =>
        expect(onChange.mock.calls.at(-1)[0].design_file.name).toBe(
          'levels_whole.svg'
        )
      );
      expect(steps()).toBe(1);
      stateManager.clearHistory();
    });

    it('still shows what stops a drawing from being used', async () => {
      vi.mocked(analyzeSvg).mockReturnValue({
        ...verdict('too_complex', 'reject', ['Too many shapes.']),
        elements: [],
        elementCount: 1200,
      });
      await choose(vi.fn());
      const card = container.querySelector('.svg-prep-status');
      expect(card.style.display).toBe('');
      expect(card.textContent).toContain('Too complex (1200 elements)');
      expect(card.textContent).toContain('Too many shapes.');
    });
  });

  it('steps aside while the card offers its own button, and comes back when the file is cleared', async () => {
    vi.mocked(analyzeSvg).mockReturnValue({
      status: 'needs_review',
      recommendation: 'needs_review',
      elements: [{ type: 'path' }],
      warnings: [],
    });
    renderParameterUI(designSchema(), container, vi.fn(), {});
    const door = container.querySelector('.svg-prep-door');
    const fileInput = container.querySelector('input[type="file"]');
    const file = new File(['<svg><path/></svg>'], 'test.svg', {
      type: 'image/svg+xml',
    });
    Object.defineProperty(fileInput, 'files', {
      value: [file],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change'));
    await vi.waitFor(
      () => {
        if (!container.querySelector('.svg-prep-edit-btn'))
          throw new Error('no card yet');
      },
      { timeout: 8000, interval: 20 }
    );
    await vi.waitFor(() => expect(door.hidden).toBe(true));
    container.querySelector('.file-clear-button').click();
    await vi.waitFor(() => expect(door.hidden).toBe(false));
  });

  it('the header reads the design the model shows, opens the editor on it, and takes focus back on close', async () => {
    setGalleryOptions('design_file', [
      { file: 'heart.svg', label: 'Heart', url: '/examples/heart.svg' },
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () => '<svg><path d="M0 0h1v1z"/></svg>',
      }))
    );
    vi.mocked(analyzeSvg).mockReturnValue({
      status: 'needs_review',
      recommendation: 'needs_review',
      elements: [{ type: 'path' }],
      warnings: [],
    });
    renderParameterUI(designSchema(), container, vi.fn(), {
      design_file: 'heart.svg',
    });
    const before = opensSoFar();
    headerDoor.click();
    await vi.waitFor(
      () => {
        if (opensSoFar() <= before)
          throw new Error('the editor has not opened');
      },
      { timeout: 8000, interval: 20 }
    );
    expect(globalThis.fetch).toHaveBeenCalledWith('/examples/heart.svg');
    const factory = vi.mocked(createSvgPrepWorkspace);
    const stub = factory.mock.results[factory.mock.results.length - 1].value;
    const [svg, , options] =
      stub.open.mock.calls[stub.open.mock.calls.length - 1];
    expect(svg).toContain('<path');
    // The control's own door stands aside now that the card has a button.
    expect(container.querySelector('.svg-prep-door').hidden).toBe(true);
    options.onClose();
    expect(document.activeElement).toBe(headerDoor);
  });

  describe('on a model that brings its own drawing', () => {
    const STAR = '<svg><path d="M0 0h2v2z"/></svg>';
    const lastOpened = () => {
      const { results } = vi.mocked(createSvgPrepWorkspace).mock;
      return results
        .flatMap((r) => r.value?.open?.mock.calls ?? [])
        .at(-1)?.[0];
    };
    const schema = (...files) =>
      buildParams({
        params: files.map(([name, value]) => ({
          name,
          type: 'file',
          default: value,
          uiType: 'file',
          acceptedExtensions: ['svg', 'png'],
        })),
      });

    beforeEach(() => {
      vi.mocked(analyzeSvg).mockReturnValue({
        status: 'ready',
        recommendation: 'pass_through',
        elements: [{ type: 'path' }],
        warnings: [],
      });
    });
    afterEach(() => setModelFileReader(null));

    it('opens on that drawing, and the design keeps its file', async () => {
      const read = vi.fn((path) => (path === 'art/star.svg' ? STAR : null));
      setModelFileReader(read);
      const onChange = vi.fn();
      renderParameterUI(
        schema(['design_file', 'art/star.svg']),
        container,
        onChange,
        {}
      );
      headerDoor.click();
      await vi.waitFor(() => expect(lastOpened()).toBe(STAR), {
        timeout: 8000,
      });
      expect(onChange).not.toHaveBeenCalled();
    });

    it('the header opens the control that holds a drawing, not the empty one before it', async () => {
      setModelFileReader((path) => (path === 'star.svg' ? STAR : null));
      renderParameterUI(
        schema(['picture_file', ''], ['design_file', 'star.svg']),
        container,
        vi.fn(),
        {}
      );
      headerDoor.click();
      await vi.waitFor(() => expect(lastOpened()).toBe(STAR), {
        timeout: 8000,
      });
    });
  });
});
