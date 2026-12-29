import { memo, useId, useMemo, useState } from 'react';
import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon } from '@techverse/ui';
import { AddressCard, AddressForm, Block, Fact, Needs, Ping } from '../../../live/parts';
import { contains, parseCidr, parseIp, type Cidr } from '../../../sim/addr';
import { dependants } from '../engine/advice';
import type { Studio } from '../engine/studio';
import { AREA_COLORS, NATIVE_VLAN, vlanColor, WEBSITE } from '../model/catalog';
import { addArea, assignVlan, boundsOf, byMac, connectAll, duplicateArea, freeLanPorts, membersOf, patchArea, patchBox, patchDevice, patchHost, PITCH, removeArea, removeDevices, rows, setPortMode, unplug } from '../model/edits';
import { cablesOf, deviceOf, farPort, find, modelOf, networksOf, portName, textOf, type Area, type Cable, type Device, type Plan, type PortRef } from '../model/plan';
import { BoxEditor, Choice, DraftInput, Names, PortCard, Section, Some, Tick, VlanChoice, VlanHome, type Tools } from './BoxEditor';
import { copyDevices, join, NOTHING, pick, type Selection } from './geometry';
import { MEDIA_TEXT, nameOf, portText, WORDS } from './words';

export interface InspectorProps {
  studio: Studio;
  /** Goes up on every repaint: the studio changes in place. */
  version: number;
  selection: Selection;
  /** The device or port that holds one end of the cable in the learner's hand. */
  held: string | null;
  /** Every change goes through here: it is applied, can be undone, and the picture follows at once. */
  edit(change: (plan: Plan) => Plan): void;
  /** Something that is no change of the design, such as a ping. */
  act(change: () => void): void;
  onSelect(selection: Selection): void;
  /** Takes a cable in the hand, starting at a port or at any port of a device. */
  onHold(from: PortRef | string | null): void;
  onNotice(text: LocalizedText | null): void;
}

// --- Changes that the panels put together ----------------------------------------------------

/** Puts devices below what already stands in an area. Without that the area would have to stretch to wherever they are. */
function moveInto(plan: Plan, ids: ReadonlySet<string>, target: string | null): Plan {
  const area = plan.areas.find((entry) => entry.id === target);
  if (!area) return { ...plan, devices: plan.devices.map((device) => (ids.has(device.id) ? { ...device, area: null } : device)) };
  const moved = plan.devices.filter((device) => ids.has(device.id) && device.area !== area.id);
  const members = membersOf(plan, area.id);
  const box = boundsOf(area, members);
  const [left, right] = [Math.min(...members.map(({ x }) => x)), Math.max(...members.map(({ x }) => x))];
  const from = members.length > 0 ? { x: left, y: Math.max(...members.map(({ y }) => y)) + PITCH.y } : { x: box.x + PITCH.x / 2, y: box.y + PITCH.y * 0.8 };
  const columns = Math.max(members.length > 0 ? Math.round((right - left) / PITCH.x) + 1 : 1, Math.ceil(Math.sqrt(moved.length)));
  const places = new Map(rows(moved.length, from, columns).map((point, index) => [moved[index].id, point]));
  return { ...plan, devices: plan.devices.map((device) => (places.has(device.id) ? { ...device, ...places.get(device.id), area: area.id } : device)) };
}

/** A new area around devices that stay where they are. */
function areaAround(plan: Plan, ids: ReadonlySet<string>): { plan: Plan; id: string } {
  const count = plan.areas.length + 1;
  const first = plan.devices.find((device) => ids.has(device.id));
  const made = addArea(plan, { name: L(`${WORDS.area.en} ${count}`, `${WORDS.area.vi} ${count}`), color: AREA_COLORS[plan.areas.length % AREA_COLORS.length], vlan: null, x: first?.x ?? 0, y: first?.y ?? 0 });
  return { id: made.id, plan: { ...made.plan, devices: made.plan.devices.map((device) => (ids.has(device.id) ? { ...device, area: made.id } : device)) } };
}

/** Sets the switch ports that machines hang on. The networks of an access point follow. */
function intoVlan(plan: Plan, ids: ReadonlySet<string>, vlan: number): Plan {
  let next = plan;
  for (const device of plan.devices) {
    if (!ids.has(device.id)) continue;
    if (device.model === 'ap' && device.box) next = patchBox(next, device.id, { ssids: device.box.ssids.map((ssid) => ({ ...ssid, vlan })) });
    if (device.host) for (const cable of cablesOf(plan, device.id)) next = setPortMode(next, farPort(cable, device.id), vlan === NATIVE_VLAN ? 'auto' : vlan);
  }
  return next;
}

