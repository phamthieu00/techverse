import { describe, expect, it } from 'vitest';
import { WEBSITE, type ModelId } from '../model/catalog';
import { addDevices, connect, connectDevices, giveVlan, moveDevices, patchBox, patchDevice, patchHost, removeDevices, rows, setInterface, setPortMode, unplug, type NewDevices } from '../model/edits';
import { cableAt, cablesOf, EMPTY, farPort, find, gatewayIn, macOf, type InterfaceKey, type Plan, type PortMode } from '../model/plan';
import { adviseOn, dependants } from './advice';
import { STORM_CAPACITY } from './box';
import { CAPACITY, running, Studio } from './studio';

/** A design under construction, which every step replaces. */
class Desk {
  plan: Plan = EMPTY;

  add(model: ModelId, extra: Partial<NewDevices> = {}): string {
    return this.many(model, 1, extra)[0];
  }

  many(model: ModelId, count: number, extra: Partial<NewDevices> = {}): string[] {
    const made = addDevices(this.plan, { model, at: rows(count, { x: 0, y: 0 }), ...extra });
    this.plan = made.plan;
    return made.ids;
  }

  /** Two devices, by whichever ports suit them. */
  join(a: string, ...others: string[]): this {
    for (const b of others) {
      const made = connectDevices(this.plan, a, b);
      if ('refusal' in made) throw new Error(made.refusal.en);
      this.plan = made.plan;
    }
    return this;
  }

  plug(a: string, b: string): this {
    const made = connect(this.plan, a as `${string}:${string}`, b as `${string}:${string}`);
    if ('refusal' in made) throw new Error(made.refusal.en);
    this.plan = made.plan;
    return this;
  }

  /** The switch port that a machine hangs on. */
  portOf(id: string): `${string}:${string}` {
    return farPort(cablesOf(this.plan, id)[0], id);
  }

  mode(id: string, mode: PortMode): this {
    this.plan = setPortMode(this.plan, this.portOf(id), mode);
    return this;
  }

  edit(change: (plan: Plan) => Plan): this {
    this.plan = change(this.plan);
    return this;
  }
}

const state = (studio: Studio, id: string, need = 'internet') => studio.hosts.get(id)?.needs.find((status) => status.need.id === need)?.state;
const why = (studio: Studio, id: string, need = 'internet') => studio.hosts.get(id)?.needs.find((status) => status.need.id === need)?.why;
const ip = (studio: Studio, id: string) => studio.addressOf(id) ?? studio.hosts.get(id)?.address.state;
const advice = (studio: Studio) => adviseOn(studio).map(({ id }) => id);
const uses = (id: string, ...targets: string[]) => (plan: Plan) => patchHost(plan, id, { uses: targets });

/** Runs for a while and reports every moment at which one of these needs did not work. */
function watch(studio: Studio, ms: number, needs: [string, string][]): string[] {
  const trouble: string[] = [];
  for (let passed = 0; passed < ms; passed += 100) {
    studio.advance(100);
    for (const [id, need] of needs) if (state(studio, id, need) !== 'ok') trouble.push(`${studio.now} ${id}.${need}`);
  }
  return trouble;
}

/** internet, router, a switch with 24 ports and some computers. */
function office(pcs = 2): { desk: Desk; line: string; router: string; hub: string; people: string[] } {
  const desk = new Desk();
  const [line, router, hub] = [desk.add('internet'), desk.add('router'), desk.add('switch-24')];
  desk.join(line, router).join(router, hub);
  const people = desk.many('pc', pcs);
  desk.join(hub, ...people);
  return { desk, line, router, hub, people };
}

