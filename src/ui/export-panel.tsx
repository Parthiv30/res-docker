import { useState } from 'react';
import type { Report } from '../model';
import { compareScans } from '../phase2/compare';
import { comparisonHtml, comparisonSummary, comparisonText, prepareExport, reportHtml, reportMarkdown, standaloneReport,
  type ExportFormat } from '../phase2/report';
import { scanLabel, useTask } from './phase-tools';
import printStyle from './print.css?inline';

function download(filename: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const file = document.createElement('a');
  file.href = url;
  file.download = filename;
  document.body.append(file);
  file.click();
  file.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function createPrintWindow() {
  const key = crypto.randomUUID();
  const channel = new BroadcastChannel('responsive-doctor-print:' + key);
  let ready = false;
  let markup: string | undefined;
  const timer = setTimeout(() => channel.close(), 25_000);
  function flush() {
    if (!ready || !markup) return;
    channel.postMessage({ type: 'page', markup });
    close();
  }
  function close() { clearTimeout(timer); channel.close(); }
  channel.onmessage = ({ data }) => { if (data?.type === 'ready') { ready = true; flush(); } };
  const tab = window.open(chrome.runtime.getURL('print.html#' + key), '_blank');
  if (!tab) { close(); throw new Error('The browser blocked the print window. Allow it and try again.'); }
  return { deliver(content: string) { markup = content; flush(); }, cancel() { close(); tab.close(); } };
}

export function ExportPanel({ report, before, after, compareDefault }: {
  report?: Report; before?: Report; after?: Report; compareDefault: boolean;
}) {
  const [compare, setCompare] = useState(compareDefault && !!before && !!after);
  const [screenshots, setScreenshots] = useState(false);
  const [redact, setRedact] = useState(true);
  const { busy, feedback, run } = useTask();

  function start(format: ExportFormat) {
    void run(async () => {
      const source = compare ? before : report;
      if (!source?.results.length) throw new Error('Choose a scan with completed viewports.');
      const other = compare ? after : undefined;
      if (compare && !other) throw new Error('Choose before and after scans in Compare first.');
      const print = format === 'print' ? createPrintWindow() : undefined;
      try {
        const options = { screenshots, redact };
        const prepared = await prepareExport(source, options);
        const second = other ? await prepareExport(other, options) : undefined;
        const changes = other ? comparisonSummary(compareScans(source, other), redact) : undefined;
        const filename = changes ? 'responsive-doctor-comparison' : 'responsive-doctor-report';
        if (format === 'json') {
          download(filename + '.json', JSON.stringify(changes ? { comparison: changes, before: prepared, after: second } : prepared, null, 2), 'application/json');
        } else if (format === 'markdown') {
          const markdown = changes && second ? '# Responsive comparison\n\n' + comparisonText(changes) +
            '\n\n## Before\n\n' + reportMarkdown(prepared) + '\n\n## After\n\n' + reportMarkdown(second) : reportMarkdown(prepared);
          download(filename + '.md', markdown, 'text/markdown;charset=utf-8');
        } else {
          const html = changes && second ?
            comparisonHtml(changes) + reportHtml(prepared, 'Before') + reportHtml(second, 'After') : reportHtml(prepared);
          if (print) print.deliver(html);
          else download(filename + '.html', standaloneReport('Responsive Doctor report', html, printStyle), 'text/html;charset=utf-8');
        }
      } catch (error) { print?.cancel(); throw error; }
    }, format === 'print' ? 'The print view was opened.' : 'The report is ready to download.');
  }

  return <section className="work-panel">
    <header className="work-heading"><div><h1>Export reports</h1><p>Generate a local report or use the browser print dialog to save a PDF.</p></div></header>
    {feedback}
    <div className="work-controls">
      <label>Report<select value={compare ? 'comparison' : 'scan'} onChange={event => setCompare(event.target.value === 'comparison')}>
        <option value="scan">Current audit</option><option value="comparison" disabled={!before || !after}>Selected comparison</option>
      </select></label>
      <label className="work-check"><input type="checkbox" checked={redact} onChange={event => setRedact(event.target.checked)} /> Exclude website, selectors, and computed CSS</label>
      <label className="work-check"><input type="checkbox" checked={screenshots} onChange={event => setScreenshots(event.target.checked)} /> Include screenshot images</label>
    </div>
    <p className="work-muted">{compare && before && after ? scanLabel(before) + ' → ' + scanLabel(after) :
      report ? scanLabel(report) : 'Open a scan in Audit or History to export it.'}</p>
    {screenshots && <p className="work-muted">Screenshot images may include sensitive visible content even when diagnostic details are excluded.</p>}
    <div className="work-inline export-formats">
      {([['json', 'JSON'], ['markdown', 'Markdown'], ['html', 'Standalone HTML'], ['print', 'Print / PDF']] as const).map(([format, label]) =>
        <button disabled={busy || (compare ? !before || !after : !report?.results.length)} key={format}
          onClick={() => start(format)}>{label}</button>)}
    </div>
  </section>;
}