/** The VLAN that all of these share, as far as switch ports and access points can tell. */
function sharedVlan(studio: Studio, devices: readonly Device[]): number | null {
  const seen = new Set<number>();
  for (const device of devices) {
    if (device.model === 'ap') for (const { vlan } of device.box?.ssids ?? []) seen.add(vlan);
    if (!device.host) continue;
    for (const cable of cablesOf(studio.plan, device.id)) {
      const mode = studio.modeOf(farPort(cable, device.id));
      if (typeof mode === 'number') seen.add(mode);
    }
  }
  return seen.size === 1 ? [...seen][0] : null;
}

// --- Pieces ----------------------------------------------------------------------------------------

function useColorOf(plan: Plan): (ip: string) => string | undefined {
  return useMemo(() => {
    const nets = networksOf(plan).flatMap(({ key, cidr }) => (key.startsWith('vlan:') ? [{ net: parseCidr(cidr) as Cidr, color: vlanColor(Number(key.slice(5))) }] : []));
    return (ip: string) => {
      const value = parseIp(ip);
      return value === null ? undefined : nets.find(({ net }) => contains(net, value))?.color;
    };
  }, [plan]);
}

interface DeviceOptionsProps {
  plan: Plan;
  /** Ids that are not offered, joined by `|`: a text can be compared, a list is new every time. */
  skip: string;
  boxes?: boolean;
}

/** Every machine as an option, in groups. There may be hundreds, so they are only made anew when the design changes. */
const DeviceOptions = memo(function DeviceOptions({ plan, skip, boxes = false }: DeviceOptionsProps) {
  const t = useT();
  const without = new Set(skip.split('|'));
  const left = plan.devices.filter(({ id }) => !without.has(id));
  const groups = [
    { name: WORDS.serving, devices: left.filter((device) => modelOf(device).serves) },
    { name: WORDS.routers, devices: boxes ? left.filter((device) => device.box && device.box.interfaces.length > 0) : [] },
    { name: WORDS.others, devices: left.filter((device) => device.host && !modelOf(device).serves) },
  ];
  return groups.map(
    ({ name, devices }) =>
      devices.length > 0 && (
        <optgroup key={name.en} label={t(name)}>
          {devices.map((device) => (
            <option key={device.id} value={device.id}>
              {t(textOf(device.name))}
            </option>
          ))}
        </optgroup>
      ),
  );
});

/** Which department something belongs to, with the choice of a new one. */
function AreaChoice({ plan, ids, label, words, edit, onSelect }: Pick<Tools, 'edit' | 'onSelect'> & { plan: Plan; ids: ReadonlySet<string>; label: string; words: { none: LocalizedText; fresh: LocalizedText } }) {
  const t = useT();
  const homes = new Set(plan.devices.filter((device) => ids.has(device.id)).map((device) => device.area));
  const mixed = homes.size !== 1;
  const choose = (next: string) => {
    if (next === 'new') {
      const made = areaAround(plan, ids);
      edit(() => made.plan);
      onSelect({ kind: 'area', id: made.id });
    } else if (next !== 'mixed') {
      edit((current) => moveInto(current, ids, next === 'none' ? null : next));
    }
  };
  return (
    <Choice label={label} value={mixed ? 'mixed' : ([...homes][0] ?? 'none')} onChange={choose}>
      {mixed && <option value="mixed">{t(WORDS.areaMixed)}</option>}
      <option value="none">{t(words.none)}</option>
      {plan.areas.map(({ id, name }) => (
        <option key={id} value={id}>
          {t(textOf(name))}
        </option>
      ))}
      <option value="new">{t(words.fresh)}</option>
    </Choice>
  );
}

function Counts({ devices }: { devices: readonly Device[] }) {
  const t = useT();
  const counts = new Map<Device['model'], number>();
  for (const { model } of devices) counts.set(model, (counts.get(model) ?? 0) + 1);
  return (
    <dl>
      {[...counts].map(([model, count]) => (
        <Fact key={model} name={t(modelOf(devices.find((device) => device.model === model) as Device).name)}>
          {count}
        </Fact>
      ))}
    </dl>
  );
}

