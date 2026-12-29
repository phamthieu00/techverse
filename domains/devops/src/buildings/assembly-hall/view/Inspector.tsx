import { lazy, Suspense, useId } from 'react';
import { useT } from '@techverse/i18n';
import { Badge, Button, cx, NodeGlyph, RichText } from '@techverse/ui';
import { breakable, isManaged, type Fault, type World } from '../engine/world';
import { costFor } from '../jobs/types';
import { LABELS } from '../labels';
import { fit, fresh, PARTS, sizeOf, specOf, type SideSpec, type Size } from '../model/parts';
import { has, without, withPart, type PartId, type Placed, type Plan, type Side } from '../model/plan';
import { Block, Fact, Meter, Stepper } from './studio-controls';
import { LOAD_TEXT, SIDE_NAME, TEXT, useNumbers } from './text';

/** The generators of the configuration files weigh as much as the rest of the workshop, which can start without them. */
export const loadConfig = () => import('./studio-config');
const ConfigFiles = lazy(() => loadConfig().then((module) => ({ default: module.ConfigFiles })));

interface InspectorProps {
  plan: Plan;
  world: World;
  /** The busiest hour the design is paid for. */
  peak: number;
  focus: PartId | null;
  /** The design before the last change. */
  before: Plan | null;
  /** During an exam nothing can be changed. */
  locked: boolean;
  onChange(plan: Plan): void;
  onFault(fault: Fault): void;
  /** Opens the list of parts. */
  onBrowse(): void;
}

const other = (side: Side): Side => (side === 'cloud' ? 'onprem' : 'cloud');

/** What it does now, in the unit that fits it. */
function Live({ world, id }: { world: World; id: PartId }) {
  const t = useT();
  const { upTo, percent, use: full, whole } = useNumbers();
  const use = world.flow.uses[id];
  const machines = world.machines.get(id) ?? [];
  const count = (state: string, spare?: boolean) => machines.filter((machine) => machine.state === state && (spare === undefined || machine.spare === spare)).length;
  const [up, spare, starting, down] = [count('up', false), count('up', true), count('starting'), count('down')];
  const digits = use && use.capacity < 100 ? (use.load < 1 ? 2 : 1) : 0;
  return (
    <Block title={t(TEXT.busy)}>
      {!use ? (
        <p>{t(TEXT.noLoad)}</p>
      ) : Number.isFinite(use.capacity) ? (
        <>
          <p className="flex items-baseline justify-between gap-3 text-ink">
            <span>{t(LOAD_TEXT[use.unit], { load: upTo(use.load, digits), capacity: upTo(use.capacity, 1) })}</span>
            <span className={cx('font-mono text-sm', use.use > 1 ? 'text-bad' : use.use > 0.8 ? 'text-warn' : 'text-good')}>{full(use.use)}</span>
          </p>
          <Meter use={use.use} />
        </>
      ) : (
        <p>{t(TEXT.unlimited)}</p>
      )}
      {(machines.length > 0 || id === 'worker' || id === 'queue' || id === 'cache') && (
        <dl className="mt-1.5">
          {machines.length > 0 && (
            <Fact name={t(TEXT.machines)}>
              {[
                up > 0 && t(TEXT.up, { n: whole(up) }),
                spare > 0 && t(TEXT.spare, { n: whole(spare) }),
                starting > 0 && t(TEXT.starting, { n: whole(starting) }),
              ]
                .filter(Boolean)
                .join(', ')}
              {down > 0 && (
                <span className="text-bad">
                  {up + spare + starting > 0 && ', '}
                  {t(TEXT.down, { n: whole(down) })}
                </span>
              )}
            </Fact>
          )}
          {(id === 'worker' || id === 'queue') && <Fact name={t(TEXT.backlog)}>{whole(world.backlog)}</Fact>}
          {id === 'cache' && <Fact name={t(TEXT.warmth)}>{percent(world.warmth)}</Fact>}
        </dl>
      )}
    </Block>
  );
}

