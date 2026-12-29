import { describe, expect, it } from 'vitest';
import { L, type LocalizedText } from '@techverse/i18n';
import { Clock } from './clock';
import { Host, type Need } from './host';
import { JobRun, type Job } from './job';
import type { Addressing, ArpPacket, DhcpPacket, Frame, IpPacket, Net, Packet } from './packets';
import { closedPorts, type TreeLink } from './spanning-tree';
import { Neighbours, Pool } from './station';

/** One network without any cables: everybody hears every frame, a little later. */
class Room implements Net {
  readonly clock = new Clock();
  readonly said: string[] = [];
  readonly sent: Frame[] = [];
  private readonly ears: ((frame: Frame) => void)[] = [];
  private flows = 0;

  get now(): number {
    return this.clock.now;
  }
  after(ms: number, run: () => void): void {
    this.clock.after(ms, run);
  }
  send(_port: string, frame: Frame): void {
    this.sent.push(frame);
    this.after(10, () => {
      for (const ear of this.ears) ear(frame);
    });
  }
  isUp(): boolean {
    return true;
  }
  nextFlow(): number {
    return (this.flows += 1);
  }
  say(_device: string, text: LocalizedText): void {
    this.said.push(text.en);
  }
  touch(): void {}
  listen(ear: (frame: Frame) => void): void {
    this.ears.push(ear);
  }

  host(id: string, mac: string, addressing: () => Addressing, needs: Need[] = [], renewal?: number): Host {
    const host = new Host(this, { id, mac, needs }, { addressing, port: () => `${id}:eth0`, lookup: () => undefined, renewal });
    this.listen((frame) => {
      if (frame.src !== mac) host.receive(frame);
    });
    return host;
  }

  /** A DHCP server that says yes to everything, until it is told otherwise. */
  server(pool: Pool, mac = 'ff:01') {
    const server = { on: true, refuse: false, pool, renewals: 0 };
    this.listen(({ packet, src }) => {
      if (!server.on || packet.kind !== 'dhcp' || (packet.op !== 'discover' && packet.op !== 'request')) return;
      if (packet.wants !== undefined) server.renewals += 1;
      const lease = server.pool.leaseFor(packet.client);
      const refused = packet.wants !== undefined && (server.refuse || lease?.ip !== packet.wants);
      const answer: DhcpPacket = refused || !lease ? { kind: 'dhcp', op: 'nak', client: packet.client, server: packet.server } : { kind: 'dhcp', op: packet.op === 'discover' ? 'offer' : 'ack', client: packet.client, server: packet.server ?? '10.0.0.1', lease };
      this.send('server', { src: mac, dst: src, packet: answer });
    });
    return server;
  }
}

const dhcp = (): Addressing => ({ mode: 'dhcp' });
const byHand = (ip: string) => (): Addressing => ({ mode: 'static', ip, prefix: 24, gateway: '10.0.0.1', dns: '10.0.0.1' });
const PING = (ip: string): Need => ({ id: 'ping', app: 'ping', ip, label: L('Ping', 'Ping') });