describe('at home', () => {
  it('brings a laptop on the Wi-Fi of a router to the internet', () => {
    const desk = new Desk();
    const [line, home, laptop] = [desk.add('internet'), desk.add('wifi-router'), desk.add('laptop')];
    const studio = running(desk.join(line, home).plan);
    expect(ip(studio, home)).toBe('203.0.113.10');
    expect(ip(studio, laptop)).toBe('192.168.1.20');
    expect(studio.wifiOf(laptop)).toEqual({ ap: home, ssid: 'Office' });
    expect(studio.linkAt(`${home}:air/${laptop}`)?.id).toBe(`air~${laptop}`);
    expect(studio.moodOf(laptop)).toBe('good');
    expect(studio.allWell()).toBe(true);
    expect(studio.tally()).toEqual({ people: 1, well: 1, bad: [] });
  });

  it('hides private addresses behind the public one', () => {
    const { desk, router, people } = office(1);
    const studio = running(desk.plan);
    const outside = new Set<string>();
    const inside = new Set<string>();
    for (let step = 0; step < 600; step += 1) {
      studio.advance(50);
      for (const { frame, link } of studio.flights) {
        if (frame.packet.kind !== 'ip' || frame.packet.app !== 'web') continue;
        (link.a.startsWith('d1:') || link.b.startsWith('d1:') ? outside : inside).add(frame.packet.op === 'ask' ? frame.packet.src : frame.packet.dst);
      }
    }
    expect([...outside]).toEqual(['203.0.113.10']);
    expect([...inside]).toEqual([ip(studio, people[0])]);
    const connection = [...(studio.boxes.get(router)?.connections.values() ?? [])].at(-1);
    expect(connection).toMatchObject({ src: ip(studio, people[0]), dst: WEBSITE.ip, from: 'vlan:1', to: 'port:wan1' });
    expect(connection?.port).toBeGreaterThanOrEqual(49_152);
  });

  it('without NAT the packets go out and nothing ever comes back', () => {
    const { desk, line, router, people } = office(1);
    // The WAN port is not marked as outside, so the private address stays on the packet.
    desk.edit((plan) => setInterface(plan, router, { key: 'port:wan1', address: { mode: 'static', ip: '203.0.113.99', prefix: 24 } }));
    desk.edit((plan) => patchBox(plan, router, { routes: [{ to: '0.0.0.0/0', via: '203.0.113.1' }] }));
    const studio = new Studio(desk.plan);
    studio.advance(60_000);
    expect(state(studio, people[0])).toBe('bad');
    studio.ping(people[0], WEBSITE.ip);
    studio.advance(12_000);
    expect(studio.pings.at(-1)).toMatchObject({ state: 'lost', why: 'silence' });
    expect(studio.log.some((entry) => entry.device === line && entry.text.en.includes('private address'))).toBe(true);
  });

  it('says why when the line is dead, and recovers', () => {
    const { desk, line, people } = office(1);
    const studio = running(desk.plan);
    studio.apply(patchDevice(desk.plan, line, { on: false }));
    studio.advance(20_000);
    expect(why(studio, people[0])).toBe('no-way-out');
    studio.apply(patchDevice(studio.plan, line, { on: true }));
    studio.advance(40_000);
    expect(studio.allWell()).toBe(true);
  });

  it('gives every provider public addresses of its own', () => {
    const desk = new Desk();
    const lines = desk.many('internet', 3);
    const routers = desk.many('router', 3);
    lines.forEach((line, index) => desk.join(line, routers[index]));
    const studio = running(desk.plan);
    expect(routers.map((id) => ip(studio, id))).toEqual(['203.0.113.10', '192.0.2.10', '198.18.0.10']);
  });

  it('works with a router behind a router, one way only', () => {
    const { desk, router, hub, people } = office(1);
    const [home, server, laptop] = [desk.add('wifi-router'), desk.add('server'), desk.add('laptop')];
    desk.join(hub, server).plug(`${home}:wan`, `${hub}:20`);
    desk.edit(uses(laptop, 'internet', server)).edit(uses(people[0], 'internet', laptop));
    const studio = running(desk.plan, 60_000);
    expect(ip(studio, home)).toMatch(/^192\.168\.1\./);
    expect(ip(studio, laptop)).toMatch(/^192\.168\.2\./);
    expect([state(studio, laptop), state(studio, laptop, server), state(studio, people[0])]).toEqual(['ok', 'ok', 'ok']);
    expect(state(studio, people[0], laptop)).toBe('bad');
    expect(studio.boxes.get(router)?.publicIp).toBe('203.0.113.10');
    expect(studio.boxes.get(home)?.publicIp).toBeNull();
  });

  it('answers pings of machines and routers, by address and by name', () => {
    const { desk, router, people } = office(1);
    const studio = running(desk.plan);
    const ping = (from: string, to: string) => {
      studio.ping(from, to);
      studio.advance(12_000);
      return studio.pings.at(-1);
    };
    expect(ping(people[0], '192.168.1.1')?.state).toBe('ok');
    expect(ping(people[0], WEBSITE.name)?.state).toBe('ok');
    expect(ping(people[0], 'nobody.example')).toMatchObject({ state: 'lost', why: 'dns' });
    expect(ping(people[0], '192.168.1.99')).toMatchObject({ state: 'lost', why: 'neighbour' });
    expect(ping(router, ip(studio, people[0]) ?? '')?.state).toBe('ok');
    expect(ping(router, WEBSITE.ip)?.state).toBe('ok');
    expect(ping(router, '10.1.2.3')).toMatchObject({ state: 'lost', why: 'no-way-out' });
  });
});

