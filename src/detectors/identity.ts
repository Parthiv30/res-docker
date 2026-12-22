import type { ElementIdentity } from '../model';

function signature(value: string) {
  let hash = 2166136261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}

export function identify(element: HTMLElement, path: string): ElementIdentity {
  for (const attribute of ['id', 'data-testid', 'data-test']) {
    const value = element.getAttribute(attribute);
    if (!value || value.length > 160) continue;
    const candidate = '[' + attribute + '="' + CSS.escape(value) + '"]';
    if (document.querySelectorAll(candidate).length === 1) {
      return { key: element.localName + ':' + attribute + ':' + signature(value), reliable: true };
    }
  }
  return { key: element.localName + ':' + signature(path), reliable: false };
}
