import { describe, expect, it, test } from 'vitest';
import { MODELS, type ModelId } from '../lab/hardware';
import { Lab, refused, type Blueprint, type DeviceSpec } from '../lab/lab';
import type { OsId } from '../net/model';
import { lookup } from '../net/routing';
import { parseIp } from '../../../sim/addr';
import { PHRASES } from '../view/phrases';

/** Devices on a table, without a job. */
const rig = (devices: Omit<DeviceSpec, 'at'>[], more: Partial<Pick<Blueprint, 'links'>> & { hosts?: Omit<Blueprint['hosts'][number], 'at' | 'name'>[] } = {}): Lab =>
  new Lab({ devices: devices.map((spec) => ({ ...spec, at: [0, 0] })), hosts: (more.hosts ?? []).map((host) => ({ ...host, name: host.id, at: [0, 0] })), links: more.links ?? [], checks: [] });

const type = (lab: Lab, id: string, ...lines: string[]): string => lines.map((line) => lab.type(id, line).join('\n')).at(-1) ?? '';
const ip = (text: string): number => parseIp(text) as number;

const ON: Record<OsId, ModelId> = { ios: 'c9300', vrp: 's5735', junos: 'ex2300', routeros: 'rb5009', fortios: 'fg100f' };
const systems = Object.entries(ON) as [OsId, ModelId][];

describe('the phrase book', () => {
  const lines = systems.flatMap(([os, model]) => PHRASES.flatMap((chapter) => chapter.phrases.flatMap(({ what, how }) => (Array.isArray(how[os]) ? [{ os, model, what: what.en, how: how[os] as readonly string[], configuring: chapter.configuring }] : []))));

  it.each(lines)('$os: $what', ({ os, model, how, configuring }) => {
    const lab = rig([{ id: 'box', model }]);
    if (configuring) lab.configure('box', how);
    else {
      if (os === 'ios' && how[0] !== 'enable') lab.type('box', 'enable');
      for (const line of how) lab.type('box', line);
    }
    // “Not enabled” is an answer. The device has understood the question.
    const said = (lab.transcripts.get('box') ?? []).filter((entry) => refused(os, entry.out) && !/not (enabled|active)/.test(entry.out.join())).map((entry) => `${entry.line}: ${entry.out.join(' / ')}`);
    expect(said).toEqual([]);
  });
});

describe.each(systems)('a %s console', (os, model) => {
  it('refuses nonsense, helps, and lives through anything', () => {
    const lab = rig([{ id: 'box', model }]);
    expect(refused(os, lab.type('box', 'make me a sandwich'))).toBe(true);
    expect(lab.type('box', '?').length).toBeGreaterThan(3);
    for (const line of ['', ' ', '?', '"', '[', '{', '|', '\\', 'show |', 'a b c d e f g', 'end', 'exit', 'quit', 'n', '(((', 'show ip route 999.1.1.1', '/ip route print where', 'set', 'delete', 'config', 'edit']) {
      expect(() => lab.type('box', line)).not.toThrow();
      expect(() => lab.console('box').complete(line)).not.toThrow();
      expect(() => lab.console('box').help(line)).not.toThrow();
    }
  });

  it('starts with nothing worth keeping, and its name changes with the configuration', () => {
    const lab = rig([{ id: 'box', model }]);
    const naming = PHRASES.flatMap(({ phrases }) => phrases).find(({ what }) => what.en === 'Give the device a name')?.how[os] as string[];
    lab.configure('box', naming);
    expect(lab.machines.get('box')?.name).toBe(os === 'fortios' ? 'FW1' : 'SW1');
    expect(lab.console('box').prompt).toContain(os === 'fortios' ? 'FW1' : 'SW1');
  });
});

