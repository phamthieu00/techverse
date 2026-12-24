import type { TraceNodeKind } from '@techverse/lab-engine';

/** 24×24 stroke icons, drawn for this project. `filled` ones are solid shapes. */
const ICONS = {
  play: { d: 'M8 5.5v13l11-6.5z', filled: true },
  pause: { d: 'M7.5 5h3.2v14H7.5zM13.3 5h3.2v14h-3.2z', filled: true },
  next: { d: 'M6 5.5v13l9-6.5zM17.5 5.5v13' },
  previous: { d: 'M18 5.5v13l-9-6.5zM6.5 5.5v13' },
  restart: { d: 'M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4.5 4.5v4.6h4.6' },
  check: { d: 'M5 12.5l4.5 4.5L19 7.5' },
  close: { d: 'M6 6l12 12M18 6L6 18' },
  'chevron-right': { d: 'M9 6l6 6-6 6' },
  'chevron-left': { d: 'M15 6l-6 6 6 6' },
  'chevron-down': { d: 'M6 9l6 6 6-6' },
  'arrow-right': { d: 'M5 12h14M13 6l6 6-6 6' },
  search: { d: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.2 16.2L20 20' },
  book: { d: 'M5 4.5h10a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10' },
  eye: { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z' },
  flask: { d: 'M9.5 3.5h5M10 3.5v6L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-8.5v-6M7.6 15h8.8' },
  flag: { d: 'M6 21V4M6 4.5h11l-2.2 3.8L17 12H6' },
  lock: { d: 'M7.5 11V8a4.5 4.5 0 0 1 9 0v3M5.5 11h13v9h-13z' },
  globe: { d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18' },
  map: { d: 'M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5zM9 4.5v13M15 6.5v13' },
  target: { d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 11.6v.8' },
  bulb: { d: 'M9.5 18h5M10.5 21h3M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.3 1 2.1h5c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z' },
  terminal: { d: 'M4 5h16v14H4zM7.5 9.5l3 2.5-3 2.5M12.5 15h4' },
  plus: { d: 'M12 5v14M5 12h14' },
  minus: { d: 'M5 12h14' },
  trash: { d: 'M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13' },
  info: { d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.4v.6' },
  warn: { d: 'M12 3.5L2.5 20h19zM12 10v5M12 17.4v.6' },
  sync: { d: 'M4.5 12a7.5 7.5 0 0 1 13-5.1M19.5 4.5v4.6h-4.6M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 19.5v-4.6h4.6' },
  offline: { d: 'M3.5 3.5l17 17M8.6 8.7A5.5 5.5 0 0 0 7 19h9.5M10.8 5.4A6 6 0 0 1 17.8 10a4.5 4.5 0 0 1 2.6 7.6' },
  settings: { d: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.5v5M8 14.5v5' },
  compass: { d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z' },
  layers: { d: 'M12 3.5l9 5-9 5-9-5zM3 13l9 5 9-5' },
  list: { d: 'M8.5 6h11.5M8.5 12h11.5M8.5 18h11.5M4 6h.6M4 12h.6M4 18h.6' },
  clock: { d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5.4l3.4 2' },
  route: { d: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 17h6a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h6' },
  bridge: { d: 'M3 17h18M3 9v8M21 9v8M3 10c3 4 6 4 9 0 3 4 6 4 9 0M8 12.6V17M16 12.6V17' },
  ladder: { d: 'M7 3v18M17 3v18M7 7h10M7 12h10M7 17h10' },
  topology: { d: 'M5 5h4v4H5zM15 5h4v4h-4zM10 15h4v4h-4zM9 7h6M7 9l4 6M17 9l-4 6' },
  expand: { d: 'M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15' },
  collapse: { d: 'M9 4.5V9H4.5M19.5 9H15V4.5M15 19.5V15h4.5M4.5 15H9v4.5' },
} as const;

export type IconName = keyof typeof ICONS;

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

export function Icon({ name, size = 18, className }: IconProps) {
  const icon = ICONS[name];
  const filled = 'filled' in icon && icon.filled;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icon.d} />
    </svg>
  );
}

const NODE_GLYPHS: Record<TraceNodeKind, string> = {
  client: 'M5 6h14v9H5zM3 18.5h18',
  server: 'M5 4h14v6.5H5zM5 13.5h14V20H5zM8 7.2h.6M8 16.7h.6M11.5 7.2h4.5M11.5 16.7h4.5',
  router: 'M4 12h16M12 4v16M9.5 6.5L12 4l2.5 2.5M9.5 17.5L12 20l2.5-2.5M6.5 9.5L4 12l2.5 2.5M17.5 9.5L20 12l-2.5 2.5',
  switch: 'M3 8h18v8H3zM6.5 12h2M11 12h2M15.5 12h2',
  firewall: 'M3 5h18v14H3zM3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19',
  nat: 'M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3',
  dns: 'M5 4h14v16H5zM8.5 8.5h7M8.5 12h7M8.5 15.5h4',
  internet: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18',
  loadbalancer: 'M12 4v5M12 9l-7 6M12 9l7 6M12 9v6M3.5 15h3v4h-3zM10.5 15h3v4h-3zM17.5 15h3v4h-3z',
  database: 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3',
  cache: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  queue: 'M3 7h5v10H3zM9.5 7h5v10h-5zM16 7h5v10h-5z',
  service: 'M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  stage: 'M4 6h16v12H4zM8.5 12h6.5M12.5 9.5L15 12l-2.5 2.5',
  storage: 'M5 6h14l-1.5 13.5h-11zM5 6c0-1.4 3.1-2.5 7-2.5S19 4.6 19 6',
  process: 'M7 7h10v10H7zM10 10h4v4h-4zM9.5 4v3M14.5 4v3M9.5 17v3M14.5 17v3M4 9.5h3M4 14.5h3M17 9.5h3M17 14.5h3',
  model: 'M5 7l7-2M5 7l7 5M5 17l7-5M5 17l7 2M12 5l7 4M12 12l7-3M12 12l7 3M12 19l7-4M5 6.6v.8M5 16.6v.8M12 4.6v.8M12 11.6v.8M12 18.6v.8M19 8.6v.8M19 14.6v.8',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 20a7.5 7.5 0 0 1 15 0',
};

export function NodeGlyph({ kind, size = 26 }: { kind: TraceNodeKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={NODE_GLYPHS[kind]} />
    </svg>
  );
}