/** Size, count, standby and autoscaler: whatever the catalogue allows on this side. */
function Setup({ plan, id, spec, placed, onChange }: { plan: Plan; id: PartId; spec: SideSpec; placed: Placed; onChange(plan: Plan): void }) {
  const t = useT();
  const field = useId();
  const { whole, money } = useNumbers();
  const set = (change: Partial<Placed>) => onChange(withPart(plan, id, fit(plan.side, id, { ...placed, ...change })));
  const priceOf = (size: Size) => (size.price > 0 ? ` · ${t(plan.side === 'cloud' ? TEXT.priceEachMonth : TEXT.priceEach, { price: money(size.price) })}` : '');
  const size = sizeOf(plan, id);
  const countNote = placed.max !== undefined ? TEXT.countScaled : id === 'replica' ? TEXT.countReplica : spec.counting === 'pair' ? TEXT.countPair : spec.counting === 'shards' ? TEXT.countShards : TEXT.countPool;
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={field} className="text-ink-mute">
          {t(LABELS.size)}
        </label>
        {spec.sizes.length > 1 ? (
          <select id={field} value={size.id} onChange={(event) => set({ size: event.target.value })} className="mt-1 h-9 w-full rounded-lg border border-line bg-night-950 px-2 text-[13px] text-ink">
            {spec.sizes.map((option) => (
              <option key={option.id} value={option.id}>
                {t(option.label)}
                {priceOf(option)}
              </option>
            ))}
          </select>
        ) : (
          <output id={field} className="mt-0.5 block text-ink">
            {t(size.label)}
          </output>
        )}
      </div>
      {spec.most > 1 && (
        <div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-ink-mute">{t(LABELS.count)}</span>
            <Stepper value={placed.count} min={1} max={spec.most} label={t(LABELS.count)} format={whole} onChange={(count) => set({ count })} />
          </div>
          <p className="mt-0.5 text-xs text-ink-mute">
            {t(countNote)} {spec.counting !== 'pair' && `(${t(TEXT.most, { n: whole(spec.most) })})`}
          </p>
        </div>
      )}
      {spec.standby && (
        <label className="flex items-start gap-2.5">
          <input type="checkbox" checked={placed.standby === true} onChange={(event) => set({ standby: event.target.checked })} className="mt-1 h-4 w-4 flex-none accent-[var(--color-fiber)]" />
          <span>
            <span className="text-ink">{t(LABELS.standby)}</span>
            <span className="block text-xs text-ink-mute">{t(TEXT.standbyNote)}</span>
          </span>
        </label>
      )}
      {spec.scales && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              checked={placed.max !== undefined}
              disabled={placed.count >= spec.most}
              onChange={(event) => set({ max: event.target.checked ? Math.min(spec.most, Math.max(placed.count + 2, placed.count * 4)) : undefined })}
              className="h-4 w-4 flex-none accent-[var(--color-fiber)]"
              aria-label={t(TEXT.autoscale)}
            />
            <span className="text-ink">{t(placed.max !== undefined ? LABELS.autoscaler : TEXT.autoscale)}</span>
          </label>
          {placed.max !== undefined && <Stepper value={placed.max} min={placed.count + 1} max={spec.most} label={t(LABELS.autoscaler)} format={whole} onChange={(max) => set({ max })} />}
        </div>
      )}
    </div>
  );
}

function Price({ plan, id, spec, peak }: { plan: Plan; id: PartId; spec: SideSpec; peak: number }) {
  const t = useT();
  const { money, delivery } = useNumbers();
  const lines = costFor(plan, peak).lines.filter((line) => line.id === id);
  const monthly = lines.reduce((sum, line) => sum + line.monthly, 0);
  const upfront = lines.reduce((sum, line) => sum + line.upfront, 0);
  return (
    <Block title={t(TEXT.price)}>
      <dl>
        <Fact name={t(TEXT.monthly)}>{money(monthly)}</Fact>
        {plan.side === 'onprem' && <Fact name={t(TEXT.bought)}>{money(upfront)}</Fact>}
        <Fact name={t(TEXT.delivery)}>{delivery(spec.days)}</Fact>
      </dl>
    </Block>
  );
}

