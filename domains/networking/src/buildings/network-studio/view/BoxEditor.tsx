import { useEffect, useEffectEvent, useId, useState, type ReactNode } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon, IconButton } from '@techverse/ui';
import { sameNetwork, type App } from '../../../live/packets';
import { Block, Fact, PrefixSelect } from '../../../live/parts';
import { contains, formatCidr, parseCidr, parseIp, subnetInfo, type Cidr } from '../../../sim/addr';
import type { Box } from '../engine/box';
import type { Studio } from '../engine/studio';
import { MAX_VLAN, vlanColor } from '../model/catalog';
import { joinByVpn } from '../model/builders';
import { MAX_TEXT } from '../model/file';
import { byMac, giveVlan, isVlan, patchBox, setInterface, setPortMode, unplug } from '../model/edits';
import { cableAt, cablesOf, cidrOf, deviceOf, farPort, find, freeNetwork, gatewayIn, modelOf, modeSetting, overlap, portName, textOf, type BoxConfig, type Device, type Interface, type InterfaceKey, type Plan, type PortMode, type PortRef, type Route, type Rule, type Tunnel } from '../model/plan';
import { join, pick } from './geometry';
import type { InspectorProps } from './Inspector';
import { APP_TEXT, APPS, knownNetworks, LIGHT_COLOR, LIGHT_TEXT, MEDIA_TEXT, modeText, nameOf, newVlanText, placeText, portText, SOURCE_TEXT, TUNNEL_TEXT, vlansOf, WORDS } from './words';

/** What every panel needs to show the network and to change it. */
export type Tools = Omit<InspectorProps, 'version' | 'selection'>;

// --- Controls -----------------------------------------------------------------------------
// The panels are drawn again several times a second. Whatever somebody is typing therefore
// belongs to the field alone, until it is finished.

const FIELD = 'h-8 w-full min-w-0 rounded-lg border bg-night-950 px-2 text-xs text-ink';
const LABEL = 'mb-1 block text-xs text-ink-mute';

export function Problem({ text, id }: { text: LocalizedText | null; id?: string }) {
  const t = useT();
  return text && <p id={id} role="alert" className="mt-1 text-xs leading-relaxed text-bad">{t(text)}</p>;
}

interface DraftInputProps {
  label: string;
  hideLabel?: boolean;
  value: string;
  /** Says what is wrong with a text. What is wrong is never handed on. */
  check?(text: string): LocalizedText | null;
  onCommit(text: string): void;
  mono?: boolean;
  numeric?: boolean;
  /** For a field that appears because somebody asked for it. */
  autoFocus?: boolean;
}

/** A field that speaks up when the learner is done: with Enter, or by going somewhere else. */
export function DraftInput({ label, hideLabel = false, value, check, onCommit, mono = false, numeric = false, autoFocus = false }: DraftInputProps) {
  const id = useId();
  /** Null while nobody is typing: then the field shows what is true. */
  const [draft, setDraft] = useState<string | null>(null);
  const [wrong, setWrong] = useState<LocalizedText | null>(null);

  const commit = () => {
    if (draft === null) return;
    const text = draft.trim();
    const problem = text === value ? null : (check?.(text) ?? null);
    setWrong(problem);
    if (problem) return;
    setDraft(null);
    if (text !== value) onCommit(text);
  };
  // A click into the picture can take the whole field away before it hears that it has lost the focus.
  const leave = useEffectEvent(commit);
  useEffect(() => () => leave(), []);

  return (
    <div className="min-w-0">
      <label htmlFor={id} className={hideLabel ? 'sr-only' : LABEL}>
        {label}
      </label>
      <input
        id={id}
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
          if (event.key !== 'Escape' || draft === null) return;
          // The first Escape only takes back what was typed.
          event.stopPropagation();
          setDraft(null);
          setWrong(null);
        }}
        aria-invalid={wrong !== null}
        aria-describedby={wrong ? `${id}-wrong` : undefined}
        maxLength={MAX_TEXT}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        inputMode={numeric ? 'numeric' : undefined}
        className={cx(FIELD, mono && 'font-mono', wrong ? 'border-bad' : 'border-line')}
      />
      <Problem text={wrong} id={`${id}-wrong`} />
    </div>
  );
}

interface FieldProps {
  label: string;
  value: string;
  onChange(value: string): void;
  onBlur?(): void;
  wrong?: boolean;
  placeholder?: string;
}

/** A field of a form with a button of its own. */
export function Field({ label, value, onChange, onBlur, wrong = false, placeholder }: FieldProps) {
  return (
    <label className="block min-w-0">
      <span className={LABEL}>{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} aria-invalid={wrong} placeholder={placeholder} spellCheck={false} autoComplete="off" className={cx(FIELD, 'font-mono placeholder:font-sans placeholder:text-ink-mute', wrong ? 'border-bad' : 'border-line')} />
    </label>
  );
}

interface ChoiceProps {
  label: string;
  hideLabel?: boolean;
  value: string;
  onChange(value: string): void;
  children: ReactNode;
}

export function Choice({ label, hideLabel = false, value, onChange, children }: ChoiceProps) {
  return (
    <label className="block min-w-0">
      <span className={hideLabel ? 'sr-only' : LABEL}>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={cx(FIELD, 'border-line px-1.5')}>
        {children}
      </select>
    </label>
  );
}

export function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  return (
    <label className="flex items-start gap-2 py-0.5 text-[13px] leading-snug text-ink">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 h-4 w-4 flex-none accent-fiber" />
      {label}
    </label>
  );
}

export interface Option {
  value: string;
  name: LocalizedText;
}

const OTHER = 'other…';

interface OpenChoiceProps {
  label: string;
  hideLabel?: boolean;
  value: string;
  options: readonly Option[];
  /** The last entry, which opens a field for anything that is not in the list, and the label of that field. */
  other: string;
  typed: string;
  numeric?: boolean;
  check(text: string): LocalizedText | null;
  onChange(value: string): void;
}

/** A list of what is known, and a field for what is not. */
export function OpenChoice({ label, hideLabel, value, options, other, typed, numeric, check, onChange }: OpenChoiceProps) {
  const t = useT();
  const [typing, setTyping] = useState(false);
  return (
    <div className="min-w-0 space-y-1.5">
      <Choice
        label={label}
        hideLabel={hideLabel}
        value={typing ? OTHER : value}
        onChange={(next) => {
          setTyping(next === OTHER);
          if (next !== OTHER) onChange(next);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.name)}
          </option>
        ))}
        {!options.some((option) => option.value === value) && <option value={value}>{value}</option>}
        <option value={OTHER}>{other}</option>
      </Choice>
      {typing && (
        <DraftInput
          label={typed}
          value=""
          mono
          numeric={numeric}
          autoFocus
          check={check}
          onCommit={(text) => {
            setTyping(false);
            onChange(text);
          }}
        />
      )}
    </div>
  );
}

