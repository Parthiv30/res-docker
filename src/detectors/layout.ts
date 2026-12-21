import { clientBox, css, finding, overflowX, round, tolerance, type Detector } from './geometry';

export const layoutOverflow: Detector = function* ({ items, index }) {
  for (const item of items) {
    const { el, style, rect } = item;
    const isGrid = style.display.includes('grid');
    if ((!isGrid && !style.display.includes('flex')) || item.carousel || item.contained ||
        el.clientWidth < 1 || el.scrollWidth - el.clientWidth <= tolerance) continue;

    const bounds = clientBox(el, rect);
    let protrusion = 0;
    for (const elChild of el.children) {
      const child = index.get(elChild);
      if (!child || child.decorative || child.style.visibility !== 'visible' ||
          /^(absolute|fixed)$/.test(child.style.position) || child.style.transform !== 'none') continue;
      protrusion = Math.max(protrusion, overflowX(child.rect, bounds));
    }
    if (protrusion <= tolerance) continue;
    yield finding(item, {
      category: 'layout', severity: protrusion >= 48 ? 'high' : 'medium', confidence: 'high',
      description: (isGrid ? 'Grid tracks' : 'Flex items') + ' extend beyond the container’s inline space.',
      cause: isGrid ? 'Fixed tracks or intrinsic minimum sizes can keep columns from shrinking.' :
        'Non-wrapping items or their automatic minimum sizes can exceed the available width.',
      fix: isGrid ? 'grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));\n/* On grid items */ min-inline-size: 0;' :
        'flex-wrap: wrap;\n/* On flex items */ min-inline-size: 0;',
      measurements: { 'Child protrusion (px)': round(protrusion), 'Available width (px)': el.clientWidth,
        'Scrollable width (px)': el.scrollWidth },
      css: css(item, isGrid ? ['display', 'column-gap', 'grid-auto-flow', 'overflow-x'] :
        ['display', 'flex-direction', 'flex-wrap', 'column-gap', 'overflow-x']),
    });
  }
};
