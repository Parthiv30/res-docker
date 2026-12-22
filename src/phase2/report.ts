import { categories, dimensionsKey, type Finding, type Report } from '../model';
import { type Comparison } from './compare';
import { loadImage } from './images';
import { counts, reportMetrics, viewportScore, visibleFindings } from './metrics';
import { summarizeSections } from './sections';

export type ExportOptions = { screenshots: boolean; redact: boolean };
export type ExportFormat = 'json' | 'markdown' | 'html' | 'print';
const escapeHtml = (value: unknown) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const escapeMarkdown = (value: unknown) => escapeHtml(value).replace(/[\\`*_{}[\]()#+!|~]/g, '\\$&')
  .replace(/[\r\n]+/g, ' ');

function describeIssue(finding: Finding, redact: boolean) {
  return {
    category: categories[finding.category], severity: finding.severity, confidence: finding.confidence,
    kind: finding.category === 'touch' ? 'recommendation' : 'layout finding',
    description: finding.description, cause: finding.cause, fix: finding.fix, measurements: finding.measurements,
    selector: redact ? undefined : finding.selector, related: redact ? undefined : finding.related,
    css: redact ? undefined : finding.css,
  };
}

function jpegData(blob: Blob) {
  return new Promise<string | undefined>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(/^data:image\/jpeg;base64,\/9j\/[a-z0-9+/=]+$/i.test(url) ? url : undefined);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function prepareExport(report: Report, options: ExportOptions) {
  return {
    title: options.redact ? 'Responsive audit' : report.name || report.pageTitle || report.hostname,
    url: options.redact ? undefined : report.pageUrl,
    startedAt: new Date(report.startedAt).toISOString(), status: report.status, score: reportMetrics(report),
    configuration: report.configuration ?? { sizes: report.planned, screenshots: report.screenshots === true },
    sections: summarizeSections(report).map((entry, index) => ({
      name: options.redact ? 'Section ' + (index + 1) : entry.section.name,
      selector: options.redact ? undefined : entry.section.selector,
      score: entry.score, severity: entry.severity, affected: entry.affected,
      viewports: entry.at.map(item => ({ viewport: item.dimensions, issues: visibleFindings(item.findings).map(finding => describeIssue(finding, options.redact)) })),
    })),
    viewports: await Promise.all(report.results.map(async entry => {
      const blob = options.screenshots && entry.screenshot ? await loadImage(report, entry) : undefined;
      return {
        size: dimensionsKey(entry.actual), score: viewportScore(entry.findings), severity: counts(entry.findings),
        limited: entry.truncated, screenshotNote: options.screenshots ? entry.screenshotNote : undefined,
        screenshot: blob ? await jpegData(blob) : undefined,
        issues: visibleFindings(entry.findings).map(finding => describeIssue(finding, options.redact)),
      };
    })),
  };
}

type Document = Awaited<ReturnType<typeof prepareExport>>;
type Issue = Document['viewports'][number]['issues'][number];
function issueHtml(issue: Issue) {
  const rows = Object.entries(issue.measurements).map(([key, value]) =>
    '<tr><th>' + escapeHtml(key) + '</th><td>' + escapeHtml(value) + '</td></tr>').join('');
  return '<article><h3>' + escapeHtml(issue.category) + ' <small>' + escapeHtml(issue.severity) +
    ' · ' + escapeHtml(issue.confidence) + ' confidence · ' + escapeHtml(issue.kind) + '</small></h3><p>' + escapeHtml(issue.description) + '</p>' +
    (issue.selector ? '<p>Selector <code>' + escapeHtml(issue.selector) + '</code></p>' : '') +
    (issue.related ? '<p>Related <code>' + escapeHtml(issue.related) + '</code></p>' : '') +
    '<p>' + escapeHtml(issue.cause) + '</p><table>' + rows + '</table>' +
    (issue.css ? '<h4>Computed CSS</h4><pre>' + escapeHtml(Object.entries(issue.css).map(([key, value]) => key + ': ' + value).join('\n')) + '</pre>' : '') +
    '<h4>Suggested fix</h4><pre>' + escapeHtml(issue.fix) + '</pre></article>';
}

export function reportHtml(document: Document, phase?: 'Before' | 'After') {
  return '<main><header>' + (phase ? '<p class="report-phase">' + phase + '</p>' : '') + '<h1>' + escapeHtml(document.title) + '</h1><p>' +
    escapeHtml(document.url ?? '') + '</p><p>' + escapeHtml(document.startedAt) + ' · ' +
    escapeHtml(document.status) + '</p><strong class="report-score">' + escapeHtml(document.score.score ?? '—') +
    ' / 100</strong><p>' + document.score.issues + ' findings · ' + escapeHtml(severityLine(document.score.severity)) + '</p></header>' +
    '<section><h2>Scan configuration</h2><p>' + escapeHtml(document.configuration.sizes.map(dimensionsKey).join(', ')) +
    ' · Screenshot capture ' + (document.configuration.screenshots ? 'enabled' : 'disabled') + '</p></section>' +
    '<section><h2>Sections</h2>' + (document.sections.length ? document.sections.map(section =>
      '<article><h3>' + escapeHtml(section.name) + ' <small>' + escapeHtml(section.score ?? '—') +
      ' / 100</small></h3><p>' + escapeHtml(severityLine(section.severity)) +
      ' · Affected viewports ' + escapeHtml(section.affected.join(', ') || '—') + '</p>' +
      (section.selector ? '<code>' + escapeHtml(section.selector) + '</code>' : '') +
      section.viewports.filter(item => item.issues.length).map(item => '<h4>' + escapeHtml(item.viewport) + '</h4>' + item.issues.map(issueHtml).join('')).join('') +
      '</article>').join('') : '<p>This scan has no section information.</p>') + '</section>' +
    document.viewports.map(entry => '<section><h2>' + escapeHtml(entry.size) + ' <small>' + entry.score +
      ' / 100</small></h2><p>' + escapeHtml(severityLine(entry.severity)) + (entry.limited ? ' · Detection limit reached' : '') + '</p>' +
      (entry.screenshot ? '<figure><img alt="Scanned viewport ' + escapeHtml(entry.size) + '" src="' + escapeHtml(entry.screenshot) + '"></figure>' : '') +
      (entry.screenshotNote ? '<p>' + escapeHtml(entry.screenshotNote) + '</p>' : '') +
      (entry.issues.length ? entry.issues.map(issueHtml).join('') : '<p>No issues reported.</p>') + '</section>').join('') + '</main>';
}

const severityLine = (value: ReturnType<typeof counts>) => value.high + ' high, ' + value.medium + ' medium, ' + value.low + ' low';

function issueMarkdown(issue: Issue) {
  return '\n#### ' + escapeMarkdown(issue.category) + ' — ' + issue.severity + ' (' + issue.confidence + ' confidence, ' + issue.kind + ')\n\n' +
    escapeMarkdown(issue.description) + '\n\n' + (issue.selector ? 'Selector: ' + escapeMarkdown(issue.selector) + '\n\n' : '') +
    (issue.related ? 'Related: ' + escapeMarkdown(issue.related) + '\n\n' : '') +
    escapeMarkdown(issue.cause) + '\n\n' + Object.entries(issue.measurements).map(([key, value]) =>
      '- ' + escapeMarkdown(key) + ': ' + escapeMarkdown(value)).join('\n') +
    (issue.css ? '\n\nComputed CSS: ' + Object.entries(issue.css).map(([key, value]) => escapeMarkdown(key + ': ' + value)).join('; ') : '') +
    '\n\nSuggested fix:\n\n' + issue.fix.split('\n').map(line => '    ' + line).join('\n') + '\n';
}

export function reportMarkdown(document: Document) {
  return '# ' + escapeMarkdown(document.title) + '\n\n' + escapeMarkdown(document.url ?? '') + '\n\n' +
    document.startedAt + ' · ' + document.status + ' · Score ' + (document.score.score ?? '—') + '/100 · ' +
    severityLine(document.score.severity) + '\n\n## Scan configuration\n\n' + document.configuration.sizes.map(dimensionsKey).join(', ') +
    ' · Screenshot capture ' + (document.configuration.screenshots ? 'enabled' : 'disabled') +
    '\n\n## Sections\n\n' + document.sections.map(section => '### ' + escapeMarkdown(section.name) + '\n\nScore ' +
      (section.score ?? '—') + '/100 · ' + severityLine(section.severity) + ' · Affected viewports ' +
      escapeMarkdown(section.affected.join(', ') || '—') + '\n\n' +
      section.viewports.filter(entry => entry.issues.length).map(entry => '\n' + entry.viewport + '\n' +
        entry.issues.map(issueMarkdown).join('')).join('')).join('\n') +
    '\n' + document.viewports.map(entry => '## ' + entry.size + '\n\nScore ' + entry.score + '/100 · ' +
      severityLine(entry.severity) + (entry.limited ? ' · Detection limit reached' : '') + '\n' +
      (entry.screenshot ? '\n![Capture at ' + entry.size + '](' + entry.screenshot + ')\n' : '') +
      (entry.screenshotNote ? '\n' + escapeMarkdown(entry.screenshotNote) + '\n' : '') + entry.issues.map(issueMarkdown).join('')).join('\n');
}

export function comparisonSummary(comparison: Comparison, redact: boolean) {
  return {
    beforeScore: comparison.beforeScore, afterScore: comparison.afterScore, totals: comparison.totals,
    beforeOverall: comparison.beforeOverall, afterOverall: comparison.afterOverall,
    onlyBefore: comparison.onlyBefore, onlyAfter: comparison.onlyAfter,
    viewports: comparison.viewports.map(viewport => ({
      size: viewport.key, beforeScore: viewport.beforeScore, afterScore: viewport.afterScore,
      changes: viewport.changes.map(change => ({ state: change.state, reason: change.reason,
        before: change.before && describeIssue(change.before, redact), after: change.after && describeIssue(change.after, redact) })),
    })),
  };
}

export function comparisonText(comparison: ReturnType<typeof comparisonSummary>) {
  return 'Overall score: ' + (comparison.beforeOverall.score ?? '—') + ' → ' + (comparison.afterOverall.score ?? '—') +
    '\nUnique findings: ' + comparison.beforeOverall.issues + ' → ' + comparison.afterOverall.issues +
    '\nBefore severity: ' + severityLine(comparison.beforeOverall.severity) +
    '\nAfter severity: ' + severityLine(comparison.afterOverall.severity) +
    '\nComparable viewport score: ' + (comparison.beforeScore ?? '—') + ' → ' + (comparison.afterScore ?? '—') +
    '\n' + Object.entries(comparison.totals).map(([label, count]) => label + ': ' + count).join(' · ') +
    '\nOnly before: ' + (comparison.onlyBefore.join(', ') || '—') +
    '\nOnly after: ' + (comparison.onlyAfter.join(', ') || '—') +
    '\n' + comparison.viewports.map(viewport => '\n' + viewport.size + ' (' + viewport.beforeScore + ' → ' + viewport.afterScore + ')\n' +
      viewport.changes.map(change => '- ' + change.state + ': ' + (change.after ?? change.before)?.category +
        (change.reason ? ' (' + change.reason + ')' : '')).join('\n')).join('\n');
}

export function comparisonHtml(comparison: ReturnType<typeof comparisonSummary>) {
  const stats = Object.entries(comparison.totals).map(([state, total]) =>
    '<div><dt>' + escapeHtml(state) + '</dt><dd>' + total + '</dd></div>').join('');
  const pairs = comparison.viewports.map(viewport => {
    const changes = viewport.changes.length ? '<table><thead><tr><th>Status</th><th>Finding</th><th>Severity</th></tr></thead><tbody>' +
      viewport.changes.map(change => {
        const issue = change.after ?? change.before;
        return '<tr><td>' + escapeHtml(change.state) + '</td><td>' + escapeHtml(issue?.category) +
          (change.reason ? '<small>' + escapeHtml(change.reason) + '</small>' : '') +
          (issue?.selector ? '<small><code>' + escapeHtml(issue.selector) + '</code></small>' : '') +
          '</td><td>' + escapeHtml(change.before?.severity ?? '—') + ' → ' + escapeHtml(change.after?.severity ?? '—') + '</td></tr>';
      }).join('') + '</tbody></table>' : '<p>No finding changes at this viewport.</p>';
    return '<section><h2>' + escapeHtml(viewport.size) + ' <small>' + viewport.beforeScore + ' → ' + viewport.afterScore +
      ' / 100</small></h2>' + changes + '</section>';
  }).join('');
  return '<main><header><h1>Responsive comparison</h1><p>Overall score</p><strong class="report-score">' +
    escapeHtml(comparison.beforeOverall.score ?? '—') + ' → ' + escapeHtml(comparison.afterOverall.score ?? '—') + ' / 100</strong>' +
    '<p>Comparable viewport score ' + escapeHtml(comparison.beforeScore ?? '—') + ' → ' + escapeHtml(comparison.afterScore ?? '—') +
    ' · Unique findings ' + comparison.beforeOverall.issues + ' → ' + comparison.afterOverall.issues + '</p><p>Before · ' +
    escapeHtml(severityLine(comparison.beforeOverall.severity)) + '<br>After · ' +
    escapeHtml(severityLine(comparison.afterOverall.severity)) + '</p></header><dl class="report-totals">' + stats + '</dl>' +
    '<p>Only before · ' + escapeHtml(comparison.onlyBefore.join(', ') || '—') + '<br>Only after · ' +
    escapeHtml(comparison.onlyAfter.join(', ') || '—') + '</p>' + (pairs || '<p>No matching measured viewports.</p>') + '</main>';
}

export function standaloneReport(title: string, markup: string, style: string) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">' +
    '<title>' + escapeHtml(title) + '</title><style>' + style + '</style></head><body>' + markup + '</body></html>';
}
