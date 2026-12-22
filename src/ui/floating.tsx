import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { type PanelReply, type PanelRequest, type ScanStatus } from '../model';
import { ScanControls } from './popup';
import css from './styles.css?inline';
import glassCss from './glass.css?inline';
import { mountGlass } from './glass';

const isolated = globalThis as typeof globalThis & { responsiveDoctorDismiss?: () => void };

async function send(request: PanelRequest) {
  const reply = await chrome.runtime.sendMessage(request) as PanelReply;
  if (!reply?.ok) throw new Error(reply?.error ?? 'The extension did not respond.');
  return reply;
}

const preferenceKey = 'glassTransparency';

function FloatingControls({ dismiss, hide, show, setGlass }: {
  dismiss: () => void; hide: () => void; show: () => void; setGlass: (percent: number) => void;
}) {
  const [status, setStatus] = useState<ScanStatus>();
  const [ready, setReady] = useState(false);
  const [transparency, setTransparency] = useState(60);

  useEffect(() => {
    let active = true;
    void send({ type: 'panel-status' }).then(response => { if (active) setStatus(response.status); })
      .catch(() => {}).finally(() => { if (active) setReady(true); });
    void chrome.storage.local.get(preferenceKey).then(data => {
      const value = data[preferenceKey];
      if (active && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100) {
        setTransparency(value);
        setGlass(value);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [setGlass]);

  return <ScanControls hostname={location.hostname} ready={ready} status={status} onClose={dismiss}
    appearance={<label className="glass-setting"><span>Transparency</span>
      <input type="range" min="0" max="100" step="5" value={transparency}
        onChange={event => {
          const percent = Number(event.target.value);
          setTransparency(percent);
          setGlass(percent);
          void chrome.storage.local.set({ [preferenceKey]: percent }).catch(() => {});
        }} />
      <output>{transparency}%</output></label>}
    onStart={async options => {
      // Remove the host before CDP can measure the page or capture its pixels.
      hide();
      try { await send({ type: 'panel-start', options }); }
      catch (error) { show(); throw error; }
      dismiss();
    }}
    onLive={async () => {
      hide();
      try { await send({ type: 'panel-live' }); }
      catch (error) { show(); throw error; }
      dismiss();
    }}
    onDashboard={async () => { await send({ type: 'panel-dashboard' }); dismiss(); }} />;
}

function mount() {
  if (isolated.responsiveDoctorDismiss) {
    isolated.responsiveDoctorDismiss();
    return;
  }
  const host = document.createElement('div');
  const styles: Record<string, string> = {
    all: 'initial', display: 'block', position: 'fixed', inset: '14px 14px auto auto',
    margin: '0', border: '0', padding: '0', background: 'transparent', overflow: 'visible',
    'z-index': '2147483647', width: 'min(468px, calc(100vw - 28px))',
    'max-width': 'none', 'max-height': 'none', 'color-scheme': 'light dark',
  };
  for (const [name, value] of Object.entries(styles)) host.style.setProperty(name, value, 'important');
  host.setAttribute('popover', 'manual');
  host.setAttribute('data-responsive-doctor-panel', '');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  const glassSheet = new CSSStyleSheet();
  glassSheet.replaceSync(glassCss);
  shadow.adoptedStyleSheets = [sheet, glassSheet];
  const container = document.createElement('div');
  container.className = 'floating-surface';
  const scroll = document.createElement('div');
  scroll.className = 'glass-content';
  container.append(scroll);
  shadow.append(container);
  const optics = mountGlass(shadow, container);
  const root = createRoot(scroll);
  const events = new AbortController();

  function show() {
    document.documentElement.append(host);
    if (!host.matches(':popover-open')) host.showPopover();
  }

  function hide() { host.remove(); }

  function dismiss() {
    events.abort();
    hide();
    delete isolated.responsiveDoctorDismiss;
    optics.dispose();
    root.unmount();
  }

  isolated.responsiveDoctorDismiss = dismiss;
  document.addEventListener('pointerdown', event => {
    if (host.isConnected && !event.composedPath().includes(host)) dismiss();
  }, { capture: true, signal: events.signal });
  document.addEventListener('keydown', event => {
    if (host.isConnected && event.key === 'Escape') dismiss();
  }, { signal: events.signal });
  for (const event of ['click', 'input', 'change', 'keydown', 'pointerdown', 'pointerup', 'submit']) {
    host.addEventListener(event, event => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') dismiss();
      event.stopPropagation();
    }, { signal: events.signal });
  }

  try {
    show();
    root.render(<FloatingControls dismiss={dismiss} hide={hide} show={show} setGlass={optics.update} />);
  } catch (error) {
    dismiss();
    throw error;
  }
}

mount();