const checkVlan = (text: string): LocalizedText | null => (/^\d+$/.test(text) && isVlan(Number(text)) ? null : WORDS.badVlan);

interface VlanChoiceProps {
  plan: Plan;
  label: string;
  hideLabel?: boolean;
  /** The number, or one of the special ones. */
  value: string;
  special?: readonly Option[];
  onChange(value: string): void;
}

/** The VLANs of the design by number and department, or any other number. */
export function VlanChoice({ plan, label, hideLabel, value, special = [], onChange }: VlanChoiceProps) {
  const t = useT();
  const options = [...special, ...vlansOf(plan).map(({ vlan, name }) => ({ value: String(vlan), name }))];
  if (/^\d+$/.test(value) && !options.some((option) => option.value === value)) options.push({ value, name: newVlanText(value) });
  return <OpenChoice label={label} hideLabel={hideLabel} value={value} options={options} other={t(WORDS.vlanOther)} typed={t(WORDS.vlanNumber)} numeric check={checkVlan} onChange={(next) => onChange(/^\d+$/.test(next) ? String(Number(next)) : next)} />;
}

interface SectionProps {
  title: string;
  /** Beside the title, so that a closed section already says something. */
  note?: ReactNode;
  startOpen?: boolean;
  /** Only asked for while the section is open: some of them are long. */
  children(): ReactNode;
}

function Drawer({ title, note, open, onToggle, children }: Omit<SectionProps, 'startOpen'> & { open: boolean; onToggle(): void }) {
  const id = useId();
  return (
    <section className="border-t border-line pt-1">
      <h4>
        <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle} className="flex w-full items-center gap-2 py-1.5 text-left font-display text-[13px] font-semibold text-ink hover:text-fiber">
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} className="flex-none text-ink-mute" />
          {title}
          {note !== undefined && <span className="ml-auto pl-2 text-right font-sans text-xs font-normal text-ink-mute">{note}</span>}
        </button>
      </h4>
      {open && (
        <div id={id} className="space-y-2 pb-2 text-[13px] leading-relaxed text-ink-dim">
          {children()}
        </div>
      )}
    </section>
  );
}

export function Section({ startOpen = false, ...rest }: SectionProps) {
  const [open, setOpen] = useState(startOpen);
  return <Drawer {...rest} open={open} onToggle={() => setOpen(!open)} />;
}

/** The beginning of a list, and how many more there are. */
export function Some<T>({ items, limit, children }: { items: readonly T[]; limit: number; children(items: readonly T[]): ReactNode }) {
  const t = useT();
  return (
    <>
      {children(items.slice(0, limit))}
      {items.length > limit && <p className="text-xs text-ink-mute">{t(WORDS.more, { count: items.length - limit })}</p>}
    </>
  );
}