describe('VLANs', () => {
  function twoDepartments() {
    const { desk, router, hub, people, line } = office(4);
    desk.edit((plan) => giveVlan(giveVlan(plan, router, 10), router, 20));
    for (const id of people.slice(0, 2)) desk.mode(id, 10);
    for (const id of people.slice(2)) desk.mode(id, 20);
    return { desk, router, hub, people, line };
  }

  it('carries two of them over one trunk, and the router joins them', () => {
    const { desk, router, hub, people } = twoDepartments();
    desk.edit(uses(people[0], 'internet', people[3]));
    const studio = running(desk.plan);
    expect(ip(studio, people[0])).toMatch(/^192\.168\.10\.2\d$/);
    expect(ip(studio, people[3])).toMatch(/^192\.168\.20\.2\d$/);
    expect(studio.modeOf(cableAt(desk.plan, `${hub}:1`)?.b ?? '')).toBeUndefined();
    expect(studio.modeOf(farPort(cablesOf(desk.plan, router)[1], router))).toBe('trunk');
    expect(studio.allWell()).toBe(true);
    const keys = [...(studio.boxes.get(hub)?.macTable.keys() ?? [])];
    expect(keys).toContain(`10/${macOf(people[0])}`);
    expect(keys).not.toContain(`20/${macOf(people[0])}`);
  });

  it('keeps guests away from the office with one rule', () => {
    const { desk, router, people } = twoDepartments();
    desk.edit(uses(people[2], 'internet', people[0]));
    desk.edit(uses(people[0], 'internet', people[2]));
    desk.edit((plan) => patchBox(plan, router, { rules: [{ from: '192.168.20.0/24', to: '192.168.10.0/24', app: 'any', allow: false }] }));
    const studio = new Studio(desk.plan);
    studio.advance(60_000);
    expect(state(studio, people[2], people[0])).toBe('bad');
    expect(why(studio, people[2], people[0])).toBe('silence');
    expect(state(studio, people[2])).toBe('ok');
    // The answer to a question from the office may pass, although it comes from the guests.
    expect(state(studio, people[0], people[2])).toBe('ok');
    expect(studio.log.some((entry) => entry.device === router && entry.text.en.startsWith('Blocked'))).toBe(true);
  });

  it('moves one machine to another VLAN and leaves the rest alone', () => {
    const { desk, people } = twoDepartments();
    const studio = running(desk.plan);
    studio.apply(setPortMode(desk.plan, desk.portOf(people[0]), 20));
    expect(state(studio, people[0])).toBe('bad');
    const others: [string, string][] = people.slice(1).map((id) => [id, 'internet']);
    expect(watch(studio, 30_000, others)).toEqual([]);
    expect(ip(studio, people[0])).toMatch(/^192\.168\.20\./);
    expect(state(studio, people[0])).toBe('ok');
  });

  it('notices a VLAN where nobody hands out addresses, and can repair it', () => {
    const { desk, people } = office(2);
    desk.mode(people[1], 30);
    const studio = running(desk.plan);
    expect(studio.hosts.get(people[1])?.address.state).toBe('self');
    expect(studio.moodOf(people[1])).toBe('bad');
    const found = adviseOn(studio).find(({ id }) => id.startsWith('dhcp-'));
    expect(found?.text.en).toContain('VLAN 30');
    expect(found?.devices).toContain(people[1]);
    studio.apply(found?.fix?.apply(studio.plan) ?? studio.plan);
    studio.advance(40_000);
    expect(ip(studio, people[1])).toMatch(/^192\.168\.30\./);
    expect(studio.allWell()).toBe(true);
    expect(adviseOn(studio)).toEqual([]);
  });

  it('shows two ends of a cable that disagree', () => {
    const { desk, router } = office(1);
    desk.edit((plan) => setPortMode(plan, farPort(cablesOf(plan, router)[1], router), 40));
    expect(advice(new Studio(desk.plan))).toContain(`mismatch-${cablesOf(desk.plan, router)[1].id}`);
  });
});

describe('Wi-Fi', () => {
  function radio() {
    const { desk, router, hub, line } = office(0);
    desk.edit((plan) => giveVlan(plan, router, 50));
    const ap = desk.add('ap', { box: { ssids: [{ name: 'Staff', vlan: 1 }, { name: 'Guests', vlan: 50 }] } });
    desk.join(hub, ap);
    const staff = desk.add('laptop', { at: [{ x: 100, y: 0 }], host: { ssid: 'Staff' } });
    const guest = desk.add('mobile', { at: [{ x: 0, y: 100 }], host: { ssid: 'Guests' } });
    const anybody = desk.add('mobile', { at: [{ x: 0, y: 200 }] });
    return { desk, router, hub, ap, staff, guest, anybody, line };
  }

  it('offers two networks through one cable', () => {
    const { desk, ap, staff, guest, anybody } = radio();
    const studio = running(desk.plan);
    expect(ip(studio, staff)).toMatch(/^192\.168\.1\./);
    expect(ip(studio, guest)).toMatch(/^192\.168\.50\./);
    expect(studio.wifiOf(anybody)).toEqual({ ap, ssid: 'Staff' });
    expect(studio.modeOf(`${ap}:air/${guest}`)).toBe(50);
    expect(studio.modeOf(`${ap}:eth0`)).toBe('trunk');
    expect(studio.allWell()).toBe(true);
  });

  it('is left by whoever walks away, and joined again nearer to another access point', () => {
    const { desk, hub, staff } = radio();
    const far = desk.add('ap', { at: [{ x: 1200, y: 0 }], box: { ssids: [{ name: 'Staff', vlan: 1 }] } });
    desk.join(hub, far);
    const studio = running(desk.plan);
    studio.apply(moveDevices(studio.plan, new Set([staff]), 500, 0));
    expect(studio.wifiOf(staff)).toBeNull();
    expect(why(studio, staff)).toBe('link');
    expect(advice(studio)).toContain('no-wifi');
    studio.apply(moveDevices(studio.plan, new Set([staff]), 500, 0));
    studio.advance(20_000);
    expect(studio.wifiOf(staff)?.ap).toBe(far);
    expect(state(studio, staff)).toBe('ok');
  });

  it('gives way to a cable', () => {
    const { desk, hub, staff } = radio();
    const studio = running(desk.join(hub, staff).plan);
    expect(studio.wifiOf(staff)).toBeNull();
    expect(studio.isUp(`${staff}:eth0`)).toBe(true);
    expect(state(studio, staff)).toBe('ok');
  });
});

