import probe from 'virtual:page-probe';
import { Connection } from './cdp';
import { controlLive, receiveLive, refreshLiveSettings, startLive } from './live';
import type { LiveReading } from '../phase2/live-protocol';
import { readSiteSettings, writeSiteSettings } from '../phase2/settings';
import { clearHistory, loadHistory, saveHistory } from '../phase2/history';
import { capturePage } from './capture';
import { expandDeferredLayout, restoreDeferredLayout, warmPage } from './full-page';
import { dimensionsKey, normalizedSizes, REPORT, supportedUrl, type Breakpoint,
  screenshotId, storedPageUrl, summarize, type ScanSource, type PanelReply, type PanelRequest, type Report, type Reply, type Request, type ScanInput } from '../model';

type Job = {
  report: Report;
  connection: Connection;
  cancelled: boolean;
  disconnected: boolean;
  origin: string;
  expectedPage?: string;
};
type DocumentRef = ScanSource;
const SOURCE = 'source';

let job: Job | undefined;
let busy = false;

const saveScroll = `(() => {
  const x = scrollX;
  const y = scrollY;
  const containers = [];
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT);
  let element = walker.currentNode;
  for (let i = 0; element && i < 5500; i++, element = walker.nextNode()) {
    if (element.scrollTop || element.scrollLeft) {
      containers.push([element, element.scrollLeft, element.scrollTop]);
    }
  }
  globalThis.responsiveDoctorRestoreScroll = () => {
    delete globalThis.responsiveDoctorRestoreScroll;
    scrollTo({ left: x, top: y, behavior: 'instant' });
    for (const [element, left, top] of containers) {
      if (element.isConnected) element.scrollTo({ left, top, behavior: 'instant' });
    }
  };
})()`;
const restoreScroll = 'globalThis.responsiveDoctorRestoreScroll?.()';

const settle = `(async () => {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  await Promise.race([document.fonts.ready, delay(350)]);
  scrollTo({left: 0, top: 0, behavior: 'instant'});
  await delay(150);
  await Promise.race([new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))), delay(220)]);
})()`;

const errorText = (error: unknown) => error instanceof Error ? error.message : 'Chrome could not complete this action.';
const replies = (error: unknown): Reply => ({ ok: false, error: errorText(error) });
const save = (report: Report) => chrome.storage.session.set({ [REPORT]: report });
const readReport = async () => (await chrome.storage.session.get(REPORT))[REPORT] as Report | undefined;

async function clear() {
  const report = await readReport();
  const images = report?.results.map((_, index) => screenshotId(report.id, index)) ?? [];
  await chrome.storage.session.remove([REPORT, SOURCE, ...images]);
}

function check(job: Job) {
  if (job.disconnected) throw new Error('Chrome disconnected the debugger. The tab may have closed or another debugger took over.');
  if (job.cancelled) throw new Error('Scan cancelled.');
}

async function checkDocument(job: Job, source: DocumentRef) {
  check(job);
  const frame = await job.connection.frame();
  if (frame.loaderId !== source.loaderId || frame.id !== source.id || frame.securityOrigin !== source.origin ||
      (frame.url && source.pageUrl && storedPageUrl(frame.url) !== source.pageUrl)) {
    throw new Error('The page navigated during the scan. Open the extension on the new page to scan it.');
  }
  check(job);
}

