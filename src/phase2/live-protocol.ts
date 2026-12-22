import type { Breakpoint, SiteSettings } from '../model';

export const LIVE = 'responsiveDoctorLive';
export type LiveCommand =
  | { type: 'live-initialize'; token: string; settings: SiteSettings }
  | { type: 'live-configure'; settings: SiteSettings }
  | { type: 'live-pause' | 'live-resume' | 'live-dispose' };
export type LiveReading = { type: 'live-reading'; token: string; result: Breakpoint; scope: 'page' | 'section' };

export function belongsToScope(selector: string, root: string) {
  return selector === root || selector.startsWith(root + ' > ');
}
