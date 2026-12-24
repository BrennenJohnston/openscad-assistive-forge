/**
 * What a project's panel writes by itself stays out of the Customizer while
 * the panel is there, and comes back with it gone.
 *
 * @license GPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  renderParameterUI,
  setPanelWritten,
  updateDependentParameters,
} from '../../src/js/ui-generator.js';

const text = (name, group, extra = {}) => ({
  name,
  group,
  type: 'string',
  uiType: 'input',
  default: '',
  order: 0,
  ...extra,
});

const schema = {
  groups: [
    { id: 'Sheet', label: 'Sheet', order: 0 },
    { id: 'Marks', label: 'Marks', order: 1 },
  ],
  parameters: {
    title: text('title', 'Sheet'),
    words: text('words', 'Sheet', { order: 1 }),
    cones: text('cones', 'Marks', {
      dependency: { parameter: 'title', operator: '==', value: 'on' },
    }),
  },
};

describe('settings a panel writes', () => {
  let container;
  const control = (name) =>
    container.querySelector(`[data-param-name="${name}"].param-control`);
  const shown = (name) => control(name).getAttribute('aria-hidden') !== 'true';
  const group = (id) =>
    container.querySelector(`.param-group[data-group-id="${id}"]`);
  const render = (values) =>
    renderParameterUI(schema, container, vi.fn(), values);

  beforeEach(() => {
    document.body.innerHTML = '<div id="parametersContainer"></div>';
    container = document.getElementById('parametersContainer');
  });

  afterEach(() => {
    setPanelWritten([]);
    document.body.innerHTML = '';
  });

  it('hides them, also after the Customizer is built again, and their group with them', () => {
    render({ title: 'on' });
    setPanelWritten(['words', 'cones']);
    for (const again of [false, true]) {
      if (again) render({ title: 'on' });
      expect(shown('title')).toBe(true);
      expect(shown('words')).toBe(false);
      expect(
        control('words').querySelector('input').getAttribute('tabindex')
      ).toBe('-1');
      expect(shown('cones')).toBe(false);
      expect(group('Marks').classList.contains('search-empty')).toBe(true);
      expect(group('Sheet').classList.contains('search-empty')).toBe(false);
    }
  });

  it('does not let another setting bring them back', () => {
    render({ title: 'off' });
    setPanelWritten(['cones']);
    updateDependentParameters('title', 'on');
    expect(shown('cones')).toBe(false);
    setPanelWritten([]);
    expect(shown('cones')).toBe(true);
  });

  it('shows them again when the panel goes, but not one that waits for another setting', () => {
    render({ title: 'off' });
    setPanelWritten(['words', 'cones']);
    setPanelWritten([]);
    expect(shown('words')).toBe(true);
    expect(
      control('words').querySelector('input').hasAttribute('tabindex')
    ).toBe(false);
    expect(shown('cones')).toBe(false);
  });
});
