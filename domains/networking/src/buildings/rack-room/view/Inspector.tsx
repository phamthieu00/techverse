import { useState, type ReactNode } from 'react';
import { useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon, RichText, Segmented } from '@techverse/ui';
import { formatIp, maskOf, parseIp } from '../../../sim/addr';
import { POLICY, WHY, type Host } from '../office/endpoints';
import { deviceOf, DEVICES, gatewayOf, IP, isSwitch, POE_BUDGET, portLabel, portName, portSpec, VLAN_IDS, VLANS, type DeviceId, type PortMode, type PortRef, type SwitchId, type VlanId } from '../office/hardware';
import { sameNetwork } from '../office/packets';
import type { Addressing } from '../office/setup';
import type { World } from '../office/world';
import type { Focus } from './Gear';
import { LAMP_COLOR, LAMP_TEXT, modeText, shortName, TEXT } from './text';

interface InspectorProps {
  world: World;
  focus: Focus | null;
  held: PortRef | null;
  /** Everything the learner changes goes through here, so that the picture follows at once. */
  act(change: () => void): void;
  onHold(port: PortRef | null): void;
  onPlug(from: PortRef, to: PortRef, keep: boolean): void;
  onPull(port: PortRef): void;
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-3">
      <h4 className="font-display text-[13px] font-semibold text-ink">{title}</h4>
      <div className="mt-1.5 text-[13px] leading-relaxed text-ink-dim">{children}</div>
    </section>
  );
}

function Fact({ name, mono = true, children }: { name: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <dt className="flex-none text-ink-mute">{name}</dt>
      <dd className={cx('min-w-0 text-right text-ink [overflow-wrap:anywhere]', mono && 'font-mono text-xs')}>{children}</dd>
    </div>
  );
}

/** Whose MAC address this is. People remember names. */
function nameOfMac(mac: string): LocalizedText | null {
  const found = Object.values(DEVICES).find((entry) => entry.mac === mac);
  return found ? shortName(found.id) : null;
}

const vlanOf = (ip: string): VlanId | undefined => VLAN_IDS.find((vlan) => sameNetwork(ip, gatewayOf(vlan), 24));

function PortCard({ world, port, held, act, onHold, onPlug, onPull }: Omit<InspectorProps, 'focus'> & { port: PortRef }) {
  const t = useT();
  const id = deviceOf(port);
  const mode = world.modeOf(port);
  const lamp = world.lamp(port);
  const cable = world.cableAt(port);
  const { peer, end } = world.follow(port);
  const spec = portSpec(port);
  return (
    <section className="rounded-xl border border-line bg-night-950/50 p-3 text-[13px]">
      <h4 className="font-display font-semibold text-ink">{t(DEVICES[id].ports.length === 1 ? TEXT.port : portLabel(port))}</h4>
      {spec?.console && <p className="mt-1 leading-relaxed text-ink-dim">{t(TEXT.console)}</p>}
      <dl className="mt-1.5">
        {DEVICES[id].kind !== 'panel' && (
          <div className="flex items-center gap-2 text-ink-dim">
            <span className="h-2.5 w-2.5 flex-none rounded-full" style={{ background: LAMP_COLOR[lamp] }} aria-hidden="true" />
            {t(LAMP_TEXT[lamp])}
          </div>
        )}
        <Fact name={t(TEXT.leadsTo)} mono={false}>
          {!cable ? t(TEXT.noCable) : peer ? t(portLabel(peer)) : t(TEXT.endsAt, { port: t(portLabel(end)) })}
        </Fact>
      </dl>
      {isSwitch(id) && mode !== undefined && (
        <label className="mt-1.5 block">
          <span className="text-ink-mute">{t(TEXT.vlan)}</span>
          <select
            value={String(mode)}
            onChange={(event) => act(() => world.setPortMode(port, event.target.value === 'trunk' ? 'trunk' : (Number(event.target.value) as PortMode)))}
            className="mt-1 h-9 w-full rounded-lg border border-line bg-night-950 px-2 text-ink"
          >
            {[...VLAN_IDS, 'trunk' as const].map((option) => (
              <option key={option} value={option}>
                {t(modeText(option))}
              </option>
            ))}
          </select>
        </label>
      )}
      {spec?.media !== 'air' && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {held && held !== port ? (
            <Button size="sm" variant="primary" onClick={() => onPlug(held, port, true)}>
              {t(TEXT.finishCable)}
            </Button>
          ) : cable ? (
            <Button size="sm" variant="danger" onClick={() => onPull(port)}>
              {t(TEXT.pull)}
            </Button>
          ) : (
            held !== port && (
              <Button size="sm" onClick={() => onHold(port)}>
                {t(TEXT.startCable)}
              </Button>
            )
          )}
        </div>
      )}
    </section>
  );
}

