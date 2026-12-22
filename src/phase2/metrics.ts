import type { Breakpoint, Finding, Report, Severity } from '../model';

export const severityCost: Record<Severity, number> = { high: 12, medium: 6, low: 2 };
export const visibleFindings = (findings: Finding[]) => findings.filter(item => !item.suppressed);
export function counts(findings: Finding[]) {
  const values = { high: 0, medium: 0, low: 0 };
  for (const item of visibleFindings(findings)) values[item.severity]++;
  return values;
}

export function viewportScore(findings: Finding[]) {
  const penalty = visibleFindings(findings).reduce((total, issue) =>
    total + severityCost[issue.severity] * (issue.confidence === 'high' ? 1 : .75), 0);
  return Math.max(0, Math.round(100 - penalty));
}

export function score(results: Pick<Breakpoint, 'findings'>[]) {
  if (!results.length) return undefined;
  return Math.round(results.reduce((total, viewport) => total + viewportScore(viewport.findings), 0) / results.length);
}

export function reportMetrics(report: Report) {
  const findings = new Map<string, Finding>();
  for (const viewport of report.results) {
    for (const item of visibleFindings(viewport.findings)) {
      const key = JSON.stringify([item.rule ?? item.category, item.selector, item.related]);
      const previous = findings.get(key);
      if (!previous || severityCost[item.severity] > severityCost[previous.severity]) findings.set(key, item);
    }
  }
  return { score: score(report.results), issues: findings.size, severity: counts([...findings.values()]) };
}
