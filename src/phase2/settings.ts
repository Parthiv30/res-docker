import { rules, type Finding, type SiteSettings, type SiteExclusion, type SuppressionKind } from '../model';

export const defaultSiteSettings: SiteSettings = { confidence: 'medium', sensitivity: 'normal', exclusions: [] };
const keyFor = (origin: string) => 'site-settings:' + origin;
const kinds = new Set<SuppressionKind>(['intentional', 'false-positive', 'ignored']);

export function validateSiteSettings(data: SiteSettings): SiteSettings {
  if (!data || !['medium', 'high'].includes(data.confidence) || !['normal', 'strict'].includes(data.sensitivity) ||
      !Array.isArray(data.exclusions) || data.exclusions.length > 200) throw new Error('Use valid settings with at most 200 exclusions per site.');
  return {
    confidence: data.confidence, sensitivity: data.sensitivity,
    exclusions: data.exclusions.map(item => {
      if (!item || typeof item.id !== 'string' || item.id.length > 80 || !kinds.has(item.kind) ||
          (item.rule !== undefined && !Object.values(rules).includes(item.rule)) ||
          (item.selector !== undefined && (typeof item.selector !== 'string' || !item.selector.trim() || item.selector.length > 500)) ||
          (item.issue !== undefined && (typeof item.issue !== 'string' || item.issue.length > 1400)) ||
          !(item.rule || item.selector || item.issue)) throw new Error('An exclusion is invalid.');
      return { id: item.id, kind: item.kind, rule: item.rule, selector: item.selector?.trim(), issue: item.issue };
    }),
  };
}

export async function readSiteSettings(origin: string): Promise<SiteSettings> {
  const key = keyFor(origin);
  const data = (await chrome.storage.local.get(key))[key];
  try { return data ? validateSiteSettings(data as SiteSettings) : defaultSiteSettings; }
  catch { return defaultSiteSettings; }
}

export async function writeSiteSettings(origin: string, settings: SiteSettings) {
  const url = URL.canParse(origin) ? new URL(origin) : null;
  if (!url || url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid website origin.');
  await chrome.storage.local.set({ [keyFor(origin)]: validateSiteSettings(settings) });
}

export function issueKey(issue: Finding) {
  const first = issue.identity?.reliable ? issue.identity.key : issue.selector;
  const second = issue.relatedIdentity?.reliable ? issue.relatedIdentity.key : issue.related;
  const elements = second ? [first, second].sort() : [first];
  return JSON.stringify([issue.rule ?? rules[issue.category], ...elements]);
}

export function applySiteSettings(findings: Finding[], settings: SiteSettings,
    selectorMatch: (issue: Finding, test: string) => boolean = (issue, test) => issue.selector === test || issue.related === test) {
  for (const issue of findings) {
    const rule = issue.rule ?? rules[issue.category];
    const matches = (item: SiteExclusion) => (!item.rule || item.rule === rule) &&
      (!item.issue || item.issue === issueKey(issue)) && (!item.selector || selectorMatch(issue, item.selector));
    const excluded = settings.exclusions.find(matches);
    const belowThreshold = (settings.confidence === 'high' && issue.confidence !== 'high') ||
      (settings.sensitivity === 'strict' && issue.severity === 'low');
    issue.suppressed = excluded?.kind ?? (belowThreshold ? 'threshold' : undefined);
  }
}