export function Inspector({ plan, world, peak, focus, before, locked, onChange, onFault, onBrowse }: InspectorProps) {
  const t = useT();
  if (!focus) {
    return (
      <div className="text-[13px] leading-relaxed text-ink-dim">
        <p>{t(TEXT.pick)}</p>
        {!locked && (
          <Button size="sm" icon="list" className="mt-3" onClick={onBrowse}>
            {t(TEXT.openParts)}
          </Button>
        )}
      </div>
    );
  }

  const part = PARTS[focus];
  const spec = specOf(plan.side, focus);
  const there = specOf(other(plan.side), focus);
  const placed = plan.parts[focus];
  return (
    <div className="space-y-3 text-[13px] leading-relaxed text-ink-dim">
      <header className="flex items-start gap-3">
        <span className={cx('grid h-10 w-10 flex-none place-items-center rounded-xl border', placed ? 'border-fiber/50 text-fiber' : 'border-dashed border-line text-ink-mute')}>
          <NodeGlyph kind={part.glyph} size={22} />
        </span>
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold leading-tight text-ink">{t(part.name)}</h3>
          {spec && <p className="mt-0.5 text-xs text-ink-mute">{t(spec.product)}</p>}
        </div>
      </header>
      <p className="text-ink">
        <RichText text={t(part.what)} />
      </p>
      <p>
        <strong className="font-semibold text-ink">{t(TEXT.without)}:</strong> <RichText text={t(part.without)} />
      </p>

      {!spec ? (
        <p className="rounded-xl border border-line p-3">{t(plan.side === 'cloud' ? TEXT.otherCloud : TEXT.notHere)}</p>
      ) : !placed ? (
        <div className="rounded-xl border border-dashed border-line p-3">
          <p>{t(locked ? TEXT.locked : TEXT.notThere)}</p>
          {!locked && (
            <Button size="sm" variant="primary" icon="plus" className="mt-2" onClick={() => onChange(withPart(plan, focus, fresh(plan.side, focus)))}>
              {t(LABELS.add)}
            </Button>
          )}
        </div>
      ) : (
        <>
          <section className="rounded-xl border border-line bg-night-950/50 p-3">
            <h4 className="mb-2 font-display font-semibold text-ink">{t(TEXT.setup)}</h4>
            {locked ? <p>{t(TEXT.locked)}</p> : <Setup key={focus} plan={plan} id={focus} spec={spec} placed={placed} onChange={onChange} />}
            {!locked && (
              <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                {breakable(plan).includes(focus) && (
                  <Button size="sm" variant="danger" disabled={world.working(focus).length === 0} onClick={() => onFault({ kind: 'machine', part: focus })}>
                    {t(LABELS.breakMachine)}
                  </Button>
                )}
                {focus !== 'app' && (
                  <Button size="sm" icon="trash" onClick={() => onChange(without(plan, focus))}>
                    {t(LABELS.remove)}
                  </Button>
                )}
              </div>
            )}
            {!locked && plan.side === 'cloud' && isManaged(plan, focus) && <p className="mt-2 text-xs text-ink-mute">{t(TEXT.managed)}</p>}
          </section>
          <Live world={world} id={focus} />
          <Price plan={plan} id={focus} spec={spec} peak={peak} />
        </>
      )}

      {spec && (
        <Block title={t(TEXT.product)}>
          <p className="flex flex-wrap items-center gap-2 text-ink">
            <Badge tone="accent">{t(SIDE_NAME[plan.side])}</Badge> {t(spec.product)}
          </p>
          <p className="mt-1">
            <RichText text={t(spec.note)} />
          </p>
        </Block>
      )}
      <Block title={t(TEXT.other)}>
        <p className="flex flex-wrap items-center gap-2 text-ink">
          <Badge>{t(SIDE_NAME[other(plan.side)])}</Badge> {there && t(there.product)}
        </p>
        <p className="mt-1">
          <RichText text={t(there ? there.note : plan.side === 'onprem' ? TEXT.otherCloud : TEXT.notHere)} />
        </p>
      </Block>
      {placed && spec && has(plan, focus) && (
        <Suspense fallback={null}>
          <ConfigFiles key={focus} plan={plan} before={before} id={focus} />
        </Suspense>
      )}
    </div>
  );
}
