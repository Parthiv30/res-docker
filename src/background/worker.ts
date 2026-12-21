import probe from 'virtual:page-probe';
import { Connection } from './cdp';
import { capturePage } from './capture';
import { expandDeferredLayout, restoreDeferredLayout, warmPage } from './full-page';
import { dimensionsKey, normalizedSizes, REPORT, supportedUrl, type Breakpoint,
  summarize, type PanelReply, type PanelRequest, type Report, type Reply, type Request, type ScanInput } from '../model';

type Job = {
  report: Report;
  connection: Connection;
  cancelled: boolean;
  disconnected: boolean;
  origin: string;
};
type DocumentRef = { id: string; loaderId: string; origin: string };
const SOURCE = 'source';
const screenshotKey = (id: string, index: number) => 'image:' + id + ':' + index;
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
  const images = report?.results.map((_, index) => screenshotKey(report.id, index)) ?? [];
  await chrome.storage.session.remove([REPORT, SOURCE, ...images]);
}

function check(job: Job) {
  if (job.disconnected) throw new Error('Chrome disconnected the debugger. The tab may have closed or another debugger took over.');
  if (job.cancelled) throw new Error('Scan cancelled.');
}

async function checkDocument(job: Job, source: DocumentRef) {
  check(job);
  const frame = await job.connection.frame();
  if (frame.loaderId !== source.loaderId || frame.id !== source.id || frame.securityOrigin !== source.origin) {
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
    source = { id: frame.id, loaderId: frame.loaderId, origin: frame.securityOrigin };
    await connection.createWorld(frame.id);
    await connection.evaluate(saveScroll);
    savedScroll = true;
    await chrome.storage.session.set({ [SOURCE]: source });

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
      const result = { ...size, ...await connection.evaluate<Omit<Breakpoint, 'width' | 'height'>>(probe) };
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
          const key = screenshotKey(report.id, index);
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
    try { await save(report); } finally { finish(job); }
  }
}

function finish(completed: Job) {
  if (job === completed) {
    job = undefined;
    busy = false;
  }
}

async function start(tabId: number, options: ScanInput) {
  if (busy) throw new Error('A scan or inspection is already in progress.');
  if (!Number.isInteger(tabId) || !options || typeof options.screenshots !== 'boolean') throw new Error('Invalid scan request.');
  const planned = normalizedSizes(options.sizes);
  busy = true;
  try {
    const [tab, active] = await Promise.all([chrome.tabs.get(tabId),
      chrome.tabs.query({ active: true, currentWindow: true })]);
    if (active[0]?.id !== tabId || !supportedUrl(tab.url)) {
      throw new Error('Open a regular website or localhost in the active tab.');
    }
    if (tab.pendingUrl || tab.status === 'loading') throw new Error('Wait for the page to finish loading and try again.');
    const url = new URL(tab.url!);
    const report: Report = {
      id: crypto.randomUUID(), tabId, hostname: url.hostname, startedAt: Date.now(), status: 'running', planned, results: [], screenshots: options.screenshots,
    };
    await clear();
    await save(report);
    const next: Job = { report, connection: new Connection(tabId), origin: url.origin, disconnected: false, cancelled: false };
    job = next;
    void run(next, options.screenshots).catch(() => finish(next));
  } catch (error) {
    busy = false;
    throw error;
  }
}

function highlight(selector: string, tag: string) {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement) || '<' + el.localName + '>' !== tag ||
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

async function locate(request: Extract<Request, { type: 'locate' }>) {
  if (busy) throw new Error('Wait for the current operation to finish.');
  busy = true;
  try {
    const report = await readReport();
    const item = report?.results[request.breakpoint]?.findings[request.finding];
    const source = (await chrome.storage.session.get(SOURCE))[SOURCE] as DocumentRef | undefined;
    if (!report || report.id !== request.reportId || !item || !source) throw new Error('This finding is no longer available.');
    const tab = await chrome.tabs.get(report.tabId).catch(() => null);
    if (!tab) throw new Error('The scanned tab was closed.');
    const connection = new Connection(report.tabId);
    await connection.attach();
    try {
      const frame = await connection.frame();
      if (frame.loaderId !== source.loaderId || frame.id !== source.id || source.origin !== frame.securityOrigin) {
        throw new Error('The scanned tab navigated or reloaded. Run a new scan to inspect it.');
      }
      await connection.createWorld(frame.id);
      const found = await connection.evaluate<boolean>(`(${highlight.toString()})(${JSON.stringify(item.selector)}, ${JSON.stringify(item.element)})`);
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

async function handle(request: Request): Promise<Reply> {
  switch (request.type) {
    case 'start': await start(request.tabId, request.options); break;
    case 'cancel':
      if (job) job.cancelled = true;
      break;
    case 'clear':
      if (busy) throw new Error('Cancel the scan and wait for cleanup before clearing it.');
      busy = true;
      try { await clear(); } finally { busy = false; }
      break;
    case 'locate': await locate(request); break;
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
    case 'panel-start':
      await start(tabId, request.options);
      return { ok: true };
    default:
      throw new Error('Unknown panel request.');
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') return;
  const fromExtension = ['popup.html', 'dashboard.html'].some(path => sender.url === chrome.runtime.getURL(path));
  if (fromExtension) {
    void restored.then(() => handle(message as Request)).then(reply, error => reply(replies(error)));
    return true;
  }
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0 || !supportedUrl(sender.url)) return;
  void restored.then(() => handlePanel(message as PanelRequest, tabId, new URL(sender.url!).hostname))
    .then(reply, error => reply(replies(error)));
  return true;
});
