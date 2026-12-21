import type { Category } from '../../model';

type IconName = Category | 'brand' | 'phone' | 'tablet' | 'laptop' | 'desktop' | 'copy' | 'locate' | 'check' | 'pan' | 'image';
const shapes: Record<IconName, React.ReactNode> = {
  brand: <><path d="M3 3h13v13H3zM10 8h11v13H10z" /><path className="icon-accent" d="M10 8h6v8h-6z" /></>,
  phone: <><rect x="7" y="2.5" width="10" height="19" rx="1.5"/><path d="M11 18.5h2"/></>,
  tablet: <><rect x="3" y="4.5" width="18" height="15" rx="1.4"/><path d="M11 16.8h2"/></>,
  laptop: <><path d="M4 16V5.5h16V16M2 18.5h20l-1.8 2H3.8z"/></>,
  desktop: <><rect x="2.5" y="3.5" width="19" height="13" rx="1"/><path d="M12 17v4m-5 0h10"/></>,
  overlap: <><rect x="3" y="3" width="12" height="12" rx="1"/><rect x="9" y="9" width="12" height="12" rx="1"/></>,
  overflow: <><path d="M4 5h16v14H4zM2 12h20m-17-3-3 3 3 3m14-6 3 3-3 3"/></>,
  text: <><path d="M3 5h18M6 5v3m12-3v3m-6-3v14m-3 0h6M3 21h18"/></>,
  layout: <><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M10 3v18m0-10h11"/></>,
  media: <><rect x="3" y="4" width="18" height="16" rx="1"/><circle cx="8" cy="9" r="1.2"/><path d="m3 17 5-4 4 3 5-6 4 4"/></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="1"/><circle cx="8" cy="9" r="1.2"/><path d="m3 17 5-4 4 3 5-6 4 4"/></>,
  touch: <><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/></>,
  locate: <><circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r=".8"/></>,
  check: <path d="m5 12 4 4 10-9"/>,
  pan: <path d="M8 12V6a1 1 0 0 1 2 0v5-7a1 1 0 0 1 2 0v7-6a1 1 0 0 1 2 0v6-4a1 1 0 0 1 2 0v7l2-2a1.4 1.4 0 0 1 2 2l-3 5-2 2h-5l-4-5-2-3a1.4 1.4 0 0 1 2-2z"/>,
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{shapes[name]}</svg>;
}

export function deviceType(width: number) {
  if (width < 600) return 'phone';
  if (width < 1000) return 'tablet';
  if (width < 1600) return 'laptop';
  return 'desktop';
}
