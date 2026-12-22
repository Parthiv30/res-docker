import { identify } from './identity';
import { asBox, css, finding, intersect, round, selector, type Detector, type Item } from './geometry';

function contentBox(item: Item) {
  const { el } = item;
  if (item.carousel || item.contained) return false;
  return el.matches('button,a[href],input,select,textarea,img,video,[role="button"]') ||
    [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim());
}

function fragments(item: Item) {
  if (item.style.display !== 'inline' || !item.el.matches('a,span,strong,em,label')) return [item.visible];
  const range = document.createRange();
  const walker = document.createTreeWalker(item.el, NodeFilter.SHOW_TEXT);
  const boxes = [];
  for (let text = walker.nextNode(), count = 0; text && count < 40; text = walker.nextNode(), count++) {
    if (!text.nodeValue?.trim()) continue;
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) {
      const box = intersect(rect, item.visible);
      if (box.width > 1 && box.height > 1) boxes.push(box);
    }
  }
  return boxes.length ? boxes : [item.visible];
}

export const overlappingElements: Detector = function* (context) {
  const cache = new Map<Item, DOMRect[]>();
  const layers = new Map<Item, HTMLElement | undefined>();
  const transient = 'dialog,[role="dialog"],[role="tooltip"],[role="menu"],[role="listbox"],[popover],[aria-modal="true"]';
  const layer = (item: Item): HTMLElement | undefined => {
    if (layers.has(item)) return layers.get(item);
    const { el, style } = item;
    const ownLayer = el.matches(transient) || /^(fixed|sticky|absolute)$/.test(style.position) ||
      style.transform !== 'none' || style.translate !== 'none' || style.zIndex !== 'auto' ||
      /(?:scroll|view)\(/.test(style.getPropertyValue('animation-timeline'));
    const value = ownLayer ? el : item.parent && layer(item.parent);
    layers.set(item, value);
    return value;
  };
  const boxes = (item: Item) => {
    let values = cache.get(item);
    if (!values) { values = fragments(item); cache.set(item, values); }
    return values;
  };
  const candidates = context.items.filter(contentBox).sort((a, b) => a.visible.top - b.visible.top);
  let pairs = 0;
  for (let start = 0; start < candidates.length; start++) {
    const first = candidates[start];
    for (let next = start + 1; next < candidates.length; next++) {
      const second = candidates[next];
      if (second.visible.top >= first.visible.bottom - 5) break;
      if (++pairs > 65_000) {
        context.incomplete = true;
        return;
      }
      if (layer(first) !== layer(second) || first.el.contains(second.el) || second.el.contains(first.el)) continue;

      // Explicit stacking and translated overlays are handled as intentional composition.
      const unionOverlap = intersect(first.visible, second.visible);
      if (unionOverlap.width < 8 || unionOverlap.height < 6) continue;
      let pair: { a: DOMRect; b: DOMRect; area: DOMRect; fraction: number } | undefined;
      for (const a of boxes(first)) for (const b of boxes(second)) {
        const area = intersect(a, b);
        if (area.width < 8 || area.height < 6) continue;
        const fraction = area.width * area.height / Math.min(a.width * a.height, b.width * b.height);
        if (!pair || fraction > pair.fraction) pair = { a, b, area, fraction };
      }
      if (!pair || pair.fraction < .18) continue;
      const { area: overlap, fraction } = pair;
      if (first.parent !== second.parent && fraction < 0.45) continue;

      const selectorA = selector(first.el);
      const selectorB = selector(second.el);
      const [primary, relatedItem, related] = selectorA < selectorB ? [first, second, selectorB] : [second, first, selectorA];
      yield finding(primary, {
        category: 'overlap', severity: fraction >= 0.55 ? 'high' : 'medium', confidence: 'medium', related,
        relatedIdentity: identify(relatedItem.el, related),
        overlapBoxes: { primary: asBox(primary === first ? pair.a : pair.b), related: asBox(primary === first ? pair.b : pair.a) },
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
