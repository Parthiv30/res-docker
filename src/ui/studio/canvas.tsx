import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { categories, dimensionsKey, type Box, type Breakpoint, type Finding, type Report } from '../../model';
import type { Group, Occurrence } from '../groups';
import { cropFor, intersection, position } from './geometry';
import { loadImage } from '../../phase2/images';
import { Icon } from './icons';

export type Match = { group: Group; occurrence: Occurrence };
type Zoom = 'fit' | 'actual' | number;
type Connector = { x1: number; y1: number; x2: number; y2: number };
const smooth = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

function CaptureLens({ finding, capture, region, src, lensRef }: {
  finding: Finding; capture: Box; region: Box; src: string; lensRef: React.RefObject<HTMLElement | null>;
}) {
  const mark = (bounds: Box, className: string, label?: string) => {
    const visible = intersection(bounds, region);
    return visible && <span className={className} style={position(visible, region)}>{label}</span>;
  };
  const pair = finding.overlapBoxes;
  const highlighted = intersection(finding.box, region);
  const annotation = highlighted && position(highlighted, region);
  return <figure className="capture-lens" ref={lensRef} aria-label="Magnified area of the captured page">
    <div className="lens-image" style={{ aspectRatio: region.width / region.height,
      width: `min(100%, calc(var(--lens-image-max, 260px) * ${region.width / region.height}))` }}>
      <img src={src} alt="" draggable={false} style={{ ...position(capture, region), maxWidth: 'none' }} />
      {pair && mark(pair.primary, 'lens-box lens-box-a', 'A')}
      {pair && mark(pair.related, 'lens-box lens-box-b', 'B')}
      {highlighted && annotation && <>
        <span className={`lens-mark ${pair || finding.category === 'overlap' ? 'lens-intersection' : ''}`} style={annotation} />
        {highlighted.width / region.width >= .14 && <span aria-hidden="true" className="lens-measure lens-measure-x"
          style={{ left: annotation.left, width: annotation.width,
            top: (highlighted.y + highlighted.height - region.y) / region.height < .79 ?
              `calc(${annotation.top} + ${annotation.height} + 3px)` : `calc(${annotation.top} - 5px)` }}>
          <b>{finding.box.width} px</b></span>}
        {highlighted.height / region.height >= .14 && <span aria-hidden="true" className="lens-measure lens-measure-y"
          style={{ top: annotation.top, height: annotation.height,
            left: (highlighted.x + highlighted.width - region.x) / region.width < .82 ?
              `calc(${annotation.left} + ${annotation.width} + 4px)` : `calc(${annotation.left} - 5px)` }}>
          <b>{finding.box.height} px</b></span>}
      </>}
    </div>
    <figcaption><strong>{categories[finding.category]}</strong><span>{finding.box.width} × {finding.box.height} px</span></figcaption>
  </figure>;
}