describe('Clock', () => {
  it('runs timers in the order of their time, and those of one moment in the order they were set', () => {
    const clock = new Clock();
    const story: string[] = [];
    const note = (text: string) => () => story.push(`${clock.now} ${text}`);
    clock.after(30, note('c'));
    clock.after(10, note('a'));
    clock.after(20, note('b1'));
    clock.after(20, note('b2'));
    clock.after(20, note('b3'));
    clock.advance(25);
    expect(story).toEqual(['10 a', '20 b1', '20 b2', '20 b3']);
    expect(clock.now).toBe(25);
    clock.advance(5);
    expect(story.at(-1)).toBe('30 c');
  });

  it('runs what a timer sets for the same stretch of time, but not what lies beyond it', () => {
    const clock = new Clock();
    const story: number[] = [];
    const tick = () => {
      story.push(clock.now);
      clock.after(10, tick);
    };
    clock.after(0, tick);
    clock.advance(35);
    expect(story).toEqual([0, 10, 20, 30]);
    clock.advance(5);
    expect(story).toHaveLength(5);
  });

  it('keeps the order with thousands of timers', () => {
    const clock = new Clock();
    const ran: [number, number][] = [];
    for (let index = 0; index < 3000; index += 1) {
      const at = (index * 7919) % 101;
      clock.after(at, () => ran.push([at, index]));
    }
    clock.advance(1000);
    expect(ran).toHaveLength(3000);
    expect(ran).toEqual([...ran].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  });
});

describe('Pool', () => {
  const pool = () => new Pool('10.0.0.1', '10.0.0.4', 24, '10.0.0.1', '10.0.0.9');

  it('gives everybody one address, the same one every time, and never the one of the gateway', () => {
    const scope = pool();
    expect(scope.size).toBe(4);
    expect(scope.leaseFor('a')).toEqual({ ip: '10.0.0.2', prefix: 24, gateway: '10.0.0.1', dns: '10.0.0.9' });
    expect(scope.leaseFor('b')?.ip).toBe('10.0.0.3');
    expect(scope.leaseFor('a')?.ip).toBe('10.0.0.2');
    expect(scope.leaseFor('c')?.ip).toBe('10.0.0.4');
    expect(scope.leaseFor('d')).toBeNull();
  });

  it('leaves out an address that somebody else is seen with', () => {
    expect(pool().leaseFor('a', new Map([['10.0.0.2', 'x'], ['10.0.0.3', 'a']]))?.ip).toBe('10.0.0.3');
  });

  it('lets a machine keep what it has, unless it lies outside or belongs to another', () => {
    const scope = pool();
    expect(scope.keep('a', '10.0.0.3')).toBe(true);
    expect(scope.keep('a', '10.0.0.3')).toBe(true);
    expect(scope.keep('a', '10.0.0.4')).toBe(false);
    expect(scope.keep('b', '10.0.0.3')).toBe(false);
    expect(scope.keep('b', '10.0.0.77')).toBe(false);
    expect(scope.keep('b', '10.0.0.1')).toBe(false);
    expect(scope.keep('b', 'nonsense')).toBe(false);
    expect(scope.leaseFor('b')?.ip).toBe('10.0.0.2');
    expect(scope.leaseFor('c')?.ip).toBe('10.0.0.4');
  });

  it('gives an address that was handed back to the next one', () => {
    const scope = pool();
    for (const mac of ['a', 'b', 'c']) scope.leaseFor(mac);
    scope.release('b');
    scope.release('nobody');
    expect(scope.leaseFor('d')?.ip).toBe('10.0.0.3');
    expect(scope.leaseFor('b')).toBeNull();
  });
});

describe('Neighbours', () => {
  function setup() {
    const clock = new Clock();
    const sent: Frame[] = [];
    const table = new Neighbours({ after: (ms, run) => clock.after(ms, run) }, 'me', () => '10.0.0.5', (frame) => sent.push(frame));
    const arps = () => sent.map(({ packet }) => packet).filter((packet): packet is ArpPacket => packet.kind === 'arp');
    return { clock, sent, table, arps };
  }
  const packet = (flow: number): IpPacket => ({ kind: 'ip', op: 'ask', app: 'ping', src: '10.0.0.5', dst: '10.0.0.7', flow });
  const reply: ArpPacket = { kind: 'arp', op: 'reply', sender: '10.0.0.7', senderMac: 'seven', target: '10.0.0.5' };

  it('asks once, keeps everything that is waiting, and sends it in order', () => {
    const { sent, table, arps } = setup();
    table.send('10.0.0.7', packet(1), () => {});
    table.send('10.0.0.7', packet(2), () => {});
    expect(arps()).toHaveLength(1);
    table.hear(reply);
    expect(sent.slice(1).map((frame) => [frame.dst, (frame.packet as IpPacket).flow])).toEqual([['seven', 1], ['seven', 2]]);
    table.send('10.0.0.7', packet(3), () => {});
    expect(arps()).toHaveLength(1);
  });

  it('gives up when nobody answers, and forgets nothing it should remember', () => {
    const { clock, table } = setup();
    const lost: number[] = [];
    table.send('10.0.0.7', packet(1), () => lost.push(1));
    table.send('10.0.0.7', packet(2), () => lost.push(2));
    clock.advance(4000);
    expect(lost).toEqual([]);
    clock.advance(1000);
    expect(lost).toEqual([1, 2]);
    table.hear(reply);
    table.forget();
    table.send('10.0.0.7', packet(3), () => lost.push(3));
    table.hear(reply);
    clock.advance(10_000);
    expect(lost).toEqual([1, 2]);
  });

  it('answers for its own address only, and learns a new MAC address of somebody it knows', () => {
    const { sent, table } = setup();
    table.hear({ kind: 'arp', op: 'ask', sender: '10.0.0.7', senderMac: 'seven', target: '10.0.0.8' });
    expect(sent).toHaveLength(0);
    expect(table.table.size).toBe(0);
    table.hear({ kind: 'arp', op: 'ask', sender: '10.0.0.7', senderMac: 'seven', target: '10.0.0.5' });
    expect(sent[0]).toMatchObject({ dst: 'seven', packet: { op: 'reply', sender: '10.0.0.5', senderMac: 'me' } });
    table.hear({ kind: 'arp', op: 'announce', sender: '10.0.0.7', senderMac: 'other', target: '10.0.0.7' });
    expect(table.table.get('10.0.0.7')).toBe('other');
  });
});

describe('Station', () => {
  const pool = (from = 20) => new Pool(`10.0.0.${from}`, '10.0.0.99', 24, '10.0.0.1', '10.0.0.1');

  it('asks again and again, calls itself something, and is glad when a server turns up', () => {
    const room = new Room();
    const server = room.server(pool());
    server.on = false;
    const host = room.host('pc', '02:00:00:00:01:02', dhcp);
    host.start();
    room.clock.advance(12_000);
    expect(host.address).toEqual({ state: 'self', ip: '169.254.1.2' });
    server.on = true;
    room.clock.advance(6000);
    expect(host.ip).toBe('10.0.0.20');
  });

  it('renews its lease, and takes in a new DNS server without a break', () => {
    const room = new Room();
    const server = room.server(pool());
    const host = room.host('pc', '02:00:00:00:01:02', dhcp, [], 10_000);
    host.start();
    room.clock.advance(35_000);
    expect(server.renewals).toBe(3);
    const before = room.said.length;
    server.pool = new Pool('10.0.0.20', '10.0.0.99', 24, '10.0.0.1', '10.0.0.53');
    room.clock.advance(10_000);
    expect(host.address).toMatchObject({ state: 'bound', ip: '10.0.0.20', dns: '10.0.0.53' });
    expect(room.said.length).toBe(before);
  });

  it('starts over when the server says no', () => {
    const room = new Room();
    const server = room.server(pool());
    const host = room.host('pc', '02:00:00:00:01:02', dhcp, [], 10_000);
    host.start();
    room.clock.advance(1000);
    expect(host.ip).toBe('10.0.0.20');
    server.pool = pool(50);
    room.clock.advance(11_000);
    expect(host.ip).toBe('10.0.0.50');
    expect(room.said.some((line) => line.includes('may not keep 10.0.0.20'))).toBe(true);
  });

  it('gives its address up when the server has been silent for three calls', () => {
    const room = new Room();
    const server = room.server(pool());
    const host = room.host('pc', '02:00:00:00:01:02', dhcp, [], 10_000);
    host.start();
    room.clock.advance(1000);
    server.on = false;
    room.clock.advance(20_000);
    expect(host.ip).toBe('10.0.0.20');
    room.clock.advance(10_000);
    expect(host.ip).toBeNull();
  });

  it('does not take an address that is in use, and takes it as soon as it is free', () => {
    const room = new Room();
    const [first, second] = [room.host('one', '02:00:00:00:00:01', byHand('10.0.0.7')), room.host('two', '02:00:00:00:00:02', byHand('10.0.0.7'), [PING('10.0.0.8')])];
    first.start();
    room.clock.advance(5000);
    second.start();
    room.clock.advance(5000);
    expect(first.ip).toBe('10.0.0.7');
    expect(second.address).toEqual({ state: 'conflict', ip: '10.0.0.7', holder: '02:00:00:00:00:01' });
    expect(second.needs[0]).toMatchObject({ state: 'bad', why: 'conflict' });
    first.stop('power');
    room.clock.advance(20_000);
    expect(second.ip).toBe('10.0.0.7');
  });

  it('does nothing any more once it is stopped', () => {
    const room = new Room();
    room.server(pool());
    const host = room.host('pc', '02:00:00:00:01:02', dhcp, [PING('10.0.0.1')], 5000);
    host.start();
    room.clock.advance(3000);
    host.stop('link');
    room.clock.advance(100);
    const sent = room.sent.length;
    room.clock.advance(60_000);
    expect(room.sent).toHaveLength(sent);
    expect(host.needs[0]).toMatchObject({ state: 'bad', why: 'link', asked: null });
  });

  it('keeps what it knows about its work when more is added', () => {
    const room = new Room();
    const target = room.host('nas', '02:00:00:00:00:08', byHand('10.0.0.8'));
    const host = room.host('pc', '02:00:00:00:00:07', byHand('10.0.0.7'), [PING('10.0.0.8')]);
    target.start();
    host.start();
    room.clock.advance(6000);
    expect(host.needs[0].state).toBe('ok');
    host.setNeeds([PING('10.0.0.8'), { ...PING('10.0.0.9'), id: 'nobody' }]);
    expect(host.needs.map(({ state }) => state)).toEqual(['ok', 'waiting']);
    room.clock.advance(10_000);
    expect(host.needs.map(({ state, why }) => [state, why])).toEqual([['ok', undefined], ['bad', 'neighbour']]);
  });

  it('tries again soon when it had nothing to send, however large the crowd is', () => {
    const room = new Room();
    let target: string | null = null;
    const host = new Host(room, { id: 'pc', mac: '02:00:00:00:00:07', needs: [{ id: 'nas', app: 'ping', label: L('Files', 'Tệp'), find: () => target }] }, { addressing: byHand('10.0.0.7'), port: () => 'pc:eth0', lookup: () => undefined, pace: () => 12 });
    room.listen((frame) => {
      if (frame.src !== host.mac) host.receive(frame);
    });
    const nas = room.host('nas', '02:00:00:00:00:08', byHand('10.0.0.8'));
    nas.start();
    host.start();
    room.clock.advance(6000);
    expect(host.needs[0]).toMatchObject({ state: 'bad', why: 'target' });
    target = '10.0.0.8';
    room.clock.advance(3000);
    expect(host.needs[0].state).toBe('ok');
    // After a question that was really sent, the crowd counts.
    const pings = () => room.sent.filter(({ packet }) => packet.kind === 'ip' && packet.op === 'ask').length;
    expect(pings()).toBe(1);
    room.clock.advance(30_000);
    expect(pings()).toBe(1);
    room.clock.advance(6000);
    expect(pings()).toBe(2);
  });

  it('says at once that new work cannot be done without an address', () => {
    const room = new Room();
    const host = room.host('pc', '02:00:00:00:01:02', dhcp);
    host.start();
    room.clock.advance(12_000);
    expect(host.address.state).toBe('self');
    host.setNeeds([PING('10.0.0.8')]);
    expect(host.needs[0]).toMatchObject({ state: 'bad', why: 'address' });
  });

  it('ignores frames for others, tagged frames, and kinds of packets it has never heard of', () => {
    const room = new Room();
    const host = room.host('pc', '02:00:00:00:00:07', byHand('10.0.0.7'));
    host.start();
    room.clock.advance(6000);
    const sent = room.sent.length;
    const ask: IpPacket = { kind: 'ip', op: 'ask', app: 'ping', src: '10.0.0.8', dst: '10.0.0.7', flow: 1 };
    host.receive({ src: 'x', dst: 'somebody', packet: ask });
    host.receive({ src: 'x', dst: host.mac, vlan: 10, packet: ask });
    host.receive({ src: 'x', dst: '*', packet: { kind: 'ospf', op: 'hello' } as unknown as Packet });
    room.clock.advance(1000);
    expect(room.sent).toHaveLength(sent);
  });
});

describe('closedPorts', () => {
  const link = (a: string, b: string, price = 4) => ({ a, b, price });
  type Priced = TreeLink & { price: number };
  const closed = (links: Priced[], switches: string[], off: string[] = []) =>
    [...closedPorts(links, { switches, guarded: (id) => !off.includes(id), price: (entry) => (entry as Priced).price, order: (port) => Number(port.split(':')[1]) })].sort();

  it('closes nothing in a tree', () => {
    expect(closed([link('a:1', 'b:1'), link('b:2', 'c:1'), link('a:2', 'd:1')], ['a', 'b', 'c', 'd'])).toEqual([]);
  });

  it('closes one port of a triangle, at the end that is further from the root', () => {
    expect(closed([link('a:1', 'b:1'), link('b:2', 'c:2'), link('a:2', 'c:1')], ['a', 'b', 'c'])).toEqual(['c:2']);
  });

  it('keeps one of two parallel cables, the cheaper one first and the lower port otherwise', () => {
    expect(closed([link('a:1', 'b:1'), link('a:2', 'b:2')], ['a', 'b'])).toEqual(['b:2']);
    expect(closed([link('a:1', 'b:1'), link('a:2', 'b:2', 2)], ['a', 'b'])).toEqual(['b:1']);
  });

  it('counts anew when a switch further up finds a shorter way', () => {
    // b first hears of the root through the slow cable, and d through b. Then the fast way over c turns up.
    const links = [link('a:1', 'b:1', 10), link('b:2', 'd:1', 1), link('a:2', 'd:2', 8), link('a:3', 'c:1', 1), link('c:2', 'b:3', 1)];
    // b costs 2 over c, so d costs 3 over b, which beats the 8 of its own cable to the root.
    expect(closed(links, ['a', 'b', 'c', 'd'])).toEqual(['b:1', 'd:2']);
  });

  it('leaves a circle alone when nobody watches, and lets the other end close where one does', () => {
    const ring = [link('a:1', 'b:1'), link('b:2', 'c:2'), link('a:2', 'c:1')];
    expect(closed(ring, ['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([]);
    expect(closed(ring, ['a', 'b', 'c'], ['c'])).toEqual(['b:2']);
  });

  it('gives every island a root of its own', () => {
    expect(closed([link('a:1', 'b:1'), link('a:2', 'b:2'), link('c:1', 'd:1'), link('c:2', 'd:2')], ['a', 'b', 'c', 'd'])).toEqual(['b:2', 'd:2']);
  });

  /** Never a circle, and never an island: true for whatever somebody plugs together. */
  it('leaves exactly one way between any two switches of a random network', () => {
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let round = 0; round < 200; round += 1) {
      const names = Array.from({ length: 2 + next(9) }, (_, index) => `s${index}`);
      const links = Array.from({ length: 1 + next(18) }, (_, index) => link(`${names[next(names.length)]}:${index * 2}`, `${names[next(names.length)]}:${index * 2 + 1}`, 1 + next(4))).filter(({ a, b }) => a.split(':')[0] !== b.split(':')[0]);
      const shut = new Set(closed(links, names));
      const groups = (all: Priced[]) => {
        const home = new Map(names.map((name) => [name, name]));
        let circles = 0;
        for (const { a, b } of all) {
          const [left, right] = [home.get(a.split(':')[0]), home.get(b.split(':')[0])];
          if (left === right) circles += 1;
          else for (const [name, group] of home) if (group === right) home.set(name, left as string);
        }
        return { circles, islands: new Set(home.values()).size };
      };
      const open = groups(links.filter(({ a, b }) => !shut.has(a) && !shut.has(b)));
      expect(open).toEqual({ circles: 0, islands: groups(links).islands });
    }
  });
});

describe('JobRun', () => {
  it('does not count a machine that may go down on the way', () => {
    const need = (state: 'ok' | 'bad') => ({ need: PING('10.0.0.1'), state, asked: null, turn: 0 });
    const hosts = new Map([['a', { needs: [need('ok')] }], ['b', { needs: [need('ok')] }]]);
    const world = { storming: false, hosts };
    const job: Job<typeof world, null> = { id: 'x', scored: true, mode: 'state', setup: () => null, spares: (_world, device) => device === 'b', brief: L('', ''), debrief: L('', ''), objectives: [{ id: 'never', text: L('', ''), hint: L('', ''), done: () => false, move: () => {} }] };
    const run = new JobRun(job, world);
    for (const id of hosts.keys()) hosts.set(id, { needs: [need('bad')] });
    run.check();
    expect([...run.broken]).toEqual(['a.ping']);
  });
});
