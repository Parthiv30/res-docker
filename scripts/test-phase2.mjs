import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { runInNewContext, runInThisContext } from 'node:vm';
import ts from 'typescript';

const loaded = new Map();
function load(file) {
  const path = resolve(file);
  if (loaded.has(path)) return loaded.get(path).exports;
  const module = { exports: {} };
  loaded.set(path, module);
  const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  runInThisContext('(function (require, exports) {' + outputText + '\n})', { filename: path })(
    specifier => load(resolve(dirname(path), specifier + '.ts')), module.exports);
  return module.exports;
}

const { rules, storedPageUrl } = load('src/model.ts');
const { expiredRows, validRetention, saveHistory } = load('src/phase2/history.ts');
const { compareScans } = load('src/phase2/compare.ts');
const { applySiteSettings, issueKey, defaultSiteSettings, validateSiteSettings } = load('src/phase2/settings.ts');
const { score, reportMetrics } = load('src/phase2/metrics.ts');
const { summarizeSections } = load('src/phase2/sections.ts');
const { belongsToScope } = load('src/phase2/live-protocol.ts');
const { prepareExport, reportHtml, reportMarkdown, standaloneReport, comparisonSummary, comparisonText } = load('src/phase2/report.ts');

const now = 1_800_000_000_000;
const rows = [
  { id: 'latest', startedAt: now, size: 3_200_000 },
  { id: 'extra', startedAt: now - 5, size: 2_100_000 },
  { id: 'small', startedAt: now - 10, size: 100 },
  { id: 'old', startedAt: now - 2 * 86_400_000, size: 200 },
];
assert.deepEqual(expiredRows(rows, { maxScans: 2, maxDays: 1, maxMiB: 5 }, now), ['extra', 'old']);
assert.deepEqual(expiredRows(rows, { maxScans: 1, maxDays: 3, maxMiB: 10 }, now), ['extra', 'small', 'old']);
assert.deepEqual(validRetention({ maxScans: 120, maxDays: 0, maxMiB: 7.5 }), { maxScans: 100, maxDays: 1, maxMiB: 80 });
assert.equal(storedPageUrl('https://user:password@example.com/page?token=secret#fragment'), 'https://example.com/page');
assert.equal(belongsToScope('html > body > main > section:nth-of-type(1) > img', 'html > body > main > section:nth-of-type(1)'), true);
assert.equal(belongsToScope('html > body > main > section:nth-of-type(10)', 'html > body > main > section:nth-of-type(1)'), false);

const box = { x: 4, y: 180, width: 330, height: 100 };
function finding(id, severity, protrusion = 20, extra = {}) {
  return { category: 'overflow', rule: rules.overflow, identity: { key: id, reliable: true },
    confidence: 'high', severity, box, element: '<div>', selector: '#fixture-' + id,
    description: 'The rendered box extends past the viewport.', cause: 'Fixed inline size.',
    fix: 'max-inline-size: 100%;', measurements: { 'Past viewport (px)': protrusion },
    css: { width: '330px' }, sectionId: 'hero', ...extra };
}
function viewport(width, findings, options = {}) {
  return { width, height: 844, actual: { width, height: 844 }, truncated: false, findings, ...options };
}
function report(id, results) {
  return { id, tabId: 1, hostname: 'example.com', pageUrl: 'https://example.com/demo', startedAt: now,
    status: 'complete', planned: results.map(result => result.actual), results };
}

const left = report('left', [viewport(320, [
  finding('resolved', 'medium'), finding('persistent', 'low'), finding('improved', 'high'),
  finding('worsened', 'medium'), finding('excluded', 'medium'),
  finding('positional', 'medium', 20, { identity: { key: 'positional', reliable: false } }),
]), viewport(390, [])]);
const right = report('right', [viewport(320, [
  finding('new', 'medium'), finding('persistent', 'low', 21), finding('improved', 'medium'),
  finding('worsened', 'medium', 45), finding('excluded', 'medium', 20, { suppressed: 'intentional' }),
]), viewport(430, [])]);

const comparison = compareScans(left, right);
assert.equal(comparison.viewports.length, 1);
assert.deepEqual(comparison.onlyBefore, ['390×844']);
assert.deepEqual(comparison.onlyAfter, ['430×844']);
assert.deepEqual(comparison.totals, { new: 1, resolved: 1, persistent: 1, improved: 1, worsened: 1, unmatched: 2 });
assert.equal(comparison.beforeScore, 62);
assert.equal(comparison.afterScore, 80);
assert.match(comparison.viewports[0].changes.find(change => change.before?.identity.key === 'excluded').reason, /excluded/);
assert.equal(compareScans(left, { ...right, status: 'cancelled' }).totals.resolved, 0);
const duplicate = report('duplicate', [viewport(320, [finding('persistent', 'low'), finding('persistent', 'low')])]);
assert.equal(compareScans(left, duplicate).totals.persistent, 0);
assert.throws(() => compareScans(left, { ...right, pageUrl: 'https://example.com/elsewhere' }), /same saved page/);
assert.equal(score([]), undefined);
assert.equal(reportMetrics(right).issues, 4);

const targets = [finding('target', 'medium'), finding('normal', 'medium', 20, { confidence: 'medium' }),
  finding('recommendation', 'low')];
