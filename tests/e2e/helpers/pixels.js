/**
 * What a part of the page looks like, read from its pixels. A computed style
 * does not know what lies over or under it: a filter, an opacity, a list the
 * browser draws itself, or the plate a contrast theme puts behind a text.
 */

/**
 * The commonest color of a part of the page (its ground), the share of it that
 * stands out from that ground enough to be read (its ink), and the strongest
 * contrast found in it.
 */
export async function readPixels(page, clip) {
  const png = await page.screenshot({ clip, animations: 'disabled' });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const key = `${data[i]},${data[i + 1]},${data[i + 2]}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const luminance = (key) => {
      const [r, g, b] = key.split(',').map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const [ground] = [...counts].sort((a, b) => b[1] - a[1])[0];
    let ink = 0;
    let strongest = 1;
    for (const [key, n] of counts) {
      const c = contrast(key, ground);
      strongest = Math.max(strongest, c);
      if (c >= 4.5) ink += n;
    }
    return { ground, ink: ink / (data.length / 4), contrast: strongest };
  }, png.toString('base64'));
}

/** The box of an element's own words, or of the element when it has none. */
export async function boxOf(locator, { words = true } = {}) {
  return locator.evaluate((el, ofWords) => {
    el.scrollIntoView({ block: 'nearest' });
    const range = document.createRange();
    range.selectNodeContents(el);
    const r =
      ofWords && el.textContent.trim()
        ? range.getBoundingClientRect()
        : el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, words);
}
