import { useState, type FormEvent } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx, Segmented } from '@techverse/ui';
import { addBranch, addDepartment, freeVlan, usualDepartment, type BranchSpec, type Built, type DepartmentSpec } from '../model/builders';
import { isVlan } from '../model/edits';
import { MAX_TEXT } from '../model/file';
import { modelOf, textOf, type Device, type Name, type Plan } from '../model/plan';
import { Choice, Problem, Section, Tick } from './BoxEditor';
import { BRANCHES, DEPARTMENTS, freeName, WORDS } from './words';

/** Forms that build a whole department or a whole branch in one go. */

export interface BuildersProps {
  plan: Plan;
  edit(change: (plan: Plan) => Plan): void;
  /** Brings a new area into sight. */
  show(area: string): void;
}

/** So many of a kind in one go. There is no limit on how often somebody may build. */
const MOST = 500;

const PEOPLE = [
  ['pcs', WORDS.pcs],
  ['laptops', WORDS.laptops],
  ['mobiles', WORDS.mobiles],
  ['phones', WORDS.phones],
  ['printers', WORDS.printers],
  ['cameras', WORDS.cameras],
  ['servers', WORDS.servers],
] as const;
type Kind = (typeof PEOPLE)[number][0];
const OF_A_BRANCH = ['pcs', 'laptops', 'phones'] as const satisfies readonly Kind[];

/** What is typed into the number fields. It stays text until the form is sent, so that a field may be empty for a moment. */
type Counts<K extends Kind> = Record<K, string>;

const readCount = (text: string): number | null => {
  const count = text.trim() === '' ? 0 : Number(text);
  return Number.isInteger(count) && count >= 0 && count <= MOST ? count : null;
};

interface Refused {
  field: string | null;
  text: LocalizedText;
}

const TOO_MANY = L(WORDS.badCount.en.replace('{most}', String(MOST)), WORDS.badCount.vi.replace('{most}', String(MOST)));

function readCounts<K extends Kind>(counts: Counts<K>): Record<K, number> | Refused {
  const read = Object.entries<string>(counts).map(([kind, text]) => [kind, readCount(text)] as const);
  const wrong = read.find(([, count]) => count === null);
  if (wrong) return { field: wrong[0], text: TOO_MANY };
  if (read.every(([, count]) => count === 0)) return { field: null, text: WORDS.nobody };
  return Object.fromEntries(read) as Record<K, number>;
}
const isRefused = (read: object): read is Refused => 'text' in read;

const INPUT = 'h-8 w-full min-w-0 rounded-lg border bg-night-950 px-2 text-xs text-ink';

function Text({ label, value, onChange, numeric = false, wrong = false }: { label: string; value: string; onChange(value: string): void; numeric?: boolean; wrong?: boolean }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs text-ink-mute">{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} inputMode={numeric ? 'numeric' : undefined} maxLength={MAX_TEXT} aria-invalid={wrong} autoComplete="off" spellCheck={false} className={cx(INPUT, numeric && 'font-mono', wrong ? 'border-bad' : 'border-line')} />
    </label>
  );
}

function CountFields<K extends Kind>({ kinds, counts, wrong, onChange }: { kinds: readonly K[]; counts: Counts<K>; wrong: string | null; onChange(counts: Counts<K>): void }) {
  const t = useT();
  return (
    <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-3">
      {PEOPLE.filter((entry): entry is Extract<(typeof PEOPLE)[number], readonly [K, unknown]> => (kinds as readonly string[]).includes(entry[0])).map(([kind, label]) => (
        <Text key={kind} label={t(label)} numeric value={counts[kind]} wrong={wrong === kind} onChange={(text) => onChange({ ...counts, [kind]: text })} />
      ))}
    </div>
  );
}

/** Builds, shows what has come of it, or says why not. */
function useBuild({ edit, show }: Omit<BuildersProps, 'plan'>) {
  const [refused, setRefused] = useState<Refused | null>(null);
  const [built, setBuilt] = useState<LocalizedText | null>(null);
  const build = (made: Built, name: Name): boolean => {
    if ('refusal' in made) {
      setBuilt(null);
      setRefused({ field: null, text: made.refusal });
      return false;
    }
    setRefused(null);
    setBuilt(textOf(name));
    edit(() => made.plan);
    show(made.area);
    return true;
  };
  const refuse = (problem: Refused) => {
    setBuilt(null);
    setRefused(problem);
  };
  return { refused, built, build, refuse };
}

function Outcome({ refused, built }: { refused: Refused | null; built: LocalizedText | null }) {
  const t = useT();
  return (
    <>
      <Problem text={refused?.text ?? null} />
      <p role="status" className="text-xs text-good empty:hidden">
        {built && t(WORDS.built, { name: t(built) })}
      </p>
    </>
  );
}

const DEPARTMENT_KINDS = PEOPLE.map(([kind]) => kind);
const texts = <K extends Kind>(kinds: readonly K[], spec: Record<K, number>): Counts<K> => Object.fromEntries(kinds.map((kind) => [kind, String(spec[kind])])) as Counts<K>;

