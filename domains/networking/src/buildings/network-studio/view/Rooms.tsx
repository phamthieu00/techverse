import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx, Icon, IconButton } from '@techverse/ui';
import { browser, read, tab, write } from '../../../live/storage';
import { useJobRun } from '../../../live/useJobRun';
import { adviseOn, type Advice } from '../engine/advice';
import { running, Studio } from '../engine/studio';
import type { StudioJob } from '../jobs/types';
import { readPlan, writePlan } from '../model/file';
import { TEMPLATES, type Template } from '../model/templates';
import { cablesOf, EMPTY, farPort, textOf, type Name, type Plan } from '../model/plan';
import { DraftInput, Section } from './BoxEditor';
import { Builders } from './Builders';
import { Workbench, type WorkbenchProps } from './Workbench';
import { WORDS } from './words';

const PREFIX = 'techverse.network-studio.';

const buildersFor =
  (studio: Studio): WorkbenchProps['builders'] =>
  (edit, show) => <Builders plan={studio.plan} edit={edit} show={show} />;

// --- Labs and challenges -------------------------------------------------------------------

export function JobRoom({ job, unit, reducedMotion, onComplete }: CustomUnitProps & { job: StudioJob }) {
  const { run, panel, now, look } = useJobRun({
    job,
    storageKey: `${PREFIX}${unit.id}`,
    open: (plan: Plan) => running(plan),
    setupOf: (studio: Studio) => studio.plan,
    restartAsk: WORDS.restartAsk,
    // The workbench starts over by itself when it is given another network.
    onRestart: () => {},
    onComplete,
  });
  return <Workbench studio={run.world} reducedMotion={reducedMotion} onLook={look} work={{ label: WORDS.jobs, panel, now }} builders={job.byHand ? undefined : buildersFor(run.world)} />;
}

// --- The designs of the learner, in this browser --------------------------------------------------

/** What was there before the learner did anything: nothing in a new design, a lot in a template or a file. */
interface Start {
  homes: number;
  machines: number;
}
const NOTHING_YET: Start = { homes: 0, machines: 0 };

interface Entry {
  id: string;
  name: Name;
  start: Start;
}

const LIST = `${PREFIX}designs`;
const CURRENT = `${PREFIX}current`;
const REACHED = `${PREFIX}reached`;
const keyOf = (id: string): string => `${PREFIX}design.${id}`;

const count = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);

function readEntry(value: unknown): Entry[] {
  if (typeof value !== 'object' || value === null) return [];
  const { id, name, start } = value as Partial<Entry>;
  if (typeof id !== 'string' || !(typeof name === 'string' || (typeof name === 'object' && name !== null && typeof name.en === 'string' && typeof name.vi === 'string'))) return [];
  // Designs from before there was a starting point have none.
  return [{ id, name, start: { homes: count(start?.homes), machines: count(start?.machines) } }];
}

/** Always read afresh, because another tab may have added something. */
function listDesigns(): Entry[] {
  const saved = read<unknown>(browser, LIST);
  return Array.isArray(saved) ? saved.flatMap(readEntry) : [];
}

function storeDesign({ id, name, start }: Entry, plan: Plan): boolean {
  const design = { ...plan, name };
  // What could not be read again must never take the place of something that can.
  if (!readPlan(design) || !write(browser, keyOf(id), design)) return false;
  const known = listDesigns();
  return write(browser, LIST, known.some((entry) => entry.id === id) ? known.map((entry) => (entry.id === id ? { id, name, start } : entry)) : [...known, { id, name, start }]);
}

function forgetDesign(id: string): void {
  write(browser, LIST, listDesigns().filter((entry) => entry.id !== id));
  write(browser, keyOf(id), null);
}

/** What lies on the table: a design with its name, and the network it runs as. */
interface Desk extends Entry {
  studio: Studio;
}

/** Long enough that even the largest template has come to rest. */
const SETTLED = 120_000;

function freshId(): string {
  const taken = new Set(listDesigns().map(({ id }) => id));
  let n = Date.now();
  while (taken.has(n.toString(36))) n += 1;
  return n.toString(36);
}

