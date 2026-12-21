// The same rounded-window optics used by Visual CSS Inspector. The map encodes
// distances to the panel's perimeter and never samples the underlying page.
const svgNamespace = 'http://www.w3.org/2000/svg';
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function lensTexture(width: number, height: number, radius: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  const image = context.createImageData(width, height);
  const bytes = image.data;
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const band = Math.min(radius * .72, 10, height / 4);

  for (let y = 0; y < height; y++) {
    const dy = y + .5 - halfHeight;
    const ny = Math.max(0, Math.abs(dy) - (halfHeight - radius));
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      bytes[i] = bytes[i + 1] = 128;
      bytes[i + 3] = 255;
      if (y >= band && y < height - band && x >= radius && x < width - radius) continue;
      const dx = x + .5 - halfWidth;
      const nx = Math.max(0, Math.abs(dx) - (halfWidth - radius));
      const distance = Math.hypot(nx, ny);
      const depth = radius - distance;
      if (!distance || depth >= band) continue;
      const u = clamp(depth / band, 0, 1);
      const offset = 127.5 * (1 - u) ** 2.05 / distance;
      bytes[i] = Math.round(127.5 - offset * nx * Math.sign(dx));
      bytes[i + 1] = Math.round(127.5 - offset * ny * Math.sign(dy));
      bytes[i + 2] = Math.round(255 * (1 - u ** 2) ** 2);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL('image/png');
}

function makeFilter(root: ShadowRoot, width: number, height: number, radius: number, fallback: () => void) {
  const texture = lensTexture(width, height, radius);
  const id = 'responsive-doctor-lens-' + crypto.randomUUID();
  const holder = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true' });
  const defs = svg('defs', {});
  const filter = svg('filter', {
    id, x: '0%', y: '0%', width: '100%', height: '100%', filterUnits: 'objectBoundingBox',
    primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB',
  });
  holder.append(defs);
  defs.append(filter);

  const blur = svg('feGaussianBlur', { in: 'SourceGraphic', edgeMode: 'duplicate', result: 'frost' });
  const transfer = svg('feComponentTransfer', { in: 'frost', result: 'balanced' });
  const channels = ['feFuncR', 'feFuncG', 'feFuncB'] as const;
  const curves = channels.map(channel => svg(channel, { type: 'table' }));
  transfer.append(...curves);
  const map = svg('feImage', { x: 0, y: 0, width, height, preserveAspectRatio: 'none', result: 'shape' });
  const warp = svg('feDisplacementMap', {
    in: 'SourceGraphic', in2: 'shape', xChannelSelector: 'R', yChannelSelector: 'G', result: 'refracted',
  });
  const rim = svg('feColorMatrix', {
    in: 'shape', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0', result: 'rim',
  });
  const edge = svg('feComposite', { in: 'refracted', in2: 'rim', operator: 'in', result: 'edge' });
  const merge = svg('feMerge', {});
  const center = svg('feMergeNode', { in: 'balanced' });
  merge.append(center, svg('feMergeNode', { in: 'edge' }));
  filter.append(blur, transfer, map, warp, rim, edge, merge);

  holder.style.cssText = 'position:absolute;pointer-events:none;overflow:hidden';
  map.addEventListener('error', fallback, { once: true });
  root.append(holder);
  map.setAttribute('href', texture);

  return {
    remove() { holder.remove(); },
    update(dark: boolean, transmission: number) {
      const lower = clamp(transmission / .7, 0, 1);
      const frost = transmission <= .7 ? 1 : (1 - transmission) / .3;
      const lift = (dark ? .23 + .24 * lower : .06 + .31 * lower) * frost;
      const levels = Array.from({ length: 17 }, (_, index) => {
        const x = index / 16;
        return clamp(dark ? x - lift * x ** 1.7 : x + lift * (1 - x) ** 2, 0, 1).toFixed(4);
      }).join(' ');
      for (const curve of curves) curve.setAttribute('tableValues', levels);
      blur.setAttribute('stdDeviation', ((9.6 + (.6 - Math.min(transmission, .7)) * 6) * frost ** 1.5).toFixed(2));
      center.setAttribute('in', transmission === 1 ? 'SourceGraphic' : 'balanced');
      warp.setAttribute('scale', (2 * Math.min(19, height * .38, width * .25) * Math.min(1, transmission / .48)).toFixed(2));
      return 'url("#' + id + '")' + (frost ? ' saturate(' + (1 + .07 * frost) + ')' : '');
    },
  };
}

export function mountGlass(root: ShadowRoot, pane: HTMLElement) {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const solid = matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const canRefract = CSS.supports('backdrop-filter', 'url("#lens") saturate(1.07)') &&
    typeof SVGFEDisplacementMapElement !== 'undefined' && typeof SVGFEImageElement !== 'undefined';
  const events = new AbortController();
  let structure = '';
  let filter: ReturnType<typeof makeFilter> | undefined;
  let blocked = false;
  let transmission = .6;
  let frame = 0;

  function clear() {
    filter?.remove();
    filter = undefined;
    structure = '';
    pane.style.removeProperty('backdrop-filter');
  }

  function refresh() {
    const { width: w, height: h } = pane.getBoundingClientRect();
    const width = Math.round(w);
    const height = Math.round(h);
    const showRim = !solid.matches && transmission > 0;
    pane.toggleAttribute('data-luminous', showRim);
    if (!showRim || !canRefract || blocked || width < 48 || height < 24 || width * height > 1_200_000) {
      clear();
      return;
    }
    const radius = Math.min(width / 2, height / 2, parseFloat(getComputedStyle(pane).borderTopLeftRadius) || 21);
    const size = [width, height, radius].join(':');
    if (size !== structure) {
      clear();
      try {
        filter = makeFilter(root, width, height, radius, () => { blocked = true; clear(); });
        structure = size;
      } catch { blocked = true; }
    }
    if (filter) pane.style.setProperty('backdrop-filter', filter.update(dark.matches, transmission));
  }

  const resize = new ResizeObserver(refresh);
  resize.observe(pane);
  for (const query of [dark, solid]) query.addEventListener('change', refresh, { signal: events.signal });
  pane.addEventListener('pointermove', event => {
    if (reducedMotion.matches || solid.matches || frame) return;
    const { clientX, clientY } = event;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const bounds = pane.getBoundingClientRect();
      pane.style.setProperty('--lens-x', (clientX - bounds.left) + 'px');
      pane.style.setProperty('--lens-y', (clientY - bounds.top) + 'px');
    });
  }, { passive: true, signal: events.signal });

  return {
    update(percent: number) {
      transmission = clamp(percent, 0, 100) / 100;
      pane.style.setProperty('--glass-transmission', String(transmission));
      pane.toggleAttribute('data-clear-glass', transmission >= .8);
      refresh();
    },
    dispose() {
      events.abort();
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      clear();
    },
  };
}
