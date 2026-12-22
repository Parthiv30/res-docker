import type { Box, Breakpoint, Report } from '../model';
import { historyImage } from './history';

export function imageBounds(result: Breakpoint): Box {
  return result.captureBounds ?? { x: 0, y: 0, ...result.actual };
}

export async function loadImage(report: Report, result: Breakpoint): Promise<Blob | undefined> {
  const key = result.screenshot;
  if (!key) return;
  const session = (await chrome.storage.session.get(key))[key];
  if (typeof session === 'string' && session.startsWith('/9j/')) {
    return new Blob([Uint8Array.from(atob(session), char => char.charCodeAt(0))], { type: 'image/jpeg' });
  }
  return historyImage(report.id, key);
}

export async function imageDifference(before: Blob, after: Blob, beforeBox: Box, afterBox: Box) {
  const a = await createImageBitmap(before);
  try {
    const b = await createImageBitmap(after);
    try {
      const left = Math.min(beforeBox.x, afterBox.x);
      const top = Math.min(beforeBox.y, afterBox.y);
      const right = Math.max(beforeBox.x + beforeBox.width, afterBox.x + afterBox.width);
      const bottom = Math.max(beforeBox.y + beforeBox.height, afterBox.y + afterBox.height);
      const scale = Math.min(1, 850 / (right - left), 1800 / (bottom - top));
      const w = Math.max(1, Math.round((right - left) * scale));
      const h = Math.max(1, Math.round((bottom - top) * scale));
      const canvas = new OffscreenCanvas(w, h);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('The browser could not render pixel differences.');
      const pixels = (bitmap: ImageBitmap, box: Box) => {
        context.clearRect(0, 0, w, h);
        context.drawImage(bitmap, (box.x - left) * scale, (box.y - top) * scale, box.width * scale, box.height * scale);
        return context.getImageData(0, 0, w, h);
      };
      const previous = pixels(a, beforeBox);
      const current = pixels(b, afterBox);
      const old = previous.data;
      const next = current.data;
      let changed = 0;
      let covered = 0;
      for (let i = 0; i < next.length; i += 4) {
        const had = old[i + 3] > 128;
        const has = next[i + 3] > 128;
        if (!had && !has) continue;
        covered++;
        const delta = Math.max(Math.abs(old[i] - next[i]), Math.abs(old[i + 1] - next[i + 1]), Math.abs(old[i + 2] - next[i + 2]));
        if (had !== has || delta > 38) {
          changed++;
          next[i] = 255; next[i + 1] = 105; next[i + 2] = 45; next[i + 3] = 230;
        } else {
          next[i + 3] = 145;
        }
      }
      context.putImageData(current, 0, 0);
      return { blob: await canvas.convertToBlob({ type: 'image/png' }), changedPercent: covered ? 100 * changed / covered : 0 };
    } finally { b.close(); }
  } finally { a.close(); }
}
