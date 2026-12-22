import type { Finding, PageSection } from '../model';
import { asBox, selector, type Context } from './geometry';

function describe(element: HTMLElement, display: string) {
  const tag = element.localName;
  const role = element.getAttribute('role');
  if (['nav', 'header', 'footer', 'aside', 'form', 'main'].includes(tag)) {
    return { nav: 'Navigation', header: 'Header', footer: 'Footer', aside: 'Sidebar', form: 'Form', main: 'Main content' }[tag];
  }
  const landmark = role && {
    navigation: 'Navigation', banner: 'Header', contentinfo: 'Footer', complementary: 'Sidebar',
    main: 'Main content', form: 'Form', region: 'Section',
  }[role];
  if (landmark) return landmark;
  if (tag === 'section' || tag === 'article') return 'Section';
  if (tag !== 'div') return;
  const marker = element.id + ' ' + element.className;
  const hint = /(?:^|[\s_-])(hero|masthead|features?|sidebar|footer|navbar|header|cards?|grid|form)(?:$|[\s_-])/i.exec(marker);
  if (hint) return ({ hero: 'Hero', masthead: 'Hero', feature: 'Features', features: 'Features', sidebar: 'Sidebar',
    footer: 'Footer', navbar: 'Navigation', header: 'Header', card: 'Cards', cards: 'Card grid', grid: 'Grid', form: 'Form',
  } as Record<string, string>)[hint[1].toLowerCase()];
  if (display.includes('grid') && element.children.length >= 3) return 'Card grid';
  if (element.querySelector(':scope > :is(h1,h2,h3), :scope > header > :is(h1,h2,h3)')) return 'Section';
}

export function pageSections(context: Context, findings: Finding[]) {
  const sections: PageSection[] = [];
  const index = new Map<Element, PageSection>();
  const body = document.body;
  if (!body) return sections;
  const general = { id: 'body', name: 'Page content', selector: 'html > body', order: -1,
    box: asBox(body.getBoundingClientRect()) };
  for (const [order, item] of context.items.entries()) {
    if (sections.length >= 40) break;
    const { el, rect } = item;
    if (el === body || rect.width < 120 || rect.height < 24) continue;
    const kind = describe(el, item.style.display) ??
      (el.localName === 'div' && el.parentElement?.matches('body,main,[role="main"]') && rect.height >= 120 ? 'Section' : undefined);
    if (!kind) continue;
    const heading = el.querySelector(':scope > :is(h1,h2,h3,h4), :scope > header > :is(h1,h2,h3,h4)');
    let name = (heading?.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!name) name = kind;
    const box = asBox(rect);
    const parent = el.parentElement && index.get(el.parentElement);
    if (parent && parent.name === name && Math.abs(parent.box.width - box.width) < 3 &&
        Math.abs(parent.box.height - box.height) < 3) continue;
    const path = selector(el);
    const documentOrder = [];
    for (let node: Element | null = el; node && node !== body; node = node.parentElement) {
      let position = 0;
      for (let previous = node.previousElementSibling; previous; previous = previous.previousElementSibling) position++;
      documentOrder.unshift(position);
    }
    const section = { id: path, selector: path, name, order, documentOrder, box };
    sections.push(section);
    index.set(el, section);
  }
  for (const finding of findings) {
    let section: PageSection | undefined;
    for (let node = document.querySelector(finding.selector); node; node = node.parentElement) {
      section = index.get(node);
      if (section) break;
      if (node === body) break;
    }
    finding.sectionId = section?.id ?? general.id;
  }
  if (!sections.length || findings.some(issue => issue.sectionId === general.id)) sections.unshift(general);
  return sections;
}
