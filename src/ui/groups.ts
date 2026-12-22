import type { Finding, Report, Severity } from '../model';

export type Occurrence = { breakpoint: number; index: number; finding: Finding };
export type Group = { key: string; severity: Severity; occurrences: Occurrence[] };
const priority: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export function groupFindings(report: Report) {
  const groups = new Map<string, Group>();
  report.results.forEach((result, breakpoint) => result.findings.forEach((finding, index) => {
    if (finding.suppressed) return;
    const key = JSON.stringify([finding.category, finding.selector, finding.related]);
    let group = groups.get(key);
    if (!group) {
      group = { key, severity: finding.severity, occurrences: [] };
      groups.set(key, group);
    }
    if (priority[finding.severity] < priority[group.severity]) group.severity = finding.severity;
    group.occurrences.push({ breakpoint, index, finding });
  }));
  return [...groups.values()].sort((a, b) => priority[a.severity] - priority[b.severity]);
}
