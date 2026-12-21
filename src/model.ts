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
export type Severity = 'high' | 'medium' | 'low';
export type Dimensions = { width: number; height: number };
export type Box = { x: number; y: number; width: number; height: number };
export type Evidence = Record<string, string | number>;
export type Finding = {
  category: Category;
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
  screenshots?: boolean;
  status: 'running' | 'complete' | 'cancelled' | 'error';
  planned: Dimensions[];
  active?: Dimensions;
  results: Breakpoint[];
  message?: string;
};
export type ScanInput = { sizes: Dimensions[]; screenshots: boolean };
export type Request =
  | { type: 'start'; tabId: number; options: ScanInput }
  | { type: 'cancel' | 'clear' }
  | { type: 'locate'; reportId: string; breakpoint: number; finding: number };
export type ScanStatus = Pick<Report, 'status' | 'active' | 'message' | 'screenshots'> & { done: number; total: number };
export type PanelRequest =
  | { type: 'panel-status' | 'panel-dashboard' }
  | { type: 'panel-start'; options: ScanInput };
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