// --- One machine ---------------------------------------------------------------------------------------

/** As many as fit beside each other. The rest waits in a list. */
const OFFERED = 6;

function Uses({ studio, device, edit }: Tools & { device: Device }) {
  const t = useT();
  const { plan } = studio;
  const [wish, setWish] = useState('');
  const uses = device.host?.uses ?? [];
  const set = (use: string, wanted: boolean) => edit((current) => patchHost(current, device.id, { uses: wanted ? [...uses, use] : uses.filter((entry) => entry !== use) }));
  const offered = new Set(plan.devices.filter((other) => other.id !== device.id && modelOf(other).serves).slice(0, OFFERED).map(({ id }) => id));
  const listed = plan.devices.filter(({ id }) => offered.has(id) || uses.includes(id));
  const more = plan.devices.some((other) => other.host && other.id !== device.id && !listed.includes(other));
  return (
    <Block title={t(WORDS.uses)}>
      <Tick label={t(WORDS.usesInternet)} checked={uses.includes('internet')} onChange={(wanted) => set('internet', wanted)} />
      {listed.map(({ id, name }) => (
        <Tick key={id} label={t(textOf(name))} checked={uses.includes(id)} onChange={(wanted) => set(id, wanted)} />
      ))}
      {uses.length === 0 && <p className="mt-1 text-ink-mute">{t(WORDS.usesNothing)}</p>}
      {more && (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <Choice label={t(WORDS.usesAdd)} value={wish} onChange={setWish}>
            <option value="">{t(WORDS.usesPick)}</option>
            <DeviceOptions plan={plan} skip={[device.id, ...listed.map(({ id }) => id)].join('|')} />
          </Choice>
          <Button
            size="sm"
            icon="plus"
            disabled={wish === ''}
            onClick={() => {
              if (find(plan, wish) && !uses.includes(wish)) set(wish, true);
              setWish('');
            }}
          >
            {t(WORDS.add)}
          </Button>
        </div>
      )}
    </Block>
  );
}

