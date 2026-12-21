import { css, finding, round, type Detector } from './geometry';

const interactive = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"]';

export const smallTouchTargets: Detector = function* ({ width, items }) {
  if (width > 768) return;
  for (const item of items) {
    const { el, rect, style, visible } = item;
    if (!el.matches(interactive) || el.matches(':disabled,[aria-disabled="true"]') ||
        style.pointerEvents === 'none' || item.carousel ||
        (el.matches('a[href]') && style.display === 'inline' && el.closest('p,li,dd,blockquote'))) continue;
    const label = el instanceof HTMLInputElement && el.matches('[type="checkbox"],[type="radio"]') ?
      [...(el.labels ?? [])].find(label => {
        const bounds = label.getBoundingClientRect();
        return label.checkVisibility() && bounds.width >= 24 && bounds.height >= 24;
      }) : undefined;
    if (label || (visible.width >= 23.5 && visible.height >= 23.5)) continue;
    yield finding(item, {
      category: 'touch', severity: Math.min(visible.width, visible.height) < 16 ? 'medium' : 'low',
      confidence: 'medium',
      description: 'This mobile control has a visible box smaller than 24 × 24 CSS pixels.',
      cause: 'An icon or compact control may have too little clickable space. Check spacing and any expanded hit area.',
      fix: 'display: inline-flex;\nmin-inline-size: 24px;\nmin-block-size: 24px;\nalign-items: center;',
      measurements: { 'Box width (px)': round(rect.width), 'Box height (px)': round(rect.height),
        'Visible width (px)': round(visible.width), 'Visible height (px)': round(visible.height) },
      css: css(item, ['display', 'padding-inline-start', 'padding-block-start', 'min-height']),
    });
  }
};