/** Names that lead to the devices they belong to. */
export function Names({ studio, ids, limit = 6, onSelect }: Pick<Tools, 'studio' | 'onSelect'> & { ids: readonly string[]; limit?: number }) {
  const t = useT();
  return (
    <Some items={ids} limit={limit}>
      {(some) => (
        <ul className="flex flex-wrap gap-1">
          {some.map((id) => {
            const mood = studio.hosts.has(id) ? studio.moodOf(id) : 'idle';
            return (
              <li key={id}>
                <button type="button" onClick={() => onSelect(pick(id))} className={cx('rounded-full border px-2 py-0.5 text-[11px] transition-colors hover:border-fiber/70 hover:text-ink', mood === 'bad' ? 'border-bad/50 text-bad' : 'border-line text-ink-dim')}>
                  {t(nameOf(studio.plan, id))}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Some>
  );
}

// --- One port ----------------------------------------------------------------------------------

/** A routed port needs an address of its own. One that goes back to switching has no use for it any more. */
function changePortMode(plan: Plan, port: PortRef, mode: PortMode): Plan {
  const next = setPortMode(plan, port, mode);
  const device = find(next, deviceOf(port));
  if (!device?.box) return plan;
  const key: InterfaceKey = `port:${portName(port)}`;
  const known = device.box.interfaces.some((entry) => entry.key === key);
  if (mode !== 'routed') return known ? patchBox(next, device.id, { interfaces: device.box.interfaces.filter((entry) => entry.key !== key) }) : next;
  if (known) return next;
  return setInterface(next, device.id, modelOf(device).wan?.includes(portName(port)) ? { key, address: { mode: 'dhcp' }, outside: true } : gatewayIn(freeNetwork(next), key, false));
}

interface PortCardProps extends Tools {
  port: PortRef;
  /** In the card of a cable everybody knows already what is plugged in. */
  bare?: boolean;
}

/** One port: its lamp, where it leads, what it is for, and the cable in it. */
export function PortCard({ studio, port, bare = false, held, edit, onHold, onSelect, onNotice }: PortCardProps) {
  const t = useT();
  const { plan } = studio;
  const device = find(plan, deviceOf(port));
  if (!device) return null;
  const model = modelOf(device);
  const name = portName(port);
  const lamp = studio.lamp(port);
  const cable = cableAt(plan, port);
  const far = cable && farPort(cable, device.id);
  const setting = modeSetting(device, name);
  const now = studio.modeOf(port);
  const media = model.ports.find((entry) => entry.name === name)?.media;

  const finish = () => {
    if (!held) return;
    const attempt = join(plan, held, port);
    if ('refusal' in attempt) {
      onNotice(attempt.refusal);
      return;
    }
    edit(() => attempt.plan);
    onHold(null);
  };
  const special: Option[] = [{ value: 'auto', name: WORDS.modeAuto }, { value: 'trunk', name: WORDS.modeTrunk }, ...(model.routes ? [{ value: 'routed', name: WORDS.modeRouted }] : [])];

  return (
    <section className="rounded-xl border border-line bg-night-950/50 p-3 text-[13px] text-ink-dim">
      <h5 className="flex flex-wrap items-baseline justify-between gap-x-2 font-display font-semibold text-ink">
        {bare ? (
          <button type="button" className="text-left hover:text-fiber" onClick={() => onSelect(pick(device.id, model.ports.length > 1 ? port : undefined))}>
            {t(portText(device, name))}
          </button>
        ) : (
          t(model.ports.length === 1 ? WORDS.socket : WORDS.port, { name: name.toUpperCase() })
        )}
        {media && !bare && <span className="font-sans text-xs font-normal text-ink-mute">{t(MEDIA_TEXT[media])}</span>}
      </h5>
      <p className="mt-1.5 flex items-center gap-2">
        <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: LIGHT_COLOR[lamp] }} aria-hidden="true" />
        {t(LIGHT_TEXT[lamp])}
      </p>
      {!bare && (
        <dl>
          <Fact name={t(WORDS.leadsTo)} mono={false}>
            {far ? (
              <button type="button" className="text-right underline decoration-line underline-offset-2 hover:text-fiber" onClick={() => onSelect(pick(deviceOf(far)))}>
                {t(portText(find(plan, deviceOf(far)), portName(far)))}
              </button>
            ) : (
              t(WORDS.noCable)
            )}
          </Fact>
        </dl>
      )}
      {device.box && model.ports.length > 1 && (model.wan?.includes(name) && setting === 'routed' ? (
        <p className="mt-1.5">{t(WORDS.wanPort)}</p>
      ) : (
        <div className="mt-1.5">
          <VlanChoice plan={plan} label={t(WORDS.portMode)} value={String(setting)} special={special} onChange={(next) => edit((current) => changePortMode(current, port, next === 'auto' || next === 'trunk' || next === 'routed' ? next : Number(next)))} />
          {setting === 'auto' && (
            <p className="mt-1.5 text-xs leading-relaxed">
              {t(WORDS.modeNow)}: <span className="text-ink">{t(modeText(plan, now))}</span>. {t(WORDS.autoNote)}
            </p>
          )}
        </div>
      ))}
      {!bare && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {cable ? (
            <>
              <Button size="sm" variant="danger" onClick={() => edit((current) => unplug(current, cable.id))}>
                {t(WORDS.unplug)}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onSelect({ kind: 'cable', id: cable.id })}>
                {t(WORDS.showCable)}
              </Button>
            </>
          ) : held && held !== port && deviceOf(held.includes(':') ? held : `${held}:`) !== device.id ? (
            <Button size="sm" variant="primary" onClick={finish}>
              {t(WORDS.finishCable)}
            </Button>
          ) : (
            held !== port && (
              <Button size="sm" onClick={() => onHold(port)}>
                {t(WORDS.startCable)}
              </Button>
            )
          )}
        </div>
      )}
    </section>
  );
}

// --- The sections --------------------------------------------------------------------------------

/** One box, as every section sees it. `live` is missing while it has no power. */
interface Part {
  studio: Studio;
  device: Device;
  config: BoxConfig;
  live: Box | undefined;
  edit: Tools['edit'];
  onSelect: Tools['onSelect'];
}

function PortGrid({ studio, device, port, onSelect }: Part & { port?: PortRef }) {
  const t = useT();
  const { plan } = studio;
  const cables = new Map(cablesOf(plan, device.id).map((cable) => [deviceOf(cable.a) === device.id ? cable.a : cable.b, cable]));
  return (
    <>
      <p>{t(WORDS.portsHint)}</p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(40px,1fr))] gap-1" aria-label={t(WORDS.ports)}>
        {modelOf(device).ports.map(({ name }) => {
          const ref: PortRef = `${device.id}:${name}`;
          const cable = cables.get(ref);
          const far = cable && farPort(cable, device.id);
          const lamp = studio.lamp(ref);
          const mode = studio.modeOf(ref) ?? modeSetting(device, name);
          const says = t(WORDS.portSays, { name: name.toUpperCase(), lamp: t(LIGHT_TEXT[lamp]), mode: t(modeText(plan, mode)), far: far ? t(portText(find(plan, deviceOf(far)), portName(far))) : t(WORDS.noCable) });
          return (
            <li key={name}>
              <button
                type="button"
                title={says}
                aria-label={says}
                aria-pressed={port === ref}
                onClick={() => onSelect(pick(device.id, port === ref ? undefined : ref))}
                className={cx('flex h-9 w-full flex-col items-center justify-center gap-1 rounded-lg border font-mono text-[10px] leading-none transition-colors', port === ref ? 'border-fiber bg-fiber/15 text-ink' : cable ? 'border-line bg-night-800/80 text-ink hover:border-fiber/60' : 'border-line/60 text-ink-mute hover:border-fiber/60')}
              >
                {name.toUpperCase()}
                <span className="flex items-center gap-1" aria-hidden="true">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: LIGHT_COLOR[lamp] }} />
                  <span className="h-1 w-3 rounded-full" style={{ background: typeof mode === 'number' ? vlanColor(mode) : mode === 'trunk' ? 'linear-gradient(90deg,#4fd1ff,#8be36b,#ff9a3d)' : 'transparent' }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// Networks and addresses

interface InterfaceDraft {
  automatic: boolean;
  ip: string;
  prefix: number;
  outside: boolean;
  serves: boolean;
  first: string;
  last: string;
  dns: string;
}

type Wrong<Key> = { field: Key | null; text: LocalizedText };

const upToDot = (ip: string): string => ip.slice(0, ip.lastIndexOf('.') + 1);

/** The range moves along with the address, as long as nobody has given it a mind of its own. */
function follow(draft: InterfaceDraft, was: string): InterfaceDraft {
  const [before, after] = [upToDot(was), upToDot(draft.ip.trim())];
  if (parseIp(draft.ip) === null || draft.prefix < 24 || before === after) return draft;
  const carry = (ip: string) => (upToDot(ip) === before ? `${after}${ip.slice(before.length)}` : ip);
  return { ...draft, first: carry(draft.first), last: carry(draft.last) };
}

const say = (text: LocalizedText, words: Record<string, string>): LocalizedText => {
  const fill = (template: string) => template.replace(/\{(\w+)\}/g, (match, key: string) => words[key] ?? match);
  return L(fill(text.en), fill(text.vi));
};

/** Reads the form. Whatever could never work is said here, before it becomes a riddle in the picture. */
function readInterface(plan: Plan, others: readonly Interface[], key: InterfaceKey, draft: InterfaceDraft): Wrong<keyof InterfaceDraft> | Interface {
  const outside = draft.outside ? { outside: true } : {};
  if (draft.automatic) return { key, address: { mode: 'dhcp' }, ...outside };
  const [ip, first, last, dns] = [draft.ip, draft.first, draft.last, draft.dns].map((text) => text.trim());
  const own = parseIp(ip);
  if (own === null) return { field: 'ip', text: WORDS.badAddress };
  const cidr = cidrOf(ip, draft.prefix);
  const network = parseCidr(cidr) as Cidr;
  const { broadcast, network: zero } = subnetInfo(own, draft.prefix);
  if (draft.prefix < 31 && own === zero) return { field: 'ip', text: say(WORDS.isNetwork, { ip }) };
  if (draft.prefix < 31 && own === broadcast) return { field: 'ip', text: say(WORDS.isBroadcast, { ip }) };
  for (const other of others) {
    if (other.key === key || other.address.mode !== 'static') continue;
    const theirs = cidrOf(other.address.ip, other.address.prefix);
    if (!overlap(network, parseCidr(theirs) as Cidr)) continue;
    const place = placeText(plan, other.key);
    return { field: 'ip', text: L(say(WORDS.sameNetwork, { network: theirs, place: place.en }).en, say(WORDS.sameNetwork, { network: theirs, place: place.vi }).vi) };
  }
  const address = { mode: 'static' as const, ip, prefix: draft.prefix };
  if (!draft.serves) return { key, address, ...outside };
  for (const [field, text] of [['first', first], ['last', last]] as const) {
    const value = parseIp(text);
    if (value === null) return { field, text: WORDS.badAddress };
    if (!contains(network, value)) return { field, text: say(WORDS.outOfNetwork, { ip: text, network: cidr }) };
  }
  if ((parseIp(first) as number) > (parseIp(last) as number)) return { field: 'last', text: WORDS.backwards };
  if (dns !== '' && parseIp(dns) === null) return { field: 'dns', text: WORDS.badAddress };
  return { key, address, ...outside, dhcp: { first, last, dns } };
}

function InterfaceForm({ studio, device, config, entry, edit, onDone }: Part & { entry: Interface; onDone(): void }) {
  const t = useT();
  const { plan } = studio;
  const given = entry.address.mode === 'static' ? entry.address : null;
  const [draft, setDraft] = useState<InterfaceDraft>(() => {
    const ip = given?.ip ?? `${freeNetwork(plan)}.1`;
    return { automatic: given === null, ip, prefix: given?.prefix ?? 24, outside: entry.outside === true, serves: entry.dhcp !== undefined, first: entry.dhcp?.first ?? `${upToDot(ip)}20`, last: entry.dhcp?.last ?? `${upToDot(ip)}250`, dns: entry.dhcp?.dns ?? '' };
  });
  /** The address that the range was made for. */
  const [settled, setSettled] = useState(draft.ip);
  const [wrong, setWrong] = useState<Wrong<keyof InterfaceDraft> | null>(null);
  const change = (patch: Partial<InterfaceDraft>) => setDraft({ ...draft, ...patch });
  const settle = () => {
    const next = follow(draft, settled);
    setDraft(next);
    if (parseIp(draft.ip) !== null) setSettled(draft.ip.trim());
    return next;
  };
  const apply = () => {
    const read = readInterface(plan, config.interfaces, entry.key, settle());
    if ('text' in read) {
      setWrong(read);
      return;
    }
    setWrong(null);
    edit((current) => setInterface(current, device.id, read));
    onDone();
  };
  const field = (key: 'ip' | 'first' | 'last' | 'dns', label: LocalizedText, extra: { onBlur?(): void; placeholder?: string } = {}) => <Field label={t(label)} value={draft[key]} wrong={wrong?.field === key} onChange={(value) => change({ [key]: value })} {...extra} />;
  const ofPort = entry.key.startsWith('port:');
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      {ofPort && (
        <>
          <Tick label={t(WORDS.outsideTick)} checked={draft.outside} onChange={(outside) => change({ outside })} />
          <Tick label={t(WORDS.automatic)} checked={draft.automatic} onChange={(automatic) => change({ automatic })} />
        </>
      )}
      {!draft.automatic && (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_76px] items-end gap-2">
            {field('ip', WORDS.address, { onBlur: settle })}
            <PrefixSelect label={t(WORDS.prefix)} value={draft.prefix} onChange={(prefix) => change({ prefix })} />
          </div>
          <Tick label={t(WORDS.dhcpTick)} checked={draft.serves} onChange={(serves) => change({ serves })} />
          {draft.serves && (
            <div className="grid grid-cols-2 gap-2">
              {field('first', WORDS.dhcpFirst)}
              {field('last', WORDS.dhcpLast)}
              <div className="col-span-2">{field('dns', WORDS.dns, { placeholder: t(WORDS.dhcpDnsSelf) })}</div>
            </div>
          )}
        </>
      )}
      <Problem text={wrong?.text ?? null} />
      <div className="flex gap-2">
        <Button size="sm" type="submit" variant="primary">
          {t(WORDS.apply)}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {t(WORDS.close)}
        </Button>
      </div>
    </form>
  );
}

function InterfaceCard(props: Part & { entry: Interface }) {
  const { studio, device, live, entry, edit } = props;
  const t = useT();
  const [open, setOpen] = useState(false);
  const { plan } = studio;
  const place = t(placeText(plan, entry.key));
  const vlan = entry.key.startsWith('vlan:') ? Number(entry.key.slice(5)) : null;
  const port = vlan === null ? entry.key.slice(5) : null;
  const leg = live?.legs.get(entry.key);
  const address = entry.address.mode === 'static' ? `${entry.address.ip}/${entry.address.prefix}` : (leg?.ip ?? t(leg?.address.state === 'asking' ? WORDS.asking : WORDS.noAddress));
  return (
    <li className="rounded-xl border border-line bg-night-950/50 p-2.5">
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: vlan === null ? '#8089c4' : vlanColor(vlan) }} aria-hidden="true" />
        <span className="min-w-0 flex-1 font-semibold text-ink">
          {place}
          {entry.outside && <span className="font-normal text-ink-mute">, {t(WORDS.outside)}</span>}
        </span>
        <IconButton size="sm" icon="settings" label={t(WORDS.changeThis, { name: place })} active={open} aria-expanded={open} onClick={() => setOpen(!open)} />
        {!(port && modelOf(device).wan?.includes(port)) && <IconButton size="sm" icon="trash" label={t(WORDS.removeThis, { name: place })} onClick={() => edit((current) => (port ? changePortMode(current, `${device.id}:${port}`, 'auto') : patchBox(current, device.id, { interfaces: props.config.interfaces.filter((other) => other.key !== entry.key) })))} />}
      </div>
      <p className="mt-1 font-mono text-xs text-ink">{address}</p>
      {!entry.outside && <p className="text-xs">{entry.dhcp ? t(WORDS.handsOut, { first: entry.dhcp.first, last: entry.dhcp.last }) : t(WORDS.handsOutNot)}</p>}
      {open && <InterfaceForm key={JSON.stringify(entry)} {...props} onDone={() => setOpen(false)} />}
    </li>
  );
}

function Networks(props: Part) {
  const { studio, device, config, edit } = props;
  const t = useT();
  const { plan } = studio;
  const has = (vlan: number) => config.interfaces.some((entry) => entry.key === `vlan:${vlan}`);
  const missing = vlansOf(plan).filter(({ vlan }) => !has(vlan));
  const [wish, setWish] = useState<string | null>(null);
  const [wrong, setWrong] = useState<LocalizedText | null>(null);
  const vlan = Number(wish ?? missing[0]?.vlan ?? nextVlan(plan));
  const add = () => {
    const taken = has(vlan);
    setWrong(taken ? WORDS.hasNetwork : null);
    if (taken) return;
    setWish(null);
    edit((current) => giveVlan(current, device.id, vlan));
  };
  return (
    <>
      <p>{t(WORDS.networksNote)}</p>
      {config.interfaces.length === 0 && <p className="text-ink-mute">{t(WORDS.networksEmpty)}</p>}
      <ul className="space-y-1.5">
        {config.interfaces.map((entry) => (
          <InterfaceCard key={entry.key} {...props} entry={entry} />
        ))}
      </ul>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <VlanChoice plan={plan} label={t(WORDS.addNetwork)} value={String(vlan)} onChange={setWish} />
        <Button size="sm" icon="plus" onClick={add}>
          {t(WORDS.add)}
        </Button>
      </div>
      <Problem text={wrong} />
    </>
  );
}

/** 10, 20, 30, …: whichever nobody has spoken of yet. */
function nextVlan(plan: Plan): number {
  const known = new Set(vlansOf(plan).map(({ vlan }) => vlan));
  for (let vlan = 10; vlan <= MAX_VLAN; vlan += 10) if (!known.has(vlan)) return vlan;
  return MAX_VLAN;
}

// Firewall rules

const checkNetwork = (text: string): LocalizedText | null => (parseCidr(text) ? null : WORDS.badNetwork);

function EndChoice({ plan, label, value, onChange }: { plan: Plan; label: string; value: string; onChange(value: string): void }) {
  const t = useT();
  const options: Option[] = [{ value: 'any', name: WORDS.anywhere }, { value: 'internet', name: WORDS.usesInternet }, ...knownNetworks(plan).map(({ cidr, name }) => ({ value: cidr, name }))];
  const choose = (next: string) => onChange(next === 'any' || next === 'internet' ? next : formatCidr(parseCidr(next) as Cidr));
  return <OpenChoice label={label} hideLabel value={value} options={options} other={t(WORDS.otherNetwork)} typed={t(WORDS.networkInput)} check={checkNetwork} onChange={choose} />;
}

function Rules({ studio, device, config, edit }: Part) {
  const t = useT();
  const { plan } = studio;
  const { rules } = config;
  const put = (next: Rule[]) => edit((current) => patchBox(current, device.id, { rules: next }));
  const patch = (index: number, change: Partial<Rule>) => put(rules.map((rule, at) => (at === index ? { ...rule, ...change } : rule)));
  const swap = (index: number, by: 1 | -1) => put(rules.map((rule, at) => (at === index ? rules[index + by] : at === index + by ? rules[index] : rule)));
  return (
    <>
      <p>{t(rules.length === 0 ? WORDS.rulesEmpty : WORDS.rulesNote)}</p>
      <Button size="sm" icon="plus" onClick={() => put([{ from: 'any', to: 'any', app: 'any', allow: false }, ...rules])}>
        {t(WORDS.ruleAdd)}
      </Button>
      <ol className="space-y-1.5">
        {rules.map((rule, index) => {
          const count = { count: index + 1 };
          return (
            <li key={index} className={cx('space-y-1.5 rounded-xl border bg-night-950/50 p-2.5', rule.allow ? 'border-good/40' : 'border-bad/40')}>
              <div className="flex items-center gap-1.5">
                <span className="w-5 flex-none font-mono text-xs text-ink-mute" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="grid min-w-0 flex-1 grid-cols-2 gap-1.5">
                  <Choice label={t(WORDS.ruleDoes, count)} hideLabel value={rule.allow ? 'allow' : 'deny'} onChange={(next) => patch(index, { allow: next === 'allow' })}>
                    <option value="allow">{t(WORDS.allow)}</option>
                    <option value="deny">{t(WORDS.deny)}</option>
                  </Choice>
                  <Choice label={t(WORDS.ruleWhat, count)} hideLabel value={rule.app} onChange={(next) => patch(index, { app: next as App | 'any' })}>
                    {APPS.map((app) => (
                      <option key={app} value={app}>
                        {t(APP_TEXT[app])}
                      </option>
                    ))}
                  </Choice>
                </div>
              </div>
              <div className="grid grid-cols-[24px_minmax(0,1fr)] items-start gap-x-1.5 gap-y-1 [&>span]:pt-2 [&>span]:text-xs [&>span]:text-ink-mute">
                <span aria-hidden="true">{t(WORDS.from)}</span>
                <EndChoice plan={plan} label={t(WORDS.ruleFrom, count)} value={rule.from} onChange={(from) => patch(index, { from })} />
                <span aria-hidden="true">{t(WORDS.to)}</span>
                <EndChoice plan={plan} label={t(WORDS.ruleTo, count)} value={rule.to} onChange={(to) => patch(index, { to })} />
              </div>
              <div className="flex justify-end gap-1">
                <IconButton size="sm" icon="chevron-down" className="[&>svg]:rotate-180" label={t(WORDS.ruleUp, count)} disabled={index === 0} onClick={() => swap(index, -1)} />
                <IconButton size="sm" icon="chevron-down" label={t(WORDS.ruleDown, count)} disabled={index === rules.length - 1} onClick={() => swap(index, 1)} />
                <IconButton size="sm" icon="trash" label={t(WORDS.ruleRemove, count)} onClick={() => put(rules.filter((_, at) => at !== index))} />
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}

// Routes

/** The networks that a box can hand something over in: its fixed ones, and those a provider has given it. */
function ownNetworks(config: BoxConfig, live: Box | undefined): { ip: string; prefix: number }[] {
  const fixed = config.interfaces.flatMap(({ address }) => (address.mode === 'static' ? [address] : []));
  const leased = [...(live?.legs.values() ?? [])].flatMap(({ address }) => (address.state === 'bound' ? [address] : []));
  return [...fixed, ...leased];
}

function readRoute(config: BoxConfig, live: Box | undefined, to: string, via: string): Wrong<'to' | 'via'> | Route {
  const network = parseCidr(to);
  if (!network) return { field: 'to', text: WORDS.badNetwork };
  if (config.routes.some((route) => route.to === formatCidr(network))) return { field: 'to', text: WORDS.knownRoute };
  if (parseIp(via) === null) return { field: 'via', text: WORDS.badAddress };
  const near = ownNetworks(config, live);
  if (near.some(({ ip }) => ip === via)) return { field: 'via', text: WORDS.ownHop };
  if (!near.some(({ ip, prefix }) => sameNetwork(ip, via, prefix))) return { field: 'via', text: say(WORDS.farHop, { ip: via }) };
  return { to: formatCidr(network), via };
}

function RouteForm({ device, config, live, edit }: Part) {
  const t = useT();
  const [to, setTo] = useState('');
  const [via, setVia] = useState('');
  const [wrong, setWrong] = useState<Wrong<'to' | 'via'> | null>(null);
  const add = () => {
    const read = readRoute(config, live, to.trim(), via.trim());
    if ('text' in read) {
      setWrong(read);
      return;
    }
    setWrong(null);
    setTo('');
    setVia('');
    edit((current) => patchBox(current, device.id, { routes: [...config.routes, read] }));
  };
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label={t(WORDS.routeTo)} value={to} onChange={setTo} wrong={wrong?.field === 'to'} placeholder="192.168.20.0/24" />
        <Field label={t(WORDS.routeHop)} value={via} onChange={setVia} wrong={wrong?.field === 'via'} placeholder="10.255.0.2" />
      </div>
      <Problem text={wrong?.text ?? null} />
      <Button size="sm" type="submit" icon="plus">
        {t(WORDS.add)}
      </Button>
    </form>
  );
}

function Routes(props: Part) {
  const { studio, device, config, live, edit, onSelect } = props;
  const t = useT();
  const { plan } = studio;
  const table = live?.routes() ?? [];
  const friends = config.ospf ? (live?.ospfNeighbours() ?? []) : [];
  const canOspf = device.model !== 'wifi-router' || config.ospf;
  return (
    <>
      <p>{t(WORDS.routesNote)}</p>
      <h5 className="font-semibold text-ink">{t(WORDS.routeTable)}</h5>
      {table.length === 0 ? (
        <p>{t(WORDS.routesEmpty)}</p>
      ) : (
        <Some items={table} limit={14}>
          {(some) => (
            <ul className="space-y-1">
              {some.map((route) => (
                <li key={`${route.to}${route.source}${route.through}`} className="flex flex-wrap justify-between gap-x-2 text-xs">
                  <span className="font-mono text-ink">{route.to}</span>
                  <span className="text-right text-ink-mute">
                    {t(SOURCE_TEXT[route.source])}
                    {route.source === 'tunnel' ? `, ${t(WORDS.routeTunnel, { name: t(nameOf(plan, route.through)) })}` : route.via !== null ? `, ${t(WORDS.routeVia, { via: route.via })}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Some>
      )}
      {canOspf && (
        <>
          <Tick label={t(WORDS.ospf)} checked={config.ospf} onChange={(ospf) => edit((current) => patchBox(current, device.id, { ospf }))} />
          {config.ospf &&
            (friends.length === 0 ? (
              <p className="text-xs">{t(WORDS.ospfAlone)}</p>
            ) : (
              <dl>
                <dt className="text-ink-mute">{t(WORDS.ospfFriends)}</dt>
                <dd>
                  <Names studio={studio} ids={[...new Set(friends.map(({ id }) => id))]} onSelect={onSelect} />
                </dd>
              </dl>
            ))}
        </>
      )}
      <h5 className="font-semibold text-ink">{t(WORDS.routesByHand)}</h5>
      <ul className="space-y-1">
        {config.routes.map((route) => (
          <li key={`${route.to}${route.via}`} className="flex items-center gap-2 font-mono text-xs text-ink">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {route.to} <span className="font-sans text-ink-mute">{t(WORDS.routeVia, { via: route.via })}</span>
            </span>
            <IconButton size="sm" icon="trash" label={t(WORDS.removeThis, { name: route.to })} onClick={() => edit((current) => patchBox(current, device.id, { routes: config.routes.filter((other) => other !== route) }))} />
          </li>
        ))}
      </ul>
      <RouteForm {...props} />
    </>
  );
}

// Tunnels

/** What lies behind a router, for the other end of a tunnel. */
const networksBehind = (device: Device): string[] => (device.box?.interfaces ?? []).flatMap(({ address, outside }) => (address.mode === 'static' && !outside && address.prefix < 30 ? [cidrOf(address.ip, address.prefix)] : []));

const splitNetworks = (text: string): string[] => text.split(/[,;\s]+/).filter((part) => part !== '');
const checkNetworks = (text: string): LocalizedText | null => (splitNetworks(text).length > 0 && splitNetworks(text).every((part) => parseCidr(part)) ? null : WORDS.badNetwork);

function Tunnels({ studio, device, config, live, edit, onSelect }: Part) {
  const t = useT();
  const { plan } = studio;
  const peers = plan.devices.filter((other) => other.id !== device.id && modelOf(other).wan && !config.tunnels.some(({ peer }) => peer === other.id));
  const [wish, setWish] = useState<string | null>(null);
  const peer = peers.find(({ id }) => id === wish) ?? peers[0];
  const put = (current: Plan, id: string, change: (tunnels: Tunnel[]) => Tunnel[]) => patchBox(current, id, { tunnels: change(find(current, id)?.box?.tunnels ?? []) });
  return (
    <>
      <p>{t(WORDS.tunnelsNote)}</p>
      {config.tunnels.length === 0 && <p className="text-ink-mute">{t(WORDS.tunnelsEmpty)}</p>}
      <ul className="space-y-1.5">
        {config.tunnels.map((tunnel) => {
          const state = live?.tunnelState(tunnel.peer) ?? 'no-address';
          return (
            <li key={tunnel.peer} className="space-y-1.5 rounded-xl border border-line bg-night-950/50 p-2.5">
              <p className="flex items-start gap-2">
                <Icon name={state === 'up' ? 'check' : 'warn'} size={15} className={cx('mt-0.5 flex-none', state === 'up' ? 'text-good' : 'text-warn')} />
                <span>
                  <button type="button" className="font-semibold text-ink hover:text-fiber" onClick={() => onSelect(pick(tunnel.peer))}>
                    {t(nameOf(plan, tunnel.peer))}
                  </button>
                  . {t(TUNNEL_TEXT[state])}
                </span>
              </p>
              <DraftInput label={t(WORDS.tunnelBehind)} mono value={tunnel.networks.join(', ')} check={checkNetworks} onCommit={(text) => edit((current) => put(current, device.id, (all) => all.map((entry) => (entry.peer === tunnel.peer ? { ...entry, networks: splitNetworks(text).map((part) => formatCidr(parseCidr(part) as Cidr)) } : entry))))} />
              <div className="flex flex-wrap gap-2">
                {state === 'one-sided' && (
                  <Button size="sm" variant="primary" onClick={() => edit((current) => joinByVpn(current, device.id, tunnel.peer))}>
                    {t(WORDS.tunnelRepair)}
                  </Button>
                )}
                {/* Whoever takes a tunnel down means the whole of it. Half a tunnel is only a riddle. */}
                <Button size="sm" onClick={() => edit((current) => put(put(current, device.id, (all) => all.filter((entry) => entry.peer !== tunnel.peer)), tunnel.peer, (all) => all.filter((entry) => entry.peer !== device.id)))}>
                  {t(WORDS.tunnelRemove)}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {peer ? (
        <>
          <Choice label={t(WORDS.tunnelPick)} value={peer.id} onChange={setWish}>
            {peers.map(({ id, name }) => (
              <option key={id} value={id}>
                {t(textOf(name))}
              </option>
            ))}
          </Choice>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => edit((current) => joinByVpn(current, device.id, peer.id))}>
              {t(WORDS.tunnelAdd)}
            </Button>
            <Button size="sm" onClick={() => edit((current) => put(current, device.id, (all) => [...all, { peer: peer.id, networks: networksBehind(peer) }]))}>
              {t(WORDS.tunnelAddHere)}
            </Button>
          </div>
        </>
      ) : (
        config.tunnels.length === 0 && <p>{t(WORDS.tunnelNobody)}</p>
      )}
    </>
  );
}

// Wi-Fi

function Ssids({ studio, device, config, edit }: Part) {
  const t = useT();
  const { ssids } = config;
  const put = (next: BoxConfig['ssids']) => edit((current) => patchBox(current, device.id, { ssids: next }));
  const check = (text: string) => (text === '' ? WORDS.needsName : text.length > 32 ? WORDS.ssidLong : ssids.some(({ name }) => name === text) ? WORDS.ssidTaken : null);
  const freshName = () => {
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? 'Guests' : `Guests ${n}`;
      if (check(name) === null) return name;
    }
  };
  return (
    <>
      <p>{t(ssids.length === 0 ? WORDS.ssidsEmpty : WORDS.ssidsNote)}</p>
      <ul className="space-y-1.5">
        {ssids.map((ssid, index) => (
          <li key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_32px] items-end gap-1.5">
            <DraftInput label={t(WORDS.ssidName)} value={ssid.name} check={check} onCommit={(name) => put(ssids.map((entry) => (entry === ssid ? { ...entry, name } : entry)))} />
            <VlanChoice plan={studio.plan} label={t(WORDS.ssidVlan, { name: ssid.name })} value={String(ssid.vlan)} onChange={(vlan) => put(ssids.map((entry) => (entry === ssid ? { ...entry, vlan: Number(vlan) } : entry)))} />
            <IconButton size="sm" icon="trash" label={t(WORDS.removeThis, { name: ssid.name })} onClick={() => put(ssids.filter((entry) => entry !== ssid))} />
          </li>
        ))}
      </ul>
      <Button size="sm" icon="plus" onClick={() => put([...ssids, { name: freshName(), vlan: 1 }])}>
        {t(WORDS.ssidAdd)}
      </Button>
    </>
  );
}

// What can only be watched

function Leases({ studio, live }: Part) {
  const t = useT();
  const { plan } = studio;
  const pools = [...(live?.legs.values() ?? [])].flatMap(({ key, pool }) => (pool ? [{ key, pool }] : []));
  if (pools.every(({ pool }) => pool.leases.size === 0)) return <p>{t(WORDS.leasesEmpty)}</p>;
  return pools.map(({ key, pool }) => (
    <div key={key}>
      <p className="flex justify-between gap-2 text-ink">
        {t(placeText(plan, key))}
        <span className="font-mono text-xs">{t(WORDS.ofTotal, { used: pool.leases.size, total: pool.size })}</span>
      </p>
      {pool.leases.size >= pool.size && <p className="text-bad">{t(WORDS.leasesFull)}</p>}
      <Some items={[...pool.leases]} limit={8}>
        {(some) => (
          <dl>
            {some.map(([mac, ip]) => (
              <Fact key={mac} name={t(textOf(byMac(plan, mac)?.name ?? WORDS.stranger))}>
                {ip}
              </Fact>
            ))}
          </dl>
        )}
      </Some>
    </div>
  ));
}

function Nat({ studio, device, live }: Part) {
  const t = useT();
  const ip = studio.addressOf(device.id);
  const open = [...(live?.connections.values() ?? [])].filter(({ port }) => port !== undefined).reverse();
  return (
    <>
      {open.length === 0 && <p>{t(WORDS.natEmpty)}</p>}
      <Some items={open} limit={6}>
        {(some) => (
          <ul className="font-mono text-[11px]">
            {some.map((entry) => (
              <li key={entry.flow} className="flex flex-wrap justify-between gap-x-2 py-0.5 text-ink">
                <span>{entry.src}</span>
                <span className="text-ink-mute" aria-hidden="true">
                  →
                </span>
                <span>
                  {ip}:{entry.port}
                </span>
                <span className="text-ink-mute">{entry.app}</span>
              </li>
            ))}
          </ul>
        )}
      </Some>
      {ip && <p>{t(WORDS.natNote, { ip })}</p>}
    </>
  );
}

function MacTable({ studio, live }: Part) {
  const t = useT();
  const { plan } = studio;
  const entries = [...(live?.macTable.values() ?? [])].sort((a, b) => a.vlan - b.vlan || a.mac.localeCompare(b.mac));
  if (entries.length === 0) return <p>{t(WORDS.macEmpty)}</p>;
  return (
    <>
      <p>{t(WORDS.macNote)}</p>
      <Some items={entries} limit={12}>
        {(some) => (
          <table className="w-full text-left font-mono text-[11px]">
            <tbody>
              {some.map(({ vlan, mac, port }) => (
                <tr key={`${vlan}${mac}`}>
                  <td className="py-0.5 pr-2" style={{ color: vlanColor(vlan) }}>
                    {vlan}
                  </td>
                  <td className="pr-2 text-ink-dim">{mac.slice(9)}</td>
                  <td className="pr-2 font-sans text-ink">{t(textOf(byMac(plan, mac)?.name ?? WORDS.stranger))}</td>
                  <td className="text-right text-ink">{portName(port).toUpperCase()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Some>
    </>
  );
}

function Poe({ studio, device, onSelect, budget }: Part & { budget: number }) {
  const t = useT();
  const load = studio.poeLoad(device.id);
  const fed = [...studio.poe].filter(([, port]) => deviceOf(port) === device.id).map(([id]) => id);
  const hungry = [...studio.starved].filter(([, box]) => box === device.id).map(([id]) => id);
  return (
    <>
      <div className="flex items-center gap-3">
        <span className="h-2 flex-1 overflow-hidden rounded-full bg-night-950" aria-hidden="true">
          <span className="block h-full rounded-full bg-warn" style={{ width: `${Math.min(100, (load / budget) * 100)}%` }} />
        </span>
        <span className="font-mono text-xs text-ink">
          {load} / {budget} W
        </span>
      </div>
      {fed.length === 0 && hungry.length === 0 && <p>{t(WORDS.poeEmpty)}</p>}
      {fed.length > 0 && <p>{t(WORDS.poeFed)}:</p>}
      <Names studio={studio} ids={fed} onSelect={onSelect} />
      {hungry.length > 0 && <p className="text-bad">{t(WORDS.poeHungry)}:</p>}
      <Names studio={studio} ids={hungry} onSelect={onSelect} />
    </>
  );
}

function SpanningTree({ studio, device, config, edit }: Part) {
  const t = useT();
  const closed = modelOf(device).ports.filter(({ name }) => studio.lamp(`${device.id}:${name}`) === 'blocked');
  return (
    <>
      <Tick label={t(WORDS.stpTick)} checked={config.stp} onChange={(stp) => edit((current) => patchBox(current, device.id, { stp }))} />
      <p className={config.stp ? undefined : 'text-warn'}>{!config.stp ? t(WORDS.stpOff) : closed.length > 0 ? t(WORDS.stpClosed, { ports: closed.map(({ name }) => name.toUpperCase()).join(', ') }) : t(WORDS.stpOpen)}</p>
    </>
  );
}

// --- The whole box ----------------------------------------------------------------------------------

function AtWork({ studio, device, config, live }: Part) {
  const t = useT();
  const model = modelOf(device);
  const pools = [...(live?.legs.values() ?? [])].flatMap(({ pool }) => (pool ? [pool] : []));
  const guests = model.radio ? [...studio.hosts.keys()].filter((id) => studio.wifiOf(id)?.ap === device.id).length : 0;
  return (
    <Block title={t(WORDS.atWork)}>
      <dl>
        {model.wan && (
          <Fact name={t(WORDS.publicAddress)} mono={studio.addressOf(device.id) !== null}>
            {studio.addressOf(device.id) ?? t(WORDS.noPublic)}
          </Fact>
        )}
        {model.routes && <Fact name={t(WORDS.networkCount)}>{config.interfaces.filter((entry) => !entry.outside).length}</Fact>}
        {pools.length > 0 && <Fact name={t(WORDS.leaseCount)}>{t(WORDS.ofTotal, { used: pools.reduce((sum, pool) => sum + pool.leases.size, 0), total: pools.reduce((sum, pool) => sum + pool.size, 0) })}</Fact>}
        {model.radio && <Fact name={t(WORDS.guestCount)}>{guests}</Fact>}
        {!model.routes && !model.radio && <Fact name={t(WORDS.heard)}>{live?.macTable.size ?? 0}</Fact>}
        {model.ports.length > 1 && <Fact name={t(WORDS.portsUsed)}>{t(WORDS.ofTotal, { used: cablesOf(studio.plan, device.id).length, total: model.ports.length })}</Fact>}
      </dl>
    </Block>
  );
}

/** Everything about a router, a switch, a firewall or an access point. What matters to everybody comes first; the rest waits behind its title. */
export function BoxEditor({ device, port, ...tools }: Tools & { device: Device; port?: PortRef }) {
  const t = useT();
  const [portsOpen, setPortsOpen] = useState(port !== undefined);
  // Somebody has clicked a port in the picture: show it.
  const [seen, setSeen] = useState(port);
  if (port !== seen) {
    setSeen(port);
    if (port) setPortsOpen(true);
  }
  const { studio, edit, onSelect } = tools;
  const { box: config } = device;
  if (!config) return null;
  const model = modelOf(device);
  const part: Part = { studio, device, config, live: studio.boxes.get(device.id), edit, onSelect };
  const single = model.ports.length === 1;
  const { poe } = model;
  return (
    <>
      <AtWork {...part} />
      {single && <PortCard {...tools} port={`${device.id}:${model.ports[0].name}`} />}
      <div>
        <p className="border-t border-line py-2 text-xs leading-relaxed text-ink-mute">{t(WORDS.advanced)}</p>
        {model.radio && (
          <Section title={t(WORDS.ssids)} note={config.ssids.length}>
            {() => <Ssids {...part} />}
          </Section>
        )}
        {!single && (
          <Drawer
            title={t(WORDS.ports)}
            note={t(WORDS.ofTotal, { used: cablesOf(studio.plan, device.id).length, total: model.ports.length })}
            open={portsOpen}
            onToggle={() => {
              if (portsOpen && port) onSelect(pick(device.id));
              setPortsOpen(!portsOpen);
            }}
          >
            {() => (
              <>
                <PortGrid {...part} port={port} />
                {port && <PortCard key={port} {...tools} port={port} />}
              </>
            )}
          </Drawer>
        )}
        {model.routes && (
          <>
            <Section title={t(WORDS.networks)} note={config.interfaces.length}>
              {() => <Networks {...part} />}
            </Section>
            <Section title={t(WORDS.rules)} note={config.rules.length}>
              {() => <Rules {...part} />}
            </Section>
            <Section title={t(WORDS.routes)} note={config.ospf && device.model !== 'wifi-router' ? 'OSPF' : undefined}>
              {() => <Routes {...part} />}
            </Section>
          </>
        )}
        {model.wan && (
          <Section title={t(WORDS.tunnels)} note={config.tunnels.length}>
            {() => <Tunnels {...part} />}
          </Section>
        )}
        {model.routes && <Section title={t(WORDS.leases)}>{() => <Leases {...part} />}</Section>}
        {model.wan && <Section title={t(WORDS.nat)}>{() => <Nat {...part} />}</Section>}
        {!single && (
          <Section title={t(WORDS.stp)} note={!config.stp && <Badge tone="warn">{t(WORDS.off)}</Badge>}>
            {() => <SpanningTree {...part} />}
          </Section>
        )}
        {poe !== undefined && (
          <Section title={t(WORDS.poe)} note={`${studio.poeLoad(device.id)} / ${poe} W`}>
            {() => <Poe {...part} budget={poe} />}
          </Section>
        )}
        <Section title={t(WORDS.macTable)} note={part.live?.macTable.size ?? 0}>
          {() => <MacTable {...part} />}
        </Section>
      </div>
    </>
  );
}

/** For a VLAN that no router looks after: which one should? */
export function VlanHome({ studio, vlan, edit }: Pick<Tools, 'studio' | 'edit'> & { vlan: number }) {
  const t = useT();
  const { plan } = studio;
  const [wish, setWish] = useState<string | null>(null);
  if (plan.devices.some(({ box }) => box?.interfaces.some(({ key }) => key === `vlan:${vlan}`))) return null;
  const routers = plan.devices.filter((device) => modelOf(device).routes);
  const router = routers.find(({ id }) => id === wish) ?? routers[0];
  return (
    <div className="space-y-2 rounded-xl border border-warn/50 bg-warn/10 p-2.5 text-[13px] leading-relaxed text-ink">
      <p>{t(WORDS.homeless, { vlan })}</p>
      {router ? (
        <>
          {routers.length > 1 && (
            <Choice label={t(WORDS.homeRouter)} value={router.id} onChange={setWish}>
              {routers.map(({ id, name }) => (
                <option key={id} value={id}>
                  {t(textOf(name))}
                </option>
              ))}
            </Choice>
          )}
          <Button size="sm" variant="primary" onClick={() => edit((current) => giveVlan(current, router.id, vlan))}>
            {routers.length > 1 ? t(WORDS.giveHome) : `${t(textOf(router.name))}: ${t(WORDS.giveHome)}`}
          </Button>
        </>
      ) : (
        <p>{t(WORDS.noRouter)}</p>
      )}
    </div>
  );
}