function Wifi({ studio, device, edit }: Tools & { device: Device }) {
  const t = useT();
  const { plan } = studio;
  const wish = device.host?.ssid ?? '';
  const joined = studio.wifiOf(device.id);
  const sent = [...new Set(plan.devices.flatMap(({ box }) => box?.ssids.map(({ name }) => name) ?? []))];
  const wired = cablesOf(plan, device.id).length > 0;
  return (
    <Block title={t(WORDS.wifi)}>
      <p className={cx(!wired && !joined && 'text-warn')}>{wired ? t(WORDS.wifiCable) : joined ? t(WORDS.wifiJoined, { ssid: joined.ssid, ap: t(nameOf(plan, joined.ap)) }) : t(WORDS.wifiNone)}</p>
      <div className="mt-1.5">
        <Choice label={t(WORDS.wifiWish)} value={wish} onChange={(ssid) => edit((current) => patchHost(current, device.id, { ssid }))}>
          <option value="">{t(WORDS.wifiAny)}</option>
          {sent.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {wish !== '' && !sent.includes(wish) && <option value={wish}>{t(WORDS.wifiUnknown, { name: wish })}</option>}
        </Choice>
      </div>
    </Block>
  );
}

function PingTool({ studio, device, act, onNotice }: Tools & { device: Device }) {
  const t = useT();
  const { plan } = studio;
  const address = studio.hosts.get(device.id)?.address;
  /** A device that was picked by name. Its address goes into the field, for everybody to see. */
  const [aim, setAim] = useState<{ id: string; ip: string } | null>(null);
  if (address?.state !== 'bound') return null;
  const choose = (id: string) => {
    const ip = id === '' ? null : studio.addressOf(id);
    onNotice(id !== '' && ip === null ? L(t(WORDS.pingNoAddress, { name: textOf(find(plan, id)?.name ?? '').en }), t(WORDS.pingNoAddress, { name: textOf(find(plan, id)?.name ?? '').vi })) : null);
    setAim(ip === null ? null : { id, ip });
  };
  const known = (device.host?.uses ?? []).flatMap((id) => {
    const ip = id === 'internet' ? null : studio.addressOf(id);
    return ip === null ? [] : [{ ip, name: nameOf(plan, id) }];
  });
  return (
    <>
      <Ping
        key={aim?.ip ?? ''}
        first={aim?.ip ?? address.gateway}
        quick={[{ ip: address.gateway, name: WORDS.gateway }, ...known.slice(0, 4), { ip: WEBSITE.ip, name: WORDS.website }]}
        sent={studio.pings.filter((ping) => ping.from === device.id).slice(-3).reverse()}
        onPing={(to) => act(() => studio.ping(device.id, to))}
      />
      <Choice label={t(WORDS.pingPick)} value={aim?.id ?? ''} onChange={choose}>
        <option value="">{t(WORDS.usesPick)}</option>
        <DeviceOptions plan={plan} skip={device.id} boxes />
      </Choice>
    </>
  );
}

function HostCards({ device, ...tools }: Tools & { device: Device }) {
  const t = useT();
  const { studio, edit } = tools;
  const { plan } = studio;
  const colorOf = useColorOf(plan);
  const host = studio.hosts.get(device.id);
  const model = modelOf(device);
  const config = device.host;
  if (!host || !config) return null;
  const { address } = host;
  const nameOfMac = (mac: string) => {
    const owner = byMac(plan, mac);
    return owner ? textOf(owner.name) : null;
  };
  const suggest = address.state === 'bound' ? address : { ip: '192.168.1.', prefix: 24, gateway: '192.168.1.1', dns: '192.168.1.1' };
  const neighbours = [...host.neighbours.table];
  return (
    <>
      <Needs host={host} />
      <Uses {...tools} device={device} />
      <AddressCard address={address} mac={host.mac} colorOf={colorOf} nameOfMac={nameOfMac} />
      {model.ports.map(({ name }) => (
        <PortCard key={name} {...tools} port={`${device.id}:${name}`} />
      ))}
      {model.radio && <Wifi {...tools} device={device} />}
      <PingTool {...tools} device={device} />
      <AddressForm key={JSON.stringify(config.addressing)} sized current={config.addressing} suggest={suggest} onApply={(addressing) => edit((current) => patchHost(current, device.id, { addressing }))} />
      <Section title={t(WORDS.neighbours)} note={neighbours.length}>
        {() =>
          neighbours.length === 0 ? (
            <p>{t(WORDS.neighboursEmpty)}</p>
          ) : (
            <Some items={neighbours} limit={10}>
              {(some) => (
                <dl>
                  {some.map(([ip, mac]) => {
                    const owner = nameOfMac(mac);
                    return (
                      <Fact key={ip} name={ip}>
                        {mac}
                        {owner && <span className="block font-sans text-ink-mute">{t(owner)}</span>}
                      </Fact>
                    );
                  })}
                </dl>
              )}
            </Some>
          )
        }
      </Section>
    </>
  );
}

/** Who has a line at this provider, and with which address. */
function ProviderCards({ device, ...tools }: Tools & { device: Device }) {
  const t = useT();
  const { studio, onSelect } = tools;
  const { plan } = studio;
  const customers = [...new Set(cablesOf(plan, device.id).map((cable) => deviceOf(farPort(cable, device.id))))];
  return (
    <Block title={t(WORDS.customers)}>
      {customers.length === 0 && t(WORDS.customersEmpty)}
      <dl>
        {customers.map((id) => (
          <div key={id} className="flex items-baseline justify-between gap-3 py-0.5">
            <dt>
              <button type="button" className="text-left text-ink hover:text-fiber" onClick={() => onSelect(pick(id))}>
                {t(nameOf(plan, id))}
              </button>
            </dt>
            <dd className="font-mono text-xs text-ink">{studio.addressOf(id) ?? t(WORDS.noAddress)}</dd>
          </div>
        ))}
      </dl>
    </Block>
  );
}

function Depends({ studio, device, onSelect }: Tools & { device: Device }) {
  const t = useT();
  const { plan } = studio;
  const lost = useMemo(() => dependants(plan, device.id).filter((id) => id !== device.id), [plan, device.id]);
  const users = useMemo(() => plan.devices.filter((other) => other.host?.uses.includes(device.id)).map(({ id }) => id), [plan, device.id]);
  if (device.host && users.length === 0) return null;
  return (
    <Block title={t(WORDS.depends)}>
      <div className="space-y-1.5">
        {!device.host && <p>{lost.length === 0 ? t(WORDS.dependsNobody) : t(WORDS.dependsInternet, { count: lost.length })}</p>}
        {lost.length > 0 && <Names studio={studio} ids={lost} onSelect={onSelect} />}
        {users.length > 0 && <p>{t(WORDS.dependsUsers, { count: users.length })}</p>}
        {users.length > 0 && <Names studio={studio} ids={users} onSelect={onSelect} />}
      </div>
    </Block>
  );
}

function DevicePanel({ device, port, ...tools }: Tools & { device: Device; port?: PortRef }) {
  const t = useT();
  const { studio, held, edit, onSelect, onHold, onNotice } = tools;
  const { plan } = studio;
  const model = modelOf(device);
  const name = t(textOf(device.name));
  const power = studio.powerOf(device.id);
  const feeder = studio.poe.get(device.id);
  const ids = new Set([device.id]);
  const starved = device.on && model.draws !== undefined && power === 'off';

  const copy = () => {
    const made = copyDevices(plan, ids);
    edit(() => made.plan);
    onSelect(pick(made.ids[0]));
    if (made.loose > 0) onNotice(countNotice(WORDS.loose, made.loose));
  };
  return (
    <div className="space-y-3">
      <header>
        <h3 className="flex flex-wrap items-center gap-2 font-display text-[15px] font-semibold text-ink">
          {name}
          <Badge tone={power === 'on' ? 'good' : power === 'booting' ? 'warn' : 'bad'}>{t(starved ? WORDS.noPower : power === 'on' ? WORDS.on : power === 'booting' ? WORDS.booting : WORDS.off)}</Badge>
        </h3>
        <p className="mt-0.5 text-xs text-ink-mute">{t(model.name)}</p>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-dim">{t(model.what)}</p>
        {model.draws !== undefined && device.on && (feeder || starved) && (
          <p className={cx('mt-1 text-[13px] leading-relaxed', starved ? 'text-bad' : 'text-ink-dim')}>{feeder ? t(WORDS.fedBy, { port: t(portText(find(plan, deviceOf(feeder)), portName(feeder))) }) : t(WORDS.hungry, { watts: model.draws })}</p>
        )}
      </header>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => edit((current) => patchDevice(current, device.id, { on: !device.on }))}>
          {t(device.on ? WORDS.turnOff : WORDS.turnOn)}
        </Button>
        {model.ports.length > 1 && held === null && (
          <Button size="sm" onClick={() => onHold(device.id)}>
            {t(WORDS.newCable)}
          </Button>
        )}
        <Button size="sm" onClick={copy}>
          {t(WORDS.duplicate)}
        </Button>
        <Button
          size="sm"
          variant="danger"
          onClick={() => {
            edit((current) => removeDevices(current, ids));
            onSelect(NOTHING);
          }}
        >
          {t(WORDS.delete)}
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <DraftInput label={t(WORDS.name)} value={name} check={(text) => (text === '' ? WORDS.needsName : null)} onCommit={(text) => edit((current) => patchDevice(current, device.id, { name: text }))} />
        <AreaChoice plan={plan} ids={ids} label={t(WORDS.area)} words={{ none: WORDS.noArea, fresh: WORDS.newArea }} edit={edit} onSelect={onSelect} />
      </div>
      {device.host && <HostCards {...tools} device={device} />}
      {device.box && <BoxEditor {...tools} device={device} port={port} />}
      {model.kind === 'internet' && <ProviderCards {...tools} device={device} />}
      <Depends {...tools} device={device} />
    </div>
  );
}

