import { rules, type Box, type Evidence, type Finding } from '../model';
import { identify } from './identity';

export type Item = {
  el: HTMLElement;
  parent?: Item;
  rect: DOMRect;
  visible: DOMRect;
  style: CSSStyleDeclaration;
  decorative: boolean;
  contained: boolean;
  positioned: boolean;
  carousel: boolean;
  verticalScroll: boolean;
  truncates: boolean;
  clip: DOMRect;
};
export type Context = {
  width: number;
  height: number;
  root: HTMLElement;
  items: Item[];
  index: Map<Element, Item>;
  incomplete?: boolean;
};
export type Detector = (context: Context) => Iterable<Finding>;
export const tolerance = 3;
export const clips = (value: string) => /^(hidden|clip|auto|scroll)$/.test(value);
export const scrolls = (value: string) => /^(auto|scroll)$/.test(value);
export const round = (value: number) => Math.round(value * 10) / 10;
export const asBox = (r: DOMRect): Box => ({
  x: round(r.left), y: round(r.top), width: round(r.width), height: round(r.height),
});
export function clientBox(el: HTMLElement, rect: DOMRect) {
  const scaleX = rect.width / (el.offsetWidth || rect.width || 1);
  const scaleY = rect.height / (el.offsetHeight || rect.height || 1);
  return new DOMRect(rect.left + el.clientLeft * scaleX, rect.top + el.clientTop * scaleY,
    el.clientWidth * scaleX, el.clientHeight * scaleY);
}
export function intersect(a: DOMRect, b: DOMRect) {
  const x = Math.max(a.left, b.left);
  const y = Math.max(a.top, b.top);
  return new DOMRect(x, y, Math.max(0, Math.min(a.right, b.right) - x),
    Math.max(0, Math.min(a.bottom, b.bottom) - y));
}
export function clipAxes(clip: DOMRect, box: DOMRect, x: boolean, y: boolean) {
  return intersect(clip, new DOMRect(x ? box.left : clip.left, y ? box.top : clip.top,
    x ? box.width : clip.width, y ? box.height : clip.height));
}
export function overflowX(rect: DOMRect, edges: { left: number; right: number }) {
  return Math.max(0, edges.left - rect.left, rect.right - edges.right);
}
export function selector(el: HTMLElement) {
  const path = [];
  for (let current: Element | null = el; current; current = current.parentElement) {
    const parent: Element | null = current.parentElement;
    if (!parent) {
      path.unshift('html');
      break;
    }
    const tag = CSS.escape(current.localName);
    let rank = 1;
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === current.localName) rank++;
    }
    path.unshift(parent === document.documentElement ? tag : tag + ':nth-of-type(' + rank + ')');
  }
  return path.join(' > ');
}
// Only computed layout properties requested by a detector are returned to the extension.
export function css(item: Item, properties: string[]): Evidence {
  return Object.fromEntries(properties.map(property => [property, item.style.getPropertyValue(property)]));
}
export function finding(item: Item, data: Omit<Finding, 'box' | 'selector' | 'element'>, box = item.visible): Finding {
  const path = selector(item.el);
  return { ...data, box: asBox(box), selector: path, element: '<' + item.el.localName + '>',
    rule: rules[data.category], identity: identify(item.el, path) };
}

export function snapshot(scope?: HTMLElement): { context: Context; truncated: boolean } {
  const root = document.documentElement;
  const boundary = new DOMRect(-1e7, -1e7, 2e7, 2e7);
  const items: Item[] = [];
  const index = new Map<Element, Item>();
  const walker = document.createTreeWalker(scope ?? root, NodeFilter.SHOW_ELEMENT, {
    acceptNode(el) {
      if (!(el instanceof HTMLElement) ||
          el.matches('script,style,template,noscript,[hidden],[inert],[data-responsive-doctor-panel]')) {
        return NodeFilter.FILTER_REJECT;
      }
      const style = getComputedStyle(el);
      return style.display === 'none' || Number(style.opacity) <= 0.01 ||
        style.contentVisibility === 'hidden' ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    },
  });
  const inheritedClip = new Map<Item | undefined, DOMRect>();
  if (scope) {
    let clip = boundary;
    for (let ancestor = scope.parentElement; ancestor && ancestor !== root && ancestor !== document.body; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      clip = clipAxes(clip, clientBox(ancestor, ancestor.getBoundingClientRect()), clips(style.overflowX), clips(style.overflowY));
    }
    inheritedClip.set(undefined, clip);
  }
  let el: Node | null = scope ?? root;
  for (; el && index.size < 5500; el = walker.nextNode()) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    const parent = el.parentElement ? index.get(el.parentElement) : undefined;
    const rect = el.getBoundingClientRect();
    const clip = inheritedClip.get(parent) ?? boundary;
    const positioned = !!parent?.positioned || /^(absolute|fixed|sticky)$/.test(style.position) ||
      style.transform !== 'none' || style.translate !== 'none';
    const decorative = !!parent?.decorative || el.matches('[aria-hidden="true"],[role="presentation"],[role="none"]') ||
      style.clipPath !== 'none' || style.clip !== 'auto';
    const rootBox = el === document.body || el === root;
    const xClip = !rootBox && clips(style.overflowX);
    const yClip = !rootBox && clips(style.overflowY);
    const carousel = !!parent?.carousel || el.matches('[aria-roledescription="carousel" i], [data-carousel]') ||
      style.scrollSnapType !== 'none';
    const item: Item = {
      verticalScroll: !!parent && (parent.verticalScroll || (parent.el !== document.body &&
        parent.el !== root && scrolls(parent.style.overflowY))),
      el, parent, style, rect, clip, visible: intersect(clip, rect), positioned, decorative, carousel,
      contained: !!parent?.contained || (!rootBox && scrolls(style.overflowX)),
      truncates: !!parent?.truncates || style.textOverflow.includes('ellipsis') ||
        Number.parseInt(style.getPropertyValue('-webkit-line-clamp')) > 0 ||
        Number.parseInt(style.getPropertyValue('line-clamp')) > 0,
    };
    index.set(el, item);
    inheritedClip.set(item, xClip || yClip ? clipAxes(clip, clientBox(el, rect), xClip, yClip) : clip);
    if (!decorative && style.visibility === 'visible' && rect.width > 1 && rect.height > 1 &&
        item.visible.width > 1 && item.visible.height > 1) items.push(item);
  }
  return { context: { width: innerWidth, height: innerHeight, root, items, index }, truncated: el !== null };
}