describe('Power over Ethernet', () => {
  it('feeds the first ports until the budget is spent', () => {
    const { desk, hub } = office(0);
    // 16 access points take 240 of 250 W, so there is no room for a seventeenth, but there is for one camera.
    const aps = desk.many('ap', 17);
    desk.join(hub, ...aps);
    const camera = desk.add('camera');
    desk.join(hub, camera);
    const studio = running(desk.plan);
    expect(studio.powerOf(aps[15])).toBe('on');
    expect(studio.powerOf(aps[16])).toBe('off');
    expect(studio.powerOf(camera)).toBe('on');
    expect(studio.poeLoad(hub)).toBe(248);
    expect(advice(studio)[0]).toBe(`poe-${hub}`);
    studio.apply(removeDevices(studio.plan, new Set([aps[0]])));
    studio.advance(10_000);
    expect(studio.powerOf(aps[16])).toBe('on');
    expect(advice(studio)).not.toContain(`poe-${hub}`);
  });

  it('does not come out of a switch without it', () => {
    const { desk, router } = office(0);
    const [small, phone] = [desk.add('switch-8'), desk.add('phone')];
    const studio = running(desk.join(router, small).join(small, phone).plan);
    expect(studio.powerOf(phone)).toBe('off');
    expect(studio.moodOf(phone)).toBe('bad');
    expect(why(studio, phone)).toBe('power');
    expect(advice(studio)[0]).toBe('no-poe');
  });
});

describe('handing out addresses', () => {
  const range = (plan: Plan, router: string, last: string) => {
    const known = find(plan, router)?.box?.interfaces.find((entry) => entry.key === 'vlan:1');
    return known ? setInterface(plan, router, { ...known, dhcp: { first: '192.168.1.20', last, dns: '' } }) : plan;
  };

  it('stops when the range is used up, and goes on when it grows', () => {
    const { desk, router, people } = office(5);
    const studio = running(range(desk.plan, router, '192.168.1.22'), 60_000);
    const lucky = people.filter((id) => state(studio, id) === 'ok');
    expect(lucky).toHaveLength(3);
    expect(studio.tally()).toMatchObject({ people: 5, well: 3 });
    expect(advice(studio)[0]).toMatch(/^range-/);
    const before = lucky.map((id) => ip(studio, id));
    studio.apply(range(studio.plan, router, '192.168.1.60'));
    // Nobody who had an address notices anything.
    expect(watch(studio, 60_000, lucky.map((id) => [id, 'internet']))).toEqual([]);
    expect(lucky.map((id) => ip(studio, id))).toEqual(before);
    expect(studio.allWell()).toBe(true);
    expect(new Set(people.map((id) => ip(studio, id))).size).toBe(5);
  });

  it('gives the address of a machine that was taken away to the next one', () => {
    const { desk, router, hub, people } = office(3);
    const studio = running(range(desk.plan, router, '192.168.1.22'));
    expect(studio.allWell()).toBe(true);
    desk.plan = removeDevices(studio.plan, new Set([people[1]]));
    const next = desk.add('pc');
    studio.apply(desk.join(hub, next).plan);
    studio.advance(30_000);
    expect(studio.allWell()).toBe(true);
  });

  it('takes an address back when its owner has not been heard of for long', () => {
    const { desk, router, hub, people } = office(2);
    const studio = running(range(desk.plan, router, '192.168.1.21'));
    expect(studio.allWell()).toBe(true);
    desk.plan = patchDevice(studio.plan, people[0], { on: false });
    const next = desk.add('pc');
    studio.apply(desk.join(hub, next).plan);
    studio.advance(20_000);
    expect(state(studio, next)).not.toBe('ok');
    studio.advance(100_000);
    expect(state(studio, next)).toBe('ok');
    expect(state(studio, people[1])).toBe('ok');
  });

  it('does not hand out an address that somebody has typed in meanwhile', () => {
    const { desk, people } = office(2);
    const studio = running(desk.plan);
    const wish = ip(studio, people[0]) ?? '';
    studio.apply(patchDevice(studio.plan, people[0], { on: false }));
    studio.apply(patchHost(studio.plan, people[1], { addressing: { mode: 'static', ip: wish, prefix: 24, gateway: '192.168.1.1', dns: '192.168.1.1' } }));
    studio.advance(20_000);
    expect(ip(studio, people[1])).toBe(wish);
    studio.apply(patchDevice(studio.plan, people[0], { on: true }));
    studio.advance(30_000);
    expect(ip(studio, people[0])).not.toBe(wish);
    expect(studio.allWell()).toBe(true);
    expect(advice(studio)).toEqual([]);
  });

  it('moves everybody to the new network when the router gets another address', () => {
    const { desk, router, people } = office(3);
    const studio = running(desk.plan);
    studio.apply(setInterface(studio.plan, router, gatewayIn('10.9.9', 'vlan:1')));
    studio.advance(60_000);
    for (const id of people) expect(ip(studio, id)).toMatch(/^10\.9\.9\./);
    expect(studio.allWell()).toBe(true);
  });
});

