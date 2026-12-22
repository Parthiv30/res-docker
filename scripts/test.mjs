import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { measureOverlaps } from './verify-live.mjs';

const live = process.argv.includes('--deque');

const browserPath = process.env.CHROME_PATH || ({
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
})[process.platform] || 'google-chrome';

const profile = await mkdtemp(join(tmpdir(), 'responsive-doctor-test-'));
await mkdir(join(profile, 'Default'), { recursive: true });
const browser = spawn(browserPath, [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
  '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', '--user-data-dir=' + profile, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
let stderr = '';
browser.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });

const inflight = new Map();
const listeners = new Map();
let nextId = 0;
let pending = '';
let browserError;
function stop(error) {
  browserError = error;
  for (const { reject } of inflight.values()) reject(error);
  inflight.clear();
}
browser.on('error', stop);
browser.on('exit', (code, signal) => stop(new Error(`Chrome exited (${signal ?? code}). ${stderr}`)));
browser.stdio[3].on('error', stop);
browser.stdio[4].setEncoding('utf8').on('data', chunk => {
  pending += chunk;
  let end;
  while ((end = pending.indexOf('\0')) >= 0) {
    const message = JSON.parse(pending.slice(0, end));
    pending = pending.slice(end + 1);
    if (message.id) {
      const callback = inflight.get(message.id);
      inflight.delete(message.id);
      if (message.error) callback?.reject(new Error(message.error.message));
      else callback?.resolve(message.result);
    } else listeners.get(message.method)?.(message.params, message.sessionId);
  }
});

function command(method, params = {}, sessionId) {
  if (browserError) return Promise.reject(browserError);
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      inflight.delete(id);
      reject(new Error(`Timed out on ${method}. ${stderr}`));
    }, 12000);
    inflight.set(id, {
      resolve(value) { clearTimeout(timeout); resolve(value); },
      reject(error) { clearTimeout(timeout); reject(error); },
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function evaluate(sessionId, expression) {
  const reply = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (reply.exceptionDetails) throw new Error(reply.result.description ?? 'Browser evaluation failed.');
  return reply.result.value;
}

async function until(check, reason) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const value = await check();
    if (value) return value;
    await pause(125);
  }
  throw new Error(reason);
}

const fixtures = new Map();
for (const file of ['broken.html', 'healthy.html', 'private.html', 'sample.png']) {
  fixtures.set('/' + file, (await readFile(new URL('../fixtures/' + file, import.meta.url))).toString('base64'));
}