async function run(job: Job, screenshots: boolean) {
  const { report, connection } = job;
  let source: DocumentRef | undefined;
  let savedScroll = false;
  let emulated = false;
  let layoutExpanded = false;
  let imageBudget = 4_000_000;
  try {
    check(job);
    await connection.attach();
    check(job);
    const frame = await connection.frame();
    if (frame.securityOrigin !== job.origin) throw new Error('The tab changed before the scan started.');
    const pageUrl = frame.url && supportedUrl(frame.url) ? storedPageUrl(frame.url) : report.pageUrl;
    if (job.expectedPage && pageUrl !== job.expectedPage) throw new Error('The saved page redirected to a different address.');
    report.pageUrl = pageUrl;
    source = { id: frame.id, loaderId: frame.loaderId, origin: frame.securityOrigin, pageUrl };
    await connection.createWorld(frame.id);
    if (frame.url) report.pageTitle = await connection.evaluate<string>('document.title.slice(0, 180)');
    await connection.evaluate(saveScroll);
    savedScroll = true;
    await chrome.storage.session.set({ [SOURCE]: source });

    const settings = await readSiteSettings(job.origin);
    const expression = probe + '\nResponsiveDoctorProbe.measure(' + JSON.stringify(settings) + ')';
    for (const size of report.planned) {
      await checkDocument(job, source);
      report.active = size;
      await save(report);
      check(job);
      emulated = true;
      const applyViewport = (width: number, height: number) =>
        connection.send('Emulation.setDeviceMetricsOverride', {
          width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height,
        });
      await applyViewport(size.width, size.height);
      await connection.send('Emulation.setTouchEmulationEnabled', { enabled: size.width <= 768, maxTouchPoints: 1 });
      await connection.evaluate(settle, true);
      const actual = await connection.evaluate<{ width: number; height: number }>('({width: innerWidth, height: innerHeight})');
      if (actual.width > 0 && actual.height > 0 && dimensionsKey(actual) !== dimensionsKey(size)) {
        await checkDocument(job, source);
        // Chrome can apply device metrics in DIPs when the page zoom is non-default.
        await applyViewport(Math.round(size.width ** 2 / actual.width), Math.round(size.height ** 2 / actual.height));
        await connection.evaluate(settle, true);
      }
      await checkDocument(job, source);
      await connection.evaluate(warmPage, true);
      await checkDocument(job, source);
      layoutExpanded = true;
      await connection.evaluate(expandDeferredLayout);
      const result = { ...size, ...await connection.evaluate<Omit<Breakpoint, 'width' | 'height'>>(expression) };
      await checkDocument(job, source);
      if (dimensionsKey(result.actual) !== dimensionsKey(size)) {
        throw new Error('Chrome could not apply the requested viewport ' + dimensionsKey(size) + '.');
      }
      if (screenshots) {
        const index = report.results.length;
        const allowance = Math.floor(imageBudget / (report.planned.length - index));
        const shot = await capturePage(connection, size, result.scrollOffset ?? { x: 0, y: 0 }, allowance, () => checkDocument(job, source!));
        await checkDocument(job, source);
        if ('data' in shot) {
          const key = screenshotId(report.id, index);
          try {
            await chrome.storage.session.set({ [key]: shot.data });
            imageBudget -= shot.data.length;
            result.screenshot = key;
            result.captureBounds = shot.bounds;
            result.maskedSurfaces = shot.masked;
          } catch {
            result.screenshotNote = 'The browser could not save this screenshot to local session storage.';
          }
        } else result.screenshotNote = shot.note;
      }
      await connection.evaluate(restoreDeferredLayout);
      layoutExpanded = false;
      report.results.push(result);
      delete report.active;
      await save(report);
    }
    check(job);
    report.status = 'complete';
  } catch (error) {
    report.status = job.cancelled ? 'cancelled' : 'error';
    report.message = errorText(error);
  } finally {
    delete report.active;
    if (connection.attached) {
      try {
        if (layoutExpanded) await connection.evaluate(restoreDeferredLayout).catch(() => {});
        if (emulated) {
          await connection.send('Emulation.clearDeviceMetricsOverride');
          await connection.send('Emulation.setTouchEmulationEnabled', { enabled: false });
        }
        if (savedScroll && source && (await connection.frame()).loaderId === source.loaderId) {
          await connection.evaluate(restoreScroll);
        }
      } catch {
        report.message ??= 'Chrome detached before the page scroll position could be restored.';
      } finally {
        try { await connection.detach(); } catch {
          report.message ??= 'Chrome ended the debugger connection during cleanup.';
        }
      }
    } else if (emulated && job.disconnected) {
      report.message = 'Chrome disconnected the debugger. The original scroll position may have changed.';
    }
    try {
      if (report.configuration?.saveHistory && report.results.length) {
        try { await saveHistory(report, source); }
        catch { report.historyError = 'The scan is available for this session. Local history could not save it.'; }
      }
      await save(report);
    } finally { finish(job); }
  }
}

function finish(completed: Job) {
  if (job === completed) {
    job = undefined;
    busy = false;
  }
}

