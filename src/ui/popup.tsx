import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { dimensionsKey, normalizedSizes, preset, summarize, supportedUrl, widths,
  type Dimensions, type ScanInput, type ScanStatus } from '../model';
import { Brand, send, Status, useReport } from './shared';

type Controls = {
  hostname?: string;
  ready: boolean;
  status?: ScanStatus;
  onStart: (options: ScanInput) => Promise<void>;
  onCancel?: () => Promise<void>;
  onLive?: () => Promise<void>;
  onDashboard: () => Promise<void>;
  onClose?: () => void;
  appearance?: ReactNode;
};

export function ScanControls({ hostname, ready, status, onStart, onCancel, onDashboard, onClose, appearance, onLive }: Controls) {
  const [selected, setSelected] = useState<number[]>([...widths]);
  const [custom, setCustom] = useState<Dimensions[]>([]);
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [screenshots, setScreenshots] = useState(false);
  const [saveHistory, setSaveHistory] = useState(false);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const scanning = status?.status === 'running';
  const count = selected.length + custom.length;

  function add(event: FormEvent) {
    event.preventDefault();
    try {
      const sizes = normalizedSizes([...custom, { width: Number(width), height: Number(height) }]);
      normalizedSizes([...selected.map(preset), ...sizes]);
      setCustom(sizes);
      setWidth('');
      setHeight('');
      setError('');
    } catch (error) { setError((error as Error).message); }
  }

  async function start() {
    setPending(true);
    setError('');
    setCancelling(false);
    try {
      const sizes = normalizedSizes([...selected.map(preset), ...custom]);
      await onStart({ sizes, screenshots, saveHistory });
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  }

  async function cancel() {
    if (!onCancel) return;
    setCancelling(true);
    try { await onCancel(); }
    catch (error) {
      setError((error as Error).message);
      setCancelling(false);
    }
  }

  async function dashboard() {
    try { await onDashboard(); }
    catch (error) { setError((error as Error).message); }
  }

  return <main className="popup" aria-label="Responsive Doctor scan controls">
    <header className="popup-header">
      <Brand detail={hostname || (ready ? 'No scannable tab' : 'Checking tab…')} />
      {onClose && <button className="icon-button" aria-label="Close scan controls" title="Close" onClick={onClose}>×</button>}
    </header>
    {status && <Status report={status} />}
    {ready && !hostname && <p className="notice">Open a website or localhost to scan it.</p>}
    <fieldset disabled={scanning || pending} aria-label="Viewport settings">
      <div className="control-heading">
        <div><h2>Viewport widths</h2><span className="unit">CSS pixels</span></div>
        <button className="text-button" onClick={() => setSelected(selected.length === widths.length ? [] : [...widths])}>
          {selected.length === widths.length ? 'Clear all' : 'Select all'}
        </button>
      </div>
      <div className="width-grid">{widths.map(value => <button key={value} className="width-chip" aria-pressed={selected.includes(value)}
        onClick={() => setSelected(previous => previous.includes(value) ? previous.filter(w => w !== value) : [...previous, value])}>{value}</button>)}</div>
      <form className="custom-size" onSubmit={add}>
        <label>Width<input type="number" min="240" max="2560" value={width} onChange={event => setWidth(event.target.value)} placeholder="414" required /></label>
        <label>Height<input type="number" min="240" max="1600" value={height} onChange={event => setHeight(event.target.value)} placeholder="896" required /></label>
        <button className="button secondary" type="submit"><span aria-hidden="true">+</span> Add size</button>
      </form>
      {custom.length > 0 && <div className="custom-chips">{custom.map(size =>
        <button className="width-chip" aria-pressed="true" key={dimensionsKey(size)}
          aria-label={`Remove ${dimensionsKey(size)}`} onClick={() => setCustom(custom.filter(item => item !== size))}>
          {dimensionsKey(size)} <span aria-hidden="true">×</span></button>)}</div>}
    </fieldset>
    <label className="capture">
      <span><strong>Capture screenshots</strong><small>Enable only on pages without sensitive information.</small></span>
      <input type="checkbox" role="switch" disabled={scanning || pending} checked={scanning ? status.screenshots === true : screenshots}
        onChange={event => setScreenshots(event.target.checked)} />
    </label>
    <label className="capture">
      <span><strong>Save to local history</strong><small>Retains this report and any captured images after restart.</small></span>
      <input type="checkbox" role="switch" disabled={scanning || pending} checked={saveHistory}
        onChange={event => setSaveHistory(event.target.checked)} />
    </label>
    {appearance}
    {onLive && hostname && !scanning && <button className="button secondary" disabled={pending} onClick={() => {
      setPending(true);
      void onLive().catch(error => setError((error as Error).message)).finally(() => setPending(false));
    }}>Start live monitoring</button>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <footer className="popup-actions">
      {scanning ? <button className="button primary" disabled={cancelling || !onCancel} onClick={() => void cancel()}>{cancelling ? 'Cancelling…' : onCancel ? 'Cancel scan' : 'Scan in progress'}</button> :
        <button className="button primary" disabled={!ready || !hostname || pending || !count}
          onClick={() => void start()}>{pending ? 'Starting…' : <><span>Run scan</span><span className="button-count" aria-label={`${count} viewports`}>{count}</span></>}</button>}
      <button onClick={() => void dashboard()} className="button secondary">Dashboard <span aria-hidden="true">↗</span></button>
    </footer>
  </main>;
}

export function Popup() {
  const { report, ready } = useReport();
  const choseSurface = useRef(false);
  const [tab, setTab] = useState<ChromeTabs.Tab | null>();
  useEffect(() => {
    void chrome.tabs.query({ active: true, currentWindow: true })
      .then(([active]) => setTab(active ?? null), () => setTab(null));
  }, []);

  // During a scan, keep controls in the browser popup so they never enter a screenshot.
  useEffect(() => {
    if (!ready || tab === undefined || choseSurface.current) return;
    choseSurface.current = true;
    if (tab?.id === undefined || !supportedUrl(tab.url) || report?.status === 'running') return;
    void chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['floating.js'] })
      .then(() => window.close(), () => {});
  }, [ready, tab, report]);

  const hostname = supportedUrl(tab?.url) ? new URL(tab!.url!).hostname : undefined;
  const status = report?.status === 'running' || report?.tabId === tab?.id && report?.hostname === hostname
    ? summarize(report) : undefined;
  return <ScanControls hostname={hostname} ready={ready && tab !== undefined} status={status}
    onStart={async options => { if (tab?.id !== undefined) await send({ type: 'start', tabId: tab.id, options }); }}
    onCancel={() => send({ type: 'cancel' })}
    onDashboard={async () => { await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }); }} />;
}
