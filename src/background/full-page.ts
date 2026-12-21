// This settles a bounded pass over the loaded page, including lazy sections, at
// the breakpoint's original viewport size.
export const warmPage = `(async () => {
  const scrolling = document.scrollingElement;
  if (!scrolling) return;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const step = Math.max(1, Math.floor(innerHeight * .8));
  let top = 0;
  try {
    for (let left = 16; left > 0; left--) {
      const bottom = Math.max(0, scrolling.scrollHeight - scrolling.clientHeight);
      if (top >= bottom) break;
      top = Math.min(bottom, top + Math.max(step, Math.ceil((bottom - top) / left)));
      scrollTo({ top, left: 0, behavior: 'instant' });
      await pause(75);
    }
  } finally {
    if (top > 0) {
      scrollTo({ top: 0, left: 0, behavior: 'instant' });
      await pause(100);
    }
  }
})()`;

export const expandDeferredLayout = `(() => {
  globalThis.responsiveDoctorRestoreLayout?.();
  const changed = [];
  const nodes = document.querySelectorAll('*');
  const timer = setTimeout(restore, 45_000);
  function restore() {
    clearTimeout(timer);
    for (const { style, value, priority } of changed) {
      if (style.getPropertyValue('content-visibility') !== 'visible' ||
          style.getPropertyPriority('content-visibility') !== 'important') continue;
      if (value) style.setProperty('content-visibility', value, priority);
      else style.removeProperty('content-visibility');
    }
    delete globalThis.responsiveDoctorRestoreLayout;
  }
  globalThis.responsiveDoctorRestoreLayout = restore;
  for (let index = 0; index < Math.min(nodes.length, 20_000); index++) {
    const node = nodes[index];
    if (!(node instanceof HTMLElement) || getComputedStyle(node).contentVisibility !== 'auto') continue;
    const { style } = node;
    changed.push({ style, value: style.getPropertyValue('content-visibility'),
      priority: style.getPropertyPriority('content-visibility') });
    style.setProperty('content-visibility', 'visible', 'important');
  }
})()`;
export const restoreDeferredLayout = 'globalThis.responsiveDoctorRestoreLayout?.()';