const countNotice = (text: LocalizedText, count: number): LocalizedText => L(text.en.replace('{count}', String(count)), text.vi.replace('{count}', String(count)));

// --- Several devices ----------------------------------------------------------------------------------------

function ConnectAll({ studio, devices, edit, onNotice }: Tools & { devices: readonly Device[] }) {
  const t = useT();
  const { plan } = studio;
  const [wish, setWish] = useState('');
  const chosen = devices.map(({ id }) => id).join('|');
  // Whoever only knows Wi-Fi, or has its cable already, is not waiting for one.
  const waiting = devices.filter((device) => modelOf(device).ports.length > 0 && cablesOf(plan, device.id).length === 0).map(({ id }) => id);
  const alone = waiting.length === 1 ? waiting[0] : null;
  const targets = useMemo(() => {
    const own = new Set(chosen.split('|'));
    // A machine can only use a copper port, so the ones for fibre would be an empty promise.
    const copperOnly = plan.devices.some((device) => own.has(device.id) && device.host);
    // A switch may be one of the chosen: a frame drawn around ten computers often has theirs in it.
    return plan.devices.flatMap((device) => (device.box && device.model !== 'ap' && device.id !== alone ? [{ device, free: freeLanPorts(plan, device).filter(({ media }) => !copperOnly || media === 'copper').length }] : []));
  }, [plan, chosen, alone]);
  if (waiting.length === 0) return null;
  const target = targets.find(({ device }) => device.id === wish);
  const connect = () => {
    if (!target) return;
    const others = waiting.filter((id) => id !== target.device.id);
    const { plan: next, joined, refusal } = connectAll(plan, others, target.device.id);
    if (joined.length > 0) edit(() => next);
    const count = { count: joined.length, total: others.length };
    const line = L(t(WORDS.connected.en, count), t(WORDS.connected.vi, count));
    onNotice(refusal && L(`${line.en} ${refusal.en}`, `${line.vi} ${refusal.vi}`));
  };
  return (
    <Block title={t(WORDS.connectAll)}>
      {targets.length === 0 ? (
        t(WORDS.connectNobody)
      ) : (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Choice label={t(WORDS.connectAll)} hideLabel value={target ? wish : ''} onChange={setWish}>
              <option value="">{t(WORDS.connectPick)}</option>
              {targets.map(({ device, free }) => (
                <option key={device.id} value={device.id} disabled={free === 0}>
                  {t(WORDS.connectFree, { name: t(textOf(device.name)), count: free })}
                </option>
              ))}
            </Choice>
            <Button size="sm" variant="primary" disabled={!target} onClick={connect}>
              {t(WORDS.connectGo)}
            </Button>
          </div>
          <p className="mt-1.5 text-xs">{t(WORDS.connectNote)}</p>
        </>
      )}
    </Block>
  );
}

