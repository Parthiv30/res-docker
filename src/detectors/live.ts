import { measure } from './page';
import { selector } from './geometry';
import { belongsToScope, type LiveCommand, type LiveReading } from '../phase2/live-protocol';
import { dimensionsKey, type Finding, type SiteSettings } from '../model';

const installed = globalThis as typeof globalThis & { responsiveDoctorLiveListener?: boolean };

if (!installed.responsiveDoctorLiveListener) install();

function install() {
  installed.responsiveDoctorLiveListener = true;
  let token = '';
  let settings: SiteSettings;
  let running = false;
  let observer: MutationObserver | undefined;
  let sizes: ResizeObserver | undefined;
  let listeners: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  let lastFull = 0;
  let firstChange = 0;
  let baseline: Finding[] = [];
  let previous = '';
  let full = true;
  let limited = false;
  const dirty = new Set<HTMLElement>();

  const overlay = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('[data-responsive-doctor-panel]');
  const metrics = () => [innerWidth, innerHeight, document.documentElement.scrollWidth, document.documentElement.scrollHeight].join(':');

  function scopeFor(node: Node) {
    const element = node instanceof HTMLElement ? node : node.parentElement;
    if (!element || overlay(element)) return;
    const scope = element.closest<HTMLElement>('main > section, main > article, main > div, body > header, body > footer, body > aside');
    if (scope) dirty.add(scope);
    else full = true;
    if (dirty.size > 4) full = true;
  }

  function schedule() {
    if (!running) return;
    const now = performance.now();
    firstChange ||= now;
    clearTimeout(timer);
    timer = setTimeout(analyze, Math.min(Math.max(260, last + 850 - now), Math.max(0, firstChange + 1400 - now)));
  }

  function analyze() {
    if (!running) return;
    last = performance.now();
    firstChange = 0;
    const bounds = metrics();
    let reading: LiveReading;
    try {
      if (full || last - lastFull > 5000 || previous !== bounds || !dirty.size || [...dirty].some(element => !element.isConnected)) {
        const measured = measure(settings);
        lastFull = last;
        baseline = measured.findings;
        limited = measured.truncated;
        reading = { type: 'live-reading', token, scope: 'page', result: { ...measured.actual, ...measured } };
        sizes?.disconnect();
        sizes?.observe(document.documentElement);
        document.querySelectorAll('main > section, main > article, main > div, body > header, body > footer, body > aside')
          .forEach((element, index) => { if (index < 30) sizes?.observe(element); });
      } else {
        // Page-wide overflow and collision rules also depend on neighbors. Refresh
        // those in a bounded full pass after local changes settle.
        let partialLimited = false;
        const roots = [...dirty].filter(root => ![...dirty].some(other => other !== root && other.contains(root)));
        for (const root of roots) {
          const path = selector(root);
          const partial = measure(settings, root);
          partialLimited ||= partial.truncated;
          baseline = baseline.filter(item => item.category === 'overflow' || item.category === 'overlap' ||
            !belongsToScope(item.selector, path)).concat(partial.findings);
        }
        const findings = baseline.slice(0, 160);
        const actual = { width: innerWidth, height: innerHeight };
        reading = { type: 'live-reading', token, scope: 'section', result: { ...actual, actual,
          findings, truncated: limited || partialLimited || baseline.length > 160, scrollOffset: { x: scrollX, y: scrollY } } };
      }
      previous = bounds;
      dirty.clear();
      full = false;
      void chrome.runtime.sendMessage(reading).then(reply => { if (!reply) dispose(); }, dispose);
      if (reading.scope === 'section') {
        timer = setTimeout(() => { full = true; schedule(); }, 1800);
      }
    } catch {
      full = true;
      dirty.clear();
    }
  }

  function pause() {
    running = false;
    clearTimeout(timer);
    observer?.disconnect();
    sizes?.disconnect();
    listeners?.abort();
    firstChange = 0;
    dirty.clear();
  }

  function resume() {
    if (running) return;
    running = true;
    full = true;
    observer = new MutationObserver(records => {
      const relevant = records.filter(record => {
        if (overlay(record.target)) return false;
        if (record.type !== 'childList') return true;
        const nodes = [...record.addedNodes, ...record.removedNodes];
        return nodes.some(node => !overlay(node));
      });
      for (const record of relevant) scopeFor(record.target);
      if (relevant.length) schedule();
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'width', 'height', 'open', 'aria-hidden'] });
    const observed = new WeakMap<Element, string>();
    sizes = new ResizeObserver(entries => {
      for (const { target, contentRect } of entries) {
        const value = dimensionsKey(contentRect);
        const old = observed.get(target);
        observed.set(target, value);
        if (old === undefined || old === value) continue;
        scopeFor(target);
        schedule();
      }
    });
    sizes.observe(document.documentElement);
    listeners = new AbortController();
    window.addEventListener('resize', () => { full = true; schedule(); }, { signal: listeners.signal });
    schedule();
  }

  function receive(message: LiveCommand, sender: { id?: string }, reply: (response: unknown) => void) {
    if (sender.id !== chrome.runtime.id || !message) return;
    switch (message.type) {
      case 'live-initialize':
        pause();
        settings = message.settings;
        token = message.token;
        resume();
        break;
      case 'live-configure':
        settings = message.settings;
        full = true;
        schedule();
        break;
      case 'live-pause': pause(); break;
      case 'live-resume': if (token) resume(); break;
      case 'live-dispose': dispose(); break;
      default: return;
    }
    reply({ ok: true });
  }

  function dispose() {
    pause();
    chrome.runtime.onMessage.removeListener(receive);
    window.removeEventListener('pagehide', dispose);
    installed.responsiveDoctorLiveListener = false;
  }

  chrome.runtime.onMessage.addListener(receive);
  window.addEventListener('pagehide', dispose, { once: true });
}
