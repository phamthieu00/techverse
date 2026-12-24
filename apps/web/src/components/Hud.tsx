import { LOCALES, useLocale, useT, type Locale } from '@techverse/i18n';
import { useSyncState, type SyncStatus } from '@techverse/learning-engine';
import { Badge, Button, Icon, IconButton, Kbd, Panel, Segmented, type IconName } from '@techverse/ui';
import { TEXT } from '../text';

const SYNC_LOOK: Record<SyncStatus, { tone: 'neutral' | 'good' | 'warn' | 'accent'; icon: IconName }> = {
  local: { tone: 'neutral', icon: 'lock' },
  connecting: { tone: 'accent', icon: 'sync' },
  syncing: { tone: 'accent', icon: 'sync' },
  synced: { tone: 'good', icon: 'check' },
  offline: { tone: 'warn', icon: 'offline' },
};

export function SyncBadge() {
  const t = useT();
  const { status, pending } = useSyncState();
  const look = SYNC_LOOK[status];
  return (
    <span role="status" title={pending > 0 ? t(TEXT.sync.pending, { n: pending }) : undefined}>
      <Badge tone={look.tone}>
        <Icon name={look.icon} size={12} />
        {t(TEXT.sync[status])}
        {pending > 0 && status !== 'synced' && <span className="tabular-nums">· {pending}</span>}
      </Badge>
    </span>
  );
}

interface TopBarProps {
  missionLabel: string | null;
  onHome: () => void;
  onSearch: () => void;
  onMissions: () => void;
  onSettings: () => void;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function TopBar({ missionLabel, onHome, onSearch, onMissions, onSettings }: TopBarProps) {
  const t = useT();
  const { locale, setLocale } = useLocale();
  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between gap-3 p-3 sm:p-4">
      <button type="button" onClick={onHome} className="pointer-events-auto rounded-xl px-2 py-1 text-left" aria-label={`${t(TEXT.brand)} — ${t(TEXT.backToWorld)}`}>
        <span className="block font-display text-lg font-bold tracking-[0.2em] text-ink sm:text-xl">{t(TEXT.brand)}</span>
        <span className="hidden text-xs text-ink-mute sm:block">{t(TEXT.motto)}</span>
      </button>
      <Panel className="pointer-events-auto flex items-center gap-1.5 p-1.5">
        <Button variant="ghost" size="sm" icon="search" onClick={onSearch} aria-keyshortcuts="Meta+K Control+K /">
          <span className="hidden md:inline">{t(TEXT.search)}</span>
          <span className="hidden md:inline">
            <Kbd>{isMac ? '⌘K' : 'Ctrl K'}</Kbd>
          </span>
        </Button>
        <Button variant="ghost" size="sm" icon="flag" onClick={onMissions}>
          <span className="hidden max-w-48 truncate lg:inline">{missionLabel ?? t(TEXT.missions)}</span>
        </Button>
        <span className="hidden sm:block">
          <Segmented<Locale> size="sm" label={t(TEXT.language)} value={locale} options={LOCALES.map((value) => ({ value, label: value.toUpperCase() }))} onChange={setLocale} />
        </span>
        <span className="hidden md:block">
          <SyncBadge />
        </span>
        <IconButton icon="settings" label={t(TEXT.settings)} size="sm" onClick={onSettings} />
      </Panel>
    </header>
  );
}

interface ZoomControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
}

export function ZoomControls({ onZoomIn, onZoomOut, onReset }: ZoomControlsProps) {
  const t = useT();
  return (
    <Panel className="pointer-events-auto flex flex-col gap-1 p-1">
      <IconButton icon="plus" label={t(TEXT.zoomIn)} size="sm" onClick={onZoomIn} />
      <IconButton icon="minus" label={t(TEXT.zoomOut)} size="sm" onClick={onZoomOut} />
      <IconButton icon="globe" label={t(TEXT.resetView)} size="sm" onClick={onReset} />
    </Panel>
  );
}

interface WelcomeProps {
  onStart: () => void;
  onMission: () => void;
}

/** The first thing on screen at the world level: what this is and where to begin. */
export function Welcome({ onStart, onMission }: WelcomeProps) {
  const t = useT();
  return (
    <Panel className="pointer-events-auto w-[min(380px,calc(100vw-2rem))] p-5 lg:w-[340px]">
      <h1 className="font-display text-lg font-semibold">{t(TEXT.welcomeTitle)}</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-dim">{t(TEXT.welcomeBody)}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" size="sm" icon="compass" onClick={onStart}>
          {t(TEXT.startNetworking)}
        </Button>
        <Button size="sm" icon="flag" onClick={onMission}>
          {t(TEXT.showMission)}
        </Button>
      </div>
    </Panel>
  );
}
