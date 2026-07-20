import type { ReactNode } from 'react';

type IconName =
  | 'home' | 'cube' | 'prompt' | 'coins' | 'list' | 'file' | 'settings' | 'clock'
  | 'search' | 'shield' | 'check' | 'info' | 'save' | 'download' | 'refresh'
  | 'plus' | 'edit' | 'trash' | 'copy' | 'eye' | 'play' | 'x' | 'timer'
  | 'database' | 'chart' | 'image' | 'arrowLeft' | 'arrowRight'
  | 'sliders' | 'folder' | 'alert' | 'chevronUp' | 'chevronDown';

export type { IconName };

const paths: Record<IconName, ReactNode> = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V21h5v-6h4v6h5V9.5" /></>,
  cube: <><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" /><path d="M12 12 4.4 7.8" /><path d="M12 12v8.5" /><path d="m12 12 7.6-4.2" /></>,
  prompt: <><path d="M4 5h16v12H8l-4 4V5Z" /><path d="M8 9h8" /><path d="M8 13h5" /></>,
  coins: <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6" /><path d="M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" /></>,
  list: <><path d="M8 6h13" /><path d="M8 12h13" /><path d="M8 18h13" /><path d="M3 6h.01" /><path d="M3 12h.01" /><path d="M3 18h.01" /></>,
  file: <><path d="M6 3h9l3 3v15H6V3Z" /><path d="M14 3v5h4" /><path d="M9 13h6" /><path d="M9 17h6" /></>,
  settings: <><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2 3.4-.2-.1a1.7 1.7 0 0 0-2 .3 1.7 1.7 0 0 0-.5 1.9v.2H9v-.2a1.7 1.7 0 0 0-.5-1.9 1.7 1.7 0 0 0-2-.3l-.2.1-2-3.4.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1.1H3v-4h.2a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2-3.4.2.1a1.7 1.7 0 0 0 2-.3A1.7 1.7 0 0 0 9 1.3V1h6v.3a1.7 1.7 0 0 0 .5 1.9 1.7 1.7 0 0 0 2 .3l.2-.1 2 3.4-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1.1h.2v4h-.2a1.7 1.7 0 0 0-1.4 1.1Z" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  shield: <><path d="M12 3 20 6v5c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6l8-3Z" /><path d="m9 12 2 2 4-5" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.3 2.3 4.7-5.2" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 10v6" /><path d="M12 7h.01" /></>,
  save: <><path d="M5 3h13l1 1v17H5V3Z" /><path d="M8 3v6h8V3" /><path d="M8 21v-7h8v7" /></>,
  download: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></>,
  refresh: <><path d="M20 6v5h-5" /><path d="M4 18v-5h5" /><path d="M19 11a7 7 0 0 0-12-4l-3 3" /><path d="M5 13a7 7 0 0 0 12 4l3-3" /></>,
  plus: <><path d="M12 5v14" /><path d="M5 12h14" /></>,
  edit: <><path d="M4 20h4l11-11-4-4L4 16v4Z" /><path d="m14 6 4 4" /></>,
  trash: <><path d="M4 7h16" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M6 7l1 14h10l1-14" /><path d="M9 7V4h6v3" /></>,
  copy: <><rect x="8" y="8" width="11" height="11" rx="1" /><path d="M5 16H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></>,
  eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  play: <><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4V8Z" /></>,
  x: <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6" /><path d="m15 9-6 6" /></>,
  timer: <><path d="M10 2h4" /><path d="M12 14V9" /><circle cx="12" cy="14" r="8" /></>,
  database: <><ellipse cx="12" cy="5" rx="7" ry="3" /><path d="M5 5v14c0 1.7 3.1 3 7 3s7-1.3 7-3V5" /><path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></>,
  chart: <><path d="M4 19h16" /><path d="M7 15l4-4 3 3 5-7" /><path d="M17 7h2v2" /></>,
  image: <><rect x="4" y="5" width="16" height="14" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m5 18 5-5 3 3 2-2 4 4" /></>,
  arrowLeft: <><path d="M15 18 9 12l6-6" /></>,
  arrowRight: <><path d="m9 18 6-6-6-6" /></>,
  sliders: <><path d="M4 6h10" /><path d="M18 6h2" /><circle cx="16" cy="6" r="2" /><path d="M4 12h4" /><path d="M12 12h8" /><circle cx="10" cy="12" r="2" /><path d="M4 18h10" /><path d="M18 18h2" /><circle cx="16" cy="18" r="2" /></>,
  folder: <><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z" /></>,
  alert: <><path d="M12 3 2 21h20L12 3Z" /><path d="M12 10v5" /><path d="M12 18h.01" /></>,
  chevronUp: <><path d="m6 15 6-6 6 6" /></>,
  chevronDown: <><path d="m6 9 6 6 6-6" /></>,
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

export function InfoBar({ children }: { children: ReactNode }) {
  return <div className="ss-info"><Icon name="info" size={18} />{children}</div>;
}

export function Badge({ tone = 'info', children }: { tone?: 'success' | 'warning' | 'danger' | 'info' | 'neutral'; children: ReactNode }) {
  return <span className={`ss-badge ${tone === 'neutral' ? '' : tone}`}>{children}</span>;
}

export function StatCard({ icon, label, value, delta, tone }: { icon: IconName; label: string; value: string; delta: ReactNode; tone?: string }) {
  return (
    <div className="ss-card ss-stat">
      <span className={`ss-stat-icon ${tone || ''}`}><Icon name={icon} size={28} /></span>
      <div>
        <div className="ss-stat-label">{label}</div>
        <div className="ss-stat-value">{value}</div>
        <div className="ss-stat-delta">{delta}</div>
      </div>
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div style={{ padding: 30, color: 'var(--fg-muted)', textAlign: 'center' }}>{children}</div>;
}
