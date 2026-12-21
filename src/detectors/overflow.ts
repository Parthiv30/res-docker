import { css, finding, overflowX, round, tolerance, type Detector } from './geometry';

export const horizontalOverflow: Detector = function* ({ root, items }) {
  const scrolling = document.scrollingElement ?? root;
  const width = root.clientWidth || innerWidth;
  const excess = scrolling.scrollWidth - scrolling.clientWidth;
  const bodyStyle = document.body ? getComputedStyle(document.body) : null;
  const rootOverflow = getComputedStyle(root).overflowX;
  const overflow = rootOverflow === 'visible' ? bodyStyle?.overflowX : rootOverflow;
  if (excess <= tolerance || overflow === 'hidden' || overflow === 'clip') return;

  const edges = { left: 0, right: width };
  // The viewport is measured at the document origin before detection.
  const reported = new Set<Element>();
  for (const item of items) {
    if (item.el === document.body || item.el === root || item.carousel ||
        item.contained || item.style.position === 'fixed') continue;
    const protrusion = overflowX(item.visible, edges);
    if (protrusion <= tolerance || (item.parent && reported.has(item.parent.el) &&
        protrusion <= overflowX(item.parent.visible, edges) + tolerance)) {
      if (protrusion > tolerance) reported.add(item.el);
      continue;
    }
    reported.add(item.el);
    yield finding(item, {
      category: 'overflow', severity: protrusion >= 48 ? 'high' : 'medium', confidence: 'high',
      description: 'This element extends past the viewport while the page allows horizontal scrolling.',
      cause: 'A fixed width, minimum width, or margin can push this element beyond the available space.',
      fix: 'max-inline-size: 100%;\nmin-inline-size: 0;\nbox-sizing: border-box;',
      measurements: { 'Past viewport (px)': round(protrusion), 'Page scroll width (px)': scrolling.scrollWidth,
        'Viewport client width (px)': width },
      css: css(item, ['width', 'min-width', 'max-width', 'margin-inline-start', 'margin-inline-end']),
    });
  }

  // A line or generated box may expand scrollWidth without expanding an element's border box.
  const origin = items.find(item => item.el === document.body && item.el.clientWidth > 0);
  if (!reported.size && origin && !items.some(item => item.carousel && overflowX(item.visible, edges) > tolerance)) {
    yield finding(origin, {
      category: 'overflow', severity: excess >= 48 ? 'high' : 'medium', confidence: 'medium',
      description: 'The page can scroll horizontally beyond the viewport.',
      cause: 'Inline content, generated content, or a minimum width may extend beyond its box.',
      fix: 'min-inline-size: 0;\noverflow-wrap: anywhere;',
      measurements: { 'Horizontal scroll range (px)': excess, 'Viewport client width (px)': width },
      css: css(origin, ['width', 'min-width', 'overflow-x']),
    });
  }
};