export function Canvas({ report, result, matches, selected, choose, hostname, screenshots }: {
  report: Report; result: Breakpoint; matches: Match[]; selected?: Match; choose: (group: Group) => void;
  hostname: string; screenshots?: boolean;
}) {
  const key = result.screenshot;
  const [image, setImage] = useState<{ key: string; url?: string }>();
  const [imageFailed, setImageFailed] = useState(false);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [pixels, setPixels] = useState<number>();
  const [area, setArea] = useState({ width: 420, height: 500 });
  const [connector, setConnector] = useState<Connector>();
  const [dragging, setDragging] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const activeMarker = useRef<HTMLButtonElement>(null);
  const lens = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!key) return;
    let current = true;
    let url: string | undefined;
    void loadImage(report, result).then(blob => {
      if (!current) return;
      url = blob && URL.createObjectURL(blob);
      setImage({ key, url });
    }, () => { if (current) setImage({ key }); });
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [key, report.id]);

  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const update = () => setArea({ width: node.clientWidth, height: node.clientHeight });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, []);

  const src = image?.key === key && !imageFailed ? image?.url : undefined;
  const { width, height } = result.actual;
  const capture = useMemo(() => result.captureBounds ?? { x: 0, y: 0, width, height }, [result.captureBounds, width, height]);
  const visible = useMemo(() => matches.flatMap(match => {
    const box = intersection(match.occurrence.finding.box, capture);
    return box ? [{ match, box }] : [];
  }), [matches, capture]);
  const finding = selected?.occurrence.finding;
  const region = finding && cropFor(finding, capture);
  const pixelRatio = (pixels ?? capture.width) / capture.width;
  const fit = Math.min(1, Math.max(.06, (area.width - 88) / width), Math.max(.06, (area.height - 88) / height));
  const scale = zoom === 'fit' ? fit : pixelRatio * (zoom === 'actual' ? 1 : zoom);
  const zoomPercent = Math.round(scale / pixelRatio * 100);
  const viewportInCapture = intersection({ x: 0, y: 0, width, height }, capture);

  function revealFinding(behavior: ScrollBehavior = smooth()) {
    const view = stage.current;
    const marker = activeMarker.current;
    if (!view || !marker) return;
    const viewport = view.getBoundingClientRect();
    const rect = marker.getBoundingClientRect();
    view.scrollBy({
      left: rect.left + rect.width / 2 - viewport.left - viewport.width / 2,
      top: rect.top + rect.height / 2 - viewport.top - viewport.height / 2,
      behavior,
    });
  }

  useEffect(() => {
    if (src && pixels) revealFinding();
  }, [selected?.group.key, src, pixels]);

  useLayoutEffect(() => {
    if (!anchor.current || !stage.current) return;
    const view = stage.current;
    const { x, y } = anchor.current;
    anchor.current = null;
    view.scrollTo({ left: x * view.scrollWidth - view.clientWidth / 2,
      top: y * view.scrollHeight - view.clientHeight / 2, behavior: 'instant' });
  }, [scale, zoom]);

  useLayoutEffect(() => {
    const view = stage.current;
    const frame = plot.current;
    const target = activeMarker.current;
    const detail = lens.current;
    if (!view || !frame || !target || !detail || !src) {
      setConnector(undefined);
      return;
    }
    let raf = 0;
    const draw = () => {
      const base = frame.getBoundingClientRect();
      const scroller = view.getBoundingClientRect();
      const mark = target.getBoundingClientRect();
      const pane = detail.getBoundingClientRect();
      // Only connect simultaneously visible regions in the side-by-side view.
      if (pane.left < scroller.right - 2 || mark.bottom < scroller.top || mark.top > scroller.bottom ||
          mark.right < scroller.left || mark.left > scroller.right) {
        setConnector(undefined);
        return;
      }
      const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
      setConnector({ x1: clamp(mark.right, scroller.left, scroller.right) - base.left,
        y1: clamp(mark.top + mark.height / 2, scroller.top, scroller.bottom) - base.top,
        x2: pane.left - base.left, y2: pane.top + Math.min(92, pane.height / 2) - base.top });
    };
    const update = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    observer.observe(detail);
    observer.observe(target);
    view.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      view.removeEventListener('scroll', update);
      cancelAnimationFrame(raf);
    };
  }, [src, selected?.group.key, scale, Boolean(region)]);

  function changeZoom(next: Zoom) {
    const view = stage.current;
    if (view) anchor.current = {
      x: (view.scrollLeft + view.clientWidth / 2) / Math.max(1, view.scrollWidth),
      y: (view.scrollTop + view.clientHeight / 2) / Math.max(1, view.scrollHeight),
    };
    setZoom(next);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.pointerType === 'touch' ||
        (event.target instanceof Element && event.target.closest('button, a'))) return;
    const view = event.currentTarget;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: view.scrollLeft, top: view.scrollTop };
    view.setPointerCapture(event.pointerId);
    setDragging(true);
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    event.currentTarget.scrollTo({ left: start.left - event.clientX + start.x,
      top: start.top - event.clientY + start.y, behavior: 'instant' });
  }
  function endDrag() { drag.current = null; setDragging(false); }

  return <section className="studio-canvas" aria-label="Screenshot diagnostic canvas">
    <header className="studio-canvas-tools">
      <div className="canvas-mode" role="group" aria-label="Screenshot scale">
        <button disabled={!src} aria-pressed={zoom === 'fit'} onClick={() => changeZoom('fit')}>Fit</button>
        <button disabled={!src} aria-pressed={zoom === 'actual'} onClick={() => changeZoom('actual')}>Actual size</button>
      </div>
      <span className="tool-divider" aria-hidden="true" />
      <div className="canvas-zoom" role="group" aria-label="Zoom">
        <button disabled={!src || zoomPercent <= 10} aria-label="Zoom out"
          onClick={() => changeZoom(Math.max(.1, zoomPercent / 125))}>−</button>
        <output aria-label="Zoom level">{src ? zoomPercent + '%' : '—'}</output>
        <button disabled={!src || zoomPercent >= 400} aria-label="Zoom in"
          onClick={() => changeZoom(Math.min(4, zoomPercent / 80))}>+</button>
      </div>
      <label className="canvas-select"><span className="studio-sr">Navigate screenshot</span>
        <select value="" disabled={!src} onChange={event => {
          if (event.target.value === 'finding') revealFinding();
          else if (stage.current) stage.current.scrollTo({ top: event.target.value === 'end' ? stage.current.scrollHeight : 0, behavior: smooth() });
        }}>
          <option value="" disabled>{result.captureBounds || !key ? 'Full page' : 'Viewport'}</option>
          <option value="start">Page start</option>{finding && <option value="finding">Selected finding</option>}
          <option value="end">Page end</option>
        </select></label>
      <span className="tool-spacer" />
      <label className="canvas-select"><span className="studio-sr">Screenshot highlights</span>
        <select value="" disabled={!visible.length || !src} onChange={event => {
          const hit = visible[Number(event.target.value)];
          if (!hit) return;
          if (hit.match.group.key === selected?.group.key) revealFinding();
          else choose(hit.match.group);
        }}>
          <option value="" disabled>{visible.length} {visible.length === 1 ? 'highlight' : 'highlights'}</option>
          {visible.map(({ match }, index) => <option key={match.group.key} value={index}>
            {categories[match.occurrence.finding.category]} · {match.occurrence.finding.element}</option>)}
        </select></label>
      <span className="canvas-size">{width} × {height}</span>
    </header>
    <div className={`studio-plot ${region && src ? 'has-lens' : ''}`} ref={plot}>
      <div ref={stage} className={`studio-stage ${dragging ? 'is-dragging' : ''} ${src ? 'is-interactive' : ''}`}
        tabIndex={src ? 0 : undefined} aria-label="Scrollable screenshot. Drag to pan."
        onPointerDown={src ? startDrag : undefined} onPointerMove={moveDrag} onPointerUp={endDrag}
        onPointerCancel={endDrag} onLostPointerCapture={endDrag}>
        {src ? <div className="shot-bed">
          <div className="shot-frame" style={{ width: capture.width * scale }}>
            <div className="shot-ruler width-ruler" aria-hidden="true" style={{ width: (viewportInCapture?.width ?? Math.min(capture.width, width)) * scale,
                left: ((viewportInCapture?.x ?? capture.x) - capture.x) * scale }}>
              <span>{width} px</span>
            </div>
            {viewportInCapture && <div className="shot-ruler height-ruler" aria-hidden="true"
              style={{ height: viewportInCapture.height * scale, top: (viewportInCapture.y - capture.y) * scale }}><span>{height} px</span></div>}
            <img className="studio-shot" src={src} alt={`${hostname} at ${dimensionsKey(result)}`}
              width={capture.width} height={capture.height} draggable={false}
              onLoad={event => setPixels(event.currentTarget.naturalWidth)} onError={() => setImageFailed(true)} />
            {visible.map(({ match, box }) => <button key={match.group.key}
              ref={selected?.group.key === match.group.key ? activeMarker : undefined}
              className={`studio-marker ${match.occurrence.finding.severity}`}
              aria-pressed={selected?.group.key === match.group.key}
              aria-label={'Inspect ' + categories[match.occurrence.finding.category]}
              style={position(box, capture)} onClick={() => choose(match.group)} />)}
          </div>
        </div> : <div className="studio-canvas-empty"><Icon name="image" />
          <strong>{imageFailed ? 'Screenshot could not be opened' : key && image?.key !== key ? 'Loading screenshot…' :
            key ? 'Screenshot unavailable' : result.screenshotNote ? 'Screenshot unavailable at this viewport' :
              screenshots ? 'No image saved' : 'Screenshots were off for this scan'}</strong>
          <p>{result.screenshotNote ?? (key ? 'This capture could not be read from the current session.' :
            'Enable Capture screenshots in the extension and run a new scan to inspect the page visually.')}</p>
        </div>}
      </div>
      {src && finding && region && <div className="capture-lens-cell">
        <CaptureLens finding={finding} capture={capture} region={region} src={src} lensRef={lens} />
      </div>}
      {connector && <svg className="studio-connector" aria-hidden="true">
        <line {...connector} /><circle cx={connector.x1} cy={connector.y1} r="3" />
      </svg>}
    </div>
    {src && <footer className="studio-canvas-foot"><span><Icon name="pan" /> Drag to pan</span>
      <span>{capture.width} × {capture.height} px{result.captureBounds ? ' full page' : ''}</span>
      {matches.length > visible.length && <span>{matches.length - visible.length} outside capture</span>}
      {!!result.maskedSurfaces && <span>Private controls and embeds masked</span>}</footer>}
  </section>;
}
