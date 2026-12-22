import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { categories, dimensionsKey, rules, type Finding, type Breakpoint, type Report, type SiteSettings, type SuppressionKind } from '../model';
import { compareScans, type FindingChange, type ViewportComparison } from '../phase2/compare';
import { deleteHistory, getRetention, loadHistory, renameHistory, setRetention, type HistoryRow, type Retention } from '../phase2/history';
import { imageBounds, imageDifference, loadImage } from '../phase2/images';
import { LIVE } from '../phase2/live-protocol';
import { counts, visibleFindings } from '../phase2/metrics';
import { issueKey } from '../phase2/settings';
import { summarizeSections } from '../phase2/sections';
import { type LiveStatus, type PageSection } from '../model';
import { send } from './shared';
import { position, intersection } from './studio/geometry';
import { SeverityTag } from './studio/inspector';

export type WorkView = 'audit' | 'history' | 'compare' | 'sections' | 'ignored' | 'live' | 'export';

export const severityLine = (values: ReturnType<typeof counts>) =>
  values.high + ' high · ' + values.medium + ' medium · ' + values.low + ' low';
const date = (value: number) => new Date(value).toLocaleString();
export const scanLabel = (report: Pick<Report, 'name' | 'pageTitle' | 'hostname' | 'startedAt'>) =>
  (report.name || report.pageTitle || report.hostname) + ' · ' + date(report.startedAt);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The operation did not finish.';

