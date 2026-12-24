/**
 * What a design's own panel shows in its controls, as plain data: a saved
 * project and a draft keep it beside the settings, so the panel opens again
 * as it was left.
 *
 * @license GPL-3.0-or-later
 */

const isTicked = (control) =>
  control.type === 'checkbox' || control.type === 'radio';

function controlsIn(roots) {
  const wanted = 'input[id], select[id], textarea[id]';
  return roots
    .flatMap((root) => [
      ...(root.matches(wanted) ? [root] : []),
      ...root.querySelectorAll(wanted),
    ])
    .filter((control) => control.type !== 'file');
}

/**
 * @param {Element[]} roots
 * @returns {Object<string, string|boolean>} Each control's value by its id
 */
export function takeControls(roots) {
  return Object.fromEntries(
    controlsIn(roots).map((control) => [
      control.id,
      isTicked(control) ? control.checked : control.value,
    ])
  );
}

/**
 * Put kept values back, without the controls' change events. A choice this
 * version no longer offers leaves its list as it stands.
 *
 * @param {Element[]} roots
 * @param {Object<string, string|boolean>} values
 */
export function putControls(roots, values) {
  for (const control of controlsIn(roots)) {
    if (!Object.hasOwn(values, control.id)) continue;
    const value = values[control.id];
    if (isTicked(control)) {
      control.checked = value === true;
    } else if (
      control.tagName !== 'SELECT' ||
      [...control.options].some((option) => option.value === value)
    ) {
      control.value = String(value);
    }
  }
}
