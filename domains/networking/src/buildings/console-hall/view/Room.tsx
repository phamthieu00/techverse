import { useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { Badge, Button, cx, FullscreenButton, Icon, NodeGlyph, RichText, Segmented, useFullscreen } from '@techverse/ui';
import { useJobRun } from '../../../live/useJobRun';
import type { ConsoleJob } from '../jobs/types';
import { MODELS } from '../lab/hardware';
import { Lab, type Event } from '../lab/lab';
import type { OsId } from '../net/model';
import { CheatSheet } from './CheatSheet';
import { Screen } from './Screen';
import { shortPort, sticker, TEXT, VENDOR } from './text';
import { Topology } from './Topology';

type Tab = 'tasks' | 'checks' | 'phrases';

/** One job: the drawing, a console on every device, and the papers beside them. */
export function Room({ job, unit, reducedMotion, onComplete }: CustomUnitProps & { job: ConsoleJob }) {
  const t = useT();
  const [open, setOpen] = useState(job.first);
  /** The learner has chosen this console, instead of finding it open. */
  const [wanted, setWanted] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<Tab>('tasks');
  const [hands, setHands] = useState(false);
  const { frame, full, toggle } = useFullscreen<HTMLDivElement>();

  const { run, panel, now, look } = useJobRun({
    job,
    storageKey: `techverse.console-hall.${unit.id}`,
    open: (events: Event[]) => new Lab(job.plan, events),
    setupOf: (lab: Lab) => lab.events,
    restartAsk: TEXT.restartAsk,
    onRestart: () => {
      setOpen(job.first);
      setWanted(false);
      setDrafts({});
    },
    onComplete,
  });
  const lab = run.world;
  const version = useSyncExternalStore(lab.subscribe, () => lab.version);

  // Looking may reach a step, which draws the room again, which looks again: until nothing new turns up.
  const lookAgain = useEffectEvent(look);
  useEffect(() => lookAgain());

  const show = (id: string) => {
    setOpen(id);
    setWanted(true);
  };
  const { plan } = lab;
  const osOf = (id: string): OsId | null => {
    const spec = plan.devices.find((entry) => entry.id === id);
    return spec ? MODELS[spec.model].os : null;
  };
  const nameOf = (id: string): string => (osOf(id) ? sticker(id) : (plan.hosts.find((host) => host.id === id)?.name ?? id));
  const people = plan.hosts.filter((host) => host.kind !== 'cloud');
  const desks = [...plan.devices.filter((spec) => !spec.locked).map(({ id }) => id), ...people.map(({ id }) => id)];
  // Something in the drawing may be opened that has no place in the row of tabs.
  const tabs = desks.includes(open) ? desks : [...desks, open];

  const state = lab.state();
  const checks = plan.checks.map((check) => ({ check, ok: lab.passes(check, state) }));
  const well = checks.filter(({ ok }) => ok).length;

  return (
    <div ref={frame} className={cx(full ? 'tv-full flex flex-col gap-3 xl:flex-row' : 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_372px]')}>
      <div className={cx('min-w-0', full ? 'flex min-h-0 flex-1 flex-col gap-3 max-xl:flex-none' : 'space-y-4')}>
        <section aria-label={t(TEXT.network)} className={cx('rounded-2xl border border-line bg-night-900/70', full && 'max-h-[56%] flex-none overflow-y-auto max-xl:max-h-none')}>
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
            <h3 className="font-display text-sm font-semibold text-ink">{t(TEXT.network)}</h3>
            {checks.length > 0 && (
              <span role="status">
                <Badge tone={well === checks.length ? 'good' : 'warn'}>{t(TEXT.works, { ok: well, all: checks.length })}</Badge>
              </span>
            )}
            <span className="ml-auto">
              <FullscreenButton full={full} onClick={toggle} />
            </span>
          </div>
          <div className="px-2 pt-2">
            <Topology lab={lab} open={open} onOpen={show} />
          </div>
          <div className="px-3 pb-2">
            <p className="text-[11px] leading-relaxed text-ink-mute">{t(TEXT.legend)}</p>
            <Button size="sm" variant="ghost" icon={hands ? 'chevron-down' : 'chevron-right'} aria-expanded={hands} className="-ml-3 mt-1" onClick={() => setHands(!hands)}>
              {t(TEXT.hands)}
            </Button>
            {hands && <Hands lab={lab} nameOf={nameOf} osOf={osOf} />}
          </div>
        </section>

        <section aria-label={t(TEXT.consoles)} className={cx('flex flex-col overflow-hidden rounded-2xl border border-line bg-night-950 transition-colors has-[input:focus]:border-fiber/70', full ? 'min-h-[300px] flex-1 max-xl:h-[60vh] max-xl:flex-none' : 'h-[460px]')}>
          <div role="group" aria-label={t(TEXT.consoles)} className="flex flex-none gap-1 overflow-x-auto border-b border-line bg-night-900/80 p-1.5">
            {tabs.map((id) => {
              const os = osOf(id);
              return (
                <button key={id} type="button" aria-pressed={id === open} onClick={() => show(id)} className={cx('inline-flex h-8 flex-none items-center gap-1.5 rounded-lg px-2.5 font-display text-xs font-semibold transition-colors', id === open ? 'bg-night-700 text-ink' : 'text-ink-mute hover:text-ink')}>
                  {os ? <span className="h-2 w-2 rounded-full" style={{ background: VENDOR[os].color }} aria-hidden="true" /> : <NodeGlyph kind="client" size={14} />}
                  {nameOf(id)}
                </button>
              );
            })}
          </div>
          <div className="min-h-0 flex-1">
            <Screen key={`${open}${wanted}`} lab={lab} id={open} version={version} draft={drafts[open] ?? ''} onDraft={(text) => setDrafts((all) => ({ ...all, [open]: text }))} wanted={wanted} />
          </div>
        </section>
      </div>

      <div className={cx('min-w-0 rounded-2xl border border-line bg-night-900/70', full && 'flex-none overflow-y-auto overscroll-contain xl:w-[372px]')}>
        <div className="border-b border-line p-2">
          <Segmented
            size="sm"
            label={t(TEXT.panels)}
            value={tab}
            onChange={setTab}
            options={[{ value: 'tasks', label: t(TEXT.tasks), icon: 'flag' }, ...(checks.length > 0 ? [{ value: 'checks' as const, label: t(TEXT.checks), icon: 'target' as const }] : []), { value: 'phrases', label: t(TEXT.phrases), icon: 'book' }]}
          />
        </div>
        {tab !== 'tasks' && now && (
          <button type="button" onClick={() => setTab('tasks')} className="block w-full border-b border-line bg-night-950/40 px-4 py-2 text-left text-xs leading-relaxed text-ink-dim hover:text-ink">
            <span className="font-semibold text-fiber">{t(TEXT.now)}:</span> <RichText text={t(now)} />
          </button>
        )}
        <div className={cx('p-4', reducedMotion && '[&_*]:transition-none')}>
          {tab === 'tasks' && panel}
          {tab === 'checks' && (
            <>
              <p className="text-xs leading-relaxed text-ink-mute">{t(TEXT.checksNote)}</p>
              <ul className="mt-3 space-y-2.5">
                {checks.map(({ check, ok }) => (
                  <li key={check.id} className="flex gap-2 text-[13px] leading-snug">
                    <Icon name={ok ? 'check' : 'close'} size={15} className={cx('mt-0.5 flex-none', ok ? 'text-good' : 'text-bad')} />
                    <span className="min-w-0">
                      <span className="text-ink">{t(check.label)}</span>
                      <span className={cx('block text-xs', ok ? 'text-ink-mute' : 'text-bad')}>
                        {t(check.blocked ? (ok ? TEXT.closed : TEXT.open) : ok ? TEXT.good : TEXT.bad)}
                        <span className="text-ink-mute">
                          {' · '}
                          <span className="font-mono text-[11px]">
                            {nameOf(check.from)} → {nameOf(check.to)}
                            {check.port !== undefined && ` ${check.proto ?? 'tcp'}/${check.port}`}
                          </span>
                          {check.watch && !check.blocked && ` · ${t(TEXT.watched)}`}
                        </span>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {tab === 'phrases' && <CheatSheet key={osOf(open)} speaks={osOf(open)} />}
        </div>
      </div>
    </div>
  );
}

/** What can be done to the network without a keyboard. */
function Hands({ lab, nameOf, osOf }: { lab: Lab; nameOf(id: string): string; osOf(id: string): OsId | null }) {
  const t = useT();
  const end = ({ device, port }: Lab['links'][number]['a']) => {
    const os = osOf(device);
    return os ? `${nameOf(device)} ${shortPort(port, os)}` : nameOf(device);
  };
  return (
    <div className="grid gap-4 pt-1 pb-1 lg:grid-cols-2">
      <div>
        <h4 className="font-display text-[13px] font-semibold text-ink">{t(TEXT.cables)}</h4>
        <ul className="mt-1.5 space-y-1">
          {lab.links.map((link) => {
            const cut = lab.cut.has(link.id);
            const name = t(TEXT.cable, { a: end(link.a), b: end(link.b) });
            return (
              <li key={link.id} className="flex items-center justify-between gap-2">
                <span className={cx('min-w-0 font-mono text-[11.5px]', cut ? 'text-ink-mute line-through' : 'text-ink-dim')}>{name}</span>
                <Button size="sm" className="h-7 flex-none px-2 text-xs" aria-label={`${t(cut ? TEXT.plug : TEXT.pull)}: ${name}`} onClick={() => lab.pull(link.id)}>
                  {t(cut ? TEXT.plug : TEXT.pull)}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <h4 className="font-display text-[13px] font-semibold text-ink">{t(TEXT.power)}</h4>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-mute">{t(TEXT.powerNote)}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {lab.plan.devices
            .filter((spec) => !spec.locked)
            .map(({ id }) => {
              const off = lab.off.has(id);
              return (
                <Button key={id} size="sm" className="h-7 px-2 text-xs" variant={off ? 'primary' : 'secondary'} onClick={() => lab.press(id)}>
                  {t(off ? TEXT.switchOn : TEXT.switchOff, { name: nameOf(id) })}
                </Button>
              );
            })}
        </div>
      </div>
    </div>
  );
}