async function start(tabId: number, options: ScanInput, expectedPage?: string) {
  if (busy) throw new Error('A scan or inspection is already in progress.');
  if (!Number.isInteger(tabId) || !options || typeof options.screenshots !== 'boolean') throw new Error('Invalid scan request.');
  const planned = normalizedSizes(options.sizes);
  busy = true;
  try {
    const [tab, active] = await Promise.all([chrome.tabs.get(tabId),
      chrome.tabs.query({ active: true, currentWindow: true })]);
    if (active[0]?.id !== tabId || !supportedUrl(tab.url ?? expectedPage)) {
      throw new Error('Open a regular website or localhost in the active tab.');
    }
    if (tab.pendingUrl || tab.status === 'loading') throw new Error('Wait for the page to finish loading and try again.');
    const url = new URL((tab.url ?? expectedPage)!);
    if (expectedPage && storedPageUrl(url.href) !== expectedPage) throw new Error('The saved page redirected to a different address.');
    const report: Report = {
      id: crypto.randomUUID(), tabId, hostname: url.hostname, startedAt: Date.now(), status: 'running', planned, results: [], screenshots: options.screenshots,
      pageUrl: storedPageUrl(url.href), pageTitle: tab.title?.slice(0, 180),
      configuration: { sizes: planned, screenshots: options.screenshots, saveHistory: options.saveHistory === true },
    };
    await controlLive('pause', tabId);
    await clear();
    await save(report);
    const next: Job = { report, connection: new Connection(tabId), origin: url.origin, expectedPage, disconnected: false, cancelled: false };
    job = next;
    void run(next, options.screenshots).catch(() => finish(next));
  } catch (error) {
    busy = false;
    throw error;
  }
}

function highlight(selector: string, tag?: string) {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement) || (tag && '<' + el.localName + '>' !== tag) ||
      !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const animation = el.animate([
    { outline: '3px solid #0d9488', outlineOffset: '5px' },
    { outline: '3px solid #0d9488', outlineOffset: '5px', offset: 0.8 },
    { outline: '3px solid transparent', outlineOffset: '7px' },
  ], { duration: 2600 });
  animation.onfinish = () => animation.cancel();
  return true;
}

