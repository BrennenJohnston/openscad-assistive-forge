/**
 * How a picture in the drawing editor moves, one rule for every purpose.
 *
 * The charm's relief picture, the stencil's regions and the map's shapes are
 * drawn three ways, but a person moves all of them the same way: a drag on
 * empty ground pans (the Hand tool pans from anywhere), Shift with an arrow key
 * moves a tenth of the view, the bare arrows do so in the Hand tool and walk
 * the shapes otherwise, the wheel and two fingers zoom, and four pan buttons
 * stand beside Fit, + and -. docs/specs/UI_STANDARDS.md (S9) carries the rule.
 *
 * Everything here is arithmetic on a view box, so it can be tested without a
 * layout engine. A view is {x, y, w, h} in the drawing's units.
 *
 * @license GPL-3.0-or-later
 */

export const ZOOM_STEP = 1.5;
/** What an arrow key or a pan button moves the view by: a tenth of it. */
export const PAN_FRACTION = 0.1;
/** A press on empty ground that travels less than this is a click, not a pan. */
export const PAN_MIN_PX = 3;
/** How far two fingers may take the zoom, as shares of the whole drawing. */
export const PINCH_MIN_SHARE = 1 / 64;
const PINCH_MAX_SHARE = 8;
/** A share of a step that is rounding and no distance. */
const HAIR = 1e-6;

/** Each arrow key as the share of the view it pans, across and down. */
export const ARROW_PANS = Object.freeze({
  ArrowLeft: [-PAN_FRACTION, 0],
  ArrowRight: [PAN_FRACTION, 0],
  ArrowUp: [0, -PAN_FRACTION],
  ArrowDown: [0, PAN_FRACTION],
});

/** Each arrow key as a direction a walk over the shapes can take. */
export const ARROW_WALKS = Object.freeze({
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
});

/** The tools every purpose has, which move the picture or point at a shape. */
export const NAVIGATION_TOOLS = Object.freeze(['select', 'hand']);

/**
 * Map a pointer position into viewBox units.
 *
 * @param {{left: number, top: number, width: number, height: number}} box -
 *   The svg element's box on screen
 * @param {{x: number, y: number, w: number, h: number}} vb
 * @param {number} clientX
 * @param {number} clientY
 * @returns {{x: number, y: number}}
 */
export function clientToViewBox(box, vb, clientX, clientY) {
  if (!(box.width > 0) || !(box.height > 0) || !(vb.w > 0) || !(vb.h > 0)) {
    return { x: vb.x, y: vb.y };
  }
  const scale = Math.min(box.width / vb.w, box.height / vb.h);
  const drawnW = vb.w * scale;
  const drawnH = vb.h * scale;
  const offsetX = (box.width - drawnW) / 2;
  const offsetY = (box.height - drawnH) / 2;
  return {
    x: vb.x + (clientX - box.left - offsetX) / scale,
    y: vb.y + (clientY - box.top - offsetY) / scale,
  };
}

/**
 * A view kept on the drawing: its middle never leaves the drawing's box, so
 * the picture cannot be steered out of sight; Fit brings the whole of it back.
 *
 * @param {{x: number, y: number, w: number, h: number}} view
 * @param {{x: number, y: number, w: number, h: number}|null} natural
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function keptOnDrawing(view, natural) {
  if (!natural) return view;
  return {
    ...view,
    x: Math.min(
      Math.max(view.x, natural.x - view.w / 2),
      natural.x + natural.w - view.w / 2
    ),
    y: Math.min(
      Math.max(view.y, natural.y - view.h / 2),
      natural.y + natural.h - view.h / 2
    ),
  };
}

/**
 * A view moved by an amount in the drawing's units: a positive x looks further
 * right, a positive y further down.
 */
export function movedBy(view, dx, dy, natural = null) {
  return keptOnDrawing({ ...view, x: view.x + dx, y: view.y + dy }, natural);
}

/** A view moved by shares of its own size. */
export function pannedView(view, fx, fy, natural = null) {
  return movedBy(view, fx * view.w, fy * view.h, natural);
}

/** A view of the same size with a point in its middle. */
export function centeredOn(view, { x, y }, natural = null) {
  return keptOnDrawing(
    { ...view, x: x - view.w / 2, y: y - view.h / 2 },
    natural
  );
}

/** How far one side of a view has to move to hold one side of a box. */
function moveToHold(from, size, start, length, step) {
  const before = (start - from) / step;
  const after = (from + size - start - length) / step;
  if (before >= -HAIR && after >= -HAIR) return 0;
  if (length + 2 * step > size) return start + length / 2 - from - size / 2;
  return before < after
    ? -Math.ceil(1 - before - HAIR) * step
    : Math.ceil(1 - after - HAIR) * step;
}