/** The address taken apart: which half everyone here shares, and which half is only this machine. */
function AddressCard({ host }: { host: Host }) {
  const t = useT();
  const { address } = host;
  if (address.state !== 'bound') {
    const text = address.state === 'self' ? address.ip : address.state === 'conflict' ? t(TEXT.conflict, { ip: address.ip }) : address.state === 'checking' ? t(TEXT.checking, { ip: address.ip }) : t(address.state === 'asking' ? TEXT.asking : TEXT.noAddress);
    return (
      <Block title={t(TEXT.address)}>
        <p className={cx('font-mono text-[15px]', address.state === 'self' || address.state === 'conflict' ? 'text-bad' : 'text-warn')}>{text}</p>
        {address.state === 'self' && <p className="mt-1">{t(TEXT.bySelf)}</p>}
        {address.state === 'conflict' && <p className="mt-1">{t(TEXT.takenBy, { mac: `${address.holder}${nameOfMac(address.holder) ? ` (${t(nameOfMac(address.holder) as LocalizedText)})` : ''}` })}</p>}
        <dl className="mt-1">
          <Fact name={t(TEXT.mac)}>{host.mac}</Fact>
        </dl>
      </Block>
    );
  }
  const { ip, prefix, gateway, dns, by, server } = address;
  const cut = ip.lastIndexOf('.');
  const [network, machine] = [ip.slice(0, cut), ip.slice(cut + 1)];
  const vlan = vlanOf(ip);
  return (
    <Block title={t(TEXT.address)}>
      <p className="flex font-mono text-lg leading-tight">
        <span className="text-center">
          <span style={{ color: vlan ? VLANS[vlan].color : '#eef0ff' }}>{network}.</span>
          <span className="block text-[10px] text-ink-mute">{t(TEXT.network)}</span>
        </span>
        <span className="text-center">
          <span className="font-bold text-ink">{machine}</span>
          <span className="block text-[10px] text-ink-mute">{t(TEXT.machine)}</span>
        </span>
      </p>
      {prefix === 24 && <p className="mt-1.5">{t(TEXT.networkPart, { network: `${network}.x`, host: machine })}</p>}
      <dl className="mt-1.5">
        <Fact name={t(TEXT.mask)}>
          {formatIp(maskOf(prefix))} (/{prefix})
        </Fact>
        <Fact name={t(TEXT.gateway)}>{gateway}</Fact>
        <Fact name={t(TEXT.dns)}>{dns}</Fact>
        <Fact name={t(TEXT.mac)}>{host.mac}</Fact>
        <Fact name={t(TEXT.source)} mono={false}>
          {by === 'dhcp' ? t(TEXT.byDhcp, { server: server ?? '' }) : t(TEXT.byHand)}
        </Fact>
      </dl>
    </Block>
  );
}

