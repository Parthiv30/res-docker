import { useState } from 'react';
import { categories, dimensionsKey, type Finding, type Report, type Severity, type SuppressionKind } from '../../model';
import type { Group, Occurrence } from '../groups';
import { send } from '../shared';
import { position, union } from './geometry';
import { Icon } from './icons';

export function SeverityTag({ severity }: { severity: Severity }) {
  return <span className={`studio-severity ${severity}`}><i aria-hidden="true" />{severity} severity</span>;
}

function Copy({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch { setStatus('Copy unavailable'); }
  }
  return <><button className="studio-copy" aria-label={label} title={label} onClick={() => void copy()}>
    <Icon name={status === 'Copied' ? 'check' : 'copy'} />
  </button><span className="studio-sr" role="status">{status}</span></>;
}

function Measurements({ finding }: { finding: Finding }) {
  const { box, overlapBoxes: pair } = finding;
  const overlap = finding.category === 'overlap';
  const unit = (key: string, value: string | number) => key.endsWith('(%)') ? value + '%' :
    key.endsWith('(px)') ? value + ' px' : String(value);
  const evidence = Object.entries(finding.measurements);
  const bounds = pair ? union(union(pair.primary, pair.related), box) : box;
  const total = { ...bounds, width: Math.max(1, bounds.width), height: Math.max(1, bounds.height) };

  return <section className="studio-measurements" aria-label="Measurements">
    <div className="studio-diagram">
      <div className="studio-diagram-width">{box.width} px</div>
      <div className="studio-diagram-body">
        <div className="studio-diagram-height">{box.height} px</div>
        <div className="studio-diagram-scale" style={{ aspectRatio: total.width / total.height, width: `min(calc(100% - 38px), ${94 * total.width / total.height}px)` }}>
          {pair && <>
            <div className="studio-diagram-box box-a" style={position(pair.primary, total)}>A</div>
            <div className="studio-diagram-box box-b" style={position(pair.related, total)}>B</div>
          </>}
          <div className={'studio-diagram-box ' + (overlap ? 'intersection' : 'box-a')} style={position(box, total)} />
        </div>
      </div>
      <p>{pair ? 'Element bounds and intersection' : overlap ? 'Recorded intersection' : 'Measured finding bounds'}</p>
    </div>
    <dl>{evidence.map(([key, value]) =>
      <div key={key}><dt>{key.replace(/ \((?:px|%)\)$/, '')}</dt><dd>{unit(key, value)}</dd></div>)}</dl>
  </section>;
}

function CodeBlock({ lines }: { lines: string[] }) {
  return <pre className="studio-code"><code>{lines.map((line, index) => {
    const property = /^(\s*)([\w-]+)(\s*:)(.*?)(;?)$/.exec(line);
    return <span className="code-line" key={index}><span className="code-number" aria-hidden="true">{index + 1}</span>
      {property ? <span>{property[1]}<span className="code-property">{property[2]}</span>{property[3]}
        <span className="code-value">{property[4]}</span>{property[5]}</span> :
        <span className={line.trim().startsWith('/*') ? 'code-comment' : undefined}>{line || ' '}</span>}
    </span>;
  })}</code></pre>;
}

export function Inspector({ report, selection, goTo, ignore }: {
  report: Report; selection?: { group: Group; occurrence: Occurrence }; goTo: (index: number) => void; ignore?: (issue: Finding, kind: SuppressionKind) => Promise<void>;
}) {
  const [tab, setTab] = useState<'computed' | 'fix'>('fix');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState<SuppressionKind>('intentional');
  if (!selection) return <aside className="studio-inspector inspector-empty" aria-label="Finding inspector">
    <Icon name="locate" /><h2>Finding inspector</h2>
    <p>Select a finding to review its measurements, selectors, and suggested fix.</p>
  </aside>;
  const { group, occurrence: { finding, breakpoint, index } } = selection;
  const computed = Object.entries(finding.css).map(([name, value]) => `${name}: ${value};`);
  const lines = tab === 'computed' ? computed : finding.fix.split('\n');

  async function locate() {
    setPending(true);
    setNotice('');
    try {
      await send({ type: 'locate', reportId: report.id, breakpoint, finding: index });
      setNotice('Highlighted in the scanned tab.');
    } catch (error) { setNotice((error as Error).message); }
    finally { setPending(false); }
  }

  return <aside className="studio-inspector" aria-labelledby="studio-finding-title">
    <header className="inspector-title"><h2 id="studio-finding-title">{categories[finding.category]}</h2><SeverityTag severity={finding.severity} /></header>
    <div className="inspector-body">
      <p className="inspector-description">{finding.description}</p>
      {finding.category === 'touch' && <p className="inspector-confidence">Design recommendation · Verify the clickable area and spacing.</p>}
      <div className="inspector-viewports"><strong>Affected viewports</strong>
        <div>{group.occurrences.map(({ breakpoint: entry }) => <button key={entry}
          aria-pressed={breakpoint === entry} onClick={() => goTo(entry)}>{dimensionsKey(report.results[entry])}</button>)}</div>
      </div>
      <Measurements finding={finding} />
      <div className="inspector-selectors">
        <div><span>{finding.related ? 'Element (A)' : 'Element'}</span><div><code title={finding.selector}>{finding.selector}</code>
          <Copy text={finding.selector} label="Copy element selector" /></div></div>
        {finding.related && <div><span>Overlapping element (B)</span><div><code title={finding.related}>{finding.related}</code>
          <Copy text={finding.related} label="Copy overlapping element selector" /></div></div>}
      </div>
      <button className="inspector-locate" disabled={pending || report.status === 'running'} onClick={() => void locate()}>
        <Icon name="locate" />{pending ? 'Locating…' : 'Locate on website'}</button>
      {notice && <p className="inspector-notice" role="status">{notice}</p>}
      <div className="inspector-code-tabs" role="group" aria-label="CSS information">
        <button aria-pressed={tab === 'computed'} onClick={() => setTab('computed')}>Computed CSS</button>
        <button aria-pressed={tab === 'fix'} onClick={() => setTab('fix')}>Suggested fix</button>
        <Copy text={lines.join('\n')} label={tab === 'computed' ? 'Copy computed CSS' : 'Copy suggested fix'} />
      </div>
      <CodeBlock lines={lines} />
      <p className="inspector-cause">{finding.cause}</p>
      {ignore && <form className="work-inline inspector-exclusion" onSubmit={event => {
        event.preventDefault();
        setPending(true);
        void ignore(finding, reason).catch(error => setNotice((error as Error).message)).finally(() => setPending(false));
      }}><label><span className="studio-sr">Exclusion reason</span><select value={reason}
        onChange={event => setReason(event.target.value as SuppressionKind)}>
        <option value="intentional">Intentional design</option><option value="false-positive">False positive</option>
        <option value="ignored">Ignore this finding</option></select></label>
        <button disabled={pending || report.status === 'running'}>Save exclusion</button></form>}
      <p className="inspector-confidence">Detection confidence <strong>{finding.confidence}</strong></p>
    </div>
  </aside>;
}