async function locate(request: Extract<Request, { type: 'locate' | 'locate-section' }>) {
  if (busy) throw new Error('Wait for the current operation to finish.');
  busy = true;
  try {
    const current = await readReport();
    const saved = current?.id !== request.reportId ? await loadHistory(request.reportId) : undefined;
    const report = saved?.report ?? current;
    const viewport = report?.results[request.breakpoint];
    const item = request.type === 'locate' ? viewport?.findings[request.finding] :
      viewport?.sections?.find(section => section.id === request.section);
    const source = saved ? saved.source : (await chrome.storage.session.get(SOURCE))[SOURCE] as DocumentRef | undefined;
    if (!report || report.id !== request.reportId || !item || !source) throw new Error('This finding is no longer available.');
    const tab = await chrome.tabs.get(report.tabId).catch(() => null);
    if (!tab) throw new Error('The scanned tab was closed.');
    const connection = new Connection(report.tabId);
    await connection.attach();
    try {
      const frame = await connection.frame();
      if (frame.loaderId !== source.loaderId || frame.id !== source.id || source.origin !== frame.securityOrigin ||
          (frame.url && source.pageUrl && storedPageUrl(frame.url) !== source.pageUrl)) {
        throw new Error('The scanned tab navigated or reloaded. Run a new scan to inspect it.');
      }
      await connection.createWorld(frame.id);
      const found = await connection.evaluate<boolean>(`(${highlight.toString()})(${JSON.stringify(item.selector)}, ${JSON.stringify('element' in item ? item.element : null)})`);
      if (!found) throw new Error('This element is unavailable at the current browser width.');
    } finally {
      await connection.detach();
    }
    await chrome.tabs.update(report.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } finally { busy = false; }
}

chrome.debugger.onDetach.addListener(({ tabId }) => {
  if (job?.report.tabId === tabId && job?.connection.attached) {
    job.connection.attached = false;
    job.disconnected = true;
  }
});

async function openPage(pageUrl: string, options?: ScanInput) {
  if (!supportedUrl(pageUrl) || storedPageUrl(pageUrl) !== pageUrl) throw new Error('This page address is unavailable.');
  if (options && busy) throw new Error('Wait for the active scan to finish.');
  const tab = await chrome.tabs.create({ url: pageUrl });
  if (!options || tab.id === undefined) return;
  for (let attempt = 0; attempt < 50; attempt++) {
    const current = await chrome.tabs.get(tab.id);
    if (current.status === 'complete') {
      await start(tab.id, options, pageUrl);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('The page is still loading. Open Responsive Doctor on it to scan.');
}

async function handle(request: Request): Promise<Reply> {
  switch (request.type) {
    case 'start': await start(request.tabId, request.options); break;
    case 'open-page': await openPage(request.pageUrl, request.options); break;
    case 'site-settings':
      await writeSiteSettings(request.origin, request.settings);
      await refreshLiveSettings(request.origin);
      break;
    case 'live-start': {
      if (busy) throw new Error('Wait for the current scan to finish.');
      busy = true;
      try {
        const report = await readReport();
        if (report?.id !== request.reportId || !report.pageUrl) throw new Error('Run a scan on the page before starting monitoring.');
        const tab = await chrome.tabs.get(report.tabId);
        if (!tab.url || storedPageUrl(tab.url) !== report.pageUrl) throw new Error('Open the scanned page before starting monitoring.');
        await startLive(report.tabId, tab.url);
      } finally { busy = false; }
      break;
    }
    case 'live-pause': await controlLive('pause'); break;
    case 'live-resume':
      if (busy) throw new Error('Wait for the current scan to finish.');
      await controlLive('resume'); break;
    case 'live-stop': await controlLive('stop'); break;
    case 'history-clear':
      if (busy) throw new Error('Wait for the scan to finish before clearing history.');
      busy = true;
      try { await clearHistory(); } finally { busy = false; }
      break;
    case 'history-save': {
      if (busy) throw new Error('Wait for the scan to finish before saving.');
      busy = true;
      try {
        const report = await readReport();
        if (!report || report.id !== request.reportId) throw new Error('The current scan has changed.');
        const source = (await chrome.storage.session.get(SOURCE))[SOURCE] as ScanSource | undefined;
        await saveHistory(report, source);
      } finally { busy = false; }
      break;
    }
    case 'cancel':
      if (job) job.cancelled = true;
      break;
    case 'clear':
      if (busy) throw new Error('Cancel the scan and wait for cleanup before clearing it.');
      busy = true;
      try { await clear(); } finally { busy = false; }
      break;
    case 'locate':
    case 'locate-section': await locate(request); break;
    default: throw new Error('Unknown request.');
  }
  return { ok: true };
}

// Chrome keeps an active debugger session alive. If a worker restarts mid-job, reconcile the report.
const restored = (async () => {
  const report = await readReport();
  if (report?.status === 'running') {
    try { await chrome.debugger.detach({ tabId: report.tabId }); } catch { /* Connection already closed. */ }
    await save({ ...report, active: undefined, status: 'error', message: 'The extension restarted during the scan.' });
  }
})();

async function handlePanel(request: PanelRequest, tabId: number, hostname: string): Promise<PanelReply> {
  switch (request.type) {
    case 'panel-status': {
      const report = await readReport();
      return { ok: true, status: report?.tabId === tabId && report.hostname === hostname ? summarize(report) : undefined };
    }
    case 'panel-dashboard':
      await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
      return { ok: true };
    case 'panel-live': {
      if (busy) throw new Error('Wait for the current scan to finish.');
      busy = true;
      try {
        const tab = await chrome.tabs.get(tabId);
        if (!tab.url || new URL(tab.url).hostname !== hostname) throw new Error('The tab changed.');
        await startLive(tabId, tab.url);
        await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html#live') });
      } finally { busy = false; }
      return { ok: true };
    }
    case 'panel-start':
      await start(tabId, request.options);
      return { ok: true };
    default:
      throw new Error('Unknown panel request.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return;
  const fromExtension = ['popup.html', 'dashboard.html'].some(path => sender.url?.split('#')[0] === chrome.runtime.getURL(path));
  if (fromExtension) {
    void restored.then(() => handle(message as Request)).then(reply, error => reply(replies(error)));
    return true;
  }
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0 || !supportedUrl(sender.url)) return;
  if ((message as LiveReading).type === 'live-reading') {
    void receiveLive(message as LiveReading, tabId, sender.url!).then(reply, () => reply(false));
  } else {
    void restored.then(() => handlePanel(message as PanelRequest, tabId, new URL(sender.url!).hostname))
      .then(reply, error => reply(replies(error)));
  }
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => { void controlLive('stop', tabId).catch(() => {}); });
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading' || change.url) void controlLive('stop', tabId).catch(() => {});
});