function ManyPanel({ devices, ...tools }: Tools & { devices: readonly Device[] }) {
  const t = useT();
  const { studio, edit, onSelect, onNotice } = tools;
  const { plan } = studio;
  const ids = new Set(devices.map(({ id }) => id));
  const vlan = sharedVlan(studio, devices);
  const power = (on: boolean) => edit((current) => ({ ...current, devices: current.devices.map((device) => (ids.has(device.id) && device.on !== on ? { ...device, on } : device)) }));
  const copy = () => {
    const made = copyDevices(plan, ids);
    edit(() => made.plan);
    onSelect({ kind: 'devices', ids: new Set(made.ids) });
    if (made.loose > 0) onNotice(countNotice(WORDS.loose, made.loose));
  };
  return (
    <div className="space-y-3">
      <h3 className="font-display text-[15px] font-semibold text-ink">{t(WORDS.chosen, { count: devices.length })}</h3>
      <div className="text-[13px] text-ink-dim">
        <Counts devices={devices} />
      </div>
      <ConnectAll {...tools} devices={devices} />
      <Block title={t(WORDS.intoVlan)}>
        <VlanChoice plan={plan} label={t(WORDS.intoVlan)} hideLabel value={vlan === null ? '' : String(vlan)} special={vlan === null ? [{ value: '', name: WORDS.vlanMixed }] : []} onChange={(next) => next !== '' && edit((current) => intoVlan(current, ids, Number(next)))} />
        <p className="mt-1.5 text-xs">{t(WORDS.intoVlanNote)}</p>
      </Block>
      {vlan !== null && <VlanHome studio={studio} vlan={vlan} edit={edit} />}
      <div className="border-t border-line pt-3">
        <AreaChoice plan={plan} ids={ids} label={t(WORDS.intoArea)} words={{ none: WORDS.noAreaMany, fresh: WORDS.newAreaMany }} edit={edit} onSelect={onSelect} />
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Button size="sm" onClick={() => power(true)}>
          {t(WORDS.allOn)}
        </Button>
        <Button size="sm" onClick={() => power(false)}>
          {t(WORDS.allOff)}
        </Button>
        <Button size="sm" onClick={copy}>
          {t(WORDS.duplicateAll)}
        </Button>
        <Button
          size="sm"
          variant="danger"
          onClick={() => {
            edit((current) => removeDevices(current, ids));
            onSelect(NOTHING);
          }}
        >
          {t(WORDS.deleteAll)}
        </Button>
      </div>
    </div>
  );
}

// --- A department ----------------------------------------------------------------------------------------------

