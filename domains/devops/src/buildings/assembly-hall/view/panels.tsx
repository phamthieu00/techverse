import { useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon, NodeGlyph, RichText } from '@techverse/ui';
import { review, type Finding } from '../engine/review';
import { breakable, type Fault, type Incident, type World } from '../engine/world';
import { costFor } from '../jobs/types';
import { LABELS } from '../labels';
import { ASSUME } from '../model/cost';
import { catalogOf, PARTS, TIERS } from '../model/parts';
import { has, type PartId, type Plan } from '../model/plan';
import { Block, Fact, Meter } from './studio-controls';
import { faultText, firstSentence, SIDE_NAME, sizeText, TEXT, TIER_NAME, useNumbers } from './text';

// --- The catalogue -------------------------------------------------------------------

interface PartsListProps {
  plan: Plan;
  focus: PartId | null;
  onAdd(id: PartId): void;
  onOpen(id: PartId): void;
  /** A part is being dragged towards the picture, or no longer. */
  onDrag(id: PartId | null): void;
}

export function PartsList({ plan, focus, onAdd, onOpen, onDrag }: PartsListProps) {
  const t = useT();
  const parts = catalogOf(plan.side);
  return (
    <div className="space-y-4">
      <p className="text-[13px] leading-relaxed text-ink-dim">{t(TEXT.catalogue)}</p>
      {TIERS.map((tier) => (
        <section key={tier}>
          <h3 className="font-display text-xs font-semibold text-ink-mute">{t(TIER_NAME[tier])}</h3>
          <ul className="mt-1.5 space-y-1.5">
            {parts
              .filter((id) => PARTS[id].tier === tier)
              .map((id) => {
                const part = PARTS[id];
                const placed = has(plan, id);
                return (
                  <li
                    key={id}
                    draggable={!placed}
                    onDragStart={(event) => {
                      event.dataTransfer?.setData('text/plain', id);
                      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
                      onDrag(id);
                    }}
                    onDragEnd={() => onDrag(null)}
                    className={cx('flex items-center gap-2.5 rounded-xl border px-2.5 py-2', placed ? 'border-good/35 bg-good/5' : 'cursor-grab border-line active:cursor-grabbing', focus === id && 'ring-1 ring-fiber/60')}
                  >
                    <span className={cx('flex-none', placed ? 'text-good' : 'text-ink-mute')}>
                      <NodeGlyph kind={part.glyph} size={22} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] font-semibold leading-snug text-ink">
                        {t(part.name)}
                        {placed && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-good">
                            <Icon name="check" size={12} />
                            {t(TEXT.placed)}
                          </span>
                        )}
                      </span>
                      <span className="block text-xs leading-snug text-ink-dim">
                        <RichText text={placed ? t(sizeText(plan, id)) : firstSentence(t(part.what))} />
                      </span>
                    </span>
                    {placed ? (
                      <Button size="sm" aria-label={t(TEXT.openPart, { part: t(part.name) })} onClick={() => onOpen(id)} className="flex-none">
                        {t(TEXT.open)}
                      </Button>
                    ) : (
                      <Button size="sm" variant="primary" aria-label={t(TEXT.addPart, { add: t(LABELS.add), part: t(part.name) })} onClick={() => onAdd(id)} className="flex-none">
                        {t(LABELS.add)}
                      </Button>
                    )}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// --- Review and faults -----------------------------------------------------------------

const FINDING: Record<Finding['tone'], { badge: 'bad' | 'warn' | 'neutral'; name: LocalizedText }> = {
  bad: { badge: 'bad', name: TEXT.bad },
  warn: { badge: 'warn', name: TEXT.warn },
  info: { badge: 'neutral', name: TEXT.info },
};

interface ReviewPanelProps {
  plan: Plan;
  world: World;
  overtaken: WeakSet<Incident>;
  onAdd(id: PartId): void;
  onOpen(id: PartId): void;
  onFault(fault: Fault): void;
  onRepair(): void;
}

export function ReviewPanel({ plan, world, overtaken, onAdd, onOpen, onFault, onRepair }: ReviewPanelProps) {
  const t = useT();
  const findings = review(plan, world.rps);
  const cloud = plan.side === 'cloud';
  const faults: { fault: Fault; label: LocalizedText; off: boolean }[] = [
    { fault: { kind: 'zone' }, label: cloud ? LABELS.loseZone : LABELS.loseRoom, off: world.lostZone !== null },
    ...(cloud ? [] : [{ fault: { kind: 'mains' } as const, label: LABELS.cutPower, off: !world.mains }]),
    { fault: { kind: 'site' }, label: LABELS.loseSite, off: world.site !== 'here' },
    { fault: { kind: 'flush' }, label: LABELS.emptyCache, off: !has(plan, 'cache') },
  ];
  return (
    <div className="space-y-4">
      <section>
        <p className="text-[13px] leading-relaxed text-ink-dim">{t(TEXT.reviewNote)}</p>
        {findings.length === 0 ? (
          <p className="mt-2 flex items-center gap-2 text-[13px] text-good">
            <Icon name="check" size={15} />
            {t(TEXT.reviewEmpty)}
          </p>
        ) : (
          <ul className="mt-2 space-y-2" aria-label={t(LABELS.tabReview)}>
            {findings.map((finding) => (
              <li key={finding.id} className="rounded-xl border border-line px-3 py-2 text-[13px] leading-relaxed">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Badge tone={FINDING[finding.tone].badge}>{t(FINDING[finding.tone].name)}</Badge>
                  <span className="font-semibold text-ink">{t(PARTS[finding.part].name)}</span>
                </p>
                <p className="mt-1 text-ink-dim">
                  <RichText text={t(finding.text)} />
                </p>
                {has(plan, finding.part) ? (
                  <Button size="sm" variant="ghost" className="-ml-3" onClick={() => onOpen(finding.part)}>
                    {t(TEXT.look)}
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" icon="plus" className="-ml-3" aria-label={t(TEXT.addPart, { add: t(LABELS.add), part: t(PARTS[finding.part].name) })} onClick={() => onAdd(finding.part)}>
                    {t(LABELS.add)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Block title={t(TEXT.faults)}>
        <p>{t(TEXT.faultsNote)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {faults.map(({ fault, label, off }) => (
            <Button key={fault.kind} size="sm" variant="danger" disabled={off} onClick={() => onFault(fault)}>
              {t(label)}
            </Button>
          ))}
          <Button size="sm" icon="sync" disabled={!world.damaged} onClick={onRepair}>
            {t(LABELS.repair)}
          </Button>
        </div>
      </Block>

      <Block title={t(TEXT.incidents)}>
        <Incidents world={world} overtaken={overtaken} />
      </Block>

      {breakable(plan).length > 0 && (
        <div className="border-t border-line pt-3">
          <p className="text-xs text-ink-mute">{t(TEXT.breakHint)}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {breakable(plan).map((id) => (
              <button key={id} type="button" aria-label={t(TEXT.openPart, { part: t(PARTS[id].name) })} onClick={() => onOpen(id)} className="rounded-lg border border-line px-2 py-1 text-xs text-ink-dim hover:border-fiber/50 hover:text-ink">
                {t(PARTS[id].short)}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Incidents({ world, overtaken }: { world: World; overtaken: WeakSet<Incident> }) {
  const t = useT();
  const { percent, span, clock } = useNumbers();
  if (world.incidents.length === 0) return <p>{t(TEXT.incidentsEmpty)}</p>;
  return (
    <ol className="space-y-2">
      {world.incidents
        .map((incident, index) => ({ incident, index }))
        .slice(-8)
        .reverse()
        .map(({ incident, index }) => {
          const { fault, at, worst, bad, open } = incident;
          const goesOn = open && world.flow.errors > 0.01;
          const said = worst <= 0.001 ? t(TEXT.noticedNothing) : bad === 0 && !goesOn ? t(TEXT.noticedBlink, { n: percent(worst) }) : t(goesOn ? TEXT.noticedOpen : TEXT.noticed, { n: percent(worst), time: span(bad) });
          return (
            <li key={index} className="flex gap-2">
              <span className="w-11 flex-none text-right font-mono text-[11px] leading-[20px] text-ink-mute">{clock(at)}</span>
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{t(faultText(fault, world.plan.side))}</span>
                <span className={goesOn ? 'text-bad' : worst <= 0.001 ? 'text-good' : 'text-ink-dim'}>{said}</span>
                {overtaken.has(incident) && <span className="block text-xs text-ink-mute">{t(TEXT.overtaken)}</span>}
              </span>
            </li>
          );
        })}
    </ol>
  );
}

// --- Cost --------------------------------------------------------------------------------

export function CostPanel({ plan, peak, other }: { plan: Plan; peak: number; /** The design on the other side, if there is one. */ other: Plan | null }) {
  const t = useT();
  const { money, whole, upTo, percent } = useNumbers();
  const cost = costFor(plan, peak);
  const there = other && costFor(other, peak);
  const most = Math.max(1, ...cost.lines.map(({ monthly }) => monthly));
  // Purchases are paid once, everything else 36 times.
  const running = cost.monthly - cost.upfront / ASSUME.months;
  const { assume } = TEXT;
  return (
    <div className="space-y-4 text-[13px] leading-relaxed text-ink-dim">
      <section>
        <p>{t(TEXT.costFor, { n: whole(peak) })}</p>
        <dl className="mt-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-ink">{t(TEXT.costSum)}</dt>
            <dd className="font-display text-xl font-semibold text-ink">{money(cost.monthly)}</dd>
          </div>
          {cost.upfront > 0 && <Fact name={t(TEXT.costUpfront)}>{money(cost.upfront)}</Fact>}
          <Fact name={t(TEXT.costYears)}>{money(cost.upfront + running * 36)}</Fact>
        </dl>
        {cost.upfront > 0 && <p className="text-xs text-ink-mute">{t(TEXT.costNote, { months: ASSUME.months })}</p>}
      </section>
      <ul className="space-y-2" aria-label={t(TEXT.perMonth)}>
        {cost.lines.map((line, index) => (
          <li key={`${line.id}-${index}`}>
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 text-ink">{t(line.label)}</span>
              <span className="flex-none font-mono text-xs text-ink">{money(line.monthly)}</span>
            </span>
            <Meter use={line.monthly / most} tone="bg-fiber" />
          </li>
        ))}
      </ul>
      <dl className="border-t border-line pt-3">
        {cost.machines > 0 && (
          <>
            <Fact name={t(TEXT.ownMachines)}>{whole(cost.machines)}</Fact>
            <Fact name={t(TEXT.racks)}>{whole(cost.racks)}</Fact>
            <Fact name={t(TEXT.power)}>{upTo(cost.kilowatts, 1)} kW</Fact>
          </>
        )}
        <Fact name={t(TEXT.people)}>{upTo(cost.engineers, 1)}</Fact>
      </dl>
      {other && there && (
        <p className="rounded-xl border border-line bg-night-950/50 p-3 text-ink">
          {t(TEXT.otherSide, { side: t(SIDE_NAME[other.side]), month: money(there.monthly), upfront: money(there.upfront) })}
        </p>
      )}
      <details className="border-t border-line pt-3">
        <summary className="cursor-pointer font-display text-[13px] font-semibold text-ink">{t(TEXT.assumptions)}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          <li>{t(assume.average, { n: percent(ASSUME.average) })}</li>
          {plan.side === 'onprem' && (
            <>
              <li>{t(assume.months, { n: ASSUME.months })}</li>
              <li>{t(assume.support, { n: percent(ASSUME.support) })}</li>
              <li>{t(assume.power, { n: upTo(ASSUME.power, 2) })}</li>
              <li>{t(assume.rack, { n: money(ASSUME.rack), m: ASSUME.perRack })}</li>
              <li>{t(assume.switches, { n: money(ASSUME.switches) })}</li>
            </>
          )}
          <li>{t(assume.engineer, { n: money(ASSUME.engineer) })}</li>
          <li>{t(assume.prices)}</li>
        </ul>
      </details>
    </div>
  );
}

// --- Log ---------------------------------------------------------------------------------

const LOG_TONE = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', info: 'text-ink-dim' } as const;

export function LogPanel({ world }: { world: World }) {
  const t = useT();
  const { clock } = useNumbers();
  const lines = world.log.slice(-60).reverse();
  if (lines.length === 0) return <p className="text-[13px] text-ink-dim">{t(TEXT.logEmpty)}</p>;
  return (
    <ol className="space-y-1.5" aria-label={t(TEXT.logName)}>
      {lines.map((entry) => (
        <li key={entry.id} className="flex gap-2 text-[13px] leading-snug">
          <span className="w-12 flex-none text-right font-mono text-[11px] leading-[18px] text-ink-mute">{clock(entry.at)}</span>
          <span className={cx('min-w-0', LOG_TONE[entry.tone])}>{t(entry.text)}</span>
        </li>
      ))}
    </ol>
  );
}