describe('when a line counts', () => {
  it('Cisco and Huawei forget what was not saved, the others do not', () => {
    const lab = rig(systems.map(([os, model]) => ({ id: os, model })));
    const naming = PHRASES.flatMap(({ phrases }) => phrases).find(({ what }) => what.en === 'Give the device a name');
    for (const [os] of systems) {
      lab.configure(os, naming?.how[os] as string[]);
      lab.press(os);
      lab.press(os);
    }
    const kept = Object.fromEntries(systems.map(([os]) => [os, /SW1|FW1/.test(lab.machines.get(os)?.name ?? '')]));
    expect(kept).toEqual({ ios: false, vrp: false, junos: true, routeros: true, fortios: true });
  });

  it('Junos changes nothing before the commit, and takes an unconfirmed one back', () => {
    const lab = rig([{ id: 'j', model: 'ex2300' }]);
    type(lab, 'j', 'configure', 'set system host-name NEW');
    expect(lab.machines.get('j')?.name).not.toBe('NEW');
    expect(type(lab, 'j', 'show | compare')).toContain('+');
    type(lab, 'j', 'commit confirmed 5');
    expect(lab.machines.get('j')?.name).toBe('NEW');
    lab.press('j');
    lab.press('j');
    expect(lab.machines.get('j')?.name).not.toBe('NEW');
  });
});

describe('Cisco', () => {
  it('understands short words, and points at the first one it does not', () => {
    const lab = rig([{ id: 's', model: 'c9300' }]);
    expect(type(lab, 's', 'en', 'sh ip int br')).toContain('Interface');
    expect(type(lab, 's', 'show ip rowte')).toMatch(/\^\n% Invalid input/);
  });

  it('replaces the list of a trunk, unless it is told to add', () => {
    const lab = rig([{ id: 's', model: 'c9300' }]);
    lab.configure('s', ['interface Gi1/0/1', 'switchport mode trunk', 'switchport trunk allowed vlan 10,20']);
    lab.configure('s', ['interface Gi1/0/1', 'switchport trunk allowed vlan add 30']);
    expect(lab.machines.get('s')?.text().join('\n')).toContain('allowed vlan 10,20,30');
    lab.configure('s', ['interface Gi1/0/1', 'switchport trunk allowed vlan 40']);
    expect(lab.machines.get('s')?.text().join('\n')).toMatch(/allowed vlan 40$/m);
  });
});

// --- Two brands on one cable -------------------------------------------------------------------------------------

const PCS = [
  { id: 'a', address: '10.0.10.11/24 via 10.0.10.1' },
  { id: 'b', address: '10.0.10.12/24 via 10.0.10.1' },
];

test('a Huawei trunk carries VLAN 1 only until it is told more, a Cisco trunk carries everything', () => {
  const lab = rig(
    [
      { id: 'c', model: 'c9300', boot: ['vlan 10', 'interface Gi1/0/1', 'switchport mode trunk', 'interface Gi1/0/2', 'switchport mode access', 'switchport access vlan 10'] },
      { id: 'h', model: 's5735', boot: ['vlan batch 10', 'interface GE0/0/1', 'port link-type trunk', 'interface GE0/0/2', 'port link-type access', 'port default vlan 10'] },
    ],
    { hosts: PCS, links: [['c:GigabitEthernet1/0/1', 'h:GigabitEthernet0/0/1'], ['c:GigabitEthernet1/0/2', 'a'], ['h:GigabitEthernet0/0/2', 'b']] },
  );
  expect(lab.reaches('a', 'b')).toBe(false);
  lab.configure('h', ['interface GE0/0/1', 'port trunk allow-pass vlan 10']);
  expect(lab.reaches('a', 'b')).toBe(true);
});

