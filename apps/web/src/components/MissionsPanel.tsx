import type { DomainRegistry, Mission } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { isUnitComplete, missionStatus, useProgress } from '@techverse/learning-engine';
import { Badge, Button, Icon, ProgressRing } from '@techverse/ui';
import { TEXT } from '../text';
import { Dialog } from './Overlays';

interface MissionsPanelProps {
  registry: DomainRegistry;
  activeMissionId: string | null;
  onFollow: (missionId: string | null) => void;
  onOpenUnit: (unitId: string) => void;
  onClose: () => void;
}

/** The first unit of the mission not yet completed. */
export function nextMissionUnit(mission: Mission, units: Parameters<typeof isUnitComplete>[0]): string | undefined {
  for (const step of mission.steps) {
    const open = step.unitIds.find((id) => !isUnitComplete(units, id));
    if (open) return open;
  }
  return undefined;
}

export function MissionsPanel({ registry, activeMissionId, onFollow, onOpenUnit, onClose }: MissionsPanelProps) {
  const t = useT();
  const units = useProgress((state) => state.units);
  return (
    <Dialog title={t(TEXT.missions)} onClose={onClose} width="lg">
      <div className="space-y-6 p-5">
        {registry.missions.map((mission) => {
          const status = missionStatus(mission, units);
          const following = activeMissionId === mission.id;
          const next = nextMissionUnit(mission, units);
          return (
            <article key={mission.id}>
              <header className="flex items-start gap-4">
                <ProgressRing value={status.total ? status.done / status.total : 0} size={48} color={status.complete ? 'var(--color-good)' : 'var(--color-fiber)'}>
                  <span className="text-[11px] font-semibold">
                    {status.done}/{status.total}
                  </span>
                </ProgressRing>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-semibold">{t(mission.title)}</h3>
                    {status.complete ? <Badge tone="good">{t(TEXT.missionComplete)}</Badge> : following && <Badge tone="accent">{t(TEXT.missionActive)}</Badge>}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-ink-dim">{t(mission.summary)}</p>
                </div>
              </header>

              <ol className="mt-4 space-y-2">
                {status.steps.map(({ step, done, completedUnits }, index) => {
                  const domain = registry.domain(step.domainId);
                  return (
                    <li key={step.id} className="flex gap-3 rounded-xl border border-line bg-night-950/40 p-3">
                      <span
                        className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold ${done ? 'bg-good text-night-950' : 'border border-line text-ink-dim'}`}
                        aria-label={done ? t(TEXT.completed) : undefined}
                      >
                        {done ? <Icon name="check" size={14} /> : index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">
                          {t(step.title)} <span style={{ color: domain?.palette.primary }} className="text-xs font-normal">· {domain ? t(domain.name) : step.domainId}</span>
                        </p>
                        <p className="mt-0.5 text-xs text-ink-mute">{t(step.description)}</p>
                        <ul className="mt-2 flex flex-wrap gap-1.5">
                          {step.unitIds.map((unitId) => {
                            const ref = registry.unit(unitId);
                            const complete = isUnitComplete(units, unitId);
                            return (
                              <li key={unitId}>
                                <button
                                  type="button"
                                  onClick={() => onOpenUnit(unitId)}
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] hover:border-fiber/60 ${complete ? 'border-good/40 text-good' : 'border-line text-ink-dim'}`}
                                >
                                  {complete && <Icon name="check" size={11} />}
                                  {ref ? t(ref.unit.title) : unitId}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                        <p className="sr-only">{t(TEXT.mastery, { done: completedUnits, total: step.unitIds.length })}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>

              <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t(TEXT.missionOutcome)}</p>
              <p className="mt-1 text-sm text-ink-dim">{t(mission.outcome)}</p>

              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant={following ? 'secondary' : 'primary'} size="sm" icon="route" onClick={() => onFollow(following ? null : mission.id)}>
                  {t(following ? TEXT.missionStop : TEXT.missionStart)}
                </Button>
                {next && (
                  <Button size="sm" icon="play" onClick={() => onOpenUnit(next)}>
                    {t(TEXT.missionGo)}
                  </Button>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </Dialog>
  );
}
