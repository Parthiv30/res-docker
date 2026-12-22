import { useEffect, useMemo, useRef, useState } from 'react';
import { categories, dimensionsKey, type Category, type Finding, type PageSection, type Report, type Severity,
  type SiteSettings, type SuppressionKind } from '../model';
import { listHistory, loadHistory, type HistoryRow } from '../phase2/history';
import { score } from '../phase2/metrics';
import { defaultSiteSettings, issueKey, readSiteSettings } from '../phase2/settings';
import { ExportPanel } from './export-panel';
import { groupFindings } from './groups';
import { ComparisonPanel, HistoryPanel, IgnoredPanel, LivePanel, SectionsPanel, type WorkView } from './phase-tools';
import { BrandMark, send, useReport } from './shared';
import { Canvas, type Match } from './studio/canvas';
import { deviceType, Icon } from './studio/icons';
import { Inspector, SeverityTag } from './studio/inspector';

const statuses = { complete: 'Results ready', running: 'Scan in progress', cancelled: 'Scan cancelled', error: 'Scan interrupted' };
const views: Record<WorkView, string> = {
  audit: 'Audit', history: 'History', compare: 'Compare', sections: 'Sections', ignored: 'Preferences', live: 'Live', export: 'Export',
};

function Overview({ report, issues, high, pending, action, archived }: {
  report: Report; issues: number; high: number; pending: boolean; action: () => void; archived: boolean;
}) {
  const scanned = report.results.length;
  const total = report.planned.length;
  const captures = report.results.filter(result => result.screenshot).length;
  return <>
    <header className="audit-heading">
      <h1>Responsive audit</h1>
      <div className="audit-site"><strong>{report.name || report.hostname}</strong>
        <time dateTime={new Date(report.startedAt).toISOString()}>{new Date(report.startedAt).toLocaleString(undefined,
          { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</time></div>
      <div className="audit-progress" role="status">
        <div><span>Scan status</span><strong>{scanned}/{total}</strong></div>
        <div className="audit-segments" aria-hidden="true">
          {report.planned.map((size, index) => <i key={dimensionsKey(size)} data-done={index < scanned} />)}
        </div>
        <span className={`audit-progress-label ${report.status}`}>{report.status === 'complete' ? 'Completed' :
          report.active ? `Testing ${dimensionsKey(report.active)}` : statuses[report.status]}</span>
      </div>
      <button className="studio-utility" disabled={pending} onClick={action}>
        {archived ? 'Close saved scan' : report.status === 'running' ? 'Cancel scan' : 'Clear results'}
      </button>
    </header>
    {report.message && <p className="studio-message" role="status">{report.message}</p>}
    {report.historyError && <p className="studio-message" role="alert">{report.historyError}</p>}
    <dl className="studio-stats" aria-label="Scan summary">
      <div><dt>Viewports scanned</dt><dd>{scanned}/{total}</dd></div>
      <div><dt>Unique findings</dt><dd>{issues}</dd></div>
      <div><dt>High severity findings</dt><dd className={high ? 'stat-high' : undefined}>{high}</dd></div>
      <div><dt>Screenshots captured</dt><dd>{captures}/{total}</dd></div>
    </dl>
  </>;
}

function Breakpoints({ report, selected, goTo }: { report: Report; selected: number; goTo: (index: number) => void }) {
  return <nav className="studio-breakpoints" aria-label="Breakpoints">
    <h2>Breakpoints <span>({report.planned.length})</span></h2>
    <div className="studio-breakpoint-list">{report.planned.map(size => {
      const index = report.results.findIndex(entry => dimensionsKey(entry) === dimensionsKey(size));
      const entry = report.results[index];
      const actual = entry?.actual ?? size;
      const capture = entry?.screenshot ? 'Screenshot ready' : entry?.screenshotNote ? 'Capture unavailable' :
        entry ? 'No screenshot' : 'Awaiting scan';
      return <button key={dimensionsKey(size)} className="studio-breakpoint"
        aria-label={`Viewport ${dimensionsKey(actual)}. ${capture}`} title={capture}
        aria-pressed={index === selected} disabled={index < 0} onClick={() => goTo(index)}>
        <Icon name={deviceType(actual.width)} className={`breakpoint-icon ${deviceType(actual.width)}`} />
        <span><strong>{actual.width}</strong> × {actual.height}</span>
      </button>;
    })}</div>
  </nav>;
}

type Filters = { severity: Severity | ''; category: Category | '' };

function FindingsDock({ matches, count, filters, onFilter, selected, choose, truncated }: {
  matches: Match[]; count: number; filters: Filters; onFilter: (change: Filters) => void;
  selected?: Match; choose: (match: Match) => void; truncated: boolean;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const list = dock.current;
    const card = active.current;
    if (!list || !card) return;
    const rect = card.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (rect.left < bounds.left) list.scrollBy({ left: rect.left - bounds.left - 3 });
    else if (rect.right > bounds.right) list.scrollBy({ left: rect.right - bounds.right + 3 });
  }, [selected?.group.key]);
  return <section className="studio-dock" aria-labelledby="studio-findings-title">
    <div className="dock-controls">
      <h2 id="studio-findings-title">Findings <span>({matches.length})</span></h2>
      <div className="dock-filters">
        <label><span className="studio-sr">Severity</span>
          <select value={filters.severity} onChange={event => onFilter({ ...filters, severity: event.target.value as Filters['severity'] })}>
            <option value="">All severities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
          </select></label>
        <label><span className="studio-sr">Category</span>
          <select value={filters.category} onChange={event => onFilter({ ...filters, category: event.target.value as Filters['category'] })}>
            <option value="">All categories</option>
            {Object.entries(categories).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
      </div>
      {truncated && <p className="dock-limit">Scan limit reached</p>}
    </div>
    {matches.length ? <div className="studio-finding-list" ref={dock}>
      {matches.map(match => <button className="studio-finding" key={match.group.key}
        ref={selected?.group.key === match.group.key ? active : undefined} aria-pressed={selected?.group.key === match.group.key} onClick={() => choose(match)}>
        <Icon name={match.occurrence.finding.category} />
        <span className="dock-finding-title"><strong>{categories[match.occurrence.finding.category]}</strong>
          <span>{match.group.occurrences.length} {match.group.occurrences.length === 1 ? 'viewport' : 'viewports'}</span></span>
        <SeverityTag severity={match.occurrence.finding.severity} />
      </button>)}
    </div> : <div className="dock-empty">{count ? <>
      <span>No findings match these filters.</span>
      <button className="studio-utility" onClick={() => onFilter({ severity: '', category: '' })}>Reset filters</button>
    </> : 'No issues detected at this viewport.'}</div>}
  </section>;
}

function Results({ report, pending, action, archived, focus, resetFocus, ignore }: {
  report: Report; pending: boolean; action: () => void; archived: boolean;
  focus?: { section: PageSection; viewport: number }; resetFocus: () => void;
  ignore?: (finding: Finding, kind: SuppressionKind) => Promise<void>;
}) {
  const [pickedViewport, setViewport] = useState(focus?.viewport);
  const firstCapture = report.results.findIndex(entry => entry.screenshot);
  const viewport = pickedViewport ?? Math.max(0, firstCapture);
  const [filters, setFilters] = useState<Filters>({ severity: '', category: '' });
  const [selectedKey, setSelectedKey] = useState('');
  const groups = useMemo(() => groupFindings(report), [report]);
  const result = report.results[viewport];
  const matches = useMemo(() => groups.flatMap(group => {
    const occurrences = focus ? group.occurrences.filter(item => item.finding.sectionId === focus.section.id) : group.occurrences;
    const occurrence = occurrences.find(item => item.breakpoint === viewport);
    return occurrence &&
      (!filters.severity || occurrence.finding.severity === filters.severity) &&
      (!filters.category || occurrence.finding.category === filters.category) ? [{ group: { ...group, occurrences }, occurrence }] : [];
  }), [groups, viewport, filters, focus]);
  const selected = matches.find(({ group }) => group.key === selectedKey) ?? matches[0];

  return <>
    <Overview report={report} issues={groups.length} high={groups.filter(group => group.severity === 'high').length}
      pending={pending} action={action} archived={archived} />
    <Breakpoints report={report} selected={viewport} goTo={setViewport} />
    {focus && <div className="work-focus">Section <strong>{focus.section.name}</strong>
      <button className="studio-utility" onClick={resetFocus}>Show all sections</button></div>}
    {result ? <div className="diagnostic-studio">
      <div className="studio-left">
        <Canvas key={dimensionsKey(result)} report={report} result={result} matches={matches} selected={selected}
          choose={group => setSelectedKey(group.key)} hostname={report.hostname} screenshots={report.screenshots} />
        <FindingsDock matches={matches} count={result.findings.filter(finding => !finding.suppressed &&
          (!focus || focus.section.id === finding.sectionId)).length} filters={filters} onFilter={setFilters}
          selected={selected} choose={match => setSelectedKey(match.group.key)} truncated={result.truncated} />
      </div>
      <Inspector key={selected ? selected.group.key + ':' + viewport : 'empty'} report={report}
        selection={selected} goTo={setViewport} ignore={ignore} />
    </div> : <div className="studio-no-report">
      <Icon name="image" /><h2>{report.status === 'running' ? 'Waiting for the first viewport' : 'No completed viewports'}</h2>
      <p>{report.status === 'running' ? 'Screenshots and findings will appear as each viewport completes.' :
        'Open Responsive Doctor on the website to run another scan.'}</p>
    </div>}
  </>;
}

export function Dashboard() {
  const { report, ready } = useReport();
  const [view, setView] = useState<WorkView>(location.hash === '#live' ? 'live' : 'audit');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [saved, setSaved] = useState<Report>();
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const [pair, setPair] = useState<{ before?: Report; after?: Report }>({});
  const [exportPair, setExportPair] = useState(false);
  const [focused, setFocus] = useState<{ scanId: string; section: PageSection; viewport: number }>();
  const displayed = saved ?? report;
  const origin = displayed?.pageUrl && URL.canParse(displayed.pageUrl) ? new URL(displayed.pageUrl).origin : undefined;
  const [prefs, setPrefs] = useState<{ origin: string; value: SiteSettings }>();
  const settings = origin && prefs?.origin === origin ? prefs.value : defaultSiteSettings;

  async function refresh() { setRows(await listHistory()); }
  useEffect(() => {
    let active = true;
    void listHistory().then(value => { if (active) setRows(value); }, failure => {
      if (active) setError(failure.message);
    }).finally(() => { if (active) setLoadingHistory(false); });
    return () => { active = false; };
  }, [report?.id, report?.status, view === 'history' || view === 'compare']);
  useEffect(() => {
    if (!origin) return;
    let active = true;
    void readSiteSettings(origin).then(value => { if (active) setPrefs({ origin, value }); }, failure => {
      if (active) setError(failure.message);
    });
    return () => { active = false; };
  }, [origin]);
  useEffect(() => {
    let active = true;
    setPair({});
    if (!before || !after) return;
    void Promise.all([loadHistory(before), loadHistory(after)]).then(([left, right]) => {
      if (!left || !right) throw new Error('One of the selected scans is no longer available.');
      if (active) setPair({ before: left.report, after: right.report });
    }).catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [before, after]);

  const current = useMemo(() => {
    if (!report || !settings.exclusions.some(item => item.issue)) return report;
    const exclusions = new Map(settings.exclusions.filter(item => item.issue).map(item => [item.issue, item.kind]));
    return { ...report, results: report.results.map(result => ({ ...result, findings: result.findings.map(finding => {
      const kind = exclusions.get(issueKey(finding));
      return kind ? { ...finding, suppressed: kind } : finding;
    }) })) };
  }, [report, settings]);
  const activeReport = saved ?? current;
  const focus = focused?.scanId === activeReport?.id ? focused : undefined;
  const responsiveScore = activeReport && score(activeReport.results);

  function navigate(next: WorkView) {
    setView(next);
    setError('');
    if (next === 'export') setExportPair(view === 'compare');
  }
  async function saveSettings(value: SiteSettings) {
    if (!origin) throw new Error('The website is unavailable.');
    await send({ type: 'site-settings', origin, settings: value });
    setPrefs({ origin, value });
  }
  async function ignore(finding: Finding, kind: SuppressionKind) {
    const key = issueKey(finding);
    await saveSettings({ ...settings, exclusions: [...settings.exclusions.filter(item => item.issue !== key),
      { id: crypto.randomUUID(), issue: key, kind }] });
  }
  async function open(id: string) {
    const record = await loadHistory(id);
    if (!record) throw new Error('The saved scan is no longer available.');
    setSaved(record.report);
    setFocus(undefined);
    navigate('audit');
  }
  function deleted(id?: string) {
    if (!id || saved?.id === id) { setSaved(undefined); setFocus(undefined); }
    if (!id || before === id) setBefore('');
    if (!id || after === id) setAfter('');
  }
  async function action(type: 'cancel' | 'clear') {
    setError('');
    setPending(true);
    try { await send({ type }); }
    catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }

  return <div className="studio-app">
    <header className="studio-top">
      <div className="studio-brand"><BrandMark /><strong>Responsive Doctor</strong></div>
      {displayed && <div className="studio-session">{saved ? 'Saved scan' : 'Session'} <code>{displayed.id.slice(0, 8).toUpperCase()}</code></div>}
      {displayed && <span className={`studio-top-status ${displayed.status}`}>{displayed.status === 'complete' && <Icon name="check" />}
        {statuses[displayed.status]}</span>}
    </header>
    <div className="work-toolbar">
      <nav aria-label="Dashboard views">{(Object.entries(views) as [WorkView, string][]).map(([value, label]) =>
        <button key={value} aria-current={view === value ? 'page' : undefined} onClick={() => navigate(value)}>{label}</button>)}</nav>
      {responsiveScore !== undefined && <span className="work-score"><span>Responsive score</span>
        <strong aria-label={`Responsive score ${responsiveScore} out of 100`}>{responsiveScore}/100</strong></span>}
    </div>
    <main className="studio-main">
      {error && <p className="studio-message" role="alert">{error}</p>}
      {view === 'audit' && (activeReport ? <Results key={activeReport.id + (focus?.section.id ?? '')} report={activeReport}
        pending={pending} archived={!!saved} focus={focus} resetFocus={() => setFocus(undefined)}
        ignore={origin && prefs?.origin === origin && !saved ? ignore : undefined} action={() => {
          if (saved) { setSaved(undefined); setFocus(undefined); }
          else void action(activeReport.status === 'running' ? 'cancel' : 'clear');
        }} /> :
        <><header className="audit-heading"><h1>Responsive audit</h1></header>
          <div className="studio-no-report"><Icon name="image" /><h2>{ready ? 'No scan yet' : 'Loading scan results…'}</h2>
            {ready && <p>Open Responsive Doctor from the browser toolbar on the website you want to check.</p>}</div></>)}
      {view === 'history' && <HistoryPanel rows={rows} loading={loadingHistory} current={report} refresh={refresh} open={open}
        compare={id => {
          const chosen = rows.find(row => row.id === id);
          const candidates = rows.filter(row => row.id !== id && row.pageUrl === chosen?.pageUrl);
          const newer = candidates.find(row => row.startedAt >= (chosen?.startedAt ?? Infinity));
          setBefore(newer ? id : candidates[0]?.id ?? id);
          setAfter(newer?.id ?? (candidates.length ? id : ''));
          navigate('compare');
        }} deleted={deleted} />}
      {view === 'compare' && <ComparisonPanel rows={rows} before={before} after={after} setBefore={setBefore} setAfter={setAfter}
        beforeReport={pair.before} afterReport={pair.after} exportPair={() => navigate('export')} />}
      {view === 'sections' && <SectionsPanel key={activeReport?.id} report={activeReport} inspect={(section, viewport) => {
        if (activeReport) { setFocus({ scanId: activeReport.id, section, viewport }); navigate('audit'); }
      }} />}
      {view === 'ignored' && <IgnoredPanel key={origin} origin={origin} report={activeReport} settings={settings} save={saveSettings} />}
      {view === 'live' && <LivePanel report={report} />}
      {view === 'export' && <ExportPanel report={activeReport} before={pair.before} after={pair.after} compareDefault={exportPair} />}
    </main>
  </div>;
}