test('LACP on one side and a static bundle on the other make no bundle', () => {
  const access = (n: number) => [`interface Gi1/0/${n}`, 'switchport mode access', 'switchport access vlan 10'];
  const lab = rig(
    [
      { id: 'c', model: 'c9300', boot: ['vlan 10', 'interface range Gi1/0/1 - 2', 'channel-group 1 mode active', 'interface Port-channel1', 'switchport mode trunk', ...access(3)] },
      { id: 'h', model: 's5735', boot: ['vlan batch 10', 'interface Eth-Trunk1', 'port link-type trunk', 'port trunk allow-pass vlan 10', 'interface GE0/0/1', 'eth-trunk 1', 'interface GE0/0/2', 'eth-trunk 1', 'interface GE0/0/3', 'port link-type access', 'port default vlan 10'] },
    ],
    { hosts: PCS, links: [['c:GigabitEthernet1/0/1', 'h:GigabitEthernet0/0/1'], ['c:GigabitEthernet1/0/2', 'h:GigabitEthernet0/0/2'], ['c:GigabitEthernet1/0/3', 'a'], ['h:GigabitEthernet0/0/3', 'b']] },
  );
  expect(lab.reaches('a', 'b')).toBe(false);
  // The mode cannot change while there are cables in the bundle.
  lab.configure('h', ['interface Eth-Trunk1', 'mode lacp']);
  expect(lab.reaches('a', 'b')).toBe(false);
  lab.configure('h', ['interface GE0/0/1', 'undo eth-trunk', 'interface GE0/0/2', 'undo eth-trunk', 'interface Eth-Trunk1', 'mode lacp', 'interface GE0/0/1', 'eth-trunk 1', 'interface GE0/0/2', 'eth-trunk 1']);
  expect(lab.reaches('a', 'b')).toBe(true);
  expect(lab.reaches('a', 'b', { cut: ['c:GigabitEthernet1/0/1--h:GigabitEthernet0/0/1'] })).toBe(true);
});

test('HSRP and VRRP do not hear each other: both hold the address', () => {
  const lab = rig(
    [
      { id: 'c', model: 'c9300', boot: ['ip routing', 'interface Gi1/0/1', 'no switchport', 'ip address 10.0.10.2 255.255.255.0', 'standby 1 ip 10.0.10.1'] },
      { id: 'h', model: 'ar651', boot: ['interface GE0/0/1', 'ip address 10.0.10.3 24', 'vrrp vrid 1 virtual-ip 10.0.10.1'] },
    ],
    { links: [['c:GigabitEthernet1/0/1', 'h:GigabitEthernet0/0/1']] },
  );
  const masters = () => ['c', 'h'].filter((id) => lab.state().gateways.get(id)?.some(({ role }) => role === 'master'));
  expect(masters()).toEqual(['c', 'h']);
  lab.configure('c', ['interface Gi1/0/1', 'no standby 1 ip', 'vrrp 1 ip 10.0.10.1', 'vrrp 1 priority 120']);
  expect(masters()).toEqual(['c']);
});

test('the same two routes, and each brand trusts another one', () => {
  const far = (model: ModelId, boot: string[], own: string) => ({ id: own, model, boot });
  const lab = rig(
    [
      far('isr4331', ['interface Gi0/0/0', 'ip address 10.0.12.1 255.255.255.252', 'no shutdown', 'interface Gi0/0/1', 'ip address 10.0.13.1 255.255.255.252', 'no shutdown', 'interface Gi0/0/2', 'ip address 10.9.0.1 255.255.255.0', 'no shutdown', 'router ospf 1', 'network 10.0.0.0 0.255.255.255 area 0'], 'far'),
      far('isr4331', ['interface Gi0/0/0', 'ip address 10.0.12.2 255.255.255.252', 'no shutdown', 'router ospf 1', 'network 10.0.12.0 0.0.0.3 area 0', 'ip route 10.9.0.0 255.255.255.0 10.0.12.1'], 'cisco'),
      far('ar651', ['interface GE0/0/0', 'ip address 10.0.13.2 30', 'ospf 1', 'area 0', 'network 10.0.13.0 0.0.0.3', 'quit', 'quit', 'ip route-static 10.9.0.0 24 10.0.13.1'], 'huawei'),
    ],
    { hosts: [{ id: 'pc', address: '10.9.0.10/24 via 10.9.0.1' }], links: [['far:GigabitEthernet0/0/0', 'cisco:GigabitEthernet0/0/0'], ['far:GigabitEthernet0/0/1', 'huawei:GigabitEthernet0/0/0'], ['far:GigabitEthernet0/0/2', 'pc']] },
  );
  const kind = (id: string) => lookup(lab.state().tableOf(id), ip('10.9.0.10'))?.kind;
  expect(kind('cisco')).toBe('static');
  expect(kind('huawei')).toBe('ospf');
});

