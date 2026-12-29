import { useState, type ReactNode } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx, Icon, Segmented } from '@techverse/ui';
import { formatIp, maskOf, parseIp } from '../sim/addr';
import { CARGO, type Cargo } from './cargo';
import type { Host } from './host';
import type { Addressing, Entry } from './packets';
import { WHY, type AddressState, type Why } from './station';
import { LIVE } from './text';

/** Pieces of the panels beside a live network. */

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-3">
      <h4 className="font-display text-[13px] font-semibold text-ink">{title}</h4>
      <div className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{children}</div>
    </section>
  );
}

export function Fact({ name, mono = true, children }: { name: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <dt className="flex-none text-ink-mute">{name}</dt>
      <dd className={cx('min-w-0 text-right text-ink [overflow-wrap:anywhere]', mono && 'font-mono text-xs')}>{children}</dd>
    </div>
  );
}

interface AddressCardProps {
  address: AddressState;
  mac: string;
  /** The colour of the network this address belongs to. */
  colorOf(ip: string): string | undefined;
  /** Whose MAC address this is. People remember names. */
  nameOfMac(mac: string): LocalizedText | null;
}

/** The address taken apart: which half everyone here shares, and which half is only this machine. */
export function AddressCard({ address, mac, colorOf, nameOfMac }: AddressCardProps) {
  const t = useT();
  if (address.state !== 'bound') {
    const text = address.state === 'self' ? address.ip : address.state === 'conflict' ? t(LIVE.conflict, { ip: address.ip }) : address.state === 'checking' ? t(LIVE.checking, { ip: address.ip }) : t(address.state === 'asking' ? LIVE.asking : LIVE.noAddress);
    const holder = address.state === 'conflict' ? nameOfMac(address.holder) : null;
    return (
      <Block title={t(LIVE.address)}>
        <p className={cx('font-mono text-[15px]', address.state === 'self' || address.state === 'conflict' ? 'text-bad' : 'text-warn')}>{text}</p>
        {address.state === 'self' && <p className="mt-1">{t(LIVE.bySelf)}</p>}
        {address.state === 'conflict' && <p className="mt-1">{t(LIVE.takenBy, { mac: `${address.holder}${holder ? ` (${t(holder)})` : ''}` })}</p>}
        <dl className="mt-1">
          <Fact name={t(LIVE.mac)}>{mac}</Fact>
        </dl>
      </Block>
    );
  }
  const { ip, prefix, gateway, dns, by, server } = address;
  const cut = ip.lastIndexOf('.');
  const [network, machine] = [ip.slice(0, cut), ip.slice(cut + 1)];
  return (
    <Block title={t(LIVE.address)}>
      <p className="flex font-mono text-lg leading-tight">
        <span className="text-center">
          <span style={{ color: colorOf(ip) ?? '#eef0ff' }}>{network}.</span>
          <span className="block text-[10px] text-ink-mute">{prefix === 24 && t(LIVE.network)}</span>
        </span>
        <span className="text-center">
          <span className="font-bold text-ink">{machine}</span>
          <span className="block text-[10px] text-ink-mute">{prefix === 24 && t(LIVE.machine)}</span>
        </span>
      </p>
      {prefix === 24 && <p className="mt-1.5">{t(LIVE.networkPart, { network: `${network}.x`, host: machine })}</p>}
      <dl className="mt-1.5">
        <Fact name={t(LIVE.mask)}>
          {formatIp(maskOf(prefix))} (/{prefix})
        </Fact>
        <Fact name={t(LIVE.gateway)}>{gateway}</Fact>
        <Fact name={t(LIVE.dns)}>{dns}</Fact>
        <Fact name={t(LIVE.mac)}>{mac}</Fact>
        <Fact name={t(LIVE.source)} mono={false}>
          {by === 'dhcp' ? t(LIVE.byDhcp, { server: server ?? '' }) : t(LIVE.byHand)}
        </Fact>
      </dl>
    </Block>
  );
}

