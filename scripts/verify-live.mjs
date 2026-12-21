// Evaluated in a fresh browser after reading the extension's actual report.
// Return geometry only. This does not collect page text or form values.
export async function measureOverlaps(findings) {
  await document.fonts.ready;
  scrollTo({ left: 0, top: 0, behavior: 'instant' });
  await new Promise(resolve => setTimeout(resolve, 200));

  function intersection(first, second) {
    const width = Math.min(first.right, second.right) - Math.max(first.left, second.left);
    const height = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
    if (width > 0 && height > 0) return { width, height };
  }

  function fragments(element) {
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const boxes = [];
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.nodeValue.trim() || !text.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      range.selectNodeContents(text);
      boxes.push(...Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0));
    }
    return boxes;
  }

  return {
    viewport: { width: innerWidth, height: innerHeight },
    overlaps: findings.map(({ selector, related, measurements, box }) => {
      const first = document.querySelector(selector);
      const second = related && document.querySelector(related);
      const recordedIntersection = { width: box.width, height: box.height };
      if (!first || !second) return { selector, related, recordedIntersection, reason: 'An element selector no longer resolves.' };
      const primary = fragments(first);
      const secondary = fragments(second);
      return {
        selector, related, recordedIntersection, measurements,
        remeasuredBoundingBoxIntersection: intersection(first.getBoundingClientRect(), second.getBoundingClientRect()) ?? null,
        textFragments: { primary: primary.length, secondary: secondary.length },
        textFragmentIntersections: primary.flatMap(a => secondary.map(b => intersection(a, b)).filter(Boolean)),
      };
    }),
  };
}