test('three permits: Cisco drops the rest, a Huawei traffic-filter lets it through', () => {
  const lab = rig(
    [
      { id: 'c', model: 'isr4331', boot: ['ip access-list extended ONE', 'permit tcp any any eq 443', 'interface Gi0/0/0', 'ip address 10.0.1.1 255.255.255.0', 'ip access-group ONE in', 'no shutdown', 'interface Gi0/0/1', 'ip address 10.0.2.1 255.255.255.0', 'no shutdown'] },
      { id: 'h', model: 'ar651', boot: ['acl 3000', 'rule permit tcp destination-port eq 443', 'quit', 'interface GE0/0/0', 'ip address 10.0.3.1 24', 'traffic-filter inbound acl 3000', 'interface GE0/0/1', 'ip address 10.0.4.1 24'] },
    ],
    {
      hosts: [{ id: 'c1', address: '10.0.1.10/24 via 10.0.1.1' }, { id: 'c2', address: '10.0.2.10/24 via 10.0.2.1' }, { id: 'h1', address: '10.0.3.10/24 via 10.0.3.1' }, { id: 'h2', address: '10.0.4.10/24 via 10.0.4.1' }],
      links: [['c:GigabitEthernet0/0/0', 'c1'], ['c:GigabitEthernet0/0/1', 'c2'], ['h:GigabitEthernet0/0/0', 'h1'], ['h:GigabitEthernet0/0/1', 'h2']],
    },
  );
  expect(lab.reaches('c1', 'c2')).toBe(false);
  expect(lab.reaches('h1', 'h2')).toBe(true);
});

test('Junos says nothing about a network it is connected to, even when BGP told it about it', () => {
  const lab = rig(
    [
      { id: 'c', model: 'isr4331', boot: ['interface Gi0/0/0', 'ip address 203.0.113.2 255.255.255.0', 'no shutdown', 'router bgp 65001', 'neighbor 203.0.113.3 remote-as 65001', 'network 203.0.113.0 mask 255.255.255.0'] },
      { id: 'j', model: 'mx150', boot: ['set interfaces ge-0/0/0 unit 0 family inet address 203.0.113.3/24', 'set interfaces ge-0/0/1 unit 0 family inet address 198.18.0.2/30', 'set routing-options autonomous-system 65001', 'set protocols bgp group IN type internal', 'set protocols bgp group IN neighbor 203.0.113.2', 'set protocols bgp group OUT type external', 'set protocols bgp group OUT neighbor 198.18.0.1 peer-as 65002'] },
      { id: 'p', model: 'isr4331', boot: ['interface Gi0/0/0', 'ip address 198.18.0.1 255.255.255.252', 'no shutdown', 'router bgp 65002', 'neighbor 198.18.0.2 remote-as 65001'] },
    ],
    { links: [['c:GigabitEthernet0/0/0', 'j:ge-0/0/0'], ['j:ge-0/0/1', 'p:GigabitEthernet0/0/0']] },
  );
  const heard = () => (lab.state().bgp.get('p')?.received.get(ip('198.18.0.2')) ?? []).length;
  expect(lab.state().bgp.get('j')?.sessions.map(({ state }) => state)).toEqual(['Established', 'Established']);
  expect(heard()).toBe(0);
  lab.configure('j', ['set policy-options policy-statement OURS term a from protocol direct', 'set policy-options policy-statement OURS term a from route-filter 203.0.113.0/24 exact', 'set policy-options policy-statement OURS term a then accept', 'set protocols bgp group OUT export OURS']);
  expect(heard()).toBe(1);
});

test('models have the ports their names promise', () => {
  expect(MODELS.c9300.ports[0].name).toBe('GigabitEthernet1/0/1');
  expect(MODELS.mx150.ports[0].name).toBe('ge-0/0/0');
});
