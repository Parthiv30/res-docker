import { storedPageUrl, supportedUrl, type LiveStatus } from '../model';
import { LIVE, type LiveCommand, type LiveReading } from '../phase2/live-protocol';
import { issueKey, readSiteSettings } from '../phase2/settings';
import { visibleFindings } from '../phase2/metrics';

type Monitor = LiveStatus & { token: string; resetChanges?: boolean };
export const readLive = async () => (await chrome.storage.session.get(LIVE))[LIVE] as Monitor | undefined;
const save = (value: Monitor) => chrome.storage.session.set({ [LIVE]: value });
const send = (tabId: number, command: LiveCommand) => chrome.tabs.sendMessage(tabId, command, { frameId: 0 });
let pending = Promise.resolve();
function serialize<T>(action: () => Promise<T>) {
  const next = pending.then(action, action);
  pending = next.then(() => {}, () => {});
  return next;
}

export function startLive(tabId: number, url: string) {
  return serialize(async () => {
    if (!supportedUrl(url)) throw new Error('Open a web page to start monitoring.');
    const previous = await readLive();
    if (previous && previous.status !== 'stopped') await send(previous.tabId, { type: 'live-dispose' }).catch(() => {});
    const monitor: Monitor = { tabId, pageUrl: storedPageUrl(url), status: 'running', token: crypto.randomUUID(), added: [], resolved: [] };
    await save(monitor);
    try {
      const settings = await readSiteSettings(new URL(url).origin);
      await chrome.scripting.executeScript({ files: ['live.js'], target: { tabId } });
      await send(tabId, { type: 'live-initialize', token: monitor.token, settings });
    } catch {
      await save({ ...monitor, status: 'stopped' });
      throw new Error('Live monitoring could not start. Open the extension on the website and try again.');
    }
  });
}

export function controlLive(action: 'pause' | 'resume' | 'stop', tabId?: number) {
  return serialize(async () => {
    const monitor = await readLive();
    if (!monitor || monitor.status === 'stopped' || (tabId !== undefined && tabId !== monitor.tabId)) return;
    const status = action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'stopped';
    if (monitor.status === status) return;
    try {
      await send(monitor.tabId, { type: action === 'stop' ? 'live-dispose' : action === 'pause' ? 'live-pause' : 'live-resume' });
      await save({ ...monitor, status });
    } catch {
      await save({ ...monitor, status: 'stopped' });
      if (action === 'resume') throw new Error('The monitored page is no longer available.');
    }
  });
}

export function refreshLiveSettings(origin: string) {
  return serialize(async () => {
    const monitor = await readLive();
    if (!monitor || monitor.status === 'stopped' || new URL(monitor.pageUrl).origin !== origin) return;
    await save({ ...monitor, resetChanges: true, added: [], resolved: [], changedAt: undefined });
    await send(monitor.tabId, { type: 'live-configure', settings: await readSiteSettings(origin) }).catch(() => {});
  });
}

export function receiveLive(message: LiveReading, tabId: number, url: string) {
  return serialize(async () => {
    const monitor = await readLive();
    if (!monitor || monitor.token !== message.token || monitor.tabId !== tabId || monitor.status === 'stopped') return false;
    if (monitor.status === 'paused') return true;
    if (monitor.pageUrl !== storedPageUrl(url)) {
      await save({ ...monitor, status: 'stopped' });
      return false;
    }
    const previous = new Map(visibleFindings(monitor.result?.findings ?? []).map(issue => [issueKey(issue), issue]));
    const next = new Map(visibleFindings(message.result.findings).map(issue => [issueKey(issue), issue]));
    const added = !monitor.resetChanges && monitor.result && !monitor.result.truncated ?
      [...next].filter(([key]) => !previous.has(key)).map(([, issue]) => issue) : [];
    const resolved = monitor.resetChanges || message.result.truncated ? [] :
      [...previous].filter(([key]) => !next.has(key)).map(([, issue]) => issue);
    const updatedAt = Date.now();
    await save({ ...monitor, result: message.result, scope: message.scope, updatedAt, resetChanges: false,
      ...(added.length || resolved.length ? { added, resolved, changedAt: updatedAt } : {}) });
    return true;
  });
}