describe('changes while everybody is working', () => {
  function busy() {
    const { desk, router, hub, people, line } = office(4);
    const server = desk.add('server');
    desk.join(hub, server);
    desk.edit((plan) => giveVlan(plan, router, 20)).mode(server, 20);
    for (const id of people) desk.edit(uses(id, 'internet', server));
    const studio = running(desk.plan);
    const needs = people.flatMap((id): [string, string][] => [[id, 'internet'], [id, server]]);
    expect(studio.allWell()).toBe(true);
    return { desk, router, hub, people, line, server, studio, needs };
  }

  it('swaps the DHCP settings of a network without touching its address', () => {
    const { studio, router, needs, people } = busy();
    const leg = studio.boxes.get(router)?.legs.get('vlan:1');
    const spec = find(studio.plan, router)?.box?.interfaces.find((entry) => entry.key === 'vlan:1');
    if (!spec) throw new Error('no address');
    const before = people.map((id) => ip(studio, id));
    const known = leg?.neighbours.table.size;
    studio.apply(setInterface(studio.plan, router, { ...spec, dhcp: { first: '192.168.1.10', last: '192.168.1.99', dns: '192.168.1.1' } }));
    expect(studio.boxes.get(router)?.legs.get('vlan:1')).toBe(leg);
    expect(leg?.neighbours.table.size).toBe(known);
    expect(watch(studio, 60_000, needs)).toEqual([]);
    expect(people.map((id) => ip(studio, id))).toEqual(before);
    // Off for a moment and on again: whoever had an address still has it.
    studio.apply(setInterface(studio.plan, router, { ...spec, dhcp: undefined }));
    expect(watch(studio, 20_000, needs)).toEqual([]);
    studio.apply(setInterface(studio.plan, router, spec));
    expect(watch(studio, 60_000, needs)).toEqual([]);
    expect(people.map((id) => ip(studio, id))).toEqual(before);
  });

  it('takes in rules, routes, tunnels, OSPF and new Wi-Fi names while running', () => {
    const { studio, router, needs, server } = busy();
    const changes: ((plan: Plan) => Plan)[] = [
      (plan) => patchBox(plan, router, { rules: [{ from: '192.168.1.0/24', to: '192.168.20.0/24', app: 'any', allow: true }, { from: 'any', to: 'internet', app: 'any', allow: true }, { from: 'any', to: 'any', app: 'any', allow: false }] }),
      (plan) => patchBox(plan, router, { routes: [{ to: '10.77.0.0/16', via: '192.168.1.77' }] }),
      (plan) => patchBox(plan, router, { tunnels: [{ peer: 'd999', networks: ['10.78.0.0/16'] }] }),
      (plan) => patchBox(plan, router, { ospf: false }),
      (plan) => patchBox(plan, router, { ospf: true }),
    ];
    for (const change of changes) {
      studio.apply(change(studio.plan));
      expect(watch(studio, 60_000, needs)).toEqual([]);
    }
    // A rule that forbids something ends it.
    studio.apply(patchBox(studio.plan, router, { rules: [{ from: 'any', to: '192.168.20.0/24', app: 'any', allow: false }] }));
    studio.advance(30_000);
    expect(needs.every(([id, need]) => state(studio, id, need) === (need === server ? 'bad' : 'ok'))).toBe(true);
  });

  it('keeps the people on a Wi-Fi when another name is added to it', () => {
    const desk = new Desk();
    const [line, home, laptop] = [desk.add('internet'), desk.add('wifi-router'), desk.add('laptop')];
    const studio = running(desk.join(line, home).plan);
    studio.apply(patchBox(studio.plan, home, { ssids: [{ name: 'Office', vlan: 1 }, { name: 'Guests', vlan: 1 }] }));
    expect(watch(studio, 60_000, [[laptop, 'internet']])).toEqual([]);
  });

  it('adds, renames and moves things without disturbing anybody', () => {
    const { desk, studio, hub, needs, people } = busy();
    desk.plan = moveDevices(patchDevice(studio.plan, people[0], { name: 'Lan' }), new Set(people), 40, 0);
    const hosts = people.map((id) => studio.hosts.get(id));
    const more = desk.many('pc', 6);
    studio.apply(desk.join(hub, ...more).plan);
    expect(people.map((id) => studio.hosts.get(id))).toEqual(hosts);
    expect(watch(studio, 40_000, needs)).toEqual([]);
    expect(studio.allWell()).toBe(true);
    studio.apply(removeDevices(studio.plan, new Set(more)));
    expect(watch(studio, 40_000, needs)).toEqual([]);
  });

  it('follows a change of work', () => {
    const { studio, people, server } = busy();
    studio.apply(uses(people[0], server)(studio.plan));
    expect(studio.hosts.get(people[0])?.needs.map(({ need }) => need.id)).toEqual([server]);
    studio.advance(10_000);
    expect(state(studio, people[0], server)).toBe('ok');
    expect(studio.hosts.get(people[0])?.needs[0].need.app).toBe('web');
  });
});