/** The name itself, or with a number when there is already something of that name. */
function unlike(name: LocalizedText): LocalizedText {
  const taken = new Set(listDesigns().flatMap((entry) => Object.values(textOf(entry.name))));
  for (let n = 1; ; n += 1) {
    const { en, vi } = n === 1 ? name : L(`${name.en} ${n}`, `${name.vi} ${n}`);
    if (!taken.has(en) && !taken.has(vi)) return L(en, vi);
  }
}

function blankDesk(): Desk {
  const taken = new Set(listDesigns().flatMap((entry) => Object.values(textOf(entry.name))));
  let n = 1;
  const called = () => L(WORDS.newName.en.replace('{count}', String(n)), WORDS.newName.vi.replace('{count}', String(n)));
  while (Object.values(called()).some((name) => taken.has(name))) n += 1;
  return { id: freshId(), name: called(), start: NOTHING_YET, studio: new Studio(EMPTY) };
}

/** Something that somebody else has made. It is where the learner starts from, not what the learner has done. */
function givenDesk(name: LocalizedText, plan: Plan): Desk {
  const studio = running(plan, SETTLED);
  return { id: freshId(), name: unlike(name), start: { homes: countHomes(studio), machines: studio.hosts.size }, studio };
}

function savedDesk({ id, name, start }: Entry): Desk | null {
  const plan = readPlan(read<unknown>(browser, keyOf(id)));
  return plan && { id, name, start, studio: running(plan, SETTLED) };
}

interface Opening {
  desk: Desk;
  stored: boolean;
  notice: LocalizedText | null;
}

const fill = (text: LocalizedText, name: Name): LocalizedText => L(text.en.replace('{name}', textOf(name).en), text.vi.replace('{name}', textOf(name).vi));

/** Goes on where the learner stopped. */
function openDesk(): Opening {
  const designs = listDesigns();
  const last = read<unknown>(browser, CURRENT);
  const entry = designs.find(({ id }) => id === last) ?? designs.at(-1);
  if (!entry) return { desk: blankDesk(), stored: false, notice: null };
  const desk = savedDesk(entry);
  return desk ? { desk, stored: true, notice: null } : { desk: blankDesk(), stored: false, notice: fill(WORDS.unreadable, entry.name) };
}