export function Needs({ host }: { host: Pick<Host, 'needs' | 'address'> }) {
  const t = useT();
  if (host.needs.length === 0) return null;
  return (
    <Block title={t(LIVE.needs)}>
      <ul className="space-y-1.5">
        {host.needs.map(({ need, state, why }) => (
          <li key={need.id}>
            <span className="flex items-center gap-2 text-ink">
              <Icon name={state === 'ok' ? 'check' : state === 'bad' ? 'close' : 'clock'} size={14} className={state === 'ok' ? 'text-good' : state === 'bad' ? 'text-bad' : 'text-ink-mute'} />
              {t(need.label)}: {t(state === 'ok' ? LIVE.fine : state === 'bad' ? LIVE.broken : host.address.state === 'none' ? LIVE.idle : LIVE.trying)}
              <span className="ml-auto font-mono text-[11px] text-ink-mute">{need.name ?? need.ip ?? need.find?.()}</span>
            </span>
            {state === 'bad' && why && <p className="pl-[22px]">{t(WHY[why])}</p>}
          </li>
        ))}
      </ul>
    </Block>
  );
}

export interface PingResult<Id extends string = string> {
  id: number;
  from: Id;
  to: string;
  state: 'sent' | 'ok' | 'lost';
  why?: Why;
}

interface PingProps {
  first: string;
  quick: { ip: string; name: LocalizedText }[];
  /** The last questions of this machine, newest first. */
  sent: PingResult[];
  onPing(to: string): void;
}

