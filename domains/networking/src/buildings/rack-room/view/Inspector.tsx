import { useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon, RichText } from '@techverse/ui';
import { sameNetwork } from '../../../live/packets';
import { AddressCard, AddressForm, Block, Fact, Needs, Ping } from '../../../live/parts';
import { POLICY } from '../office/endpoints';
import { deviceOf, DEVICES, gatewayOf, IP, isSwitch, POE_BUDGET, portLabel, portName, portSpec, VLAN_IDS, VLANS, type DeviceId, type PortMode, type PortRef, type SwitchId } from '../office/hardware';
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

/** Whose MAC address this is. People remember names. */
function nameOfMac(mac: string): LocalizedText | null {
  const found = Object.values(DEVICES).find((entry) => entry.mac === mac);
  return found ? shortName(found.id) : null;
}

function colorOf(ip: string): string | undefined {
  const vlan = VLAN_IDS.find((id) => sameNetwork(ip, gatewayOf(id), 24));
  return vlan && VLANS[vlan].color;
}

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
      {host && <AddressCard address={host.address} mac={host.mac} colorOf={colorOf} nameOfMac={nameOfMac} />}
      {port ? <PortCard {...props} port={port} /> : spec.ports.length > 1 && <p className="text-xs text-ink-mute">{t(TEXT.otherPorts)}</p>}
      {SETTABLE.includes(device) && <AddressForm key={`form-${device}`} current={world.addressing(device)} suggest={{ ip: '192.168.10.', gateway: '192.168.10.1', dns: IP.server }} onApply={(addressing) => act(() => world.setAddressing(device, addressing))} />}
      {host?.address.state === 'bound' && (
        <Ping
          key={`ping-${device}`}
          first={IP.printer}
          quick={[
            { ip: host.address.gateway, name: TEXT.gateway },
            { ip: IP.printer, name: TEXT.printer },
            { ip: IP.server, name: TEXT.server },
            { ip: IP.website, name: TEXT.website },
          ]}
          sent={world.pings.filter((ping) => ping.from === device).slice(-3).reverse()}
          onPing={(to) => act(() => world.ping(device, to))}
        />
      )}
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
