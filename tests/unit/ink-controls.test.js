/**
 * The ink panel's words follow the host's purpose.
 *
 * One panel is built for two hosts: a charm (relief) and the stencil tile.
 * The stencil's words on a charm's file control would describe "a plate
 * for each" color and "the surface behind the stencil" where no stencil is
 * possible. The relief host gets relief words; the stencil keeps its own.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import {
  createInkControls,
  colourSentence,
  filamentSentence,
  separatedSentence,
} from '../../src/js/ink-controls.js';

const STENCIL_WORDS = /stencil|plate|paint/i;

const colours = [
  { name: 'Navy blue', hex: '#4b2e83', share: 0.86, isBackground: true },
  { name: 'White', hex: '#fffeff', share: 0.14, isBackground: false },
];

describe('ink controls: the words follow the purpose', () => {
  it('a relief panel never says stencil, plate or paint', () => {
    const panel = createInkControls({
      idPrefix: 'relief',
      onChange: () => {},
      purpose: 'relief',
    });
    const text = panel.element.textContent;
    expect(text).not.toMatch(STENCIL_WORDS);
    expect(
      panel.element.querySelector('#relief-mode-colours-desc').textContent
    ).toMatch(/the wall, which is left out/);
    expect(panel.element.querySelector('#relief-wall-help').textContent).toMatch(
      /left out/i
    );
  });

  it('relief is the default purpose', () => {
    const panel = createInkControls({ idPrefix: 'plain', onChange: () => {} });
    expect(panel.element.textContent).not.toMatch(STENCIL_WORDS);
  });

  it('a stencil panel keeps the stencil words', () => {
    const panel = createInkControls({
      idPrefix: 'stencil',
      onChange: () => {},
      purpose: 'stencil',
    });
    const text = panel.element.textContent;
    expect(text).toMatch(/plate/);
    expect(text).toMatch(/stencil/);
  });

  it('the color sentence counts artwork colors on a charm and paint on a stencil', () => {
    expect(colourSentence(colours, {}, 'relief')).toBe(
      '1 color in the artwork, and the wall: Navy blue 86% (the wall), White 14%.'
    );
    expect(colourSentence(colours, {}, 'stencil')).toBe(
      '1 color to paint, and the wall: Navy blue 86% (the wall), White 14%.'
    );
  });

  it('the filament hint names the color for both, a plate on a stencil and the piece on a charm', () => {
    const summary = {
      rejectedColor: { r: 75, g: 46, b: 131, coherence: 0.9, share: 0.5 },
    };
    expect(filamentSentence(summary, 0.6, 0.05, 'stencil')).toMatch(
      /#4b2e83\. Printing this plate/
    );
    expect(filamentSentence(summary, 0.6, 0.05, 'relief')).toBe(
      'The color behind the lines was about #4b2e83. Printing the piece in a filament near that color keeps the symbol recognizable.'
    );
  });

  it('the Colors choice describes what a charm gets when it is announced', () => {
    const said = [];
    const panel = createInkControls({
      idPrefix: 'say',
      onChange: () => {},
      announce: (s) => said.push(s),
      purpose: 'relief',
    });
    const radio = panel.element.querySelector('#say-mode-colours');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(said.join(' ')).toMatch(/^Colors\./);
    expect(said.join(' ')).not.toMatch(STENCIL_WORDS);
  });
});

describe('ink controls: a quiet summary', () => {
  it('quiet writes the sentence and announces nothing: the refusal is the one announcement', () => {
    const said = [];
    const panel = createInkControls({
      idPrefix: 'quiet',
      onChange: () => {},
      announce: (s) => said.push(s),
      purpose: 'relief',
    });
    panel.setSummary(
      { applied: true, inkCoverage: 0.12, mode: 'lineart' },
      1270,
      { quiet: true }
    );
    expect(said).toEqual([]);
    expect(
      panel.element.querySelector('.ink-controls-summary').textContent
    ).toMatch(/^1270 shapes traced, 12% of the picture is ink\./);
  });

  it('without quiet the summary is announced, as it always was', () => {
    const said = [];
    const panel = createInkControls({
      idPrefix: 'loud',
      onChange: () => {},
      announce: (s) => said.push(s),
      purpose: 'relief',
    });
    panel.setSummary({ applied: true, inkCoverage: 0.12 }, 7);
    expect(said).toEqual(['7 shapes traced, 12% of the picture is ink.']);
  });
});

describe('ink controls: a change that waits for a press says so', () => {
  const build = (runsBySelf, startLabel) => {
    const said = [];
    const panel = createInkControls({
      idPrefix: 'wait',
      onChange: () => {},
      announce: (s) => said.push(s),
      purpose: 'relief',
      runsBySelf,
      ...(startLabel ? { startLabel } : {}),
    });
    return { panel, said };
  };

  it('a mode change ends with the waiting sentence when the run will not start itself', () => {
    const { panel, said } = build(() => false);
    const radio = panel.element.querySelector('#wait-mode-colours');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^Colors\. .* Press Convert again when you are ready\.$/);
  });

  it('before anything has run, the waiting sentence names Start conversion', () => {
    const { panel, said } = build(
      () => false,
      () => 'Start conversion'
    );
    const radio = panel.element.querySelector('#wait-mode-colours');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(said[0]).toMatch(/ Press Start conversion when you are ready\.$/);
  });

  it('a slider change ends with it too, and neither does when the run starts itself', () => {
    const { panel, said } = build(() => false);
    const range = panel.element.querySelector('#wait-colours');
    range.value = '5';
    range.dispatchEvent(new Event('change', { bubbles: true }));
    expect(said.at(-1)).toBe(
      'How many colors: 5. Press Convert again when you are ready.'
    );

    const quick = build(() => true);
    const radio = quick.panel.element.querySelector('#wait-mode-colours');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(quick.said[0]).not.toMatch(/Convert again/);
  });
});

describe("ink controls: a map's lines", () => {
  const build = (separation) => {
    const said = [];
    const changes = [];
    const panel = createInkControls({
      idPrefix: 'map',
      onChange: (settings) => changes.push(settings),
      announce: (s) => said.push(s),
      separation,
    });
    const input = panel.element.querySelector('#map-lines');
    const flip = (on) => {
      input.checked = on;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    return { panel, said, changes, input, flip };
  };

  it('only a host that asks has the switch, and only there do the settings name it', () => {
    const charm = build(false);
    expect(charm.input).toBeNull();
    expect(charm.panel.getSettings()).not.toHaveProperty('separateLines');
    charm.panel.setSettings({ separateLines: true });
    expect(charm.panel.getSettings()).not.toHaveProperty('separateLines');

    const { panel, input } = build(true);
    expect(input.checked).toBe(true);
    expect(panel.getSettings().separateLines).toBe(true);
    expect(input.labels[0].textContent).toBe('Separate the lines');
    const help = panel.element.querySelector(
      `#${input.getAttribute('aria-describedby')}`
    );
    expect(help.textContent).toMatch(/^Lines that touch come apart/);
  });

  it("on a relief its hint says each line can go on its own layer; on a map, its own class; in the image editor, kept or turned off", () => {
    const hint = (separation) => {
      const { panel, input } = build(separation)
      return panel.element.querySelector(
        `#${input.getAttribute('aria-describedby')}`
      ).textContent
    }
    expect(hint('layer')).toBe(
      'Lines that touch come apart, so each can go on its own layer, and a line that stops just short of another is joined to it. Works in Line art. Turn this off to keep the lines as they are.'
    )
    expect(hint('class')).toMatch(/so each can have its own class,/)
    expect(hint('shape')).toMatch(/so each can be kept or turned off on its own,/)
  })

  it('turned off and on it says so and hands the settings over', () => {
    const { said, changes, flip } = build(true);
    flip(false);
    expect(said.at(-1)).toMatch(/^Separate the lines: off/);
    expect(changes.at(-1).separateLines).toBe(false);
    flip(true);
    expect(said.at(-1)).toMatch(/^Separate the lines: on/);
    expect(changes.at(-1).separateLines).toBe(true);
  });

  it('is for Line art: off duty in every other mode, and keeps its answer', () => {
    const { panel, input, changes } = build(true);
    expect(input.disabled).toBe(false);
    for (const mode of ['colours', 'silhouette', 'standard', 'lineart']) {
      const radio = panel.element.querySelector(`#map-mode-${mode}`);
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      expect(input.disabled).toBe(mode !== 'lineart');
      expect(changes.at(-1).separateLines).toBe(true);
    }
  });

  it('a drawing traced with it off puts it back off', () => {
    const { panel, input, said } = build(true);
    panel.setSettings({ mode: 'lineart', separateLines: false });
    expect(input.checked).toBe(false);
    expect(panel.getSettings().separateLines).toBe(false);
    expect(said).toEqual([]);
  });

  it('says what came apart, and what was joined', () => {
    const said = (separated) => separatedSentence({ separated });
    expect(said({ lines: 17, dots: 4, solids: 2, gaps: 1 })).toBe(
      'Lines that touch were separated: 17 lines, 4 dots and 2 solid parts. 1 small gap was joined.'
    );
    expect(said({ lines: 2, dots: 0, solids: 0, gaps: 0 })).toBe(
      'Lines that touch were separated: 2 lines.'
    );
    expect(said({ lines: 1, dots: 1, solids: 0, gaps: 0 })).toBe(
      'Lines that touch were separated: 1 line and 1 dot.'
    );
    expect(said({ lines: 0, dots: 0, solids: 0, gaps: 3 })).toBe(
      '3 small gaps were joined.'
    );
    expect(said({ tooMany: true })).toBe(
      'The lines were left joined: there are too many to separate.'
    );
    expect(said({ lines: 0, dots: 0, solids: 0, gaps: 0 })).toBe('');
    expect(separatedSentence(null)).toBe('');
    expect(separatedSentence({ inkCoverage: 0.1 })).toBe('');
  });

  it('the summary carries the sentence, seen and heard', () => {
    const { panel, said } = build(true);
    panel.setSummary(
      {
        applied: true,
        inkCoverage: 0.12,
        mode: 'lineart',
        separated: { lines: 3, dots: 0, solids: 0, gaps: 0 },
      },
      5
    );
    const sentence =
      '5 shapes traced, 12% of the picture is ink. Lines that touch were separated: 3 lines.';
    expect(
      panel.element.querySelector('.ink-controls-summary').textContent
    ).toBe(sentence);
    expect(said).toEqual([sentence]);
  });
});
