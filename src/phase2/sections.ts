import { dimensionsKey, type Finding, type PageSection, type Report } from '../model';
import { counts, score, visibleFindings } from './metrics';

export type SectionSummary = {
  section: PageSection;
  at: { viewport: number; dimensions: string; section: PageSection; findings: Finding[] }[];
  score?: number;
  severity: ReturnType<typeof counts>;
  affected: string[];
};

function documentOrder(a: PageSection, b: PageSection) {
  if (!a.documentOrder || !b.documentOrder) return a.order - b.order;
  const depth = Math.min(a.documentOrder.length, b.documentOrder.length);
  for (let index = 0; index < depth; index++) {
    if (a.documentOrder[index] !== b.documentOrder[index]) return a.documentOrder[index] - b.documentOrder[index];
  }
  return a.documentOrder.length - b.documentOrder.length;
}

export function summarizeSections(report: Report): SectionSummary[] {
  const groups = new Map<string, SectionSummary['at']>();
  report.results.forEach((result, viewport) => {
    for (const section of result.sections ?? []) {
      const entries = groups.get(section.id) ?? [];
      entries.push({ section, viewport, dimensions: dimensionsKey(result.actual),
        findings: result.findings.filter(finding => finding.sectionId === section.id) });
      groups.set(section.id, entries);
    }
  });
  return [...groups.values()].map(at => ({
    section: at[0].section, at, score: score(at), severity: counts(at.flatMap(entry => entry.findings)),
    affected: at.filter(entry => visibleFindings(entry.findings).length).map(entry => entry.dimensions),
  })).sort((a, b) => documentOrder(a.section, b.section));
}