function AreaPanel({ area, ...tools }: Tools & { area: Area }) {
  const t = useT();
  const group = useId();
  const { studio, edit, onSelect } = tools;
  const { plan } = studio;
  const members = membersOf(plan, area.id);
  const moods = members.filter((device) => device.host).map((device) => ({ id: device.id, mood: studio.moodOf(device.id) }));
  const people = moods.filter(({ mood }) => mood !== 'idle');
  const well = people.filter(({ mood }) => mood === 'good').length;
  const bad = people.filter(({ mood }) => mood === 'bad').map(({ id }) => id);
  const name = t(textOf(area.name));
  const setVlan = (next: string) => edit((current) => (next === 'none' ? patchArea(assignVlan(current, area.id, NATIVE_VLAN), area.id, { vlan: null }) : assignVlan(current, area.id, Number(next))));
  return (
    <div className="space-y-3">
      <header>
        <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold text-ink">
          <span className="h-3 w-3 flex-none rounded-full" style={{ background: area.color }} aria-hidden="true" />
          {name}
        </h3>
        {people.length > 0 && <p className={cx('mt-1 text-[13px]', well === people.length ? 'text-good' : bad.length > 0 ? 'text-warn' : 'text-ink-dim')}>{t(WORDS.working, { well, people: people.length })}</p>}
      </header>
      {bad.length > 0 && <Names studio={studio} ids={bad} onSelect={onSelect} />}
      <DraftInput label={t(WORDS.name)} value={name} check={(text) => (text === '' ? WORDS.needsName : null)} onCommit={(text) => edit((current) => patchArea(current, area.id, { name: text }))} />
      <VlanChoice plan={plan} label={t(WORDS.areaVlan)} value={area.vlan === null ? 'none' : String(area.vlan)} special={[{ value: 'none', name: WORDS.noVlan }]} onChange={setVlan} />
      <p className="text-xs leading-relaxed text-ink-dim">{t(WORDS.areaVlanNote)}</p>
      {area.vlan !== null && <VlanHome studio={studio} vlan={area.vlan} edit={edit} />}
      <fieldset>
        <legend className="mb-1 text-xs text-ink-mute">{t(WORDS.color)}</legend>
        <div className="flex flex-wrap gap-1.5">
          {AREA_COLORS.map((color, index) => (
            <label key={color} className="relative grid h-7 w-7 cursor-pointer place-items-center rounded-full border-2 border-transparent has-[:checked]:border-ink has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-fiber">
              <input type="radio" name={group} className="absolute inset-0 cursor-pointer opacity-0" aria-label={t(WORDS.colorNumber, { count: index + 1 })} checked={area.color === color} onChange={() => edit((current) => patchArea(current, area.id, { color }))} />
              <span className="h-5 w-5 rounded-full" style={{ background: color }} aria-hidden="true" />
            </label>
          ))}
        </div>
      </fieldset>
      <Block title={t(WORDS.members)}>
        {members.length === 0 ? (
          t(WORDS.membersEmpty)
        ) : (
          <>
            <Counts devices={members} />
            <Button size="sm" className="mt-2" onClick={() => onSelect({ kind: 'devices', ids: new Set(members.map(({ id }) => id)) })}>
              {t(WORDS.selectAll)}
            </Button>
          </>
        )}
      </Block>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Button
          size="sm"
          onClick={() => {
            const made = duplicateArea(plan, area.id);
            edit(() => made.plan);
            onSelect({ kind: 'area', id: made.id });
          }}
        >
          {t(WORDS.duplicateArea)}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            edit((current) => removeArea(current, area.id, false));
            onSelect(NOTHING);
          }}
        >
          {t(WORDS.removeFrame)}
        </Button>
        {members.length > 0 && (
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              edit((current) => removeArea(current, area.id, true));
              onSelect(NOTHING);
            }}
          >
            {t(WORDS.removeArea, { count: members.length })}
          </Button>
        )}
      </div>
    </div>
  );
}

// --- A cable --------------------------------------------------------------------------------------------------------

