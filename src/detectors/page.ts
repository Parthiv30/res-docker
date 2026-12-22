import type { SiteSettings } from '../model';
import { applySiteSettings, defaultSiteSettings } from '../phase2/settings';
import { pageSections } from './sections';
import { snapshot } from './geometry';
import { horizontalOverflow } from './overflow';
import { clippedText } from './text';
import { layoutOverflow } from './layout';
import { oversizedMedia } from './media';
import { smallTouchTargets } from './touch';
import { overlappingElements } from './overlap';

export function measure(settings: SiteSettings = defaultSiteSettings, scope?: HTMLElement) {
  const { context, truncated } = snapshot(scope);
  const findings = [];
  let limited = truncated;
  for (const detect of [horizontalOverflow, clippedText, layoutOverflow, oversizedMedia, smallTouchTargets, overlappingElements]) {
    if (scope && (detect === horizontalOverflow || detect === overlappingElements)) continue;
    let count = 0;
    for (const finding of detect(context)) {
      if (++count > 12) {
        limited = true;
        break;
      }
      findings.push(finding);
    }
  }

  const nodes = new Map<string, Element | null>();
  const node = (path: string) => {
    if (!nodes.has(path)) nodes.set(path, document.querySelector(path));
    return nodes.get(path);
  };
  applySiteSettings(findings, settings, (issue, target) => {
    try { return Boolean(node(issue.selector)?.closest(target) || (issue.related && node(issue.related)?.closest(target))); }
    catch { return false; }
  });
  return {
    findings, sections: scope ? undefined : pageSections(context, findings), truncated: limited || context.incomplete === true,
    actual: { width: context.width, height: context.height },
    scrollOffset: { x: scrollX, y: scrollY },
  };
}