try {
  await command('Browser.getVersion');
  const { id } = await command('Extensions.loadUnpacked', { path: resolve('dist') });
  const { targetId } = await command('Target.createTarget', { url: 'about:blank', width: 1100, height: 900 });
  const { sessionId: website } = await command('Target.attachToTarget', { targetId, flatten: true });
  const origin = 'http://127.0.0.1:4173';
  listeners.set('Fetch.requestPaused', ({ requestId, request }, sessionId) => {
    const path = new URL(request.url).pathname;
    const body = fixtures.get(path);
    void command('Fetch.fulfillRequest', {
      requestId, responseCode: body ? 200 : 404, body,
      responseHeaders: [
        { name: 'Content-Type', value: path.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8' },
        { name: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'" },
      ],
    }, sessionId).catch(stop);
  });
  if (!live) await command('Fetch.enable', { patterns: [{ urlPattern: origin + '/*' }] }, website);

  async function navigate(file) {
    await command('Page.navigate', { url: origin + '/' + file }, website);
    await until(() => evaluate(website, `location.pathname === '/${file}' && document.readyState === 'complete'`), 'Fixture did not load.');
  }
  if (live) {
    const navigation = await command('Page.navigate', { url: 'https://dequeuniversity.com/' }, website);
    if (navigation.errorText) throw new Error('Deque University could not load: ' + navigation.errorText);
    await until(() => evaluate(website, "location.hostname === 'dequeuniversity.com' && document.readyState === 'complete' && Boolean(document.querySelector('footer'))"), 'Deque University did not finish loading.');
  } else {
    await navigate('broken.html');
  }

  const dashboardURL = 'chrome-extension://' + id + '/dashboard.html';
  const { targetId: dashboardTarget } = await command('Target.createTarget', { url: dashboardURL, background: true });
  const { sessionId: dashboard } = await command('Target.attachToTarget', { targetId: dashboardTarget, flatten: true });
  await until(() => evaluate(dashboard, "Boolean(document.querySelector('h1'))"), 'Dashboard did not render.');
  assert.equal(await evaluate(dashboard, "document.querySelector('h1').textContent"), 'Responsive audit');
  assert.equal(await evaluate(dashboard, "getComputedStyle(document.querySelector('.studio-top')).borderBottomStyle"), 'solid');

  async function panelNode() {
    const { root } = await command('DOM.getDocument', { depth: 1 }, website);
    const { nodeId } = await command('DOM.querySelector', { nodeId: root.nodeId,
      selector: '[data-responsive-doctor-panel]' }, website);
    if (!nodeId) return null;
    const { node } = await command('DOM.describeNode', { nodeId, depth: 1, pierce: true }, website);
    const shadow = node.shadowRoots?.[0];
    if (!shadow) return null;
    const { object } = await command('DOM.resolveNode', { backendNodeId: shadow.backendNodeId }, website);
    return object.objectId;
  }

  async function scan(sizes, screenshots, cancel = false, saveHistory = false) {
    const previous = (await evaluate(dashboard, "chrome.storage.session.get('report')")).report?.id;
    await command('Target.activateTarget', { targetId });
    await command('Extensions.triggerAction', { id, targetId });
    const objectId = await until(panelNode, 'The extension action did not open the glass panel.');
    const state = await until(async () => {
      const response = await command('Runtime.callFunctionOn', {
        objectId, returnByValue: true,
        functionDeclaration: `function () {
          const button = this.querySelector('.popup-actions .primary');
          if (!button || button.disabled) return null;
          const panel = this.querySelector('.floating-surface');
          const css = getComputedStyle(panel);
          return [panel.getBoundingClientRect().width, css.backdropFilter, css.backgroundColor,
            this.querySelector('.glass-setting output').textContent];
        }`,
      }, website);
      return response.result.value;
    }, 'Scan controls did not render.');
    if (!live) {
      assert.ok(state[0] >= 450, 'The popup should use its full width.');
      assert.match(state[1], /url\(.*responsive-doctor-lens-|blur\(/);
      assert.match(state[2], /, 0\.4\)/);
      assert.equal(state[3], '60%');
    }
    const response = await command('Runtime.callFunctionOn', {
      objectId, returnByValue: true,
      functionDeclaration: `function () {
        const sizes = ${JSON.stringify(sizes.map(size => size.width))};
        for (const button of this.querySelectorAll('.width-grid .width-chip')) {
          if (sizes.includes(Number(button.textContent)) !== (button.getAttribute('aria-pressed') === 'true')) button.click();
        }
        if (${screenshots}) this.querySelector('.capture input').click();
        if (${saveHistory}) this.querySelectorAll('.capture input')[1].click();
      }`,
    }, website);
    assert.equal(response.exceptionDetails, undefined);
    await until(async () => {
      const response = await command('Runtime.callFunctionOn', {
        objectId, returnByValue: true,
        functionDeclaration: `function () { return Number(this.querySelector('.button-count')?.textContent) === ${sizes.length}; }`,
      }, website);
      return response.result.value;
    }, 'The selected viewport count did not update.');
    await command('Runtime.callFunctionOn', {
      objectId, functionDeclaration: "function () { this.querySelector('.popup-actions .primary').click(); }",
    }, website);
    await until(async () => {
      const { report } = await evaluate(dashboard, "chrome.storage.session.get('report')");
      return report && report.id !== previous;
    }, 'The glass panel did not hand off to the scan.');
    assert.equal(await evaluate(website, "document.querySelector('[data-responsive-doctor-panel]') === null"), true);
    if (cancel) assert.deepEqual(await evaluate(dashboard, "chrome.runtime.sendMessage({type:'cancel'})"), { ok: true });
    return until(async () => {
      const report = (await evaluate(dashboard, "chrome.storage.session.get('report')")).report;
      return report && report.status !== 'running' && report;
    }, 'Scan did not finish.');
  }

  const selectView = label => evaluate(dashboard,
    `[...document.querySelectorAll('.work-toolbar button')].find(button => button.textContent === ${JSON.stringify(label)}).click()`);
  const clickButton = (label, root = '.work-panel') => evaluate(dashboard, `[...document.querySelectorAll(${JSON.stringify(root + ' button')})]
    .find(button => button.textContent === ${JSON.stringify(label)}).click()`);
  const extensionRequest = request => evaluate(dashboard, 'chrome.runtime.sendMessage(' + JSON.stringify(request) + ')');
  const liveState = async () => (await evaluate(dashboard, "chrome.storage.session.get('responsiveDoctorLive')")).responsiveDoctorLive;

  async function verifyPhase2(before, sizes) {
    assert.ok(before.results[0].sections.some(section => section.name === 'Fixed width panel'));
    assert.ok(before.results[0].findings.every(finding => before.results[0].sections.some(section => section.id === finding.sectionId)));
    await selectView('Sections');
    await until(() => evaluate(dashboard, 'Boolean(document.querySelector(".work-sections nav button"))'), 'Section index did not render.');
    await evaluate(dashboard, "[...document.querySelectorAll('.work-sections nav button')].find(button => button.textContent.startsWith('Fixed width panel')).click()");
    await until(() => evaluate(dashboard, 'document.querySelector(".work-crop img")?.naturalWidth > 0'), 'Section preview did not render.');
    await clickButton('Filter audit by section');
    assert.match(await evaluate(dashboard, 'document.querySelector(".work-focus").textContent'), /Fixed width panel/);
    await clickButton('Show all sections', '.work-focus');

    await evaluate(website, "document.getElementById('fixed-panel').style.width = '100%'");
    const after = await scan(sizes, true, false, true);
    assert.equal(after.status, 'complete', after.message);
    assert.equal(after.historyError, undefined);
    assert.ok(before.results[0].findings.some(finding => finding.identity?.reliable &&
      finding.sectionId === before.results[0].sections.find(section => section.name === 'Fixed width panel')?.id));
    assert.ok(!after.results[0].findings.some(finding => finding.category === 'overflow' &&
      finding.sectionId === after.results[0].sections.find(section => section.name === 'Fixed width panel')?.id));

    await selectView('History');
    await until(() => evaluate(dashboard, 'document.querySelectorAll(".work-table tbody tr").length === 2'), 'Two scans were not saved to history.');
    await clickButton('Compare', '.work-table tbody tr:first-child');
    await until(() => evaluate(dashboard, 'document.querySelectorAll(".work-pair img").length === 2'), 'Both stored screenshots should appear in comparison.');
    assert.ok(await evaluate(dashboard, "[...document.querySelectorAll('.work-changes strong')].some(item => item.textContent === 'Resolved')"),
      'Fixing the fixed-width panel should resolve its reliably identified overflow.');
    await evaluate(dashboard, "document.querySelector('.work-check input').click()");
    await until(() => evaluate(dashboard, 'Boolean(document.querySelector("img[alt=\"Changed pixels highlighted in orange\"]"))'), 'Pixel comparison did not render.');
    await clickButton('Export comparison');
    assert.equal(await evaluate(dashboard, 'document.querySelector(".work-controls select").value'), 'comparison');
    const downloadPath = join(profile, 'downloads');
    await mkdir(downloadPath, { recursive: true });
    await command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath });
    await clickButton('Standalone HTML');
    const output = await until(() => readFile(join(downloadPath, 'responsive-doctor-comparison.html'), 'utf8').catch(() => ''), 'Comparison export was not downloaded.');
    assert.match(output, /<h1>Responsive comparison<\/h1>/);
    assert.doesNotMatch(output, /127\.0\.0\.1|data:image\/jpeg/);

    await selectView('History');
    await clickButton('Rename', '.work-table tbody tr:last-child');
    await evaluate(dashboard, `(() => {
      const input = document.querySelector('[aria-label="Scan name"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Before fixture changes');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await clickButton('Save', '.work-table tbody tr:last-child');
    await until(() => evaluate(dashboard, 'document.querySelector(".work-table tbody tr:last-child").textContent.includes("Before fixture changes")'), 'Scan rename did not persist.');
    await clickButton('Open', '.work-table tbody tr:last-child');
    await until(() => evaluate(dashboard, 'document.querySelector(".studio-shot")?.naturalHeight > 0'), 'A saved screenshot did not reopen after being replaced in session storage.');
    await clickButton('Close saved scan', '.audit-heading');

    assert.equal((await extensionRequest({ type: 'live-start', reportId: after.id })).ok, true);
    const first = await until(async () => { const live = await liveState(); return live?.updatedAt && live; }, 'Live monitoring did not perform its first analysis.');
    await evaluate(website, "document.getElementById('fixed-panel').style.width = '200vw'");
    const changed = await until(async () => { const live = await liveState(); return live?.added.some(finding =>
      finding.category === 'overflow' && finding.identity?.reliable) && live; }, 'Live monitoring did not detect real overflow after the change.');
    assert.ok(changed.updatedAt >= first.updatedAt);
    assert.equal((await extensionRequest({ type: 'live-pause' })).ok, true);
    await evaluate(website, "document.getElementById('fixed-panel').style.width = '100%'");
    await pause(1100);
    assert.equal((await liveState()).updatedAt, changed.updatedAt);
    assert.equal((await extensionRequest({ type: 'live-resume' })).ok, true);
    await until(async () => (await liveState())?.resolved.some(finding => finding.category === 'overflow'), 'Resumed monitoring did not detect the fix.');
    assert.equal((await extensionRequest({ type: 'live-stop' })).ok, true);
    const stopped = await liveState();
    await evaluate(website, "document.getElementById('fixed-panel').style.width = '200vw'");
    await pause(1100);
    assert.equal((await liveState()).status, 'stopped');
    assert.equal((await liveState()).updatedAt, stopped.updatedAt);

    const exclusions = [{ id: 'fixture', kind: 'intentional', selector: '#fixed-panel' }];
    const preference = value => extensionRequest({ type: 'site-settings', origin, settings: {
      confidence: 'medium', sensitivity: 'normal', exclusions: value,
    } });
    assert.equal((await preference(exclusions)).ok, true);
    const ignored = await scan([sizes[0]], false);
    assert.ok(ignored.results[0].findings.some(finding => finding.suppressed === 'intentional'));
    assert.equal((await preference([])).ok, true);
    const restored = await scan([sizes[0]], false);
    assert.equal(restored.results[0].findings.some(finding => finding.suppressed), false);

    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }, dashboard);
    try {
      for (const view of ['History', 'Compare', 'Sections', 'Preferences', 'Live', 'Export']) {
        await selectView(view);
        assert.ok(await evaluate(dashboard, 'document.documentElement.scrollWidth <= innerWidth'), view + ' should fit the viewport.');
      }
    } finally { await command('Emulation.clearDeviceMetricsOverride', {}, dashboard); }
    await selectView('History');
    await clickButton('Delete', '.work-table tbody tr:first-child');
    await clickButton('Confirm delete', '.work-table tbody tr:first-child');
    await until(() => evaluate(dashboard, 'document.querySelectorAll(".work-table tbody tr").length === 1'), 'Saved scan deletion did not persist.');
    assert.equal((await extensionRequest({ type: 'history-clear' })).ok, true);
    const counts = await evaluate(dashboard, `new Promise((resolve, reject) => {
      const request = indexedDB.open('responsive-doctor-history');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction(['summaries', 'scans', 'images']);
        const queries = ['summaries', 'scans', 'images'].map(name => transaction.objectStore(name).count());
        transaction.oncomplete = () => { db.close(); resolve(queries.map(query => query.result)); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    })`);
    assert.deepEqual(counts, [0, 0, 0], 'Clearing history should remove report records and screenshot blobs.');
  }

  if (live) {
    const viewport = { width: 430, height: 844 };
    const report = await scan([viewport], false);
    assert.equal(report.status, 'complete', report.message);
    const result = report.results[0];
    assert.deepEqual(result.actual, viewport);
    await command('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: false,
      screenWidth: viewport.width, screenHeight: viewport.height }, website);
    try {
      const findings = result.findings.filter(finding => finding.category === 'overlap');
      const evidence = await evaluate(website, '(' + measureOverlaps.toString() + ')(' + JSON.stringify(findings) + ')');
      assert.deepEqual(evidence.viewport, viewport, 'The independent measurement must use the scanned viewport.');
      const counts = {};
      for (const finding of result.findings) counts[finding.category] = (counts[finding.category] ?? 0) + 1;
      console.log(JSON.stringify({ site: report.hostname, counts, ...evidence }, null, 2));
    } finally {
      await command('Emulation.clearDeviceMetricsOverride', {}, website);
    }
  } else {
    const original = await evaluate(website, "scrollTo({top: 260, behavior: 'instant'}); [innerWidth, innerHeight, scrollY]");
    const sizes = [{ width: 320, height: 844 }, { width: 390, height: 844 }, { width: 1440, height: 1024 }];
    const broken = await scan(sizes, true, false, true);
    assert.equal(broken.status, 'complete', broken.message);
    const mobile = broken.results[0];
    assert.ok(mobile.findings.some(item => item.category === 'touch' && item.box.y > mobile.height),
      'A below-fold issue should be detected.');
    assert.ok(mobile.captureBounds.height > mobile.height * 2, 'The screenshot should include the full document.');
    assert.equal(await evaluate(website, "getComputedStyle(document.querySelector('.deferred')).contentVisibility"), 'auto');
    assert.deepEqual(await evaluate(website, '[innerWidth, innerHeight, scrollY]'), original, 'Viewport and scroll should be restored.');
    for (const result of broken.results.slice(0, 2)) {
      assert.deepEqual([...new Set(result.findings.map(item => item.category))].sort(),
        ['layout', 'media', 'overflow', 'overlap', 'text', 'touch']);
      assert.equal(result.findings.filter(item => item.category === 'layout').length, 2);
      assert.ok(result.screenshot, result.screenshotNote);
    }
    const screenshot = (await evaluate(dashboard, `chrome.storage.session.get(${JSON.stringify(broken.results[0].screenshot)})`))[broken.results[0].screenshot];
    const jpg = Buffer.from(screenshot, 'base64');
    assert.deepEqual([...jpg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.equal(await evaluate(dashboard, 'document.querySelectorAll(".studio-stats dd")[1].textContent'),
      String(new Set(broken.results.flatMap(result => result.findings.map(item => JSON.stringify([item.category, item.selector, item.related])))).size));
    assert.ok(await evaluate(dashboard, 'Boolean(document.querySelector(".studio-finding[aria-pressed=true]"))'));
    assert.equal(await evaluate(dashboard, "document.querySelector('.studio-breakpoint[aria-pressed=true] strong').textContent"), '320');
    await until(() => evaluate(dashboard, 'document.querySelector(".studio-shot")?.naturalHeight > 0'), 'Screenshot did not load.');
    assert.ok(await evaluate(dashboard, `(() => {
      const image = document.querySelector(".studio-shot");
      return Math.abs(image.naturalHeight / image.naturalWidth - ${mobile.captureBounds.height / mobile.captureBounds.width}) < .06;
    })()`), 'The JPEG should have the captured page aspect ratio.');
    assert.ok(await evaluate(dashboard, `Array.from(document.querySelectorAll(".studio-marker"))
      .some(node => parseFloat(node.style.top) > ${mobile.height / mobile.captureBounds.height * 100})`),
      'Screenshot highlights should include a below-fold element.');
    const overlap = mobile.findings.find(finding => finding.category === 'overlap');
    assert.ok(overlap?.overlapBoxes?.primary && overlap.overlapBoxes.related, 'Overlap report should retain both measured boxes.');
    await evaluate(dashboard, `Array.from(document.querySelectorAll('.studio-finding'))
      .find(button => button.textContent.includes('Element overlap')).click()`);
    await until(() => evaluate(dashboard, "Boolean(document.querySelector('.capture-lens .lens-intersection'))"),
      'The selected overlap did not render a magnified crop.');
    assert.equal(await evaluate(dashboard, "document.querySelector('.capture-lens img').src === document.querySelector('.studio-shot').src"), true);
    assert.equal(await evaluate(dashboard, "document.querySelectorAll('.studio-diagram-scale .box-a, .studio-diagram-scale .box-b').length"), 2);
    await evaluate(dashboard, "document.querySelector('[aria-label=\"Zoom in\"]').click()");
    const selectedBefore = await evaluate(dashboard, 'document.querySelector(".studio-marker[aria-pressed=true]").style.top');
    await evaluate(dashboard, "document.querySelector('[aria-label=\"Zoom out\"]').click()");
    assert.equal(await evaluate(dashboard, 'document.querySelector(".studio-marker[aria-pressed=true]").style.top'), selectedBefore);
    await evaluate(dashboard, `Array.from(document.querySelectorAll('.inspector-code-tabs button'))
      .find(button => button.textContent === 'Computed CSS').click()`);
    assert.ok(await evaluate(dashboard, 'Boolean(document.querySelector("[aria-label=\"Copy computed CSS\"]"))'));
    const found = await evaluate(dashboard, `chrome.runtime.sendMessage({type:'locate', reportId:${JSON.stringify(broken.id)}, breakpoint:0, finding:0})`);
    assert.equal(found.ok, true, found.error);

    await verifyPhase2(broken, sizes);
    await selectView('Audit');

    await navigate('healthy.html');
    const healthy = await scan(sizes, false);
    assert.equal(healthy.status, 'complete', healthy.message);
    for (const result of healthy.results) assert.deepEqual(result.findings, [], `False positives at ${result.width}px`);

    await navigate('private.html');
    const guarded = await scan([sizes[2]], true);
    assert.equal(guarded.status, 'complete', guarded.message);
    assert.ok(guarded.results[0].screenshot, guarded.results[0].screenshotNote);
    assert.ok(guarded.results[0].maskedSurfaces >= 2);
    assert.equal(await evaluate(website, "document.querySelector('input').style.getPropertyValue('opacity')"), '1');
    assert.equal(await evaluate(website, "document.querySelector('input').style.getPropertyPriority('opacity')"), 'important');

    const cancelled = await scan(sizes, true, true);
    assert.equal(cancelled.status, 'cancelled', cancelled.message);
    assert.equal(await evaluate(website, 'innerWidth'), original[0]);
    assert.deepEqual(await evaluate(dashboard, "chrome.runtime.sendMessage({type:'clear'})"), { ok: true });
    console.log('Chrome checks passed: all six detectors, healthy layout, grouped results, screenshots, privacy guard, live highlight, cancellation and viewport restoration.');
  }
} finally {
  if (browser.exitCode === null && browser.pid) {
    await command('Browser.close').catch(() => {});
    if (browser.exitCode === null) browser.kill();
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