function Needs({ host }: { host: Host }) {
  const t = useT();
  if (host.needs.length === 0) return null;
  return (
    <Block title={t(TEXT.needs)}>
      <ul className="space-y-1.5">
        {host.needs.map(({ need, state, why }) => (
          <li key={need.id}>
            <span className="flex items-center gap-2 text-ink">
              <Icon name={state === 'ok' ? 'check' : state === 'bad' ? 'close' : 'clock'} size={14} className={state === 'ok' ? 'text-good' : state === 'bad' ? 'text-bad' : 'text-ink-mute'} />
              {t(need.label)}: {t(state === 'ok' ? TEXT.fine : state === 'bad' ? TEXT.broken : host.address.state === 'none' ? TEXT.idle : TEXT.trying)}
              <span className="ml-auto font-mono text-[11px] text-ink-mute">{need.name ?? need.ip}</span>
            </span>
            {state === 'bad' && why && <p className="pl-[22px]">{t(WHY[why])}</p>}
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Ping({ world, host, act }: { world: World; host: Host; act: InspectorProps['act'] }) {
  const t = useT();
  const { id } = host.spec;
  const [target, setTarget] = useState<string>(IP.printer);
  const [bad, setBad] = useState(false);
  if (host.address.state !== 'bound') return null;
  const quick: { ip: string; name: LocalizedText }[] = [
    { ip: host.address.gateway, name: TEXT.gateway },
    { ip: IP.printer, name: TEXT.printer },
    { ip: IP.server, name: TEXT.server },
    { ip: IP.website, name: TEXT.website },
  ];
  const send = () => {
    setBad(parseIp(target.trim()) === null);
    if (parseIp(target.trim()) !== null) act(() => world.ping(id, target.trim()));
  };
  const sent = world.pings.filter((ping) => ping.from === id).slice(-3).reverse();
  return (
    <Block title={t(TEXT.ping)}>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <input value={target} onChange={(event) => setTarget(event.target.value)} aria-label={t(TEXT.pingTarget)} aria-invalid={bad} spellCheck={false} inputMode="decimal" className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-night-950 px-2 font-mono text-xs text-ink" />
        <Button size="sm" type="submit">
          {t(TEXT.ping)}
        </Button>
      </form>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {quick.map(({ ip, name }) => (
          <button key={name.en} type="button" onClick={() => setTarget(ip)} className={cx('rounded-full border px-2 py-0.5 text-[11px] transition-colors', target === ip ? 'border-fiber/70 text-fiber' : 'border-line text-ink-mute hover:text-ink')}>
            {t(name)}
          </button>
        ))}
      </div>
      {bad && <p className="mt-1.5 text-bad">{t(TEXT.badAddress)}</p>}
      <ul className="mt-1.5 space-y-0.5" aria-live="polite">
        {sent.map((ping) => (
          <li key={ping.id} className="text-xs">
            <span className="font-mono text-ink">{ping.to}</span> <span className={ping.state === 'ok' ? 'text-good' : ping.state === 'lost' ? 'text-bad' : 'text-ink-mute'}>{ping.state === 'ok' ? t(TEXT.pingOk) : ping.state === 'sent' ? t(TEXT.pingSent) : ping.why ? t(WHY[ping.why]) : ''}</span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

const FIELDS = [
  ['ip', TEXT.address],
  ['gateway', TEXT.gateway],
  ['dns', TEXT.dns],
] as const;

function AddressForm({ world, id, act }: { world: World; id: DeviceId; act: InspectorProps['act'] }) {
  const t = useT();
  const current = world.addressing(id);
  const [mode, setMode] = useState<Addressing['mode']>(current.mode);
  const [values, setValues] = useState(current.mode === 'static' ? { ip: current.ip, gateway: current.gateway, dns: current.dns } : { ip: '192.168.10.', gateway: '192.168.10.1', dns: IP.server as string });
  const [wrong, setWrong] = useState<string | null>(null);

  const apply = () => {
    const broken = FIELDS.find(([key]) => parseIp(values[key].trim()) === null);
    setWrong(broken ? broken[0] : null);
    if (!broken) act(() => world.setAddressing(id, { mode: 'static', prefix: 24, ip: values.ip.trim(), gateway: values.gateway.trim(), dns: values.dns.trim() }));
  };
  const choose = (next: Addressing['mode']) => {
    setMode(next);
    setWrong(null);
    if (next === 'dhcp' && current.mode !== 'dhcp') act(() => world.setAddressing(id, { mode: 'dhcp' }));
  };
  return (
    <Block title={t(TEXT.settings)}>
      <Segmented size="sm" label={t(TEXT.settings)} value={mode} onChange={choose} options={[{ value: 'dhcp', label: t(TEXT.automatic) }, { value: 'static', label: t(TEXT.manual) }]} />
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
          {wrong && <p className="text-bad" role="alert">{t(TEXT.badAddress)}</p>}
          <Button size="sm" type="submit" variant="primary">
            {t(TEXT.apply)}
          </Button>
        </form>
      )}
    </Block>
  );
}

function SwitchCard({ world, id, act }: { world: World; id: SwitchId; act: InspectorProps['act'] }) {
  const t = useT();
  const entries = [...(world.macTables.get(id)?.values() ?? [])].sort((a, b) => a.vlan - b.vlan || a.mac.localeCompare(b.mac));
  const stp = world.setup.stp[id];
  const budget = POE_BUDGET[id];
  return (
    <>
      <Block title={t(TEXT.stp)}>
        <div className="flex items-start gap-3">
          <p className={cx('flex-1', !stp && 'text-warn')}>{t(stp ? TEXT.stpOn : TEXT.stpOff)}</p>
          <Button size="sm" onClick={() => act(() => world.setStp(id, !stp))} aria-label={`${t(stp ? TEXT.turnOff : TEXT.turnOn)}: Spanning Tree`}>
            {t(stp ? TEXT.turnOff : TEXT.turnOn)}
          </Button>
        </div>
      </Block>
      <Block title={t(TEXT.poe)}>
        {budget === undefined ? (
          t(TEXT.noPoe)
        ) : (
          <div className="flex items-center gap-3">
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-night-950" aria-hidden="true">
              <span className="block h-full rounded-full bg-warn" style={{ width: `${(world.poeLoad(id) / budget) * 100}%` }} />
            </span>
            <span className="font-mono text-xs text-ink">
              {world.poeLoad(id)} / {budget} W
            </span>
          </div>
        )}
      </Block>
      <Block title={t(TEXT.macTable)}>
        {entries.length === 0 ? (
          t(TEXT.macEmpty)
        ) : (
          <table className="w-full text-left font-mono text-[11px]">
            <tbody>
              {entries.map(({ vlan, mac, port }) => (
                <tr key={`${vlan}${mac}`}>
                  <td className="py-0.5 pr-2" style={{ color: VLANS[vlan].color }}>
                    {vlan}
                  </td>
                  <td className="pr-2 text-ink-dim">{mac.slice(9)}</td>
                  <td className="pr-2 font-sans text-ink">{t(nameOfMac(mac) ?? TEXT.noAddress)}</td>
                  <td className="text-right text-ink">{portName(port).toUpperCase()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Block>
    </>
  );
}

function RouterCard({ world }: { world: World }) {
  const t = useT();
  const { router } = world;
  const leases = [...router.pools].flatMap(([vlan, pool]) => [...pool.leases].map(([mac, ip]) => ({ vlan, mac, ip })));
  const nat = [...router.connections.values()].filter((entry) => entry.to === 'wan').slice(-4).reverse();
  return (
    <>
      <Block title={t(TEXT.interfaces)}>
        <dl>
          <Fact name={t(TEXT.outside)}>{IP.wan}</Fact>
          {VLAN_IDS.map((vlan) => (
            <Fact key={vlan} name={t(modeText(vlan))}>
              <span style={{ color: VLANS[vlan].color }}>{gatewayOf(vlan)}</span>
            </Fact>
          ))}
        </dl>
      </Block>
      <Block title={t(TEXT.leases)}>
        {leases.length === 0 && t(TEXT.leasesEmpty)}
        <dl>
          {leases.map(({ vlan, mac, ip }) => (
            <Fact key={`${vlan}${mac}`} name={`${t(nameOfMac(mac) ?? TEXT.noAddress)}`}>
              <span style={{ color: VLANS[vlan].color }}>{ip}</span>
            </Fact>
          ))}
        </dl>
      </Block>
      <Block title={t(TEXT.nat)}>
        {nat.length === 0 && t(TEXT.natEmpty)}
        <ul className="font-mono text-[11px]">
          {nat.map((entry) => (
            <li key={entry.flow} className="flex justify-between gap-2 py-0.5 text-ink">
              <span>{entry.src}</span>
              <span className="text-ink-mute">→</span>
              <span>
                {IP.wan}:{entry.port}
              </span>
              <span className="text-ink-mute">{entry.app}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1">{t(TEXT.natNote, { ip: IP.wan })}</p>
      </Block>
      <Block title={t(TEXT.policy)}>
        <ul className="space-y-0.5">
          {POLICY.map((rule) => (
            <li key={rule.from.en} className="flex items-center gap-2">
              <Icon name={rule.ok ? 'check' : 'close'} size={13} className={rule.ok ? 'text-good' : 'text-bad'} />
              <span className="text-ink">{t(rule.from)}</span> → {t(rule.to)}
            </li>
          ))}
        </ul>
      </Block>
    </>
  );
}

function PowerCard({ world, id, act }: { world: World; id: DeviceId; act: InspectorProps['act'] }) {
  const t = useT();
  const { power } = DEVICES[id];
  const plugged = !world.setup.unplugged.includes(id);
  const state = world.powerOf(id);
  const feeder = world.poe.get(id);
  const from = power === 'poe' ? (feeder ? t(TEXT.fedBy, { port: t(portLabel(feeder)) }) : t(TEXT.noPower)) : state === 'off' ? t(TEXT.noPower) : t(power === 'ups' ? TEXT.fromUps : power === 'mains' ? TEXT.fromMains : TEXT.fromOwn);
  return (
    <Block title={t(TEXT.power)}>
      <div className="flex items-center gap-3">
        <p className="flex-1">{from}</p>
        {(power === 'ups' || power === 'mains') && (
          <Button size="sm" onClick={() => act(() => world.setPlug(id, !plugged))}>
            {t(plugged ? TEXT.unplugPower : TEXT.plugPower)}
          </Button>
        )}
      </div>
    </Block>
  );
}

function UpsCard({ world, act }: { world: World; act: InspectorProps['act'] }) {
  const t = useT();
  const minutes = world.minutesLeft();
  const { mains } = world.setup;
  return (
    <Block title={t(TEXT.battery)}>
      <dl>
        <Fact name={t(TEXT.battery)}>{Math.ceil(world.battery * 100)}%</Fact>
        <Fact name={t(TEXT.load)}>{world.load()} W</Fact>
        <Fact name={t(TEXT.left)}>{Number.isFinite(minutes) ? t(TEXT.minutes, { count: Math.round(minutes) }) : '∞'}</Fact>
      </dl>
      <p className="mt-1">{t(TEXT.drainNote)}</p>
      <Button size="sm" className="mt-2" variant={mains ? 'danger' : 'primary'} onClick={() => act(() => world.setMains(!mains))}>
        {t(mains ? TEXT.breakerOff : TEXT.breakerOn)}
      </Button>
    </Block>
  );
}

const SETTABLE: readonly DeviceId[] = ['pc1', 'pc2', 'laptop', 'printer'];

/** Everything there is to know about the thing that was clicked. */
export function Inspector(props: InspectorProps) {
  const { world, focus, held, act, onHold } = props;
  const t = useT();
  const holding = held && (
    <div className="mb-3 rounded-xl border border-mint/50 bg-mint/10 p-3 text-[13px] leading-relaxed text-ink">
      {t(TEXT.holding, { port: t(portLabel(held)) })}
      <Button size="sm" variant="ghost" className="mt-1.5" onClick={() => onHold(null)}>
        {t(TEXT.putAway)}
      </Button>
    </div>
  );
  if (!focus) {
    return (
      <>
        {holding}
        <p className="text-[13px] leading-relaxed text-ink-dim">{t(TEXT.pick)}</p>
      </>
    );
  }
  const { device } = focus;
  const spec = DEVICES[device];
  const host = world.hosts.get(device);
  const state = world.powerOf(device);
  const port = focus.port ?? (spec.ports.length === 1 ? (`${device}:${spec.ports[0].name}` as const) : undefined);
  const neighbours = host ? [...host.neighbours.table] : [];
  return (
    <div className="space-y-3">
      {holding}
      <header>
        <h3 className="flex flex-wrap items-center gap-2 font-display text-[15px] font-semibold text-ink">
          {t(spec.name)}
          {spec.kind !== 'panel' && <Badge tone={state === 'on' ? 'good' : state === 'booting' ? 'warn' : 'bad'}>{t(state === 'on' ? TEXT.on : state === 'booting' ? TEXT.booting : TEXT.off)}</Badge>}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-dim">
          <RichText text={t(spec.what)} />
        </p>
      </header>
      {host && <Needs host={host} />}
      {host && <AddressCard host={host} />}
      {port ? <PortCard {...props} port={port} /> : spec.ports.length > 1 && <p className="text-xs text-ink-mute">{t(TEXT.otherPorts)}</p>}
      {SETTABLE.includes(device) && <AddressForm key={`form-${device}`} world={world} id={device} act={act} />}
      {host && <Ping key={`ping-${device}`} world={world} host={host} act={act} />}
      {neighbours.length > 0 && (
        <Block title={t(TEXT.neighbours)}>
          <dl>
            {neighbours.map(([ip, mac]) => (
              <Fact key={ip} name={ip}>
                {mac}
              </Fact>
            ))}
          </dl>
        </Block>
      )}
      {isSwitch(device) && <SwitchCard world={world} id={device} act={act} />}
      {device === 'router' && <RouterCard world={world} />}
      {device === 'ups' && <UpsCard world={world} act={act} />}
      {!['panel', 'internet', 'ups'].includes(spec.kind) && <PowerCard world={world} id={device} act={act} />}
    </div>
  );
}
