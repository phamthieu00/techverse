import type { Bridge, Building, DomainManifest, UnitMeta } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { buildingMastery, domainMastery, isBuildingComplete, nextUnit, useProgress } from '@techverse/learning-engine';
import { Badge, Button, Icon, IconButton, Panel, ProgressRing } from '@techverse/ui';
import { TEXT } from '../text';

interface DomainPanelProps {
  domain: DomainManifest;
  bridges: readonly Bridge[];
  onEnterBuilding: (buildingId: string) => void;
  onOpenUnit: (unit: UnitMeta) => void;
  onSelectBridge: (bridgeId: string) => void;
  onClose: () => void;
}

/** The first unfinished unit along the island's suggested path. */
function suggestion(domain: DomainManifest, units: Parameters<typeof nextUnit>[1]): { unit: UnitMeta; started: boolean } | null {
  const buildings = domain.districts.flatMap((district) => district.buildings).filter((building) => building.status === 'open');
  const ordered = [
    ...domain.learningPath.map((id) => buildings.find((building) => building.id === id)).filter((building): building is Building => building !== undefined),
    ...buildings.filter((building) => !domain.learningPath.includes(building.id)),
  ];
  const started = buildings.some((building) => building.units.some((unit) => units[unit.id] !== undefined));
  for (const building of ordered) {
    const unit = nextUnit(building, units);
    if (unit) return { unit, started };
  }
  return null;
}

/** Everything about one island: what it teaches, how far you are, where to go next. */
export function DomainPanel({ domain, bridges, onEnterBuilding, onOpenUnit, onSelectBridge, onClose }: DomainPanelProps) {
  const t = useT();
  const units = useProgress((state) => state.units);
  const mastery = domainMastery(domain, units);
  const next = suggestion(domain, units);
  const pathNames = domain.learningPath.map((id) => domain.districts.flatMap((district) => district.buildings).find((building) => building.id === id)).filter((building): building is Building => building !== undefined);

  return (
    <Panel className="pointer-events-auto flex max-h-full flex-col overflow-hidden">
      <header className="border-b border-line p-5">
        <div className="flex items-start gap-4">
          <ProgressRing value={mastery.value} size={52} color={domain.palette.primary}>
            <span className="text-[11px] font-semibold">{Math.round(mastery.value * 100)}%</span>
          </ProgressRing>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold" style={{ color: domain.palette.primary }}>
                {t(domain.name)}
              </h2>
              <Badge tone={domain.status === 'live' ? 'good' : 'neutral'}>{t(domain.status === 'live' ? TEXT.live : TEXT.foundation)}</Badge>
            </div>
            <p className="mt-0.5 text-sm text-ink-dim">{t(domain.tagline)}</p>
            <p className="mt-1 text-xs text-ink-mute">{t(TEXT.mastery, { done: mastery.completed, total: mastery.total })}</p>
          </div>
          <IconButton icon="close" label={t(TEXT.close)} size="sm" onClick={onClose} />
        </div>
        <p className="mt-3 text-sm leading-relaxed text-ink-dim">{t(domain.description)}</p>
        {next ? (
          <Button className="mt-4 w-full" variant="primary" icon="play" onClick={() => onOpenUnit(next.unit)}>
            {t(next.started ? TEXT.continueHere : TEXT.startHere, { unit: t(next.unit.title) })}
          </Button>
        ) : (
          <p className="mt-4 flex items-center gap-2 text-sm text-good">
            <Icon name="check" size={16} /> {t(TEXT.allDone)}
          </p>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        {pathNames.length > 1 && (
          <section className="mb-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mute">{t(TEXT.learningPath)}</h3>
            <ol className="mt-2 flex flex-wrap items-center gap-1 text-xs text-ink-dim">
              {pathNames.map((building, index) => (
                <li key={building.id} className="flex items-center gap-1">
                  {index > 0 && <span aria-hidden="true">→</span>}
                  <span className={isBuildingComplete(building, units) ? 'text-good' : ''}>{t(building.name)}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mute">{t(TEXT.districts)}</h3>
        <div className="mt-2 space-y-4">
          {domain.districts.map((district) => (
            <section key={district.id}>
              <h4 className="font-display text-sm font-semibold">{t(district.name)}</h4>
              <p className="text-xs text-ink-mute">{t(district.description)}</p>
              <ul className="mt-2 space-y-1.5">
                {district.buildings.map((building) => {
                  const planned = building.status === 'planned';
                  const progress = buildingMastery(building, units, domain.progress);
                  const done = isBuildingComplete(building, units);
                  return (
                    <li key={building.id}>
                      <button
                        type="button"
                        onClick={() => onEnterBuilding(building.id)}
                        className="group flex w-full items-center gap-3 rounded-xl border border-line bg-night-950/40 p-3 text-left transition-colors hover:border-fiber/50 hover:bg-night-800/60"
                      >
                        {planned ? (
                          <span className="grid size-9 shrink-0 place-items-center rounded-full border border-dashed border-line text-ink-mute">
                            <Icon name="settings" size={16} />
                          </span>
                        ) : (
                          <ProgressRing value={progress.value} size={36} stroke={3} color={done ? 'var(--color-good)' : domain.palette.primary}>
                            {done ? <Icon name="check" size={14} className="text-good" /> : <span className="text-[10px]">{progress.completed}</span>}
                          </ProgressRing>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold">{t(building.name)}</span>
                            {planned && <Badge tone="warn">{t(TEXT.planned)}</Badge>}
                          </span>
                          <span className="line-clamp-2 text-xs text-ink-mute">{t(building.summary)}</span>
                        </span>
                        <Icon name="next" size={16} className="shrink-0 text-ink-mute group-hover:text-fiber" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>

        {bridges.length > 0 && (
          <section className="mt-6">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mute">{t(TEXT.bridges)}</h3>
            <ul className="mt-2 space-y-1.5">
              {bridges.map((bridge) => {
                const other = bridge.from.id === domain.id ? bridge.to : bridge.from;
                return (
                  <li key={bridge.id}>
                    <button type="button" onClick={() => onSelectBridge(bridge.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-night-800/60">
                      <Icon name="bridge" size={15} className="text-ink-mute" />
                      <span style={{ color: other.palette.primary }}>{t(other.name)}</span>
                      <span className="truncate text-xs text-ink-mute">· {t(bridge.title)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Panel>
  );
}
