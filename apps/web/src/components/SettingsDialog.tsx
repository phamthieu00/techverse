import { useState } from 'react';
import { LOCALE_NAMES, LOCALES, useLocale, useT, type Locale } from '@techverse/i18n';
import { useProgress, useSyncState, type Preferences, type SyncClient } from '@techverse/learning-engine';
import { Button, Segmented } from '@techverse/ui';
import { TEXT } from '../text';
import { Dialog } from './Overlays';
import { SyncBadge } from './Hud';

interface SettingsDialogProps {
  sync: SyncClient | null;
  onClose: () => void;
}

export function SettingsDialog({ sync, onClose }: SettingsDialogProps) {
  const t = useT();
  const { locale, setLocale } = useLocale();
  const reducedMotion = useProgress((state) => state.preferences.reducedMotion);
  const setReducedMotion = useProgress((state) => state.setReducedMotion);
  const resetProgress = useProgress((state) => state.resetProgress);
  const completed = useProgress((state) => Object.values(state.units).filter((unit) => unit.status === 'completed').length);
  const profile = useProgress((state) => state.profile);
  const syncState = useSyncState();
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const reset = async () => {
    setConfirming(false);
    if (sync) {
      const reached = await sync.reset();
      if (!reached) setNotice(t(TEXT.resetDoneOffline));
    } else {
      resetProgress();
    }
  };

  return (
    <Dialog title={t(TEXT.settings)} onClose={onClose}>
      <div className="space-y-6 p-5">
        <section>
          <h3 className="text-sm font-semibold">{t(TEXT.language)}</h3>
          <div className="mt-2">
            <Segmented<Locale> label={t(TEXT.language)} value={locale} options={LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }))} onChange={setLocale} />
          </div>
        </section>

        <section>
          <h3 className="text-sm font-semibold">{t(TEXT.motion)}</h3>
          <p className="mt-0.5 text-xs text-ink-mute">{t(TEXT.motionHelp)}</p>
          <div className="mt-2">
            <Segmented<Preferences['reducedMotion']>
              label={t(TEXT.motion)}
              value={reducedMotion}
              options={[
                { value: 'system', label: t(TEXT.motionSystem) },
                { value: 'on', label: t(TEXT.motionOn) },
                { value: 'off', label: t(TEXT.motionOff) },
              ]}
              onChange={setReducedMotion}
            />
          </div>
        </section>

        <section>
          <h3 className="text-sm font-semibold">{t(TEXT.progress)}</h3>
          <p className="mt-0.5 text-sm text-ink-dim">{t(TEXT.progressSummary, { done: completed })}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-mute">
            <SyncBadge />
            {syncState.pending > 0 && <span>{t(TEXT.sync.pending, { n: syncState.pending })}</span>}
            {profile && (
              <span>
                {t(TEXT.profile)}: <code className="font-mono">{profile.id.slice(0, 8)}</code>
              </span>
            )}
          </div>
          {!sync && <p className="mt-2 text-xs text-ink-mute">{t(TEXT.sync.localHelp)}</p>}
          {syncState.error && syncState.status === 'offline' && <p className="mt-2 font-mono text-[11px] text-ink-mute">{syncState.error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {sync && (
              <Button size="sm" icon="sync" onClick={() => void sync.sync()}>
                {t(TEXT.syncNow)}
              </Button>
            )}
            {confirming ? (
              <>
                <Button size="sm" variant="danger" icon="trash" onClick={() => void reset()}>
                  {t(TEXT.resetYes)}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                  {t(TEXT.cancel)}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="danger" icon="trash" onClick={() => setConfirming(true)}>
                {t(TEXT.reset)}
              </Button>
            )}
          </div>
          {confirming && <p className="mt-2 text-xs text-bad">{t(TEXT.resetConfirm)}</p>}
          {notice && <p className="mt-2 text-xs text-warn">{notice}</p>}
        </section>
      </div>
    </Dialog>
  );
}