function DepartmentForm({ plan, edit, show }: BuildersProps) {
  const t = useT();
  /** Null: nobody has typed a name or a number, so the next free one is suggested. */
  const [name, setName] = useState<string | null>(null);
  const [vlan, setVlan] = useState<string | null>(null);
  const [ownVlan, setOwnVlan] = useState(true);
  const [counts, setCounts] = useState(() => texts(DEPARTMENT_KINDS, usualDepartment));
  const [wifi, setWifi] = useState(usualDepartment.wifi);
  const [usesServers, setUsesServers] = useState(usualDepartment.usesServers);
  const [uplink, setUplink] = useState(usualDepartment.uplink);
  const { refused, built, build, refuse } = useBuild({ edit, show });

  const suggested = freeName(plan, DEPARTMENTS);
  const boxes = plan.devices.filter((device) => device.box && device.model !== 'ap');
  const target = boxes.some(({ id }) => id === uplink) ? uplink : 'auto';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const read = readCounts(counts);
    if (isRefused(read)) {
      refuse(read);
      return;
    }
    const number = vlan === null ? freeVlan(plan) : Number(vlan);
    if (ownVlan && !isVlan(number)) {
      refuse({ field: 'vlan', text: WORDS.badVlan });
      return;
    }
    const title: Name = name?.trim() || suggested;
    const spec: DepartmentSpec = { ...usualDepartment, ...read, name: title, vlan: ownVlan ? number : null, wifi, usesServers, uplink: target };
    if (!build(addDepartment(plan, spec), title)) return;
    setName(null);
    setVlan(null);
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <p>{t(WORDS.departmentNote)}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Text label={t(WORDS.name)} value={name ?? t(suggested)} onChange={setName} />
        <Choice label={t(WORDS.uplink)} value={target} onChange={setUplink}>
          <option value="auto">{t(WORDS.uplinkAuto)}</option>
          {boxes.map(({ id, name: label }) => (
            <option key={id} value={id}>
              {t(textOf(label))}
            </option>
          ))}
        </Choice>
      </div>
      <CountFields kinds={DEPARTMENT_KINDS} counts={counts} wrong={refused?.field ?? null} onChange={setCounts} />
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <Tick label={t(WORDS.ownVlan)} checked={ownVlan} onChange={setOwnVlan} />
        {ownVlan && (
          <div className="w-28">
            <Text label={t(WORDS.vlanNumber)} numeric value={vlan ?? String(freeVlan(plan))} wrong={refused?.field === 'vlan'} onChange={setVlan} />
          </div>
        )}
      </div>
      <Tick label={t(WORDS.withWifi)} checked={wifi} onChange={setWifi} />
      <Tick label={t(WORDS.usesServers)} checked={usesServers} onChange={setUsesServers} />
      <Outcome refused={refused} built={built} />
      <Button size="sm" type="submit" variant="primary" icon="plus">
        {t(WORDS.buildDepartment)}
      </Button>
    </form>
  );
}

function BranchForm({ plan, heads, edit, show }: BuildersProps & { heads: readonly Device[] }) {
  const t = useT();
  const [name, setName] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts<(typeof OF_A_BRANCH)[number]>>({ pcs: '4', laptops: '2', phones: '0' });
  const [link, setLink] = useState<BranchSpec['link']>('vpn');
  const [wish, setWish] = useState<string | null>(null);
  const [usesServers, setUsesServers] = useState(false);
  const { refused, built, build, refuse } = useBuild({ edit, show });

  const suggested = freeName(plan, BRANCHES);
  // Wherever somebody has bought a proper router, that is where the company sits.
  const head = heads.find(({ id }) => id === wish) ?? heads.find(({ model }) => model !== 'wifi-router') ?? heads[0];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const read = readCounts(counts);
    if (isRefused(read)) {
      refuse(read);
      return;
    }
    const title: Name = name?.trim() || suggested;
    if (build(addBranch(plan, { ...read, name: title, link, head: head.id, usesServers }), title)) setName(null);
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <p>{t(WORDS.branchNote)}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Text label={t(WORDS.name)} value={name ?? t(suggested)} onChange={setName} />
        <Choice label={t(WORDS.head)} value={head.id} onChange={setWish}>
          {heads.map(({ id, name: label }) => (
            <option key={id} value={id}>
              {t(textOf(label))}
            </option>
          ))}
        </Choice>
      </div>
      <div>
        <p className="mb-1 text-xs text-ink-mute">{t(WORDS.link)}</p>
        <Segmented size="sm" label={t(WORDS.link)} value={link} onChange={setLink} options={[{ value: 'vpn', label: t(WORDS.linkVpn) }, { value: 'line', label: t(WORDS.linkLine) }]} />
      </div>
      <CountFields kinds={OF_A_BRANCH} counts={counts} wrong={refused?.field ?? null} onChange={setCounts} />
      <Tick label={t(WORDS.usesServers)} checked={usesServers} onChange={setUsesServers} />
      <Outcome refused={refused} built={built} />
      <Button size="sm" type="submit" variant="primary" icon="plus">
        {t(WORDS.buildBranch)}
      </Button>
    </form>
  );
}

export function Builders(props: BuildersProps) {
  const t = useT();
  const heads = props.plan.devices.filter((device) => modelOf(device).wan);
  return (
    // The box around the forms has a line of its own.
    <div className="[&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
      <Section title={t(WORDS.newDepartment)}>{() => <DepartmentForm {...props} />}</Section>
      <Section title={t(WORDS.newBranch)}>{() => (heads.length > 0 ? <BranchForm {...props} heads={heads} /> : <p>{t(WORDS.needsHead)}</p>)}</Section>
    </div>
  );
}
