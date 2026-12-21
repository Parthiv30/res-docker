import { clientBox, css, finding, overflowX, round, tolerance, type Detector } from './geometry';

export const oversizedMedia: Detector = function* ({ width, items }) {
  for (const item of items) {
    const { el, rect, parent } = item;
    if (!el.matches('img,video,canvas,iframe,object,embed') || item.contained || item.carousel ||
        item.positioned || !parent) continue;
    let container = parent;
    while (container.parent && container.el.clientWidth === 0) container = container.parent;
    const box = clientBox(container.el, container.rect);
    const excess = Math.max(rect.width - box.width, rect.width - width);
    if (box.width < tolerance || excess <= tolerance ||
        overflowX(rect, box) <= tolerance && overflowX(rect, { left: 0, right: width }) <= tolerance) continue;
    yield finding(item, {
      category: 'media', severity: excess >= 48 ? 'high' : 'medium', confidence: 'high',
      description: 'The rendered media is wider than the available layout space.',
      cause: 'Intrinsic dimensions or a fixed CSS width may be wider than the parent.',
      fix: el.matches('iframe,embed,object') ? 'inline-size: 100%;\nmax-inline-size: 100%;\naspect-ratio: 16 / 9;' :
        'max-inline-size: 100%;\nblock-size: auto;',
      measurements: { 'Rendered width (px)': round(rect.width), 'Container width (px)': round(box.width),
        'Viewport width (px)': width },
      css: css(item, ['width', 'max-width', 'height', 'object-fit']),
    });
  }
};
