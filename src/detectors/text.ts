import { clips, clientBox, clipAxes, css, finding, round, scrolls, tolerance, type Detector } from './geometry';

export const clippedText: Detector = function* ({ items }) {
  const range = document.createRange();
  for (const item of items) {
    const { el, style, rect } = item;
    if (item.truncates || item.carousel || item.contained || el.matches('html,body,input,textarea,select,option') ||
        scrolls(style.overflowX) || scrolls(style.overflowY) || el.isContentEditable) continue;

    const ownBox = clientBox(el, rect);
    const clippingBox = clipAxes(item.clip, ownBox, clips(style.overflowX), clips(style.overflowY));
    const blockBox = !style.display.startsWith('inline') && ownBox.width > 0;
    let x = 0;
    let y = 0;
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        if (line.width < 1) continue;
        const clipped = Math.max(clippingBox.left - line.left, line.right - clippingBox.right);
        const spill = blockBox ? Math.max(ownBox.left - line.left, line.right - ownBox.right) : 0;
        x = Math.max(x, clipped, spill);
        if (!item.verticalScroll) y = Math.max(y, clippingBox.top - line.top, line.bottom - clippingBox.bottom);
      }
    }
    if (x <= tolerance && y <= tolerance) continue;
    yield finding(item, {
      category: 'text', severity: 'medium', confidence: y > tolerance || clips(style.overflowX) ? 'high' : 'medium',
      description: y > tolerance ? 'Measured text extends outside a vertical clipping boundary.' :
        'Measured text crosses its horizontal container boundary.',
      cause: y > tolerance ? 'A constrained height and overflow clipping can hide wrapped lines.' :
        'A long string or a no-wrap rule can exceed the available inline width.',
      fix: y > tolerance ? 'block-size: auto;\nmax-block-size: none;' :
        'white-space: normal;\noverflow-wrap: anywhere;\nmin-inline-size: 0;',
      measurements: { 'Horizontal excess (px)': round(x), 'Vertical clipping (px)': round(y),
        'Element client width (px)': el.clientWidth },
      css: css(item, ['overflow-x', 'overflow-y', 'white-space', 'text-overflow', 'line-height', 'max-height']),
    });
  }
};