/**
 * A view moved as little as it can be to hold a box: by whole steps, across and
 * down, with a step to spare at the edge the box comes in by. A side of the box
 * that has no room for that comes to the middle.
 *
 * @param {{x: number, y: number, w: number, h: number}} view
 * @param {{x: number, y: number, w: number, h: number}} box
 * @param {number} step - In the drawing's units
 * @returns {{x: number, y: number, w: number, h: number}} The same view, if it
 *   holds the box already
 */
export function movedToShow(view, box, step) {
  const dx = moveToHold(view.x, view.w, box.x, box.w, step);
  const dy = moveToHold(view.y, view.h, box.y, box.h, step);
  return dx || dy ? movedBy(view, dx, dy) : view;
}

/** A view made larger to hold a box as well: the same view, if it holds it. */
export function grownToHold(view, box) {
  const x = Math.min(view.x, box.x);
  const y = Math.min(view.y, box.y);
  const right = Math.max(view.x + view.w, box.x + box.w);
  const bottom = Math.max(view.y + view.h, box.y + box.h);
  const isHeld =
    x === view.x &&
    y === view.y &&
    right === view.x + view.w &&
    bottom === view.y + view.h;
  return isHeld ? view : { x, y, w: right - x, h: bottom - y };
}

/**
 * A view zoomed about a point (the middle of the view if none is given); a
 * factor over 1 looks closer.
 */
export function zoomedView(view, factor, about = null) {
  const cx = about ? about.x : view.x + view.w / 2;
  const cy = about ? about.y : view.y + view.h / 2;
  return {
    x: cx - (cx - view.x) / factor,
    y: cy - (cy - view.y) / factor,
    w: view.w / factor,
    h: view.h / factor,
  };
}

/**
 * The view that draws every point where it stood before the picture's box
 * changed: the same zoom and the same top left corner, so nothing on the
 * picture moves and the box's new edge shows more or less of the drawing.
 * Under `xMidYMid meet` a view is drawn in the middle of its box; this one is
 * shaped like the new box, so it fills the box and is drawn from its corner.
 *
 * @param {{x: number, y: number, w: number, h: number}} view
 * @param {{width: number, height: number}} before - The svg element's box until now
 * @param {{width: number, height: number}} after - Its box now
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function viewKeptAtTop(view, before, after) {
  if (
    !(before.width > 0) ||
    !(before.height > 0) ||
    !(after.width > 0) ||
    !(after.height > 0) ||
    !(view.w > 0) ||
    !(view.h > 0)
  ) {
    return { ...view };
  }
  const scale = Math.min(before.width / view.w, before.height / view.h);
  const offsetX = (before.width - view.w * scale) / 2;
  const offsetY = (before.height - view.h * scale) / 2;
  return {
    x: view.x - offsetX / scale,
    y: view.y - offsetY / scale,
    w: after.width / scale,
    h: after.height / scale,
  };
}

/**
 * The view a drag has moved to: the view at the press, less the pixels the
 * pointer has traveled since.
 *
 * Always from the press, never from where the pointer reads in the view as
 * it is now. The drag is moving that view, so reading through it feeds each
 * step back into the next and the picture jumps between frames.
 *
 * @param {{x: number, y: number, w: number, h: number}} start - The view at the press
 * @param {{width: number, height: number}} box - The svg element's box on screen
 * @param {number} dx - Pixels traveled across
 * @param {number} dy - Pixels traveled down
 * @param {{x: number, y: number, w: number, h: number}|null} [natural]
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function viewAfterDrag(start, box, dx, dy, natural = null) {
  if (!(box.width > 0) || !(box.height > 0)) return { ...start };
  const scale = Math.min(box.width / start.w, box.height / start.h);
  return keptOnDrawing(
    { ...start, x: start.x - dx / scale, y: start.y - dy / scale },
    natural
  );
}

/**
 * Two fingers on a picture: they pinch and carry it. A touch is not a mouse
 * with one position, it is pointers that arrive and leave one by one, so this
 * keeps them by id.
 *
 * @param {object} args
 * @param {() => object|null} args.getView
 * @param {(view: object) => void} args.setView
 * @param {() => {width: number, height: number}} args.getBox
 * @param {() => object|null} args.getNatural
 * @returns {{down: Function, move: Function, up: Function, active: Function}}
 */