function download(name: string, text: string): void {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${plain || 'network'}.json`;
  link.click();
  // The browser needs the address for a moment longer.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// --- What can be said about a design ---------------------------------------------------------------------

const ENOUGH = { areas: 2, machines: 10 };

interface Survey {
  /** In how many more VLANs there are departments than at the start, and how many more machines there are. */
  homes: number;
  machines: number;
  well: boolean;
  bad: number;
  advice: Advice[];
}

/**
 * In how many VLANs the departments are. The number in the title of a department
 * is only a wish: what counts is where the network really puts its machines.
 */
function countHomes(studio: Studio): number {
  const { plan } = studio;
  const homes = new Set<number>();
  for (const area of plan.areas) {
    const votes = new Map<number, number>();
    for (const device of plan.devices) {
      if (device.area !== area.id || !device.host) continue;
      const [cable] = cablesOf(plan, device.id);
      const wifi = studio.wifiOf(device.id);
      const mode = cable ? studio.modeOf(farPort(cable, device.id)) : wifi ? studio.modeOf(`${wifi.ap}:air/${device.id}`) : undefined;
      if (typeof mode === 'number') votes.set(mode, (votes.get(mode) ?? 0) + 1);
    }
    const [most] = [...votes].sort(([, a], [, b]) => b - a);
    if (most) homes.add(most[0]);
  }
  return homes.size;
}

function survey({ studio, start }: Desk): Survey {
  return { homes: Math.max(0, countHomes(studio) - start.homes), machines: Math.max(0, studio.hosts.size - start.machines), well: studio.allWell(), bad: studio.tally().bad.length, advice: adviseOn(studio) };
}
/** The survey as a text, to tell whether there is anything new to show. */
const printOf = ({ advice, ...rest }: Survey): string => JSON.stringify([rest, advice.map(({ id, text }) => [id, text.en])]);

const goalsOf = ({ homes, machines, well, bad }: Survey) => [
  { text: WORDS.goalAreas, done: homes >= ENOUGH.areas, note: WORDS.goalNow, count: homes },
  { text: WORDS.goalMachines, done: machines >= ENOUGH.machines, note: WORDS.goalNow, count: machines },
  { text: WORDS.goalWell, done: well, note: bad > 0 ? WORDS.goalBad : null, count: bad },
];

function Goals({ view, reached }: { view: Survey; reached: boolean }) {
  const t = useT();
  return (
    <section>
      <h3 className={cx('flex items-center gap-2 font-display text-sm font-semibold', reached ? 'text-good' : 'text-fiber')}>
        <Icon name={reached ? 'check' : 'flag'} size={16} />
        {t(WORDS.goals)}
      </h3>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-dim" aria-live="polite">
        {t(reached ? WORDS.goalsDone : WORDS.goalsNote)}
      </p>
      <ul className="mt-2 space-y-1.5" aria-label={t(WORDS.goals)}>
        {goalsOf(view).map(({ text, done, note, count: now }) => (
          <li key={text.en} className="flex gap-2 text-[13px] leading-relaxed">
            <span className={cx('mt-0.5 grid h-[18px] w-[18px] flex-none place-items-center rounded-md border', done ? 'border-good/70 bg-good/20 text-good' : 'border-ink-mute/60 text-transparent')} aria-hidden="true">
              <Icon name="check" size={12} />
            </span>
            <span className={done ? 'text-ink-mute' : 'text-ink'}>
              {t(text)}
              {done ? <span className="sr-only"> ({t(WORDS.done)})</span> : note && <span className="text-ink-mute"> ({t(note, { count: now })})</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ADVICE_LOOK = { bad: { icon: 'close', color: 'text-bad' }, warn: { icon: 'warn', color: 'text-warn' }, info: { icon: 'bulb', color: 'text-fiber' } } as const;
const ADVICE_SHOWN = 6;

function AdviceList({ advice, blank, onFix }: { advice: readonly Advice[]; blank: boolean; onFix(advice: Advice): void }) {
  const t = useT();
  return (
    <section className="border-t border-line pt-3">
      <h3 className="font-display text-sm font-semibold text-ink">{t(WORDS.advice)}</h3>
      {advice.length === 0 && <p className="mt-1 text-[13px] leading-relaxed text-ink-dim">{t(blank ? WORDS.adviceEmpty : WORDS.adviceNone)}</p>}
      <ul className="mt-2 space-y-2">
        {advice.slice(0, ADVICE_SHOWN).map((entry) => (
          <li key={entry.id} className="flex gap-2 text-[13px] leading-relaxed text-ink">
            <Icon name={ADVICE_LOOK[entry.tone].icon} size={15} className={cx('mt-0.5 flex-none', ADVICE_LOOK[entry.tone].color)} />
            <span className="min-w-0">
              {t(entry.text)}
              {entry.fix && (
                <Button size="sm" className="mt-1.5 flex" onClick={() => onFix(entry)}>
                  {t(entry.fix.label)}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {advice.length > ADVICE_SHOWN && <p className="mt-1 text-xs text-ink-mute">{t(WORDS.more, { count: advice.length - ADVICE_SHOWN })}</p>}
    </section>
  );
}

/** Something that cannot be undone. It happens after a second click. */
interface Question {
  text: LocalizedText;
  yes: LocalizedText;
  run(): void;
}

// --- Building freely ------------------------------------------------------------------------------------------

const isBlank = ({ devices, areas }: Plan): boolean => devices.length === 0 && areas.length === 0;
/** Advice and goals are worked out on every so many looks: nobody reads faster than that. */
const EVERY = 4;
/** Far more than the largest design needs. */
const MAX_FILE = 50_000_000;

export function FreeRoom({ reducedMotion, onComplete }: CustomUnitProps) {
  const t = useT();
  const [first] = useState(openDesk);
  const [desk, setDesk] = useState<Desk>(first.desk);
  const [designs, setDesigns] = useState(listDesigns);
  const [view, setView] = useState(() => survey(first.desk));
  const [notice, setNotice] = useState(first.notice);
  const [failed, setFailed] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [reached, setReached] = useState(() => read<boolean>(tab, REACHED) === true);
  /** What storage holds of the design on the table. */
  const stored = useRef<{ plan: Plan; name: Name } | null>(first.stored ? { plan: first.desk.studio.plan, name: first.desk.name } : null);
  /** The design at the last look. */
  const before = useRef<Plan | null>(null);
  const looks = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const { studio } = desk;

  /** Says whether everything that is worth keeping is in storage now. */
  const save = (): boolean => {
    const { plan } = studio;
    if (stored.current?.plan === plan && stored.current.name === desk.name) return true;
    // An empty table is nothing to remember, unless there was something on it before.
    if (isBlank(plan) && !stored.current) return true;
    const done = storeDesign(desk, plan);
    if (done) {
      stored.current = { plan, name: desk.name };
      write(browser, CURRENT, desk.id);
      setDesigns(listDesigns());
    }
    setFailed(!done);
    return done;
  };

  const look = () => {
    const { plan } = studio;
    const changed = plan !== before.current;
    before.current = plan;
    // While something is still being changed there is no need to write it down.
    if (!changed) save();
    looks.current += 1;
    if (!changed && looks.current % EVERY !== 0) return;
    const next = survey(desk);
    if (printOf(next) !== printOf(view)) setView(next);
    if (reached || !goalsOf(next).every(({ done }) => done)) return;
    setReached(true);
    write(tab, REACHED, true);
    onComplete();
  };

  const leave = useEffectEvent(() => save());
  useEffect(() => {
    const away = () => void leave();
    window.addEventListener('pagehide', away);
    return () => {
      window.removeEventListener('pagehide', away);
      away();
    };
  }, []);

  const place = (next: Desk, isStored: boolean) => {
    stored.current = isStored ? { plan: next.studio.plan, name: next.name } : null;
    before.current = null;
    if (isStored) write(browser, CURRENT, next.id);
    setDesk(next);
    setDesigns(listDesigns());
    setView(survey(next));
    setNotice(null);
    setQuestion(null);
    setFailed(false);
  };
  /** Puts another design on the table, once the one that lies there is safe. */
  const change = (make: () => void) => {
    if (save()) make();
    else setQuestion({ text: fill(WORDS.loseAsk, desk.name), yes: WORDS.loseYes, run: make });
  };

  const open = (entry: Entry) =>
    change(() => {
      const next = savedDesk(entry);
      if (next) place(next, true);
      else setNotice(fill(WORDS.unreadable, entry.name));
    });
  const begin = () => change(() => place(blankDesk(), false));
  const fromTemplate = (template: Template) => change(() => place(givenDesk(template.name, template.build()), false));
  const remove = (entry: Entry) =>
    setQuestion({
      text: fill(WORDS.deleteAsk, entry.name),
      yes: WORDS.deleteYes,
      run: () => {
        forgetDesign(entry.id);
        if (entry.id !== desk.id) {
          setDesigns(listDesigns());
          setQuestion(null);
          return;
        }
        const { desk: next, stored: isStored } = openDesk();
        place(next, isStored);
      },
    });
  const importFile = async (chosen: File) => {
    let plan: Plan | null = null;
    try {
      if (chosen.size <= MAX_FILE) plan = readPlan(await chosen.text());
    } catch {
      // A file that cannot be read is no design either.
    }
    if (!plan) {
      setNotice(fill(WORDS.badFile, chosen.name));
      return;
    }
    const { name } = plan;
    const title = Object.values(textOf(name)).some((text) => text.trim() === '') ? chosen.name.replace(/\.json$/i, '') : name;
    const found = plan;
    change(() => place(givenDesk(textOf(title), found), false));
  };

  const fix = (advice: Advice) => {
    if (!advice.fix) return;
    // The workbench notices this change by itself, so it can be undone like any other.
    studio.apply(advice.fix.apply(studio.plan));
    setView(survey(desk));
  };

  const next = goalsOf(view).find(({ done }) => !done);
  const blank = isBlank(studio.plan);
  const name = t(textOf(desk.name));
  const shown = designs.some(({ id }) => id === desk.id) ? designs : [...designs, desk];
  const panel = (
    <div className="space-y-4">
      {notice && (
        <p role="alert" className="rounded-xl border border-bad/60 bg-bad/10 p-2.5 text-[13px] leading-relaxed text-ink">
          {t(notice)}
        </p>
      )}
      {failed && (
        <p role="alert" className="rounded-xl border border-warn/60 bg-warn/10 p-2.5 text-[13px] leading-relaxed text-ink">
          {t(WORDS.notSaved)}
        </p>
      )}
      {question && (
        <div role="alertdialog" aria-label={t(question.text)} className="rounded-xl border border-warn/60 bg-warn/10 p-2.5 text-[13px] leading-relaxed text-ink">
          {t(question.text)}
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="danger" onClick={question.run}>
              {t(question.yes)}
            </Button>
            <Button size="sm" onClick={() => setQuestion(null)}>
              {t(WORDS.keep)}
            </Button>
          </div>
        </div>
      )}
      <Goals view={view} reached={reached} />
      <AdviceList advice={view.advice} blank={blank} onFix={fix} />
      <section className="space-y-2 border-t border-line pt-3">
        <DraftInput key={desk.id} label={t(WORDS.thisDesign)} value={name} check={(text) => (text === '' ? WORDS.needsName : null)} onCommit={(text) => setDesk({ ...desk, name: text })} />
        {!failed && !blank && <p className="text-xs text-ink-mute">{t(WORDS.saved)}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" icon="plus" onClick={begin}>
            {t(WORDS.newDesign)}
          </Button>
          <Button size="sm" disabled={blank} onClick={() => download(name, writePlan({ ...studio.plan, name: desk.name }))}>
            {t(WORDS.export)}
          </Button>
          <Button size="sm" onClick={() => file.current?.click()}>
            {t(WORDS.import)}
          </Button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            hidden
            data-import=""
            onChange={(event) => {
              const [chosen] = event.target.files ?? [];
              // The same file may be chosen again after it was repaired.
              event.target.value = '';
              if (chosen) void importFile(chosen);
            }}
          />
        </div>
      </section>
      <div>
        <Section title={t(WORDS.myDesigns)} note={shown.length}>
          {() => (
            <ul className="space-y-1">
              {shown.map((entry) => {
                const current = entry.id === desk.id;
                const label = t(textOf(current ? desk.name : entry.name));
                return (
                  <li key={entry.id} className={cx('flex items-center gap-1.5 rounded-xl border p-1 pl-2.5', current ? 'border-fiber/60 bg-night-950/50' : 'border-line')}>
                    {current ? (
                      <span className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">
                        {label} <span className="text-xs text-ink-mute">({t(WORDS.openNow)})</span>
                      </span>
                    ) : (
                      <button type="button" aria-label={t(WORDS.openThis, { name: label })} className="min-w-0 flex-1 text-left text-ink [overflow-wrap:anywhere] hover:text-fiber" onClick={() => open(entry)}>
                        {label}
                      </button>
                    )}
                    <IconButton size="sm" icon="trash" label={t(WORDS.deleteThis, { name: label })} onClick={() => remove(entry)} />
                  </li>
                );
              })}
            </ul>
          )}
        </Section>
        <Section title={t(WORDS.templates)} startOpen={blank}>
          {() => (
            <>
              <p>{t(WORDS.templatesNote)}</p>
              <ul className="space-y-1.5">
                {/* The empty one has a button of its own. */}
                {TEMPLATES.filter(({ id }) => id !== 'empty').map((template) => (
                  <li key={template.id}>
                    <button type="button" onClick={() => fromTemplate(template)} className="block w-full rounded-xl border border-line px-3 py-2 text-left transition-colors hover:border-fiber/60 hover:bg-night-950/50">
                      <span className="block font-display font-semibold text-ink">{t(template.name)}</span>
                      <span className="block text-xs leading-relaxed">{t(template.what)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      </div>
    </div>
  );

  return <Workbench studio={studio} reducedMotion={reducedMotion} onLook={look} work={{ label: WORDS.designs, panel, now: reached || !next ? null : next.text }} builders={buildersFor(studio)} />;
}