export function useTask() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  async function run(operation: () => Promise<void>, success = '') {
    setBusy(true);
    setFailed(false);
    setMessage('');
    try { await operation(); setMessage(success); }
    catch (error) { setFailed(true); setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return { busy, run, feedback: message && <p className={'work-feedback' + (failed ? ' is-error' : '')}
    role={failed ? 'alert' : 'status'}>{message}</p> };
}

export function Picture({ report, result, changes = [], section }: {
  report: Report; result: Breakpoint; changes?: Finding[]; section?: PageSection;
}) {
  const [image, setImage] = useState<{ key?: string; url?: string; error?: boolean }>();
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    void loadImage(report, result).then(blob => {
      if (!active) return;
      url = blob && URL.createObjectURL(blob);
      setImage({ key: result.screenshot, url });
    }, () => { if (active) setImage({ key: result.screenshot, error: true }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [report.id, result.screenshot]);
  const bounds = imageBounds(result);
  const crop = section && intersection(section.box, bounds);
  const current = image?.key === result.screenshot ? image : undefined;
  if (!current?.url || (section && !crop)) return <p className="work-placeholder">{current?.error ? 'Screenshot could not be loaded.' :
    current && !current.url ? result.screenshotNote ?? 'No screenshot was saved for this viewport.' :
      section && !crop ? 'This section is outside the captured image.' : 'Loading screenshot…'}</p>;
  return <div className="work-picture" tabIndex={0} aria-label={section ? section.name + ' screenshot' : 'Scrollable screenshot'}>
    {crop ? <div className="work-crop" style={{ aspectRatio: crop.width / crop.height }}>
      <img style={position(bounds, crop)} src={current.url} alt={section?.name} />
    </div> : <div className="work-picture-frame">
      <img src={current.url} alt={'Capture at ' + dimensionsKey(result.actual)} />
      {changes.map((finding, index) => {
        const visible = intersection(bounds, finding.box);
        return visible && <span key={index} className="work-picture-marker" style={position(visible, bounds)}
          title={categories[finding.category]} />;
      })}
    </div>}
  </div>;
}

export function HistoryPanel({ rows, loading, current, refresh, open, compare, deleted }: {
  rows: HistoryRow[]; loading: boolean; current?: Report; refresh: () => Promise<void>;
  open: (id: string) => Promise<void>; compare: (id: string) => void; deleted: (id?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [site, setSite] = useState('');
  const [status, setStatus] = useState('');
  const [rename, setRename] = useState('');
  const [name, setName] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState('');
  const [retention, setPolicy] = useState<Retention>();
  const { busy, run, feedback } = useTask();

  useEffect(() => {
    void run(async () => { setPolicy(await getRetention()); });
  }, []);

  const sites = [...new Set(rows.map(row => row.hostname))].sort();
  const filtered = rows.filter(row => (!site || row.hostname === site) && (!status || row.status === status) &&
    [row.name, row.pageTitle, row.pageUrl, row.hostname].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())));
  const groups = new Map<string, HistoryRow[]>();
  for (const row of filtered) {
    const key = row.pageUrl ?? row.hostname;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  return <section className="work-panel">
    <header className="work-heading"><div><h1>Scan history</h1><p>Saved scans stay on this device. Saving is optional for each scan.</p></div>
      {current?.results.length && current.status !== 'running' ? <button disabled={busy} onClick={() => void run(async () => {
        await send({ type: 'history-save', reportId: current.id });
        await refresh();
      }, 'Scan saved to local history.')}>Save current scan</button> : null}</header>
    {feedback}
    <div className="work-controls">
      <label>Search scans<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Site, page, or scan name" /></label>
      <label>Website<select value={site} onChange={event => setSite(event.target.value)}><option value="">All websites</option>
        {sites.map(host => <option key={host}>{host}</option>)}</select></label>
      <label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>
        <option value="complete">Complete</option><option value="cancelled">Cancelled</option><option value="error">Interrupted</option></select></label>
    </div>
    {loading ? <p role="status">Loading saved scans…</p> : !groups.size ? <p className="work-placeholder">{rows.length ? 'No scans match these filters.' : 'No saved scans yet.'}</p> : null}
    {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([page, scans]) => <section className="work-divider" key={page}>
      <h2>{scans[0].hostname}</h2><p className="work-muted work-url">{page}</p>
      <div className="work-timeline" aria-label="Responsive score over time">
        {[...scans].reverse().filter(row => row.score !== undefined).map(row => <span key={row.id} title={date(row.startedAt)}>
          <meter min="0" max="100" value={row.score} aria-label={'Score on ' + date(row.startedAt)} />{row.score}</span>)}
      </div>
      <div className="work-scroll"><table className="work-table"><thead><tr><th>Scan</th><th>Score</th><th>Findings</th><th>Actions</th></tr></thead>
        <tbody>{scans.map(row => <tr key={row.id}>
          <td>{rename === row.id ? <form className="work-inline" onSubmit={event => {
            event.preventDefault();
            void run(async () => { await renameHistory(row.id, name); setRename(''); await refresh(); }, 'Scan renamed.');
          }}><input aria-label="Scan name" value={name} maxLength={100} onChange={event => setName(event.target.value)} />
            <button disabled={busy}>Save</button><button type="button" onClick={() => setRename('')}>Cancel</button>
          </form> : <><strong>{row.name || row.pageTitle || row.hostname}</strong><small>{date(row.startedAt)} · {row.status} · {row.screenshots} captures</small></>}</td>
          <td>{row.score ?? '—'}</td><td>{row.issues}</td>
          <td><div className="work-inline">
            <button disabled={busy} onClick={() => void run(() => open(row.id))}>Open</button>
            <button disabled={!row.pageUrl} onClick={() => compare(row.id)}>Compare</button>
            <button onClick={() => { setRename(row.id); setName(row.name ?? ''); }}>Rename</button>
            <button disabled={busy || !row.pageUrl || current?.status === 'running'} onClick={() => void run(async () => {
              const saved = await loadHistory(row.id);
              if (!saved?.report.pageUrl) throw new Error('The saved page is unavailable.');
              await send({ type: 'open-page', pageUrl: saved.report.pageUrl,
                options: { sizes: saved.report.planned, screenshots: saved.report.screenshots === true, saveHistory: true } });
            }, 'Rescan started.')}>Rescan</button>
            {confirmDelete === row.id ? <>
              <button className="work-danger" disabled={busy} onClick={() => void run(async () => {
                await deleteHistory(row.id); setConfirmDelete(''); deleted(row.id); await refresh();
              }, 'Saved scan deleted.')}>Confirm delete</button>
              <button onClick={() => setConfirmDelete('')}>Cancel</button>
            </> : <button onClick={() => setConfirmDelete(row.id)}>Delete</button>}
          </div></td>
        </tr>)}</tbody></table></div>
    </section>)}
    {retention && <section className="work-divider"><h2>Retention</h2>
      <p className="work-muted">Oldest scans are removed when an age, count, or storage limit is exceeded.</p>
      <form className="work-controls" onSubmit={event => {
        event.preventDefault();
        void run(async () => { await setRetention(retention); await refresh(); }, 'Retention updated.');
      }}>
        {([['maxScans', 'Scans', 1, 100], ['maxDays', 'Days', 1, 365], ['maxMiB', 'Storage (MiB)', 5, 250]] as const).map(([field, label, min, max]) =>
          <label key={field}>{label}<input type="number" required min={min} max={max} value={retention[field]}
            onChange={event => setPolicy({ ...retention, [field]: Number(event.target.value) })} /></label>)}
        <button disabled={busy}>Apply retention</button>
      </form>
      {confirmClear ? <div className="work-inline"><span>Delete all saved scans and screenshots?</span>
        <button className="work-danger" disabled={busy || current?.status === 'running'} onClick={() => void run(async () => {
          await send({ type: 'history-clear' }); setConfirmClear(false); deleted(); await refresh();
        }, 'All saved history cleared.')}>Delete all</button><button onClick={() => setConfirmClear(false)}>Cancel</button></div> :
        <button disabled={!rows.length} onClick={() => setConfirmClear(true)}>Clear saved history</button>}
    </section>}
  </section>;
}

function DiffPreview({ before, after, pair }: { before: Report; after: Report; pair: ViewportComparison }) {
  const [state, setState] = useState<{ url?: string; percent?: number; message?: string }>({});
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    setState({});
    void Promise.all([loadImage(before, pair.before), loadImage(after, pair.after)]).then(async ([left, right]) => {
      if (!left || !right) { if (active) setState({ message: 'Both scans need a saved screenshot at this viewport.' }); return; }
      const difference = await imageDifference(left, right, imageBounds(pair.before), imageBounds(pair.after));
      if (!active) return;
      url = URL.createObjectURL(difference.blob);
      setState({ url, percent: difference.changedPercent });
    }).catch(() => { if (active) setState({ message: 'Pixel differences could not be rendered.' }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [before.id, after.id, pair.key, pair.before.screenshot, pair.after.screenshot]);
  return <section className="work-divider">
    <h3>Pixel differences</h3>
    {state.url ? <><p>{state.percent?.toFixed(1)}% of sampled pixels changed. Orange marks differences, including ordinary content changes.</p>
      <div className="work-picture" tabIndex={0} aria-label="Scrollable pixel differences"><img src={state.url} alt="Changed pixels highlighted in orange" /></div></> :
      <p role="status">{state.message ?? 'Comparing pixels locally…'}</p>}
  </section>;
}

const labels: Record<FindingChange['state'], string> = {
  new: 'New', resolved: 'Resolved', persistent: 'Persistent', improved: 'Improved', worsened: 'Worsened', unmatched: 'Unmatched',
};

export function ComparisonPanel({ rows, before, after, setBefore, setAfter, beforeReport, afterReport, exportPair }: {
  rows: HistoryRow[]; before: string; after: string; setBefore: (key: string) => void; setAfter: (key: string) => void;
  beforeReport?: Report; afterReport?: Report; exportPair: () => void;
}) {
  const [viewport, setViewport] = useState('');
  const [diff, setDiff] = useState(false);
  const left = rows.find(row => row.id === before);
  const candidates = rows.filter(row => row.pageUrl && row.pageUrl === left?.pageUrl && row.id !== before);
  const result = useMemo(() => beforeReport?.id === before && afterReport?.id === after && beforeReport.pageUrl &&
    beforeReport.pageUrl === afterReport.pageUrl && before !== after ? compareScans(beforeReport, afterReport) : undefined,
  [beforeReport, afterReport, before, after]);
  const pair = result?.viewports.find(entry => entry.key === viewport) ?? result?.viewports[0];
  return <section className="work-panel">
    <header className="work-heading"><div><h1>Before and after</h1><p>Compare saved scans of the same page at matching measured dimensions.</p></div>
      {result && <button onClick={exportPair}>Export comparison</button>}</header>
    <div className="work-controls">
      <label>Before<select value={before} onChange={event => { setBefore(event.target.value); setAfter(''); }}>
        <option value="">Choose a saved scan</option>{rows.filter(row => row.pageUrl).map(row => <option value={row.id} key={row.id}>{scanLabel(row)}</option>)}
      </select></label>
      <label>After<select value={after} onChange={event => setAfter(event.target.value)}>
        <option value="">Choose a compatible scan</option>{candidates.map(row => <option value={row.id} key={row.id}>{scanLabel(row)}</option>)}
      </select></label>
    </div>
    {!result && <p className="work-placeholder">{before && !candidates.length ? 'Save another scan of this page to compare.' :
      before && after ? 'Loading selected scans…' : 'Choose two compatible scans.'}</p>}
    {result && <><dl className="work-stats">
      <div><dt>Overall score</dt><dd>{result.beforeOverall.score ?? '—'} → {result.afterOverall.score ?? '—'}</dd></div>
      <div><dt>Matched viewport score</dt><dd>{result.beforeScore ?? '—'} → {result.afterScore ?? '—'}</dd></div>
      <div><dt>Unique findings</dt><dd>{result.beforeOverall.issues} → {result.afterOverall.issues}</dd></div>
      <div><dt>High severity</dt><dd>{result.beforeOverall.severity.high} → {result.afterOverall.severity.high}</dd></div>
      {Object.entries(labels).map(([value, label]) => <div key={value}><dt>{label}</dt><dd>{result.totals[value as keyof typeof labels]}</dd></div>)}
    </dl>
    <p className="work-muted">Counts are finding occurrences across matching viewports. Positions alone do not establish identity.</p>
    <p className="work-muted">Overall severity · Before {severityLine(result.beforeOverall.severity)} · After {severityLine(result.afterOverall.severity)}</p>
    {(result.onlyBefore.length > 0 || result.onlyAfter.length > 0) && <p className="work-muted">Only before: {result.onlyBefore.join(', ') || 'none'} · Only after: {result.onlyAfter.join(', ') || 'none'}</p>}
    {!pair ? <p className="work-placeholder">These scans have no matching measured viewport dimensions.</p> : null}</>}
    {pair && beforeReport && afterReport && <>
      <div className="work-controls">
        <label>Viewport<select value={pair.key} onChange={event => setViewport(event.target.value)}>
          {result?.viewports.map(entry => <option key={entry.key}>{entry.key}</option>)}</select></label>
        <label className="work-check"><input type="checkbox" checked={diff} onChange={event => setDiff(event.target.checked)} /> Show pixel differences</label>
      </div>
      <div className="work-pair">
        <section><h2>Before · {pair.beforeScore}/100</h2><p>{severityLine(counts(pair.before.findings))}</p>
          <Picture report={beforeReport} result={pair.before} changes={pair.changes.flatMap(change =>
            change.before && !change.before.suppressed ? [change.before] : [])} /></section>
        <section><h2>After · {pair.afterScore}/100</h2><p>{severityLine(counts(pair.after.findings))}</p>
          <Picture report={afterReport} result={pair.after} changes={pair.changes.flatMap(change =>
            change.after && !change.after.suppressed ? [change.after] : [])} /></section>
      </div>
      {diff && <DiffPreview key={pair.key} before={beforeReport} after={afterReport} pair={pair} />}
      <section className="work-divider"><h2>Changes at {pair.key}</h2>
        {pair.changes.length ? <ul className="work-changes">{pair.changes.map((change, index) => {
          const issue = change.after ?? change.before!;
          return <li key={index}><strong>{labels[change.state]}</strong><div>{categories[issue.category]}
            {change.before && change.after && <small>{change.before.severity} → {change.after.severity}</small>}
            {change.reason && <small>{change.reason}</small>}</div><code>{issue.selector}</code></li>;
        })}</ul> : <p>No findings at this viewport in either scan.</p>}
      </section>
    </>}
  </section>;
}

export function IssueList({ findings }: { findings: Finding[] }) {
  return findings.length ? <div className="work-issue-list">{findings.map((issue, index) => <details key={issueKey(issue) + index}>
    <summary><strong>{categories[issue.category]}</strong> <SeverityTag severity={issue.severity} /></summary>
    <p>{issue.description}</p><code>{issue.selector}</code><p>{issue.cause}</p><pre>{issue.fix}</pre>
  </details>)}</div> : <p className="work-muted">No findings in this selection.</p>;
}

export function SectionsPanel({ report, inspect }: { report?: Report; inspect: (section: PageSection, viewport: number) => void }) {
  const [selected, setSelected] = useState('');
  const [viewport, setViewport] = useState<number>();
  const { busy, run, feedback } = useTask();
  const sections = report ? summarizeSections(report) : [];
  const group = sections.find(entry => entry.section.id === selected) ?? sections[0];
  const entry = group?.at.find(item => item.viewport === viewport) ??
    group?.at.find(item => item.findings.some(finding => !finding.suppressed)) ?? group?.at[0];
  return <section className="work-panel">
    <header className="work-heading"><div><h1>Page sections</h1><p>Issues belong to the nearest detected section. Scores summarize its measured viewports.</p></div></header>
    {!report || !entry || !group ? <p className="work-placeholder">Run a new scan to collect section information.</p> : <div className="work-sections">
      <nav aria-label="Detected page sections">{sections.map(item => <button key={item.section.id}
        aria-pressed={item.section.id === group.section.id} onClick={() => setSelected(item.section.id)}>
        <span>{item.section.name}</span><small>{item.score ?? '—'}/100 · {Object.values(item.severity).reduce((a, b) => a + b, 0)} findings</small>
      </button>)}</nav>
      <section><h2>{entry.section.name}</h2><p>{group.score ?? '—'}/100 · {severityLine(group.severity)}</p>
        <p>Affected viewports: {group.affected.join(', ') || 'None'}</p>
        {feedback}
        <div className="work-controls"><label>Viewport<select value={entry.viewport} onChange={event => setViewport(Number(event.target.value))}>
          {group.at.map(item => <option key={item.viewport} value={item.viewport}>{item.dimensions}</option>)}</select></label>
          <button onClick={() => inspect(entry.section, entry.viewport)}>Filter audit by section</button>
          <button disabled={busy || report.status === 'running'} onClick={() => void run(() => send({
            type: 'locate-section', reportId: report.id, breakpoint: entry.viewport, section: entry.section.id,
          }), 'Section highlighted on the scanned page.')}>Locate section</button>
        </div>
        <Picture report={report} result={report.results[entry.viewport]} section={entry.section} />
        <IssueList findings={visibleFindings(entry.findings)} />
      </section>
    </div>}
  </section>;
}

export function IgnoredPanel({ origin, report, settings, save }: {
  origin?: string; report?: Report; settings: SiteSettings; save: (value: SiteSettings) => Promise<void>;
}) {
  const [selector, setSelector] = useState('');
  const [rule, setRule] = useState('');
  const [reason, setReason] = useState<SuppressionKind>('ignored');
  const { busy, run, feedback } = useTask();
  const excluded = new Map<string, { finding: Finding; sizes: string[] }>();
  for (const entry of report?.results ?? []) for (const finding of entry.findings) {
    if (!finding.suppressed) continue;
    const key = issueKey(finding);
    const group = excluded.get(key) ?? { finding, sizes: [] };
    group.sizes.push(dimensionsKey(entry.actual));
    excluded.set(key, group);
  }
  function add() {
    void run(async () => {
      if (!selector.trim() && !rule) throw new Error('Enter a selector or choose a rule.');
      if (selector.trim()) {
        try { document.querySelector(selector); } catch { throw new Error('Enter a valid CSS selector.'); }
      }
      await save({ ...settings, exclusions: [...settings.exclusions, { id: crypto.randomUUID(), kind: reason,
        selector: selector.trim() || undefined, rule: (rule || undefined) as typeof rules[keyof typeof rules] | undefined }] });
      setSelector('');
      setRule('');
    }, 'Exclusion saved for future scans.');
  }
  return <section className="work-panel"><header className="work-heading"><div><h1>Detection preferences</h1>
    <p>{origin ?? 'Open a scan to choose a website.'}</p></div></header>
    {feedback}
    {origin && <>
      <div className="work-controls">
        <label>Minimum confidence<select disabled={busy} value={settings.confidence}
          onChange={event => void run(() => save({ ...settings, confidence: event.target.value as SiteSettings['confidence'] }), 'Website preference saved.')}>
          <option value="medium">Medium and high</option><option value="high">High only</option></select></label>
        <label>Sensitivity<select disabled={busy} value={settings.sensitivity}
          onChange={event => void run(() => save({ ...settings, sensitivity: event.target.value as SiteSettings['sensitivity'] }), 'Website preference saved.')}>
          <option value="normal">All severities</option><option value="strict">Medium and high severity</option></select></label>
      </div>
      <section className="work-divider"><h2>Add website exclusion</h2>
        <form className="work-controls" onSubmit={event => { event.preventDefault(); add(); }}>
          <label>CSS selector<input value={selector} onChange={event => setSelector(event.target.value)} maxLength={500} placeholder=".intentional-overlap" /></label>
          <label>Detection rule<select value={rule} onChange={event => setRule(event.target.value)}><option value="">Any rule</option>
            {Object.entries(rules).map(([key, value]) => <option key={key} value={value}>{categories[key as keyof typeof categories]}</option>)}</select></label>
          <label>Reason<select value={reason} onChange={event => setReason(event.target.value as SuppressionKind)}>
            <option value="ignored">Ignored</option><option value="intentional">Intentional design</option><option value="false-positive">False positive</option>
          </select></label><button disabled={busy}>Add exclusion</button>
        </form>
      </section>
      <section className="work-divider"><h2>Ignored issues and rules</h2>
        {settings.exclusions.length ? <ul className="work-changes">{settings.exclusions.map(exclusion => <li key={exclusion.id}>
          <strong>{exclusion.kind.replace('-', ' ')}</strong>
          <div>{exclusion.rule ?? 'All rules'}<small>{exclusion.selector ?? (exclusion.issue ? 'Specific finding' : 'Whole website')}</small></div>
          <button disabled={busy} onClick={() => void run(() => save({
            ...settings, exclusions: settings.exclusions.filter(item => item.id !== exclusion.id),
          }), 'Finding restored for future scans.')}>Restore</button>
        </li>)}</ul> : <p>No saved exclusions for this website.</p>}
      </section>
      <section className="work-divider"><h2>Excluded in this scan</h2>
        {excluded.size ? <div className="work-issue-list">{[...excluded].map(([key, { finding, sizes }]) => <details key={key}>
          <summary>{categories[finding.category]} · {finding.suppressed === 'threshold' ? 'Below threshold' :
            finding.suppressed?.replace('-', ' ')}</summary>
          <p>{finding.description}</p><code>{finding.selector}</code><p>{sizes.join(', ')}</p>
        </details>)}</div> : <p>No findings were excluded in the displayed scan.</p>}
      </section>
    </>}
  </section>;
}

export function LivePanel({ report }: { report?: Report }) {
  const [state, setState] = useState<LiveStatus>();
  const [ready, setReady] = useState(false);
  const [readError, setReadError] = useState(false);
  const { busy, run, feedback } = useTask();
  useEffect(() => {
    let active = true;
    let changed = false;
    const listener: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area === 'session' && LIVE in changes) {
        changed = true;
        setState(changes[LIVE].newValue as LiveStatus | undefined);
        setReadError(false);
        setReady(true);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    void chrome.storage.session.get(LIVE).then(value => { if (active && !changed) setState(value[LIVE] as LiveStatus | undefined); })
      .catch(() => { if (active && !changed) setReadError(true); }).finally(() => { if (active) setReady(true); });
    return () => { active = false; chrome.storage.onChanged.removeListener(listener); };
  }, []);
  const controls: ReactNode = state?.status === 'running' || state?.status === 'paused' ? <>
    {state.status === 'running' ?
      <button disabled={busy} onClick={() => void run(() => send({ type: 'live-pause' }))}>Pause</button> :
      <button disabled={busy || report?.status === 'running'} onClick={() => void run(() => send({ type: 'live-resume' }))}>Resume</button>}
    <button disabled={busy} onClick={() => void run(() => send({ type: 'live-stop' }))}>Stop</button>
  </> : <button disabled={busy || !report || report.status === 'running'} onClick={() => {
    if (report) void run(() => send({ type: 'live-start', reportId: report.id }));
  }}>Monitor scanned page</button>;
  return <section className="work-panel">
    <header className="work-heading"><div><h1>Live monitoring</h1><p>Analyzes layout changes at the tab’s current viewport. Start from the active scan or the site’s extension controls.</p></div>
      <div className="work-inline">{ready && controls}</div></header>
    {feedback}
    {readError && <p className="work-feedback is-error" role="alert">The browser could not read the live monitoring status.</p>}
    <p role="status"><strong>{readError ? 'Unavailable' : ready ? state?.status ?? 'Off' : 'Loading…'}</strong>
      {state && ' · ' + state.pageUrl}{state?.updatedAt && ' · Last analysis ' + date(state.updatedAt)}
      {state?.scope && ' · ' + (state.scope === 'section' ? 'Section update' : 'Page analysis')}</p>
    {state?.result && <>
      {state.changedAt && <p className="work-muted">Last finding change {date(state.changedAt)}</p>}
      <div className="work-pair">
        <section><h2>New ({state.added.length})</h2><IssueList findings={state.added} /></section>
        <section><h2>Resolved ({state.resolved.length})</h2><IssueList findings={state.resolved} /></section>
      </div>
      <section className="work-divider"><h2>Current findings · {dimensionsKey(state.result.actual)}</h2>
        <IssueList findings={visibleFindings(state.result.findings)} /></section>
    </>}
  </section>;
}