function CablePanel({ cable, ...tools }: Tools & { cable: Cable }) {
  const t = useT();
  const { studio, edit, onSelect } = tools;
  const ends = [cable.a, cable.b];
  const boxes = ends.every((port) => studio.boxes.has(deviceOf(port)));
  const [a, b] = ends.map((port) => studio.modeOf(port));
  const blocked = ends.some((port) => studio.lamp(port) === 'blocked');
  const single = typeof a === 'number' ? a : typeof b === 'number' ? b : null;
  const clash = !boxes || a === b || single === null ? null : a === 'trunk' || b === 'trunk' ? t(WORDS.cableTrunkMix, { vlan: single }) : typeof a === 'number' && typeof b === 'number' ? t(WORDS.cableVlanMix, { a, b }) : null;
  const up = studio.linkAt(cable.a)?.up === true;
  return (
    <div className="space-y-3">
      <header>
        <h3 className="font-display text-[15px] font-semibold text-ink">{t(WORDS.cable)}</h3>
        <p className="mt-0.5 text-xs text-ink-mute">{t(MEDIA_TEXT[cable.media])}</p>
        <p className={cx('mt-1 text-[13px] leading-relaxed', blocked || !up ? 'text-warn' : 'text-ink-dim')}>{t(!up ? WORDS.cableDown : blocked ? WORDS.cableBlocked : WORDS.cableUp)}</p>
        {clash && (
          <p className="mt-1 flex items-start gap-2 text-[13px] leading-relaxed text-warn">
            <Icon name="warn" size={15} className="mt-0.5 flex-none" />
            {clash}
          </p>
        )}
      </header>
      {ends.map((port) => (
        <PortCard key={port} {...tools} port={port} bare />
      ))}
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          edit((current) => unplug(current, cable.id));
          onSelect(NOTHING);
        }}
      >
        {t(WORDS.unplug)}
      </Button>
    </div>
  );
}

// --- Whatever was clicked ----------------------------------------------------------------------------------------------

function Holding({ held, target, ...tools }: Tools & { held: string; target: Device | null }) {
  const t = useT();
  const { studio, edit, onSelect, onHold, onNotice } = tools;
  const { plan } = studio;
  const from = held.includes(':') ? held : null;
  const holder = find(plan, from ? deviceOf(from) : held);
  const plug = (id: string) => {
    const attempt = join(plan, held, id);
    if ('refusal' in attempt) {
      onNotice(attempt.refusal);
      return;
    }
    edit(() => attempt.plan);
    onHold(null);
    onSelect({ kind: 'cable', id: attempt.cable.id });
  };
  return (
    <div className="mb-3 rounded-xl border border-mint/50 bg-mint/10 p-3 text-[13px] leading-relaxed text-ink">
      {t(WORDS.holding, { port: t(from ? portText(holder, portName(from)) : nameOf(plan, held)) })}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {target && target.id !== holder?.id && (
          <Button size="sm" variant="primary" onClick={() => plug(target.id)}>
            {t(WORDS.plugInto, { name: t(textOf(target.name)) })}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => onHold(null)}>
          {t(WORDS.putAway)}
        </Button>
      </div>
    </div>
  );
}

function Nothing({ studio, onSelect }: Tools) {
  const t = useT();
  const { bad } = studio.tally();
  return (
    <div className="space-y-3">
      <p className="text-[13px] leading-relaxed text-ink-dim">{t(WORDS.pick)}</p>
      {bad.length > 0 && (
        <Block title={t(WORDS.troubled)}>
          <Names studio={studio} ids={bad} limit={12} onSelect={onSelect} />
        </Block>
      )}
    </div>
  );
}

/** Everything there is to know about whatever was clicked, and everything that can be done with it. */
export function Inspector(props: InspectorProps) {
  const { studio, selection, held } = props;
  const { plan } = studio;
  // The selection may speak of something that was taken away a moment ago.
  const devices = selection.kind === 'devices' ? plan.devices.filter(({ id }) => selection.ids.has(id)) : [];
  const area = selection.kind === 'area' ? plan.areas.find(({ id }) => id === selection.id) : undefined;
  const cable = selection.kind === 'cable' ? plan.cables.find(({ id }) => id === selection.id) : undefined;
  const [device] = devices;
  return (
    <>
      {held !== null && <Holding {...props} held={held} target={devices.length === 1 ? device : null} />}
      {area ? (
        <AreaPanel key={area.id} {...props} area={area} />
      ) : cable ? (
        <CablePanel key={cable.id} {...props} cable={cable} />
      ) : devices.length > 1 ? (
        <ManyPanel {...props} devices={devices} />
      ) : device ? (
        <DevicePanel key={device.id} {...props} device={device} port={selection.kind === 'devices' ? selection.port : undefined} />
      ) : (
        <Nothing {...props} />
      )}
    </>
  );
}
