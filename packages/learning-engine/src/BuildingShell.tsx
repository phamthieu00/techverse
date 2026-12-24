import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { UNIT_KINDS, type Building, type BuildingContent, type CustomUnitResult, type DomainManifest, type UnitContent, type UnitMeta } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import type { LabDriverRegistry } from '@techverse/lab-engine';
import { Badge, Button, Icon, ProgressRing, cx } from '@techverse/ui';
import { completeChallenge, completeLab, completeLesson } from './bus';
import { ChallengeView } from './ChallengeView';
import { LabView } from './LabView';
import { LessonView } from './LessonView';
import { buildingMastery, isUnitComplete, nextUnit } from './mastery';
import { useProgress } from './store';
import { MODE, TEXT } from './text';
import { VisualizationView } from './VisualizationView';

type Loaded = { buildingId: string; content: BuildingContent } | { buildingId: string; error: true };

interface UnitBodyProps {
  unit: UnitMeta;
  content: UnitContent;
  drivers: LabDriverRegistry;
  reducedMotion: boolean;
}

function UnitBody({ unit, content, drivers, reducedMotion }: UnitBodyProps) {
  switch (content.kind) {
    case 'theory':
      return <LessonView unit={unit} content={content} />;
    case 'visualization':
      return <VisualizationView unit={unit} content={content} reducedMotion={reducedMotion} />;
    case 'lab':
      return <LabView unit={unit} lab={content.lab} drivers={drivers} reducedMotion={reducedMotion} />;
    case 'challenge':
      return <ChallengeView unit={unit} challenge={content.challenge} reducedMotion={reducedMotion} />;
    case 'custom': {
      // A domain that renders its own unit still reports completion the shared way.
      const Custom = content.component;
      const done = (result: CustomUnitResult = { score: 100, hintsUsed: 0, attempts: 1 }) => {
        if (unit.kind === 'lab') completeLab(unit.id, result.attempts);
        else if (unit.kind === 'challenge') completeChallenge(unit.id, { score: result.score, hintsUsed: result.hintsUsed, attempts: result.attempts });
        else completeLesson(unit);
      };
      return <Custom unit={unit} reducedMotion={reducedMotion} onComplete={done} />;
    }
  }
}

export interface BuildingShellProps {
  domain: DomainManifest;
  building: Building;
  /** Full unit id. When absent the shell opens the first unit not yet finished. */
  unitId?: string;
  onSelectUnit: (unit: UnitMeta) => void;
  onExit: () => void;
  drivers: LabDriverRegistry;
  reducedMotion: boolean;
}

/**
 * The interior every building shares, in every domain: where you are, how far
 * you have come, and the four modes (theory, visualization, lab, challenge).
 * It knows nothing about any particular domain; it only reads the contract.
 */
