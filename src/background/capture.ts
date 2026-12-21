import type { Box, Dimensions } from '../model';
import type { Connection } from './cdp';

type Mask = {
  masked: number;
  verify: () => boolean;
  restore: () => void;
};
type CaptureWorld = typeof globalThis & { responsiveDoctorCapture?: Mask };

// Serialized into the isolated measurement world. The mask changes paint only.
function prepareMask() {
  const world = globalThis as CaptureWorld;
  world.responsiveDoctorCapture?.restore();
  const selector = 'input:not([type="hidden" i]),textarea,select,[contenteditable]:not([contenteditable="false" i]),[role="textbox"],iframe,object,embed,canvas,video';
  const opaque = (node: Element) => node.matches(selector) || !!node.shadowRoot || node.localName.includes('-');
  const editablePage = () => document.designMode === 'on' || document.body?.isContentEditable || document.documentElement.isContentEditable;
  const elements = () => document.querySelectorAll('*');
  const paints = (node: Element) => node.checkVisibility({ opacityProperty: true });
  const obscured = (node: Element) => getComputedStyle(node).display === 'contents';

  const nodes = elements();
  if (editablePage() || nodes.length > 20_000) return false;
  const candidates = [...nodes].filter(opaque);
  // A display:contents host does not have a paint box to mask at its boundary.
  if (candidates.some(obscured)) return false;
  const targets = candidates.filter(paints);
  const masked = targets.length;
  const sheet = new CSSStyleSheet();
  // New form fields and embeds are covered even if inserted during the capture.
  sheet.replaceSync(selector + ' { opacity: 0 !important; transition-property: none !important; }');
  const original: { style: CSSStyleDeclaration; value: string; priority: string }[] = [];
  const timer = window.setTimeout(restore, 12_000);

  function restore() {
    window.clearTimeout(timer);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(item => item !== sheet);
    for (const { style, value, priority } of original) {
      if (style.getPropertyValue('opacity') !== '0' || style.getPropertyPriority('opacity') !== 'important') continue;
      if (value) style.setProperty('opacity', value, priority);
      else style.removeProperty('opacity');
    }
    delete world.responsiveDoctorCapture;
  }

  function verify() {
    if (editablePage() || !document.adoptedStyleSheets.includes(sheet)) return false;
    const current = elements();
    return current.length <= 20_000 && ![...current].some(node => opaque(node) && (obscured(node) || paints(node)));
  }

  world.responsiveDoctorCapture = { masked, restore, verify };
  try {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    for (const node of targets) {
      if (!paints(node) || !(node instanceof HTMLElement || node instanceof SVGElement)) continue;
      const { style } = node;
      original.push({ style, value: style.getPropertyValue('opacity'), priority: style.getPropertyPriority('opacity') });
      style.setProperty('opacity', '0', 'important');
    }
    if (verify()) return { masked };
  } catch {
    // An unavailable mask must never fall through to an unmasked screenshot.
  }
  restore();
  return false;
}

type Captured = { data: string; masked: number; bounds: Box } | { note: string };
type Metrics = { cssContentSize: Box };
const restore = 'globalThis.responsiveDoctorCapture?.restore()';
const verify = 'globalThis.responsiveDoctorCapture?.verify() === true';

export async function capturePage(connection: Connection, viewport: Dimensions, offset: Pick<Box, 'x' | 'y'>,
    allowance: number, checkDocument: () => Promise<void>): Promise<Captured> {
  let overBudget = false;
  for (const attempt of [{ ratio: 1, quality: 76 }, { ratio: .74, quality: 56 }, { ratio: .52, quality: 44 }]) {
    await checkDocument();
    try {
      const mask = await connection.evaluate<{ masked: number } | false>('(' + prepareMask.toString() + ')()');
      if (!mask) return { note: 'Capture skipped because private controls could not be safely masked.' };
      const { cssContentSize: content } = await connection.send<Metrics>('Page.getLayoutMetrics');
      const x = Math.floor(content.x);
      const y = Math.floor(content.y);
      const width = Math.max(viewport.width, Math.ceil(content.x + content.width) - x);
      const height = Math.max(viewport.height, Math.ceil(content.y + content.height) - y);
      if (![width, height].every(value => Number.isFinite(value) && value > 0)) {
        return { note: 'The browser could not determine the document size.' };
      }
      // Downsample tall pages without cropping. Limit output dimensions and area
      // so the compositor and session storage can handle the full document.
      const maximum = Math.min(1, 1800 / width, 8192 / height, Math.sqrt(8_000_000 / (width * height)));
      const scale = maximum * attempt.ratio;
      const { data } = await connection.send<{ data?: string }>('Page.captureScreenshot', {
        format: 'jpeg', quality: attempt.quality, fromSurface: true, captureBeyondViewport: true,
        clip: { x, y, width, height, scale },
      });
      await checkDocument();
      if (!await connection.evaluate<boolean>(verify)) return { note: 'Capture discarded because protected content changed during capture.' };
      if (!data?.startsWith('/9j/')) continue;
      if (data.length <= allowance) return { data, masked: mask.masked,
        bounds: { x: x - offset.x, y: y - offset.y, width, height } };
      overBudget = true;
    } catch {
      // Retry at a smaller size while ensuring cancellation and navigation still stop the scan.
      await checkDocument();
    } finally {
      if (connection.attached) await connection.evaluate(restore).catch(() => {});
    }
  }
  return { note: overBudget ? 'This full-page screenshot exceeded its share of local storage.' :
    'The browser could not capture the full page at this viewport.' };
}
