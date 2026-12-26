/**
 * The pins of a braille dot display drawn on the page, for someone who looks at the
 * screen. It copies what a display shows, or stands in for one.
 *
 * @license GPL-3.0-or-later
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
/** How wide a pin is drawn that is up, and one that is down. A pin's place is 1. */
const UP = 0.8;
const DOWN = 0.25;

/** What there is to draw on when no display is connected, as large as a Dot Pad. */
const FACTS = {
  cols: 60,
  rows: 40,
  lineCells: 20,
  lineInPicture: false,
  minFeelMs: 0,
};

/**
 * A copy for copyTo() in session.js.
 *
 * @param {{host: Element}} parts - Where it is drawn
 */
export function createOnScreen({ host }) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'dot-display-pins');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const [down, up] = [DOWN, UP].map((width) => {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', width);
    path.setAttribute('stroke-linecap', 'round');
    svg.append(path);
    return path;
  });
  host.append(svg);

  return {
    facts: FACTS,
    pulses: Infinity,

    /**
     * Draws a frame. `beat` is true for the half of a pulse that is not the true
     * picture. It is left out for a person who asks for less motion, so what they
     * see holds still.
     */
    draw({ pins }, { cols, rows, beat }) {
      const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (beat && lessMotion.matches) return;
      const dots = ['', ''];
      pins.forEach((pin, at) => {
        const col = at % cols;
        const row = (at - col) / cols;
        dots[pin] += `M${col + 0.5} ${row + 0.5}h0`;
      });
      svg.setAttribute('viewBox', `0 0 ${cols} ${rows}`);
      down.setAttribute('d', dots[0]);
      up.setAttribute('d', dots[1]);
    },
  };
}