export function BuildingShell({ domain, building, unitId, onSelectUnit, onExit, drivers, reducedMotion }: BuildingShellProps) {
  const t = useT();
  const units = useProgress((state) => state.units);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    const buildingId = building.id;
    if (!building.load) return;
    building.load().then(
      (content) => live && setLoaded({ buildingId, content }),
      () => live && setLoaded({ buildingId, error: true }),
    );
    return () => {
      live = false;
    };
  }, [building, attempt]);

  const current = loaded?.buildingId === building.id ? loaded : null;
  const mastery = buildingMastery(building, units, domain.progress);
  const unit = building.units.find((entry) => entry.id === unitId) ?? nextUnit(building, units) ?? building.units[0];
  const complete = unit ? isUnitComplete(units, unit.id) : false;
  const openTab = useRef<HTMLButtonElement>(null);
  const openId = unit?.id;
  // The row of units can be wider than the window; the open one should be the one in sight.
  // The braces matter: newer browsers return a promise here, and React would take it for a clean-up function.
  useEffect(() => {
    openTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [openId]);
  const upNext = unit ? nextUnit(building, units, unit.id) : undefined;
  const content = current && 'content' in current && unit ? current.content.units[unit.id] : undefined;
  const failed = !building.load || (current !== null && ('error' in current || (unit !== undefined && !content)));

  const accent = { '--tv-domain': domain.palette.primary } as CSSProperties;

  // While a view is full screen, everything behind it is hidden, so that the Tab key cannot get lost there.
  return (
    <div className="flex h-full min-h-0 flex-col bg-night-950 text-ink has-[.tv-full]:invisible" style={accent}>
      <header className="flex-none border-b border-line bg-night-900/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1480px] items-center gap-3 px-4 py-2.5 sm:px-6">
          <Button size="sm" variant="ghost" icon="chevron-left" onClick={onExit} className="flex-none">
            <span className="hidden sm:inline">{t(TEXT.back, { name: t(domain.name) })}</span>
          </Button>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[11px] font-semibold tracking-wide text-[color:var(--tv-domain)] uppercase">{t(domain.name)}</div>
            <h1 className="truncate font-display text-lg leading-tight font-semibold text-ink">{t(building.name)}</h1>
          </div>
          <div className="flex flex-none items-center gap-2.5" title={t(TEXT.mastery, { percent: Math.round(mastery.value * 100) })}>
            <span className="hidden text-right text-xs leading-tight text-ink-mute sm:block">{t(TEXT.units, { done: mastery.completed, total: mastery.total })}</span>
            <ProgressRing value={mastery.value} color="var(--tv-domain)">
              {Math.round(mastery.value * 100)}
            </ProgressRing>
          </div>
        </div>

        {/* `relative` keeps the hidden "completed" labels inside this scroll area; without it they widen the whole page. */}
        <nav aria-label={t(TEXT.contents)} className="relative mx-auto max-w-[1480px] overflow-x-auto px-4 pb-2.5 sm:px-6">
          <ol className="flex min-w-max items-stretch gap-4">
            {UNIT_KINDS.map((kind) => {
              const group = building.units.filter((entry) => entry.kind === kind);
              if (group.length === 0) return null;
              return (
                <li key={kind} className="flex flex-col gap-1">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-mute">
                    <Icon name={MODE[kind].icon} size={13} />
                    {t(MODE[kind].label)}
                  </span>
                  <span className="flex gap-1.5">
                    {group.map((entry) => {
                      const active = entry.id === unit?.id;
                      const done = isUnitComplete(units, entry.id);
                      return (
                        <button
                          key={entry.id}
                          ref={active ? openTab : undefined}
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => onSelectUnit(entry)}
                          className={cx(
                            'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 font-display text-[13px] font-semibold whitespace-nowrap transition-colors',
                            active ? 'border-[color:var(--tv-domain)] bg-night-700 text-ink' : 'border-line bg-night-950/50 text-ink-dim hover:border-ink-mute hover:text-ink',
                          )}
                        >
                          <span
                            className={cx('grid h-4 w-4 flex-none place-items-center rounded-full border', done ? 'border-good/70 bg-good/20 text-good' : 'border-ink-mute/60 text-transparent')}
                            aria-hidden="true"
                          >
                            <Icon name="check" size={10} />
                          </span>
                          {t(entry.title)}
                          {done && <span className="sr-only"> · {t(TEXT.completed)}</span>}
                        </button>
                      );
                    })}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        {/* Paths and metric names are longer than a phone is wide, so any long word may break. */}
        <div className="mx-auto max-w-[1480px] px-4 py-5 break-words sm:px-6">
          {unit && (
            <div className="mb-5 flex flex-wrap items-start gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1 basis-[420px]">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-mute">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[color:var(--tv-domain)]">
                    <Icon name={MODE[unit.kind].icon} size={14} />
                    {t(MODE[unit.kind].label)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Icon name="clock" size={13} />
                    {t(TEXT.minutes, { n: unit.minutes })}
                  </span>
                  {complete && <Badge tone="good">{t(TEXT.completed)}</Badge>}
                </div>
                <h2 className="mt-1 font-display text-2xl leading-tight font-semibold text-ink">{t(unit.title)}</h2>
                <p className="mt-1 max-w-[760px] text-sm leading-relaxed text-ink-dim">{t(unit.summary)}</p>
              </div>
            </div>
          )}

          {failed ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Icon name="warn" size={28} className="text-warn" />
              <p className="max-w-[420px] text-sm leading-relaxed text-ink-dim">{t(TEXT.loadFailed)}</p>
              {building.load && (
                <Button icon="restart" onClick={() => setAttempt((value) => value + 1)}>
                  {t(TEXT.retry)}
                </Button>
              )}
            </div>
          ) : !unit || !content ? (
            <p className="py-16 text-center text-sm text-ink-mute">{t(TEXT.loading)}</p>
          ) : (
            <UnitBody key={unit.id} unit={unit} content={content} drivers={drivers} reducedMotion={reducedMotion} />
          )}

          {unit && complete && !failed && (
            <footer className="mt-8 flex flex-wrap items-center gap-3 rounded-2xl border border-good/30 bg-good/5 px-4 py-3" aria-live="polite">
              <Icon name="check" size={20} className="flex-none text-good" />
              {upNext ? (
                <>
                  <div className="min-w-0 flex-1 basis-[240px]">
                    <div className="text-xs text-ink-mute">{t(TEXT.nextUp)}</div>
                    <div className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                      <Icon name={MODE[upNext.kind].icon} size={15} className="flex-none text-ink-dim" />
                      <span className="truncate">{t(upNext.title)}</span>
                    </div>
                  </div>
                  <Button variant="primary" onClick={() => onSelectUnit(upNext)}>
                    {t(TEXT.continue)}
                    <Icon name="arrow-right" size={16} />
                  </Button>
                </>
              ) : (
                <>
                  <p className="min-w-0 flex-1 basis-[240px] text-sm text-ink">{t(TEXT.buildingDone)}</p>
                  <Button variant="primary" icon="map" onClick={onExit}>
                    {t(TEXT.back, { name: t(domain.name) })}
                  </Button>
                </>
              )}
            </footer>
          )}
        </div>
      </main>
    </div>
  );
}
