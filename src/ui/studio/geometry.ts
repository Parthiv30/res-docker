import type { Box, Finding } from '../../model';

export function intersection(a: Box, b: Box): Box | undefined {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

export function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y };
}

export function position(box: Box, relative: Box) {
  return {
    left: (box.x - relative.x) / relative.width * 100 + '%',
    top: (box.y - relative.y) / relative.height * 100 + '%',
    width: box.width / relative.width * 100 + '%',
    height: box.height / relative.height * 100 + '%',
  };
}

export function cropFor(finding: Finding, capture: Box) {
  const target = intersection(finding.box, capture);
  if (!target) return;
  const pair = finding.overlapBoxes;
  const combined = pair && union(union(pair.primary, pair.related), target);
  const focus = combined && combined.width <= target.width * 3 + 160 &&
    combined.height <= target.height * 3 + 160 ? combined : target;
  const width = Math.min(capture.width, Math.max(156, focus.width + 36));
  const height = Math.min(capture.height, Math.max(100, focus.height + 38));
  const x = Math.max(capture.x, Math.min(capture.x + capture.width - width, focus.x + (focus.width - width) / 2));
  const y = Math.max(capture.y, Math.min(capture.y + capture.height - height, focus.y + (focus.height - height) / 2));
  return { x, y, width, height };
}
