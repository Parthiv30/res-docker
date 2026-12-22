export const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920] as const;
export const categories = {
  overflow: 'Horizontal overflow',
  overlap: 'Element overlap',
  text: 'Clipped or overflowing text',
  layout: 'Grid or flex overflow',
  media: 'Oversized media',
  touch: 'Small touch target',
} as const;

export type Category = keyof typeof categories;
export const rules = {
  overflow: 'layout.horizontal-overflow', overlap: 'layout.element-overlap', text: 'text.clipping',
  layout: 'layout.container-overflow', media: 'media.oversized', touch: 'accessibility.small-target',
} as const;
export type Rule = typeof rules[Category];
export type SuppressionKind = 'intentional' | 'false-positive' | 'ignored';
export type ElementIdentity = { key: string; reliable: boolean };
export type PageSection = { id: string; name: string; selector: string; order: number; documentOrder?: number[]; box: Box };
export type ScanSource = { id: string; loaderId: string; origin: string; pageUrl?: string };
export type Severity = 'high' | 'medium' | 'low';
export type Dimensions = { width: number; height: number };
export type Box = { x: number; y: number; width: number; height: number };
export type Evidence = Record<string, string | number>;
export type Finding = {
  category: Category;
  rule?: Rule;
  identity?: ElementIdentity;
  relatedIdentity?: ElementIdentity;
  sectionId?: string;
  suppressed?: SuppressionKind | 'threshold';
  severity: Severity;
  confidence: 'high' | 'medium';
  element: string;
  selector: string;
  related?: string;
  overlapBoxes?: { primary: Box; related: Box };
  box: Box;
  description: string;
  cause: string;
  fix: string;
  measurements: Evidence;
  css: Evidence;
};
export type Breakpoint = Dimensions & {
  actual: Dimensions;
  findings: Finding[];
  sections?: PageSection[];
  truncated: boolean;
  screenshot?: string;
  screenshotNote?: string;
  maskedSurfaces?: number;
  scrollOffset?: Pick<Box, 'x' | 'y'>;
  captureBounds?: Box;
};
export type Report = {
  id: string;
  tabId: number;
  hostname: string;
  startedAt: number;
  pageUrl?: string;
  pageTitle?: string;
  name?: string;
  historyError?: string;
  configuration?: ScanInput;
  screenshots?: boolean;
  status: 'running' | 'complete' | 'cancelled' | 'error';
  planned: Dimensions[];
  active?: Dimensions;
  results: Breakpoint[];
  message?: string;
};
export type ScanInput = { sizes: Dimensions[]; screenshots: boolean; saveHistory?: boolean };
export type SiteExclusion = { id: string; kind: SuppressionKind; rule?: Rule; selector?: string; issue?: string };
export type SiteSettings = { confidence: 'medium' | 'high'; sensitivity: 'normal' | 'strict'; exclusions: SiteExclusion[] };
export type LiveStatus = {
  tabId: number; pageUrl: string; status: 'running' | 'paused' | 'stopped'; updatedAt?: number; changedAt?: number;
  result?: Breakpoint; added: Finding[]; resolved: Finding[]; scope?: 'page' | 'section';
};
export type Request =
  | { type: 'start'; tabId: number; options: ScanInput }
  | { type: 'cancel' | 'clear' | 'history-clear' }
  | { type: 'history-save'; reportId: string }
  | { type: 'open-page'; pageUrl: string; options?: ScanInput }
  | { type: 'site-settings'; origin: string; settings: SiteSettings }
  | { type: 'live-start'; reportId: string }
  | { type: 'live-pause' | 'live-resume' | 'live-stop' }
  | { type: 'locate-section'; reportId: string; breakpoint: number; section: string }
  | { type: 'locate'; reportId: string; breakpoint: number; finding: number };
export type ScanStatus = Pick<Report, 'status' | 'active' | 'message' | 'screenshots'> & { done: number; total: number };
export type PanelRequest =
  | { type: 'panel-status' | 'panel-dashboard' }
  | { type: 'panel-start'; options: ScanInput }
  | { type: 'panel-live' };
export type PanelReply = { ok: true; status?: ScanStatus } | { ok: false; error: string };
export function summarize(report?: Report): ScanStatus | undefined {
  if (!report) return;
  return { status: report.status, active: report.active, message: report.message,
    done: report.results.length, total: report.planned.length, screenshots: report.screenshots };
}

export type Reply = { ok: true } | { ok: false; error: string };
export const REPORT = 'report';
export function dimensionsKey({ width, height }: Dimensions) { return width + '×' + height; }
export function normalizedSizes(sizes: Dimensions[]) {
  if (!Array.isArray(sizes) || !sizes.length || sizes.length > 16) {
    throw new Error('Choose between 1 and 16 viewport sizes.');
  }
  for (const size of sizes) {
    if (!size || !Number.isInteger(size.width) || !Number.isInteger(size.height) ||
        size.width < 240 || size.width > 2560 || size.height < 240 || size.height > 1600) {
      throw new Error('Use whole dimensions from 240–2560 px wide and 240–1600 px high.');
    }
  }
  return [...new Map(sizes.map(({ width, height }) => [dimensionsKey({ width, height }), { width, height }])).values()]
    .sort((a, b) => a.width - b.width || a.height - b.height);
}
export function preset(width: number): Dimensions {
  return { width, height: width < 768 ? 844 : width <= 1024 ? 900 : 1024 };
}
export function supportedUrl(url?: string) {
  if (!url || !URL.canParse(url)) return false;
  const parsed = new URL(url);
  return ['http:', 'https:'].includes(parsed.protocol) &&
    parsed.hostname !== 'chromewebstore.google.com' &&
    !(parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'));
}

// Keep page identity useful for local history without saving credentials, query tokens, or fragments.
export function storedPageUrl(url: string) {
  const page = new URL(url);
  return page.origin + page.pathname;
}

export const screenshotId = (reportId: string, index: number) => 'image:' + reportId + ':' + index;