const settings = { confidence: 'high', sensitivity: 'strict', exclusions: [
  { id: '1', kind: 'intentional', rule: rules.overflow, issue: issueKey(targets[0]) },
] };
assert.doesNotThrow(() => validateSiteSettings(settings));
assert.throws(() => validateSiteSettings({ ...settings, exclusions: [{ id: 'x', kind: 'ignored' }] }));
applySiteSettings(targets, settings);
assert.deepEqual(targets.map(item => item.suppressed), ['intentional', 'threshold', 'threshold']);
applySiteSettings(targets, defaultSiteSettings);
assert.ok(targets.every(item => !item.suppressed));
applySiteSettings(targets, { ...defaultSiteSettings, exclusions: [{ id: '2', kind: 'false-positive', selector: '.layout' }] },
  (issue, selector) => selector === '.layout' && issue === targets[1]);
assert.deepEqual(targets.map(item => item.suppressed), [undefined, 'false-positive', undefined]);
const related = finding('target', 'medium', 20, { category: 'overlap', rule: rules.overlap,
  related: '#other', relatedIdentity: { key: 'other', reliable: true } });
assert.equal(issueKey(related), issueKey({ ...related, identity: related.relatedIdentity, relatedIdentity: related.identity }));

const hostile = '"><img src=x onerror=alert(1)>';
const diagnostic = finding('case', 'medium', 20, { selector: hostile, css: { width: hostile } });
const sections = [
  { id: 'hero', name: hostile, selector: '#hero', order: 2, box },
  { id: 'header', name: 'Header', selector: 'header', order: 1, box },
];
const measured = report('measured', [viewport(320, [diagnostic], { sections })]);
measured.pageTitle = hostile;
const summary = summarizeSections(measured);
assert.deepEqual(summary.map(item => item.section.id), ['header', 'hero']);
assert.deepEqual(summary.map(item => item.at[0].findings.length), [0, 1]);
assert.deepEqual(summary[1].affected, ['320×844']);
const privateDocument = await prepareExport(measured, { redact: true, screenshots: false });
const json = JSON.stringify(privateDocument);
assert.ok(!json.includes('example.com') && !json.includes('onerror') && !json.includes('#hero'));
const fullDocument = await prepareExport(measured, { redact: false, screenshots: false });
const markup = standaloneReport(hostile, reportHtml(fullDocument), 'body { color: black; }');
assert.ok(!markup.includes('<img src=x') && markup.includes('&lt;img src=x') && markup.includes("default-src 'none'"));
assert.ok(!reportMarkdown(fullDocument).includes('<img src=x'));
assert.match(comparisonText(comparisonSummary(comparison, true)), /Comparable viewport score: 62 → 80/);
await assert.rejects(saveHistory({ ...measured, status: 'running' }), /completed viewport/);
globalThis.chrome = { storage: { local: { async get(key) { return { [key]: { maxMiB: 5 } }; } } } };
await assert.rejects(saveHistory({ ...measured, startedAt: 0 }), /older than/);
await assert.rejects(saveHistory({ ...measured, startedAt: Date.now(), pageTitle: 'x'.repeat(5_300_000) }), /size limit/);

const timers = new Set();
const messages = new Set();
const observing = new Set();
class Observer {
  observe() { observing.add(this); }
  disconnect() { observing.delete(this); }
}
const root = new EventTarget();
const liveBundle = readFileSync('dist/live.js', 'utf8');
const environment = {
  MutationObserver: Observer, ResizeObserver: Observer, AbortController, performance, window: root,
  document: { documentElement: {} },
  setTimeout(callback) { timers.add(callback); return callback; },
  clearTimeout(callback) { timers.delete(callback); },
  chrome: { runtime: { id: 'test-extension', onMessage: {
    addListener(listener) { messages.add(listener); },
    removeListener(listener) { messages.delete(listener); },
  } } },
};
runInNewContext(liveBundle, environment);
runInNewContext(liveBundle, environment);
assert.equal(messages.size, 1, 'Repeated injection uses the existing message listener.');
assert.equal(observing.size, 0);
const command = message => [...messages][0](message, { id: 'test-extension' }, () => {});
command({ type: 'live-initialize', token: 'test', settings: defaultSiteSettings });
assert.equal(observing.size, 2);
assert.equal(timers.size, 1);
command({ type: 'live-pause' });
assert.equal(observing.size, 0);
assert.equal(timers.size, 0);
root.dispatchEvent(new Event('resize'));
assert.equal(timers.size, 0, 'Pausing removes the viewport listener.');
command({ type: 'live-resume' });
assert.equal(observing.size, 2);
root.dispatchEvent(new Event('pagehide'));
assert.equal(observing.size, 0);
assert.equal(timers.size, 0);
assert.equal(messages.size, 0);
runInNewContext(liveBundle, environment);
command({ type: 'live-initialize', token: 'new-session', settings: defaultSiteSettings });
command({ type: 'live-dispose' });
assert.equal(observing.size + timers.size + messages.size, 0, 'Stopping cleans up observers, timers, and the message listener.');

console.log('Phase 2 checks passed: retention, comparisons, scores, sections, exclusions, report redaction, and observer cleanup.');
