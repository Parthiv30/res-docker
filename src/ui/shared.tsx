import { useEffect, useState } from 'react';
import { REPORT, type Report, type Request, type Reply, type ScanStatus } from '../model';

export function useReport() {
  const [report, setReport] = useState<Report>();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    let changed = false;
    const update: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area !== 'session' || !(REPORT in changes)) return;
      changed = true;
      setReport(changes[REPORT].newValue as Report | undefined);
      setReady(true);
    };
    chrome.storage.onChanged.addListener(update);
    void chrome.storage.session.get(REPORT).then(data => {
      if (current && !changed) setReport(data[REPORT] as Report | undefined);
    }).finally(() => { if (current) setReady(true); });
    return () => {
      current = false;
      chrome.storage.onChanged.removeListener(update);
    };
  }, []);
  return { report, ready };
}

export async function send(request: Request) {
  const reply = await chrome.runtime.sendMessage(request) as Reply;
  if (!reply?.ok) throw new Error(reply?.error ?? 'The extension did not respond.');
}

export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><span className="brand-viewport" /></span>;
}

export function Brand({ detail }: { detail?: string }) {
  return <div className="brand"><BrandMark />
    <div className="brand-text"><strong>Responsive Doctor</strong>
      {detail && <span className="host" title={detail}>{detail}</span>}</div>
  </div>;
}

export function Status({ report }: { report: ScanStatus }) {
  return <div className="status" data-status={report.status} role="status">
    <div className="status-line">
      <strong><span className="status-dot" aria-hidden="true" />{report.status === 'running' ? (report.active ? `Testing ${report.active.width} × ${report.active.height}` : 'Preparing viewport…') :
        { complete: 'Scan complete', cancelled: 'Scan cancelled', error: 'Scan interrupted' }[report.status]}</strong>
      <span className="status-count">{report.done} / {report.total}</span>
    </div>
    {report.status === 'running' && <progress aria-label="Breakpoints scanned" value={report.done} max={report.total} />}
    {report.message && <p className="status-message">{report.message}</p>}
  </div>;
}
