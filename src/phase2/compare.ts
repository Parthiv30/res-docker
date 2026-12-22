import { dimensionsKey, rules, type Breakpoint, type Finding, type Report } from '../model';
import { reportMetrics, score, severityCost, visibleFindings, viewportScore } from './metrics';

export type Change = 'new' | 'resolved' | 'persistent' | 'improved' | 'worsened' | 'unmatched';
export type FindingChange = { state: Change; before?: Finding; after?: Finding; reason?: string };
export type ViewportComparison = { key: string; before: Breakpoint; after: Breakpoint; changes: FindingChange[];
  beforeScore: number; afterScore: number };
export type Comparison = { viewports: ViewportComparison[]; onlyBefore: string[]; onlyAfter: string[];
  beforeScore?: number; afterScore?: number; totals: Record<Change, number>;
  beforeOverall: ReturnType<typeof reportMetrics>; afterOverall: ReturnType<typeof reportMetrics> };

function identity(finding: Finding) {
  if (!finding.identity?.reliable || (finding.related && !finding.relatedIdentity?.reliable)) return;
  const keys = [finding.identity.key];
  if (finding.relatedIdentity) keys.push(finding.relatedIdentity.key);
  return JSON.stringify([finding.rule ?? rules[finding.category], ...keys.sort()]);
}

function evidence(finding: Finding): number | undefined {
  const values = finding.measurements;
  function number(key: string) {
    const value = values[key];
    return typeof value === 'number' ? value : 0;
  }
  switch (finding.category) {
    case 'overflow': return number('Past viewport (px)') || number('Horizontal scroll range (px)');
    case 'overlap': return number('Smaller box covered (%)');
    case 'text': return Math.max(number('Horizontal excess (px)'), number('Vertical clipping (px)'));
    case 'layout': return number('Child protrusion (px)');
    case 'media': return Math.max(0, number('Rendered width (px)') - number('Container width (px)'));
    case 'touch': return Math.max(0, 24 - Math.min(number('Visible width (px)'), number('Visible height (px)')));
  }
}

function trend(before: Finding, after: Finding): Change {
  const severity = severityCost[after.severity] - severityCost[before.severity];
  if (severity) return severity > 0 ? 'worsened' : 'improved';
  const left = evidence(before);
  const right = evidence(after);
  if (left === undefined || right === undefined || Math.abs(left - right) < 3) return 'persistent';
  return right > left ? 'worsened' : 'improved';
}

function atViewport(before: Breakpoint, after: Breakpoint, beforeComplete: boolean, afterComplete: boolean): FindingChange[] {
  const left = visibleFindings(before.findings);
  const right = visibleFindings(after.findings);
  const seen = new Set<Finding>();
  const changes: FindingChange[] = [];
  const counts = (items: Finding[]) => {
    const index = new Map<string, Finding[]>();
    for (const item of items) {
      const key = identity(item);
      if (!key) continue;
      const list = index.get(key) ?? [];
      list.push(item);
      index.set(key, list);
    }
    return index;
  };
  const leftIndex = counts(before.findings);
  const rightIndex = counts(after.findings);
  for (const item of left) {
    const key = identity(item);
    const matches = key && rightIndex.get(key);
    if (!key || leftIndex.get(key)?.length !== 1 || (matches && matches.length !== 1)) {
      changes.push({ state: 'unmatched', before: item, reason: 'Element identity is positional or ambiguous.' });
    } else if (matches && matches[0]) {
      seen.add(matches[0]);
      const next = matches[0];
      changes.push(next.suppressed ? { state: 'unmatched', before: item, after: next, reason: 'The after scan excluded this finding.' } :
        { state: trend(item, next), before: item, after: next });
    } else {
      const comparable = afterComplete && !after.truncated;
      changes.push({ state: comparable ? 'resolved' : 'unmatched', before: item,
        reason: comparable ? undefined : 'The after scan did not finish or reached a detection limit.' });
    }
  }
  for (const item of right) {
    if (seen.has(item)) continue;
    const key = identity(item);
    const previous = key && leftIndex.get(key);
    if (previous && previous.length === 1 && previous[0].suppressed && rightIndex.get(key)?.length === 1) {
      changes.push({ state: 'unmatched', before: previous[0], after: item, reason: 'The before scan excluded this finding.' });
      continue;
    }
    const comparable = !!key && rightIndex.get(key)?.length === 1 && !leftIndex.has(key) && beforeComplete && !before.truncated;
    changes.push({ state: comparable ? 'new' : 'unmatched', after: item,
      reason: comparable ? undefined : 'Element identity or scan coverage could not establish a match.' });
  }
  return changes;
}

export function compareScans(before: Report, after: Report): Comparison {
  if (before.id === after.id || !before.pageUrl || before.pageUrl !== after.pageUrl) {
    throw new Error('Choose two different scans of the same saved page.');
  }
  const left = new Map(before.results.map(entry => [dimensionsKey(entry.actual), entry]));
  const right = new Map(after.results.map(entry => [dimensionsKey(entry.actual), entry]));
  const viewports: ViewportComparison[] = [];
  const totals: Comparison['totals'] = { new: 0, resolved: 0, persistent: 0, improved: 0, worsened: 0, unmatched: 0 };
  for (const [key, previous] of left) {
    const current = right.get(key);
    if (!current) continue;
    const changes = atViewport(previous, current, before.status === 'complete', after.status === 'complete');
    for (const change of changes) totals[change.state]++;
    viewports.push({ key, before: previous, after: current, changes,
      beforeScore: viewportScore(previous.findings), afterScore: viewportScore(current.findings) });
  }
  return {
    viewports, totals, onlyBefore: [...left.keys()].filter(key => !right.has(key)),
    onlyAfter: [...right.keys()].filter(key => !left.has(key)),
    beforeOverall: reportMetrics(before), afterOverall: reportMetrics(after),
    beforeScore: score(viewports.map(entry => entry.before)), afterScore: score(viewports.map(entry => entry.after)),
  };
}