export function createPinch({ getView, setView, getBox, getNatural }) {
  const pointers = new Map();
  let pinch = null;
  const spanOf = (a, b) =>
    Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const midOf = (a, b) => ({
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  });
  return {
    /** @returns {boolean} whether two fingers are down now */
    down(event) {
      if (event.pointerType === 'mouse') return false;
      pointers.set(event.pointerId, event);
      if (pointers.size !== 2) return false;
      const [a, b] = [...pointers.values()];
      const view = getView();
      if (!view) return false;
      pinch = {
        span: spanOf(a, b),
        mid: midOf(a, b),
        view,
        box: getBox(),
      };
      return true;
    },
    /** @returns {boolean} whether this move was the pinch's */
    move(event) {
      if (!pointers.has(event.pointerId)) return false;
      pointers.set(event.pointerId, event);
      if (pointers.size !== 2 || !pinch) return false;
      const [a, b] = [...pointers.values()];
      const span = spanOf(a, b);
      if (span <= 0 || pinch.span <= 0) return true;
      event.preventDefault();
      // Fingers apart, a smaller view: a view IS the window onto the drawing,
      // so looking closer means asking for less of it.
      const natural = getNatural() || pinch.view;
      const w = Math.max(
        natural.w * PINCH_MIN_SHARE,
        Math.min(
          natural.w * PINCH_MAX_SHARE,
          (pinch.view.w * pinch.span) / span
        )
      );
      const h = pinch.view.h * (w / pinch.view.w);
      const mid = midOf(a, b);
      const dx =
        (mid.x - pinch.mid.x) * (pinch.view.w / Math.max(1, pinch.box.width));
      const dy =
        (mid.y - pinch.mid.y) * (pinch.view.h / Math.max(1, pinch.box.height));
      setView({
        x: pinch.view.x + (pinch.view.w - w) / 2 - dx,
        y: pinch.view.y + (pinch.view.h - h) / 2 - dy,
        w,
        h,
      });
      return true;
    },
    up(event) {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinch = null;
    },
    active: () => pinch !== null,
    clear() {
      pointers.clear();
      pinch = null;
    },
  };
}

/**
 * The nearest region in a direction, by interior point.
 *
 * "In a direction" means the other region's center lies inside a 90-degree
 * cone opening that way, so pressing Right never lands on something that is
 * mostly above; among those, the closest wins.
 *
 * @param {Array<{key: string, interior: {x: number, y: number}}>} regions
 * @param {string|null} fromKey
 * @param {'left'|'right'|'up'|'down'} direction
 * @returns {string|null}
 */
export function nearestInDirection(regions, fromKey, direction) {
  const from = regions.find((r) => r.key === fromKey);
  if (!from) return regions[0]?.key ?? null;
  const dirs = {
    left: [-1, 0],
    right: [1, 0],
    up: [0, -1],
    down: [0, 1],
  };
  const [dx, dy] = dirs[direction] || [0, 0];
  let best = null;
  let bestDist = Infinity;
  for (const r of regions) {
    if (r.key === fromKey || !r.interior) continue;
    const vx = r.interior.x - from.interior.x;
    const vy = r.interior.y - from.interior.y;
    const along = vx * dx + vy * dy;
    const across = Math.abs(vx * dy) + Math.abs(vy * dx);
    if (along <= 0 || across > along) continue;
    const dist = vx * vx + vy * vy;
    if (dist < bestDist) {
      bestDist = dist;
      best = r.key;
    }
  }
  return best;
}

/**
 * Bring a row to the middle of the list that scrolls it, moving nothing else
 * on the page (`scrollIntoView` would move every scroller around it). The
 * scroll is immediate, so a request for less motion has nothing to ask for.
 *
 * @param {HTMLElement} row
 * @param {HTMLElement} scroller
 */
export function centerInScroller(row, scroller) {
  if (!row || !scroller) return;
  const a = row.getBoundingClientRect();
  const b = scroller.getBoundingClientRect();
  scroller.scrollTop += a.top + a.height / 2 - (b.top + b.height / 2);
}

/**
 * Whether a box shows the whole drawing under this view.
 *
 * @param {{x: number, y: number, w: number, h: number}} view
 * @param {{width: number, height: number}} box - The svg element's box
 * @param {{x: number, y: number, w: number, h: number}} natural - The drawing
 * @returns {boolean}
 */
export function showsWhole(view, box, natural) {
  const seen = viewKeptAtTop(view, box, box);
  const near = Math.max(natural.w, natural.h) * 1e-3;
  return (
    seen.x <= natural.x + near &&
    seen.y <= natural.y + near &&
    seen.x + seen.w >= natural.x + natural.w - near &&
    seen.y + seen.h >= natural.y + natural.h - near
  );
}

/**
 * Remembers, while the editor lays itself out anew (its list opened or
 * closed), that the whole drawing was in view.
 *
 * @returns {{ hold: (whole: boolean) => void, on: () => boolean }}
 */
export function createWholeHold() {
  let held = 0;
  return {
    hold(whole) {
      held += 1;
      const mine = held;
      if (!whole) {
        held = 0;
        return;
      }
      // The new layout and its resize notices are over by the second frame.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (held === mine) held = 0;
        })
      );
    },
    on: () => held > 0,
  };
}
