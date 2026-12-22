import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';

const session = {};
const calls = [];
const writes = [];
const local = {};
const origin = 'http://127.0.0.1:4173';
const extension = 'chrome-extension://mock/';
const size = { width: 390, height: 844 };
let active = { width: 1100, height: 800 };
let attached = false;
let denied = false;
let restricted = false;
let guarded = false;
let maskValid = true;
let desktopRetries = 0;
let desktopPayload = '';
let loader = 'document-1';
let navigating = false;
let reopenedPage;
let frameUrl;
let onMessage;
let onDetach;
let onRemoved;
let onUpdated;

globalThis.chrome = {
  runtime: {
    id: 'mock', getURL: path => extension + path,
    onMessage: { addListener(listener) { onMessage = listener; } },
  },
  action: { async openPopup({ windowId }) { assert.equal(windowId, 1); calls.push('open-popup'); } },
  scripting: {
    async executeScript({ files, target }) { assert.deepEqual(files, ['live.js']); assert.equal(target.tabId, 7); },
  },
  tabs: {
    onRemoved: { addListener(listener) { onRemoved = listener; } },
    onUpdated: { addListener(listener) { onUpdated = listener; } },
    async get() { return { id: 7, windowId: 1, url: reopenedPage ? undefined : restricted ? 'chrome://extensions/' : origin, status: 'complete' }; },
    async create({ url }) { reopenedPage = url; return { id: 7, windowId: 1 }; },
    async query() { return [await this.get()]; },
    async sendMessage(id, message) { assert.equal(id, 7); calls.push(message.type); return { ok: true }; },
  },
  storage: {
    local: {
      async get(key) { return { [key]: structuredClone(local[key]) }; },
      async set(items) { Object.assign(local, structuredClone(items)); },
    },
    session: {
      async get(key) { return { [key]: structuredClone(session[key]) }; },
      async set(items) {
        for (const [key, value] of Object.entries(items)) session[key] = structuredClone(value);
        if (items.report) writes.push(structuredClone(items.report));
      },
      async remove(keys) { for (const key of keys) delete session[key]; },
    },
  },
  debugger: {
    async attach() {
      calls.push('attach');
      if (denied) throw new Error('Debugger unavailable');
      attached = true;
    },
    async detach() {
      calls.push('detach');
      attached = false;
      onDetach({ tabId: 7 });
    },
    async sendCommand(_target, command, params) {
      assert.equal(attached, true);
      calls.push(command);
      switch (command) {
        case 'Page.getFrameTree':
          return { frameTree: { frame: { id: 'main', loaderId: loader, securityOrigin: origin, url: frameUrl } } };
        case 'Page.createIsolatedWorld':
          return { executionContextId: 3 };
        case 'Emulation.setDeviceMetricsOverride':
          active = { width: params.width, height: params.height };
          return {};
        case 'Emulation.clearDeviceMetricsOverride':
          active = { width: 1100, height: 800 };
          return {};
        case 'Emulation.setTouchEmulationEnabled':
          return {};
        case 'Page.getLayoutMetrics':
          return { cssContentSize: { x: 0, y: 0, width: active.width, height: 4120 } };
        case 'Page.captureScreenshot':
          assert.equal(params.captureBeyondViewport, true);
          calls.push(['capture', params.clip.width, params.clip.scale, params.clip.height]);
          if (params.clip.width >= 1440 && desktopRetries > 0) {
            desktopRetries--;
            return { data: desktopPayload };
          }
          return { data: '/9j/mock-screenshot' };
        case 'Runtime.evaluate': {
          assert.equal(params.contextId, 3);
          const expression = params.expression;
          if (expression === 'document.title.slice(0, 180)') return { result: { value: 'Local fixture title' } };
          if (expression.includes('const containers')) return { result: {} };
          if (expression.includes('document.fonts')) {
            await pause(15);
            if (navigating) loader = 'document-2';
            return { result: {} };
          }
          if (expression === 'globalThis.responsiveDoctorRestoreScroll?.()') { calls.push('restore-scroll'); return { result: {} }; }
          if (expression.includes('let left = 16') || expression.includes('const changed = []') ||
              expression === 'globalThis.responsiveDoctorRestoreLayout?.()') return { result: {} };
          if (expression.startsWith('({width:')) return { result: { value: active } };
          if (expression.includes('document.designMode')) return { result: { value: guarded ? false : { masked: 2 } } };
          if (expression.includes('responsiveDoctorCapture?.verify')) return { result: { value: maskValid } };
          if (expression.includes('responsiveDoctorCapture?.restore')) return { result: {} };
          assert.match(expression, /ResponsiveDoctorProbe\.measure\(/);
          return { result: { value: { findings: [], truncated: false, actual: active, scrollOffset: { x: 0, y: 8 } } } };
        }
        default: throw new Error('Unexpected CDP command ' + command);
      }
    },
    onDetach: { addListener(listener) { onDetach = listener; } },
  },
};
await import('../dist/background.js');

function dispatch(request, sender) {
  return new Promise(resolve => {
    if (!onMessage(request, { id: 'mock', ...sender }, resolve)) resolve(undefined);
  });
}
function send(request, path = 'popup.html') {
  return dispatch(request, { url: extension + path });
}
function start(sizes = [size], screenshots = false) {
  return send({ type: 'start', tabId: 7, options: { sizes, screenshots } });
}
async function finished() {
  for (let i = 0; i < 100; i++) {
    if (session.report?.status !== 'running') return session.report;
    await pause(5);
  }
  throw new Error('Scan did not finish.');
}

assert.equal(await send({ type: 'clear' }, 'unknown.html'), undefined);
assert.match((await start([{ width: -100, height: 844 }])).error, /whole dimensions/);
restricted = true;
assert.match((await start()).error, /regular website/);
restricted = false;
denied = true;
assert.deepEqual(await start(), { ok: true });
assert.match((await finished()).message, /could not attach/);
denied = false;

desktopRetries = 1;
desktopPayload = '/9j/' + 'a'.repeat(4_000_000);
assert.deepEqual(await start([size, size, { width: 1440, height: 900 }], true), { ok: true });
assert.match((await start()).error, /already in progress/);
assert.equal((await finished()).status, 'complete');
assert.equal(session.report.results.length, 2);
assert.ok(writes.some(report => report.active?.width === 390 && report.status === 'running'));
assert.ok(session[session.report.results[0].screenshot]);
assert.ok(session[session.report.results[1].screenshot], 'The desktop capture should be saved after a smaller retry.');
assert.equal(session.report.results[1].maskedSurfaces, 2);
assert.deepEqual(session.report.results[1].captureBounds, { x: 0, y: -8, width: 1440, height: 4120 });
assert.ok(calls.filter(Array.isArray).every(call => call[3] === 4120), 'Every attempt should capture the document height.');
assert.deepEqual(calls.filter(call => Array.isArray(call)).map(call => call[1]), [390, 1440, 1440]);
assert.deepEqual(calls.slice(-5), [
  'Emulation.setTouchEmulationEnabled', 'Page.getFrameTree', 'Runtime.evaluate', 'restore-scroll', 'detach',
]);
assert.deepEqual(active, { width: 1100, height: 800 });

guarded = true;
assert.deepEqual(await start([size], true), { ok: true });
assert.match((await finished()).results[0].screenshotNote, /skipped/);
assert.ok(!Object.keys(session).some(key => key.startsWith('image:')));
guarded = false;
maskValid = false;
assert.deepEqual(await start([size], true), { ok: true });
assert.match((await finished()).results[0].screenshotNote, /discarded/);
assert.ok(!Object.keys(session).some(key => key.startsWith('image:')));
maskValid = true;

assert.deepEqual(await start([size, { width: 1440, height: 900 }]), { ok: true });
while (!session.report.active) await pause(1);
assert.deepEqual(await send({ type: 'cancel' }, 'dashboard.html'), { ok: true });
assert.equal((await finished()).status, 'cancelled');
assert.equal(attached, false);
assert.deepEqual(active, { width: 1100, height: 800 });

navigating = true;
calls.length = 0;
assert.deepEqual(await start(), { ok: true });
assert.match((await finished()).message, /navigated/);
assert.equal(calls.includes('restore-scroll'), false);
assert.equal(attached, false);

navigating = false;
const panelSender = { url: origin, frameId: 0, tab: { id: 7, windowId: 1 } };
assert.equal(await dispatch({ type: 'panel-start', options: { sizes: [size], screenshots: false } },
  { ...panelSender, frameId: 1 }), undefined);
assert.match((await dispatch({ type: 'clear' }, panelSender)).error, /Unknown panel request/);
assert.deepEqual(await dispatch({ type: 'panel-start', options: { sizes: [size], screenshots: false } }, panelSender), { ok: true });
assert.equal((await finished()).status, 'complete');
assert.equal(calls.includes('open-popup'), false, 'Starting a scan must not open the native popup.');
assert.deepEqual(await dispatch({ type: 'panel-status' }, panelSender), {
  ok: true, status: { status: 'complete', active: undefined, message: undefined, done: 1, total: 1, screenshots: false },
});
assert.deepEqual(await dispatch({ type: 'panel-status' }, { ...panelSender, tab: { id: 8, windowId: 1 } }),
  { ok: true, status: undefined });

const liveKey = 'responsiveDoctorLive';
assert.equal(session[liveKey], undefined, 'Monitoring starts off.');
assert.deepEqual(await send({ type: 'live-start', reportId: session.report.id }, 'dashboard.html#live'), { ok: true });
assert.equal(session[liveKey].status, 'running');
assert.ok(calls.includes('live-initialize'));
assert.deepEqual(await send({ type: 'live-pause' }), { ok: true });
assert.equal(session[liveKey].status, 'paused');
assert.deepEqual(await send({ type: 'live-resume' }), { ok: true });
assert.equal(session[liveKey].status, 'running');
assert.deepEqual(await send({ type: 'site-settings', origin,
  settings: { confidence: 'high', sensitivity: 'normal', exclusions: [] } }), { ok: true });
assert.ok(calls.includes('live-configure'));
onUpdated(8, { status: 'loading' });
assert.deepEqual(await send({ type: 'live-resume' }), { ok: true });
onRemoved(7);
for (let count = 0; count < 20 && session[liveKey].status !== 'stopped'; count++) await pause(5);
assert.equal(session[liveKey].status, 'stopped');
assert.ok(calls.includes('live-dispose'));

const options = { sizes: [size], screenshots: false };
assert.equal((await send({ type: 'open-page', pageUrl: origin + '/layout?token=not-for-history', options })).ok, false);
frameUrl = origin + '/layout';
assert.deepEqual(await send({ type: 'open-page', pageUrl: frameUrl, options }, 'dashboard.html'), { ok: true });
assert.equal((await finished()).pageTitle, 'Local fixture title');
assert.equal(session.report.pageUrl, frameUrl);
frameUrl = origin + '/redirected';
assert.deepEqual(await send({ type: 'open-page', pageUrl: origin + '/layout', options }, 'dashboard.html'), { ok: true });
assert.match((await finished()).message, /redirected/);
assert.deepEqual(await send({ type: 'clear' }), { ok: true });
assert.equal(session.report, undefined);
assert.ok(!Object.keys(session).some(key => key === 'source' || key.startsWith('image:')));
console.log('Worker checks passed (mock Chrome APIs): scans, captures, navigation, saved-page rescans, and live controls.');
