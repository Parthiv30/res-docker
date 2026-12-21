import { asBox, css, finding, intersect, round, selector, type Detector, type Item } from './geometry';

function contentBox(item: Item) {
  const { el, style } = item;
  if (item.carousel || item.positioned || style.zIndex !== 'auto' ||
      el.closest('dialog,[role="dialog"],[role="tooltip"],[popover],[aria-modal="true"]')) return false;
  return el.matches('button,a[href],input,select,textarea,img,video,[role="button"]') ||
    [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim());
}

export const overlappingElements: Detector = function* ({ items }) {
  const candidates = items.filter(contentBox).sort((a, b) => a.visible.top - b.visible.top);
  for (let start = 0; start < candidates.length; start++) {
    const first = candidates[start];
    for (let next = start + 1; next < candidates.length; next++) {
      const second = candidates[next];
      if (second.visible.top >= first.visible.bottom - 5) break;
      if (first.el.contains(second.el) || second.el.contains(first.el)) continue;

      // Explicit stacking and translated overlays are handled as intentional composition.
      const overlap = intersect(first.visible, second.visible);
      const smallerArea = Math.min(first.visible.width * first.visible.height, second.visible.width * second.visible.height);
      const fraction = overlap.width * overlap.height / smallerArea;
      if (overlap.width < 8 || overlap.height < 6 || fraction < 0.18) continue;
      if (first.parent !== second.parent && fraction < 0.45) continue;

      const selectorA = selector(first.el);
      const selectorB = selector(second.el);
      const [primary, relatedItem, related] = selectorA < selectorB ? [first, second, selectorB] : [second, first, selectorA];
      yield finding(primary, {
        category: 'overlap', severity: fraction >= 0.55 ? 'high' : 'medium', confidence: 'medium', related,
        overlapBoxes: { primary: asBox(primary.visible), related: asBox(relatedItem.visible) },
        description: 'Visible content boxes intersect and may obscure each other.',
        cause: 'Negative margins or insufficient spacing between responsive items can cause a collision.',
        fix: 'margin-inline: 0;\nmargin-block: 0;\n/* On the parent */ gap: 1rem;',
        measurements: { 'Intersection width (px)': round(overlap.width), 'Intersection height (px)': round(overlap.height),
          'Smaller box covered (%)': Math.round(fraction * 100) },
        css: css(primary, ['display', 'position', 'margin-inline-start', 'margin-block-start', 'z-index']),
      }, overlap);
    }
  }
};