describe('circles', () => {
  function ring(stp: boolean) {
    const { desk, hub, people, router } = office(2);
    const [second, third] = desk.many('switch-24', 2);
    desk.join(hub, second).join(second, third).join(third, hub);
    for (const id of [hub, second, third, router]) desk.edit((plan) => patchBox(plan, id, { stp }));
    return { desk, hub, second, third, people };
  }

  it('are cut by Spanning Tree, and the spare way opens when it is needed', () => {
    const { desk, hub, second, third } = ring(true);
    const pc = desk.add('pc');
    desk.join(third, pc);
    const studio = running(desk.plan);
    const lamps = () => studio.plan.cables.flatMap(({ a, b }) => [studio.lamp(a), studio.lamp(b)]).filter((lamp) => lamp === 'blocked').length;
    expect(lamps()).toBe(1);
    expect(studio.storming).toBe(false);
    expect(studio.allWell()).toBe(true);
    const direct = cablesOf(studio.plan, hub).find((cable) => farPort(cable, hub).startsWith(`${third}:`));
    studio.apply(unplug(studio.plan, direct?.id ?? ''));
    studio.advance(20_000);
    expect(lamps()).toBe(0);
    expect(studio.allWell()).toBe(true);
    expect(studio.boxes.get(third)?.macTable.get(`1/${macOf(second)}`)).toBeUndefined();
  });

  it('drown everybody without it, and the advice stops the storm', () => {
    const { desk, people } = ring(false);
    const studio = new Studio(desk.plan);
    studio.advance(40_000);
    expect(studio.storming).toBe(true);
    let most = 0;
    for (let step = 0; step < 200; step += 1) {
      studio.advance(50);
      most = Math.max(most, studio.flights.size);
    }
    expect(most).toBeGreaterThan(60);
    expect(most).toBeLessThanOrEqual(STORM_CAPACITY * studio.boxes.size + 20);
    expect(most).toBeLessThan(CAPACITY);
    expect(state(studio, people[0])).not.toBe('ok');
    const [first] = adviseOn(studio);
    expect(first.id).toBe('circle');
    studio.apply(first.fix?.apply(studio.plan) ?? studio.plan);
    studio.advance(60_000);
    expect(studio.storming).toBe(false);
    expect(studio.allWell()).toBe(true);
    expect(advice(studio)).toEqual([]);
  });

  it('are not suspected where none is', () => {
    const { desk } = office(3);
    const studio = new Studio(desk.plan);
    for (let step = 0; step < 600; step += 1) {
      studio.advance(100);
      expect(studio.storming).toBe(false);
    }
  });
});

describe('routing', () => {
  /** Three routers, each joined to both others, with the internet at the first one. */
  function triangle() {
    const desk = new Desk();
    const line = desk.add('internet');
    const routers = desk.many('router', 3);
    desk.join(line, routers[0]).join(routers[0], routers[1]).join(routers[1], routers[2]).join(routers[2], routers[0]);
    const people = routers.map((router) => {
      const [hub, pc] = [desk.add('switch-8'), desk.add('pc')];
      desk.join(router, hub).join(hub, pc);
      return pc;
    });
    return { desk, line, routers, people };
  }
  const route = (studio: Studio, id: string, to: string) => studio.boxes.get(id)?.routes().find((entry) => entry.to === to);

  it('is learned by OSPF, and finds a way around a cable that was cut', () => {
    const { desk, routers, people } = triangle();
    desk.edit(uses(people[2], 'internet', people[1]));
    const studio = running(desk.plan, 60_000);
    expect(studio.boxes.get(routers[0])?.ospfNeighbours().map(({ id }) => id).sort()).toEqual([routers[1], routers[2]]);
    expect(route(studio, routers[2], '192.168.2.0/24')).toMatchObject({ source: 'ospf' });
    expect(route(studio, routers[2], '0.0.0.0/0')).toMatchObject({ source: 'ospf' });
    expect(route(studio, routers[0], '0.0.0.0/0')).toMatchObject({ source: 'provider', via: '203.0.113.1' });
    expect(studio.allWell()).toBe(true);
    const direct = cablesOf(studio.plan, routers[2]).find((cable) => farPort(cable, routers[2]).startsWith(`${routers[0]}:`));
    const old = route(studio, routers[2], '0.0.0.0/0')?.via;
    studio.apply(unplug(studio.plan, direct?.id ?? ''));
    studio.advance(10_000);
    expect(route(studio, routers[2], '0.0.0.0/0')?.via).not.toBe(old);
    studio.advance(30_000);
    expect(studio.allWell()).toBe(true);
  });

  it('notices a router that has fallen silent behind a switch', () => {
    const desk = new Desk();
    const hub = desk.add('switch-8');
    const cores = desk.many('l3-switch', 2);
    desk.join(hub, ...cores);
    cores.forEach((core, index) => desk.edit((plan) => patchBox(plan, core, { interfaces: [{ key: 'vlan:1', address: { mode: 'static', ip: `10.0.0.${index + 1}`, prefix: 24 } }, { key: 'vlan:9', address: { mode: 'static', ip: `10.9.${index}.1`, prefix: 24 } }] })));
    const studio = running(desk.plan);
    expect(route(studio, cores[0], '10.9.1.0/24')).toEqual({ to: '10.9.1.0/24', source: 'ospf', via: '10.0.0.2', through: 'vlan:1' });
    studio.apply(patchDevice(studio.plan, cores[1], { on: false }));
    expect(route(studio, cores[0], '10.9.1.0/24')).toBeDefined();
    studio.advance(9000);
    expect(route(studio, cores[0], '10.9.1.0/24')).toBeUndefined();
    studio.apply(patchDevice(studio.plan, cores[1], { on: true }));
    studio.advance(20_000);
    expect(route(studio, cores[0], '10.9.1.0/24')).toBeDefined();
  });

  it('works with ways typed in by hand, and only when both directions are known', () => {
    const { desk, routers, people } = triangle();
    for (const id of routers) desk.edit((plan) => patchBox(plan, id, { ospf: false }));
    desk.edit(uses(people[2], people[1]));
    const address = (id: string, key: InterfaceKey) => {
      const found = find(desk.plan, id)?.box?.interfaces.find((entry) => entry.key === key)?.address;
      return found?.mode === 'static' ? found.ip : '';
    };
    const line = cablesOf(desk.plan, routers[2]).find((cable) => farPort(cable, routers[2]).startsWith(`${routers[1]}:`));
    if (!line) throw new Error('no line');
    const [there, here] = [farPort(line, routers[2]), farPort(line, routers[1])];
    const studio = running(patchBox(desk.plan, routers[2], { routes: [{ to: '192.168.2.0/24', via: address(routers[1], `port:${there.split(':')[1]}`) }] }));
    expect(route(studio, routers[2], '192.168.2.0/24')?.source).toBe('static');
    expect(why(studio, people[2], people[1])).toBe('silence');
    studio.apply(patchBox(studio.plan, routers[1], { routes: [{ to: '192.168.3.0/24', via: address(routers[2], `port:${here.split(':')[1]}`) }] }));
    studio.advance(30_000);
    expect(state(studio, people[2], people[1])).toBe('ok');
  });

  it('ends a packet that two routers send back and forth', () => {
    const desk = new Desk();
    const routers = desk.many('router', 2);
    desk.join(routers[0], routers[1]);
    const pc = desk.add('pc');
    desk.join(routers[0], pc);
    // The second one also knows the way back to the computer, or nobody could tell it what has happened.
    routers.forEach((id, index) => desk.edit((plan) => patchBox(plan, id, { ospf: false, routes: ['10.99.0.0/16', ...(index === 1 ? ['192.168.1.0/24'] : [])].map((to) => ({ to, via: `10.255.0.${2 - index}` })) })));
    const studio = running(desk.plan);
    studio.ping(pc, '10.99.0.1');
    studio.advance(8000);
    expect(studio.pings.at(-1)).toMatchObject({ state: 'lost', why: 'loop' });
    expect([...studio.flights].every(({ frame }) => frame.packet.kind !== 'ip' || frame.packet.dst !== '10.99.0.1')).toBe(true);
  });

  it('lets a core switch route between VLANs, with a router as the way out', () => {
    const { desk, router, line } = office(0);
    const core = desk.add('l3-switch');
    desk.join(router, core);
    desk.edit((plan) => patchBox(plan, core, { interfaces: [{ key: 'vlan:1', address: { mode: 'static', ip: '192.168.1.2', prefix: 24 } }] }));
    desk.edit((plan) => giveVlan(giveVlan(plan, core, 10), core, 20));
    const people = desk.many('pc', 2);
    desk.join(core, ...people).mode(people[0], 10).mode(people[1], 20);
    desk.edit(uses(people[0], 'internet', people[1]));
    const studio = running(desk.plan, 60_000);
    expect(route(studio, core, '0.0.0.0/0')).toMatchObject({ source: 'ospf', via: '192.168.1.1' });
    expect(route(studio, router, '192.168.20.0/24')).toMatchObject({ source: 'ospf', via: '192.168.1.2' });
    expect(studio.allWell()).toBe(true);
    expect(dependants(desk.plan, core).sort()).toEqual([...people].sort());
    expect(dependants(desk.plan, line)).toContain(core);
  });
});

