import { useEffect, useMemo, useRef, useState } from 'react';
import { categories, dimensionsKey, type Category, type Report, type Severity } from '../model';
import { groupFindings } from './groups';
import { send, useReport } from './shared';
import { Canvas, type Match } from './studio/canvas';
import { deviceType, Icon } from './studio/icons';
import { Inspector, SeverityTag } from './studio/inspector';

const statuses = { complete: 'Results ready', running: 'Scan in progress', cancelled: 'Scan cancelled', error: 'Scan interrupted' };

function Overview({ report, issues, high, pending, action }: {
  report: Report; issues: number; high: number; pending: boolean; action: () => void;
}) {
  const scanned = report.results.length;
  const total = report.planned.length;
  const captures = report.results.filter(result => result.screenshot).length;
  return <>
    <header className="audit-heading">
      <h1>Responsive audit</h1>
      <div className="audit-site"><strong>{report.hostname}</strong>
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
        {report.status === 'running' ? 'Cancel scan' : 'Clear results'}
      </button>
    </header>
    {report.message && <p className="studio-message" role="status">{report.message}</p>}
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

function Results({ report, pending, action }: { report: Report; pending: boolean; action: () => void }) {
  const [pickedViewport, setViewport] = useState<number>();
  const firstCapture = report.results.findIndex(entry => entry.screenshot);
  const viewport = pickedViewport ?? Math.max(0, firstCapture);
  const [filters, setFilters] = useState<Filters>({ severity: '', category: '' });
  const [selectedKey, setSelectedKey] = useState('');
  const groups = useMemo(() => groupFindings(report), [report]);
  const result = report.results[viewport];
  const matches = useMemo(() => groups.flatMap(group => {
    const occurrence = group.occurrences.find(item => item.breakpoint === viewport);
    return occurrence && (!filters.severity || occurrence.finding.severity === filters.severity) &&
      (!filters.category || occurrence.finding.category === filters.category) ? [{ group, occurrence }] : [];
  }), [groups, viewport, filters]);
  const selected = matches.find(({ group }) => group.key === selectedKey) ?? matches[0];

  return <>
    <Overview report={report} issues={groups.length} high={groups.filter(group => group.severity === 'high').length}
      pending={pending} action={action} />
    <Breakpoints report={report} selected={viewport} goTo={setViewport} />
    {result ? <div className="diagnostic-studio">
      <div className="studio-left">
        <Canvas key={dimensionsKey(result)} result={result} matches={matches} selected={selected}
          choose={group => setSelectedKey(group.key)} hostname={report.hostname} screenshots={report.screenshots} />
        <FindingsDock matches={matches} count={result.findings.length} filters={filters} onFilter={setFilters}
          selected={selected} choose={match => setSelectedKey(match.group.key)} truncated={result.truncated} />
      </div>
      <Inspector key={selected ? selected.group.key + ':' + viewport : 'empty'} report={report}
        selection={selected} goTo={setViewport} />
    </div> : <div className="studio-no-report">
      <Icon name="image" /><h2>{report.status === 'running' ? 'Waiting for the first viewport' : 'No completed viewports'}</h2>
      <p>{report.status === 'running' ? 'Screenshots and findings will appear as each viewport completes.' :
        'Open Responsive Doctor on the website to run another scan.'}</p>
    </div>}
  </>;
}

export function Dashboard() {
  const { report, ready } = useReport();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function action(type: 'cancel' | 'clear') {
    setError('');
    setPending(true);
    try { await send({ type }); }
    catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }

  return <div className="studio-app">
    <header className="studio-top">
      <div className="studio-brand"><Icon name="brand" /><strong>Responsive Doctor</strong></div>
      {report && <div className="studio-session">Session <code>{report.id.slice(0, 8).toUpperCase()}</code></div>}
      {report && <span className={`studio-top-status ${report.status}`}>{report.status === 'complete' && <Icon name="check" />}
        {statuses[report.status]}</span>}
    </header>
    <main className="studio-main">
      {error && <p className="studio-message" role="alert">{error}</p>}
      {report ? <Results key={report.id} report={report} pending={pending}
        action={() => void action(report.status === 'running' ? 'cancel' : 'clear')} /> :
        <><header className="audit-heading"><h1>Responsive audit</h1></header>
          <div className="studio-no-report"><Icon name="image" /><h2>{ready ? 'No scan yet' : 'Loading scan results…'}</h2>
            {ready && <p>Open Responsive Doctor from the browser toolbar on the website you want to check.</p>}</div></>}
    </main>
  </div>;
}