export function Ping({ first, quick, sent, onPing }: PingProps) {
  const t = useT();
  const [target, setTarget] = useState(first);
  const [bad, setBad] = useState(false);
  const send = () => {
    const known = parseIp(target.trim()) !== null;
    setBad(!known);
    if (known) onPing(target.trim());
  };
  return (
    <Block title={t(LIVE.ping)}>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <input value={target} onChange={(event) => setTarget(event.target.value)} aria-label={t(LIVE.pingTarget)} aria-invalid={bad} spellCheck={false} inputMode="decimal" className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-night-950 px-2 font-mono text-xs text-ink" />
        <Button size="sm" type="submit">
          {t(LIVE.ping)}
        </Button>
      </form>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {quick.map(({ ip, name }) => (
          <button key={`${ip}${name.en}`} type="button" onClick={() => setTarget(ip)} className={cx('rounded-full border px-2 py-0.5 text-[11px] transition-colors', target === ip ? 'border-fiber/70 text-fiber' : 'border-line text-ink-mute hover:text-ink')}>
            {t(name)}
          </button>
        ))}
      </div>
      {bad && <p className="mt-1.5 text-bad">{t(LIVE.badAddress)}</p>}
      <ul className="mt-1.5 space-y-0.5" aria-live="polite">
        {sent.map((ping) => (
          <li key={ping.id} className="text-xs">
            <span className="font-mono text-ink">{ping.to}</span> <span className={ping.state === 'ok' ? 'text-good' : ping.state === 'lost' ? 'text-bad' : 'text-ink-mute'}>{ping.state === 'ok' ? t(LIVE.pingOk) : ping.state === 'sent' ? t(LIVE.pingSent) : ping.why ? t(WHY[ping.why]) : ''}</span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

const FIELDS = [
  ['ip', LIVE.address],
  ['gateway', LIVE.gateway],
  ['dns', LIVE.dns],
] as const;

interface AddressFormProps {
  current: Addressing;
  /** What the form starts with when the address has been automatic so far. */
  suggest: { ip: string; gateway: string; dns: string; prefix?: number };
  /** Lets the learner choose the size of the network. Otherwise it is a /24. */
  sized?: boolean;
  onApply(addressing: Addressing): void;
}

export function AddressForm({ current, suggest, sized = false, onApply }: AddressFormProps) {
  const t = useT();
  const [mode, setMode] = useState<Addressing['mode']>(current.mode);
  const [values, setValues] = useState(current.mode === 'static' ? { ip: current.ip, gateway: current.gateway, dns: current.dns } : { ip: suggest.ip, gateway: suggest.gateway, dns: suggest.dns });
  const [prefix, setPrefix] = useState(current.mode === 'static' ? current.prefix : (suggest.prefix ?? 24));
  const [wrong, setWrong] = useState<string | null>(null);

  const apply = () => {
    const broken = FIELDS.find(([key]) => parseIp(values[key].trim()) === null);
    setWrong(broken ? broken[0] : null);
    if (!broken) onApply({ mode: 'static', prefix, ip: values.ip.trim(), gateway: values.gateway.trim(), dns: values.dns.trim() });
  };
  const choose = (next: Addressing['mode']) => {
    setMode(next);
    setWrong(null);
    if (next === 'dhcp' && current.mode !== 'dhcp') onApply({ mode: 'dhcp' });
  };
  return (
    <Block title={t(LIVE.settings)}>
      <Segmented size="sm" label={t(LIVE.settings)} value={mode} onChange={choose} options={[{ value: 'dhcp', label: t(LIVE.automatic) }, { value: 'static', label: t(LIVE.manual) }]} />
      {mode === 'static' && (
        <form
          className="mt-2 space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            apply();
          }}
        >
          {FIELDS.map(([key, label]) => (
            <label key={key} className="flex items-center gap-2">
              <span className="w-24 flex-none text-ink-mute">{t(label)}</span>
              <input value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} aria-invalid={wrong === key} spellCheck={false} inputMode="decimal" className={cx('h-8 min-w-0 flex-1 rounded-lg border bg-night-950 px-2 font-mono text-xs text-ink', wrong === key ? 'border-bad' : 'border-line')} />
            </label>
          ))}
          {sized && (
            <label className="flex items-center gap-2">
              <span className="w-24 flex-none text-ink-mute">{t(LIVE.prefix)}</span>
              <PrefixSelect value={prefix} onChange={setPrefix} />
            </label>
          )}
          {wrong && <p className="text-bad" role="alert">{t(LIVE.badAddress)}</p>}
          <Button size="sm" type="submit" variant="primary">
            {t(LIVE.apply)}
          </Button>
        </form>
      )}
    </Block>
  );
}

const PREFIXES = Array.from({ length: 23 }, (_, index) => index + 8);

export function PrefixSelect({ value, onChange, label }: { value: number; onChange(prefix: number): void; label?: string }) {
  return (
    <select aria-label={label} value={value} onChange={(event) => onChange(Number(event.target.value))} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-night-950 px-1.5 font-mono text-xs text-ink">
      {PREFIXES.map((prefix) => (
        <option key={prefix} value={prefix}>
          /{prefix}
        </option>
      ))}
    </select>
  );
}

export function LogList<Id extends string>({ log, focus, nameOf }: { log: readonly Entry<Id>[]; focus: Id | null; nameOf(id: Id): LocalizedText }) {
  const t = useT();
  const lines = log.filter((entry) => entry.how !== 'minor' || entry.device === focus).slice(-40).reverse();
  if (lines.length === 0) return <p className="text-[13px] text-ink-dim">{t(LIVE.logEmpty)}</p>;
  return (
    <ol className="space-y-1.5" aria-label={t(LIVE.logName)}>
      {lines.map((entry) => (
        <li key={entry.id} className="flex gap-2 text-[13px] leading-snug">
          <span className="w-9 flex-none text-right font-mono text-[11px] leading-[18px] text-ink-mute">{(entry.at / 1000).toFixed(0)}s</span>
          <span className="min-w-0 text-ink-dim">
            <span className={cx('font-semibold', entry.tone === 'good' ? 'text-good' : entry.tone === 'bad' ? 'text-bad' : entry.tone === 'warn' ? 'text-warn' : 'text-ink')}>{t(nameOf(entry.device))}</span> {t(entry.text)}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function Legend({ cargo }: { cargo: readonly Cargo[] }) {
  const t = useT();
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-[11px] text-ink-mute" aria-label={t(LIVE.legend)}>
      {cargo.map((entry) => (
        <li key={entry} className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: CARGO[entry].color }} aria-hidden="true" />
          {t(CARGO[entry].name)}
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full border-2 border-ink-mute" aria-hidden="true" />
        {t(LIVE.legendAnswer)}
      </li>
    </ul>
  );
}

/** The same words in every language: an address, a number. */
export const same = (text: string): LocalizedText => L(text, text);