describe('two sites', () => {
  function sites(model: ModelId = 'router') {
    const desk = new Desk();
    const lines = desk.many('internet', 2);
    const routers = [desk.add(model), desk.add('router')];
    const people = routers.map((router, index) => {
      const pc = desk.add('pc');
      desk.join(lines[index], router).join(router, pc);
      return pc;
    });
    const server = desk.add('server');
    desk.join(routers[0], server);
    desk.edit(uses(people[1], 'internet', server));
    const tunnel = (from: number, network: string) => (plan: Plan) => patchBox(plan, routers[from], { tunnels: [{ peer: routers[1 - from], networks: [network] }] });
    return { desk, routers, people, server, tunnel };
  }

  it('do not know each other without a tunnel, and work as one with it', () => {
    const { desk, routers, people, server, tunnel } = sites();
    const studio = running(desk.plan);
    expect(state(studio, people[1])).toBe('ok');
    expect(why(studio, people[1], server)).toBe('no-way-out');
    studio.apply(tunnel(1, '192.168.1.0/24')(studio.plan));
    studio.advance(30_000);
    expect(studio.boxes.get(routers[1])?.tunnelState(routers[0])).toBe('one-sided');
    expect(studio.boxes.get(routers[1])?.routes()).toContainEqual({ to: '192.168.1.0/24', source: 'tunnel', via: null, through: routers[0] });
    expect(why(studio, people[1], server)).toBe('silence');
    expect(advice(studio)).toContain(`tunnel-${routers[1]}-${routers[0]}`);
    studio.apply(tunnel(0, '192.168.2.0/24')(studio.plan));
    let wrapped = 0;
    for (let step = 0; step < 300; step += 1) {
      studio.advance(100);
      for (const { frame } of studio.flights) if (frame.packet.kind === 'ip' && frame.packet.app === 'vpn' && frame.packet.inner?.app === 'web') wrapped += 1;
    }
    expect(wrapped).toBeGreaterThan(0);
    expect(studio.boxes.get(routers[1])?.tunnelState(routers[0])).toBe('up');
    expect(studio.allWell()).toBe(true);
  });

  it('do not open a tunnel for a stranger, and do not let anybody in from outside', () => {
    const { desk, routers, people } = sites();
    const studio = running(desk.plan);
    studio.ping(people[1], studio.addressOf(routers[0]) ?? '');
    studio.advance(12_000);
    expect(studio.pings.at(-1)).toMatchObject({ state: 'lost', why: 'silence' });
    expect(studio.log.some((entry) => entry.device === routers[0] && entry.text.en.startsWith('Blocked'))).toBe(true);
  });

  it('with the same addresses on both sides: the advice sees it before anybody else', () => {
    const { desk, routers, people, server, tunnel } = sites();
    desk.edit((plan) => setInterface(plan, routers[1], gatewayIn('192.168.1', 'vlan:1')));
    expect(advice(running(desk.plan)).filter((id) => id.startsWith('overlap'))).toEqual([]);
    const studio = running(tunnel(0, '192.168.1.0/24')(tunnel(1, '192.168.1.0/24')(desk.plan)));
    expect(advice(studio).filter((id) => id.startsWith('overlap'))).toHaveLength(1);
    expect(state(studio, people[1], server)).toBe('bad');
    expect(why(studio, people[1], server)).toBe('neighbour');
  });
});

describe('a design that changes', () => {
  it('leaves nothing behind when everything is taken away', () => {
    const { desk, people, hub } = office(12);
    const ap = desk.add('ap');
    desk.join(hub, ap);
    desk.many('mobile', 4);
    const studio = new Studio(desk.plan);
    // In the middle of everything: some links are up, some are not, frames are on their way.
    studio.advance(6000);
    expect(studio.flights.size).toBeGreaterThan(0);
    studio.apply(removeDevices(studio.plan, new Set(people.slice(0, 6))));
    studio.advance(20_000);
    studio.ping(people[7], '192.168.1.1');
    studio.apply(removeDevices(studio.plan, new Set(studio.plan.devices.map(({ id }) => id))));
    expect([studio.links.size, studio.flights.size, studio.hosts.size, studio.boxes.size, studio.poe.size, studio.activity.size, studio.log.length, studio.pings.length]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    studio.advance(120_000);
    expect([studio.links.size, studio.flights.size, studio.log.length]).toEqual([0, 0, 0]);
    expect(studio.tally()).toEqual({ people: 0, well: 0, bad: [] });
    expect(studio.allWell()).toBe(false);
    expect(adviseOn(studio)).toEqual([]);
  });

  it('comes back after undo', () => {
    const { desk, router } = office(3);
    const studio = running(desk.plan);
    studio.apply(removeDevices(desk.plan, new Set([router])));
    studio.advance(20_000);
    expect(studio.tally().well).toBe(0);
    studio.apply(desk.plan);
    studio.advance(60_000);
    expect(studio.allWell()).toBe(true);
  });

  it('is deterministic', () => {
    const story = () => {
      const { desk, people, router } = office(8);
      const studio = new Studio(desk.plan);
      studio.advance(12_345);
      studio.apply(patchDevice(studio.plan, router, { on: false }));
      studio.advance(7777);
      studio.apply(patchDevice(studio.plan, router, { on: true }));
      studio.advance(30_000);
      return JSON.stringify([studio.log, [...studio.activity], people.map((id) => studio.hosts.get(id)?.address)]);
    };
    expect(story()).toBe(story());
  });

  it('says what is missing while it is still a heap of parts', () => {
    const desk = new Desk();
    const [pc, hub] = [desk.add('pc'), desk.add('switch-8')];
    const studio = new Studio(desk.plan);
    studio.advance(30_000);
    expect(studio.moodOf(pc)).toBe('idle');
    expect(advice(studio)).toEqual(['no-internet', 'loose']);
    expect(adviseOn(studio)[1].devices).toEqual([pc, hub]);
  });
});

describe('a large company', () => {
  /** One router, a core switch, and floors with a switch and a VLAN of their own. */
  function tower(floors: number, people: number): Plan {
    const desk = new Desk();
    const [line, router, core] = [desk.add('internet'), desk.add('router'), desk.add('l3-switch')];
    desk.join(line, router).join(router, core);
    for (let floor = 1; floor <= floors; floor += 1) {
      const hub = desk.add('switch-48');
      desk.join(core, hub).edit((plan) => giveVlan(plan, router, floor * 10));
      const desks = desk.many('pc', people);
      desk.join(hub, ...desks);
      for (const id of desks) desk.mode(id, floor * 10);
    }
    return desk.plan;
  }

  it.each([[10, 30], [25, 40]])('with %i floors of %i people comes to rest, and is quick enough to watch', (floors, people) => {
    const studio = new Studio(tower(floors, people));
    const frames: number[] = [];
    let busiest = 0;
    let rest = 0;
    for (let passed = 0; passed < 60_000; passed += 16) {
      const from = performance.now();
      studio.advance(16);
      frames.push(performance.now() - from);
      busiest = Math.max(busiest, studio.flights.size);
      if (rest === 0 && studio.allWell()) rest = studio.now;
    }
    const total = frames.reduce((sum, ms) => sum + ms, 0);
    const slowest = [...frames].sort((a, b) => b - a);
    console.info(`${studio.hosts.size} machines: all well after ${(rest / 1000).toFixed(1)} s; ${(total / frames.length).toFixed(3)} ms a frame, 99% below ${slowest[Math.floor(frames.length / 100)].toFixed(2)} ms, slowest ${slowest[0].toFixed(1)} ms; at most ${busiest} frames under way`);
    expect(studio.tally()).toEqual({ people: floors * people, well: floors * people, bad: [] });
    expect(adviseOn(studio)).toEqual([]);
    expect(busiest).toBeLessThan(CAPACITY);
    expect(total / frames.length).toBeLessThan(4);
  });
});
