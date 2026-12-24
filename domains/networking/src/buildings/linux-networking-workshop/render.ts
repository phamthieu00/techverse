import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Packet, type PacketLayer, type StatePanel, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { contains, join, parseCidr, parseIp, say } from '../../sim';
import { isIcmp, LAN, UPLINK, type CaptureLine, type Connection, type ConnTuple, type HostConfig, type HostEvent, type HostSim, type Namespace, type Pkt } from './host';

/**
 * Turns the events of a `HostSim` into trace steps, and its capture into
 * `tcpdump` output. Every sentence is chosen from what the model did, so the
 * visualization, the lab and the challenge describe the same machine.
 */

export interface Stage {
  config: HostConfig;
  /** The server beyond the office router. */
  outside: { ip: string; name: string };
  /** Shows ARP as a request flooded by the bridge and a unicast reply instead of one summary step. */
  arpInFull?: boolean;
}

const inBridge = (config: HostConfig, ip: string): boolean => {
  const cidr = parseCidr(config.bridge.prefix);
  const address = parseIp(ip);
  return cidr !== null && address !== null && contains(cidr, address);
};

export function stageNodes({ config, outside }: Stage, laptop: boolean): TraceNode[] {
  const [first, second] = config.namespaces;
  const netns = (ns: Namespace, y: number): TraceNode => ({ id: ns.name, kind: 'process', label: same(`netns ${ns.name}`), caption: `eth0 ${ns.ip}`, position: { x: 0, y } });
  return [
    ...(first ? [netns(first, 60)] : []),
    ...(second ? [netns(second, 250)] : []),
    { id: 'bridge', kind: 'switch', label: L(`Bridge ${config.bridge.name}`, `Bridge ${config.bridge.name}`), caption: `${config.bridge.ip}/24`, position: { x: 220, y: 150 } },
    { id: 'host', kind: 'router', label: L('forge: the host’s IP stack', 'forge: IP stack của host'), caption: L('routing · netfilter', 'định tuyến · netfilter'), position: { x: 440, y: 150 } },
    ...(laptop ? [{ id: 'laptop', kind: 'client' as const, label: L('Laptop on the office LAN', 'Laptop trong LAN văn phòng'), caption: LAN.laptop, position: { x: 660, y: 290 } }] : []),
    { id: 'router', kind: 'router', label: L('Office router', 'Router văn phòng'), caption: LAN.router, position: { x: 660, y: 150 } },
    { id: 'outside', kind: 'server', label: same(outside.name), caption: outside.ip, position: { x: 880, y: 150 } },
  ];
}

export function stageLinks({ config }: Stage, laptop: boolean): TraceLink[] {
  return [
    ...config.namespaces.map((ns) => ({ id: ns.veth, a: ns.name, b: 'bridge', label: ns.veth })),
    { id: 'bridge-host', a: 'bridge', b: 'host', label: config.bridge.name },
    { id: 'host-router', a: 'host', b: 'router', label: UPLINK },
    ...(laptop ? [{ id: 'host-laptop', a: 'host', b: 'laptop', label: `${UPLINK} · LAN` }] : []),
    { id: 'router-outside', a: 'router', b: 'outside', label: 'internet' },
  ];
}

export function stageBuilder(id: string, title: LocalizedText, stage: Stage, lanes: string[]): TraceBuilder {
  const laptop = lanes.includes('laptop');
  return traceBuilder({ id, title, nodes: stageNodes(stage, laptop), links: stageLinks(stage, laptop), lanes });
}

// --- tcpdump --------------------------------------------------------------------------------

const FLAGS: Partial<Record<Pkt['kind'], string>> = { SYN: 'S', 'SYN-ACK': 'S.', ACK: '.' };

/** The packet as `tcpdump -n` prints it, without sequence numbers and options. */
export function tcpdumpPacket(pkt: Pkt): string {
  if (isIcmp(pkt.kind)) return `${pkt.src} > ${pkt.dst}: ICMP ${pkt.kind}, id ${pkt.sport}, seq ${pkt.seq}, length 64`;
  return `${pkt.src}.${pkt.sport} > ${pkt.dst}.${pkt.dport}: Flags [${FLAGS[pkt.kind] ?? ''}], length 0`;
}

/** A SYN with everything tcpdump prints about it. The timestamp option counts milliseconds, so a retransmission differs only there. */
const fullSyn = ({ at, pkt }: CaptureLine) =>
  tcpdumpPacket(pkt).replace(', length 0', `, seq 2071163954, win 64240, options [mss 1460,sackOK,TS val ${3141592653 + Math.floor(at / 1000)} ecr 0,nop,wscale 7], length 0`);

/** `HH:MM:SS.micros`, counting from a start of day given in seconds. */
export function clock(startSeconds: number, micros: number): string {
  const total = startSeconds + Math.floor(micros / 1_000_000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(total / 3600))}:${two(Math.floor(total / 60) % 60)}:${two(total % 60)}.${String(micros % 1_000_000).padStart(6, '0')}`;
}

/** `tcpdump -ni any`, in the format of tcpdump 4.99: interface, direction, packet. */
export function tcpdumpAny(lines: CaptureLine[], filter: string, startSeconds: number): string {
  return [
    `$ sudo tcpdump -ni any '${filter}'`,
    'tcpdump: data link type LINUX_SLL2',
    'tcpdump: verbose output suppressed, use -v[v]... for full protocol decode',
    'listening on any, link-type LINUX_SLL2 (Linux cooked v2), snapshot length 262144 bytes',
    ...lines.map((line) => `${clock(startSeconds, line.at)} ${line.iface.padEnd(5)} ${line.dir.padEnd(3)} IP ${line.pkt.kind === 'SYN' ? fullSyn(line) : tcpdumpPacket(line.pkt)}`),
    '^C',
    `${lines.length} packets captured`,
    `${lines.length} packets received by filter`,
    '0 packets dropped by kernel',
  ].join('\n');
}

// --- Packets and panels -----------------------------------------------------------------------

const endpoint = (ip: string, port: number, icmp: boolean) => (icmp ? ip : `${ip}:${port}`);
const flowOf = (pkt: Pkt) => `${endpoint(pkt.src, pkt.sport, isIcmp(pkt.kind))} → ${endpoint(pkt.dst, pkt.dport, isIcmp(pkt.kind))}`;

export function packetView(pkt: Pkt, id: string, ethernet?: { src: string; dst: string }): Packet {
  const icmp = isIcmp(pkt.kind);
  const layers: PacketLayer[] = [];
  if (ethernet) layers.push({ name: 'Ethernet', summary: `${ethernet.src} → ${ethernet.dst}`, fields: [{ name: 'Source MAC', value: ethernet.src }, { name: 'Destination MAC', value: ethernet.dst }, { name: 'EtherType', value: '0x0800 (IPv4)' }] });
  layers.push({ name: 'IPv4', summary: `${pkt.src} → ${pkt.dst}`, fields: [{ name: 'Source', value: pkt.src }, { name: 'Destination', value: pkt.dst }, { name: 'TTL', value: String(pkt.ttl) }, { name: 'Protocol', value: icmp ? '1 (ICMP)' : '6 (TCP)' }] });
  layers.push(
    icmp
      ? { name: 'ICMP', summary: pkt.kind, fields: [{ name: 'Type', value: pkt.kind === 'echo request' ? '8 (echo request)' : '0 (echo reply)' }, { name: 'Identifier', value: String(pkt.sport) }, { name: 'Sequence', value: String(pkt.seq) }] }
      : { name: 'TCP', summary: `[${FLAGS[pkt.kind] ?? ''}]`, fields: [{ name: 'Source port', value: String(pkt.sport) }, { name: 'Destination port', value: String(pkt.dport) }, { name: 'Flags', value: pkt.kind }] },
  );
  return { id, summary: tcpdumpPacket(pkt), tone: icmp ? 'icmp' : 'tcp', layers };
}

export function fdbPanel(config: HostConfig, rows: string[][]): StatePanel {
  return { id: 'fdb', nodeId: 'bridge', title: L(`${config.bridge.name}: learned addresses (bridge fdb)`, `${config.bridge.name}: địa chỉ đã học (bridge fdb)`), columns: ['MAC', 'dev'], rows: rows.length > 0 ? rows : [['-', '-']] };
}

export function capturePanel(lines: CaptureLine[]): StatePanel {
  return { id: 'capture', nodeId: 'host', title: L('tcpdump -ni any (shortened)', 'tcpdump -ni any (rút gọn)'), columns: ['iface', '', 'packet'], rows: lines.map((line) => [line.iface, line.dir, tcpdumpPacket(line.pkt)]) };
}

export function conntrackPanel(connection: Connection, icmp: boolean): StatePanel {
  const row = (name: string, tuple: ConnTuple) => [name, endpoint(tuple.src, tuple.sport, icmp), endpoint(tuple.dst, tuple.dport, icmp)];
  return { id: 'conntrack', nodeId: 'host', title: L('conntrack entry', 'Mục conntrack'), columns: ['', 'src', 'dst'], rows: [row('original', connection.original), row('reply', connection.reply)] };
}

const TITLES: Record<Pkt['kind'], LocalizedText> = {
  SYN: same('SYN'),
  'SYN-ACK': same('SYN-ACK'),
  ACK: same('ACK'),
  'echo request': same('ICMP echo request'),
  'echo reply': same('ICMP echo reply'),
};

// --- Events to steps ----------------------------------------------------------------------------

export interface Player {
  /** Adds the steps for everything the simulation has done since the last call. */
  play(): void;
}

export function createPlayer(t: TraceBuilder, sim: HostSim, stage: Stage): Player {
  const { config } = stage;
  const { bridge } = config;
  let cursor = 0;
  let currentPacket = 0;
  let hookRows: string[][] = [];
  let shownFdb: string[][] = [];

  const byName = (name: string) => config.namespaces.find((ns) => ns.name === name);
  const byIp = (ip: string) => config.namespaces.find((ns) => ns.ip === ip);
  const macs = (pkt: Pkt) => {
    const src = byIp(pkt.src)?.mac ?? bridge.mac;
    const dst = byIp(pkt.dst)?.mac ?? bridge.mac;
    return { src, dst };
  };
  // NAT rewrites the addresses and the server's port, but in this model never the client's port or the echo id.
  const clientPort = (pkt: Pkt) => (pkt.kind === 'SYN-ACK' ? pkt.dport : pkt.sport);
  const seen = (event: HostEvent) => {
    const lines = sim.capture.slice(0, event.captured);
    const last = lines.at(-1);
    // Only the packets of the connection on stage, so that a second probe starts with an empty screen.
    return last ? lines.filter((line) => clientPort(line.pkt) === clientPort(last.pkt)) : [];
  };
  const hooksPanel = (): StatePanel => ({ id: 'hooks', nodeId: 'host', title: L('This packet through netfilter', 'Gói này đi qua netfilter'), columns: ['hook', '-i', '-o', L('source → destination', 'nguồn → đích'), 'verdict'], rows: hookRows });

  const hopDetail = (event: Extract<HostEvent, { type: 'hop' }>): LocalizedText => {
    const { from, to, pkt } = event;
    const ns = byName(from) ?? byName(to);
    if (ns && to === 'bridge')
      return say('The packet leaves `eth0` in netns {ns} and comes out of the other end of the cable, `{veth}`, a port of `{br}`. tcpdump marks it `P` there: the frame is addressed to some other MAC address, not to the port itself.', 'Gói rời `eth0` trong netns {ns} và ló ra ở đầu kia của sợi cáp, `{veth}`, một port của `{br}`. tcpdump đánh dấu nó là `P` ở đó: frame được gửi tới một địa chỉ MAC khác, không phải tới chính port này.', { ns: ns.name, veth: ns.veth, br: bridge.name });
    if (ns && from === 'bridge')
      return say('The forwarding table has {mac} on port `{veth}`, so the frame goes out of that port only and arrives on `eth0` inside netns {ns}.', 'Bảng chuyển tiếp ghi {mac} ở port `{veth}`, nên frame chỉ đi ra port đó và tới `eth0` bên trong netns {ns}.', { mac: ns.mac, veth: ns.veth, ns: ns.name });
    if (to === 'host' && from === 'bridge')
      return say('The frame is addressed to the MAC address of `{br}` itself, so it is not switched to another port: the bridge hands it up to the host’s IP stack, as a packet that arrived on the interface `{br}`.', 'Frame được gửi tới địa chỉ MAC của chính `{br}`, nên nó không được chuyển sang port khác: bridge giao nó lên IP stack của host, như một gói đi vào từ interface `{br}`.', { br: bridge.name });
    if (from === 'host' && to === 'bridge') return say('The host sends the packet out of its interface `{br}`, in a frame addressed to {mac}.', 'Host gửi gói ra interface `{br}` của mình, trong một frame gửi tới {mac}.', { br: bridge.name, mac: byIp(pkt.dst)?.mac ?? '' });
    if (from === 'host' && to === 'router') return say('It leaves `eth0` for the default gateway {gw}. tcpdump sees outgoing packets after POSTROUTING, so here the source is {src}.', 'Nó rời `eth0` tới default gateway {gw}. tcpdump thấy gói đi ra sau POSTROUTING, nên ở đây địa chỉ nguồn là {src}.', { gw: LAN.router, src: pkt.src });
    if (from === 'router' && to === 'outside') return say('The office router masquerades once more, to {wan}, and the packet crosses the internet. The server knows nothing about `{br}` or even about forge.', 'Router văn phòng masquerade thêm một lần nữa, thành {wan}, và gói băng qua Internet. Máy chủ không biết gì về `{br}`, thậm chí không biết có forge.', { wan: LAN.routerWan, br: bridge.name });
    if (from === 'outside') return say('The server answers the only address it has seen, {dst}.', 'Máy chủ trả lời địa chỉ duy nhất nó nhìn thấy, {dst}.', { dst: pkt.dst });
    if (from === 'router') return say('The router undoes its own NAT and delivers the packet to forge. tcpdump on `eth0` sees incoming packets before any hook: still addressed to {dst}.', 'Router đảo ngược phép NAT của chính nó và giao gói cho forge. tcpdump trên `eth0` thấy gói đi vào trước mọi hook: vẫn đang gửi tới {dst}.', { dst: pkt.dst });
    if (from === 'laptop')
      return inBridge(config, pkt.dst)
        ? say('The laptop has added a route: `ip route add {prefix} via {host}`. Anyone on the LAN can do that. The packet arrives on `eth0`, addressed straight to {dst}.', 'Laptop đã thêm một tuyến: `ip route add {prefix} via {host}`. Ai trong LAN cũng làm được. Gói tới `eth0`, gửi thẳng tới {dst}.', { prefix: bridge.prefix, host: LAN.host, dst: pkt.dst })
        : say('The laptop knows only forge: it connects to {dst}, port {port}. tcpdump on `eth0` sees the packet before any hook has touched it.', 'Laptop chỉ biết forge: nó kết nối tới {dst}, cổng {port}. tcpdump trên `eth0` thấy gói trước khi hook nào chạm vào nó.', { dst: pkt.dst, port: pkt.dport });
    return say('Out of `eth0`, straight to the laptop on the same LAN, from {src}.', 'Ra `eth0`, thẳng tới laptop trên cùng LAN, từ {src}.', { src: endpoint(pkt.src, pkt.sport, isIcmp(pkt.kind)) });
  };

  const hookStep = (event: Extract<HostEvent, { type: 'hook' }>) => {
    const { before, after, hook } = event;
    const icmp = isIcmp(before.kind);
    const from = { src: endpoint(before.src, before.sport, icmp), dst: endpoint(before.dst, before.dport, icmp) };
    const to = { src: endpoint(after.src, after.sport, icmp), dst: endpoint(after.dst, after.dport, icmp) };
    const reply = before.kind === 'SYN-ACK' || before.kind === 'echo reply';
    hookRows = [...hookRows, [hook, event.in || '-', event.out || '-', flowOf(after), event.verdict]];
    if (hook === 'PREROUTING') {
      const out = inBridge(config, after.dst) ? bridge.name : UPLINK;
      const change = event.rule
        ? say('The first hook, before the routing decision. `{rule}` rewrites the destination {a} to {b}, and conntrack remembers it for the rest of the connection.', 'Hook đầu tiên, trước quyết định định tuyến. `{rule}` đổi đích {a} thành {b}, và conntrack ghi nhớ cho phần còn lại của kết nối.', { rule: event.rule, a: from.dst, b: to.dst })
        : from.dst !== to.dst
          ? say('conntrack recognises the reply and puts the real destination back: {a} becomes {b}. No nat rule is read: those see only the first packet of a connection.', 'conntrack nhận ra gói trả lời và đặt lại đích thật: {a} thành {b}. Không luật nat nào được đọc: chúng chỉ thấy gói đầu tiên của một kết nối.', { a: from.dst, b: to.dst })
          : reply
            ? L('A reply on a tracked connection. Its destination needs no translation.', 'Một gói trả lời trên kết nối đang được theo dõi. Đích của nó không cần chuyển đổi.')
            : L('The first hook, before the routing decision. No DNAT rule matches, so the destination stays as it is.', 'Hook đầu tiên, trước quyết định định tuyến. Không luật DNAT nào khớp, nên đích giữ nguyên.');
      const decision = config.ipForward
        ? say('Then the routing decision: {dst} is not an address of this host, so the packet must leave through `{out}`, and `ip_forward` is 1.', 'Sau đó là quyết định định tuyến: {dst} không phải địa chỉ của host này, nên gói phải đi ra qua `{out}`, và `ip_forward` bằng 1.', { dst: after.dst, out })
        : say('Then the routing decision: {dst} is not an address of this host.', 'Sau đó là quyết định định tuyến: {dst} không phải địa chỉ của host này.', { dst: after.dst });
      t.local('host', { title: L('PREROUTING, then routing', 'PREROUTING, rồi định tuyến'), detail: join(change, decision), state: [hooksPanel(), conntrackPanel(event.connection, icmp), capturePanel(seen(event))] });
      return;
    }
    if (hook === 'FORWARD') {
      const bridged = event.bridged
        ? say('This frame is only being switched between two ports, but `br_netfilter` is loaded and `bridge-nf-call-iptables` is 1, so iptables sees it too, with `{br}` as both interfaces.', 'Frame này chỉ đang được chuyển giữa hai port, nhưng `br_netfilter` đã được nạp và `bridge-nf-call-iptables` bằng 1, nên iptables cũng thấy nó, với `{br}` là cả hai interface.', { br: bridge.name })
        : undefined;
      const dropped = event.verdict === 'DROP';
      const why = event.rule.startsWith('-P')
        ? dropped
          ? say('No rule matches `-i {in} -o {out}` for this packet, so the policy decides: DROP. The packet is gone and nobody is told.', 'Không luật nào khớp `-i {in} -o {out}` với gói này, nên chính sách quyết định: DROP. Gói biến mất và không ai được báo.', { in: event.in, out: event.out })
          : say('No rule matches `-i {in} -o {out}`, and the policy is ACCEPT.', 'Không luật nào khớp `-i {in} -o {out}`, và chính sách là ACCEPT.', { in: event.in, out: event.out })
        : say('`{rule}` matches: {verdict}.', '`{rule}` khớp: {verdict}.', { rule: event.rule, verdict: event.verdict });
      const between = event.bridged || dropped ? undefined : say('This chain sees {flow}: after DNAT, before MASQUERADE. The TTL is down to {ttl}.', 'Chain này thấy {flow}: sau DNAT, trước MASQUERADE. TTL đã giảm còn {ttl}.', { flow: flowOf(after), ttl: after.ttl });
      t.local(event.bridged ? 'bridge' : 'host', {
        title: dropped ? L('FORWARD drops it', 'FORWARD bỏ gói') : same('FORWARD'),
        detail: join(bridged, why, between, dropped && reply ? L('It was the reply: the request had got through, and still nothing works.', 'Đây lại là gói trả lời: yêu cầu đã đi qua được, mà vẫn không có gì chạy.') : undefined),
        status: dropped ? 'dropped' : 'info',
        state: [hooksPanel(), capturePanel(seen(event))],
      });
      return;
    }
    const leaks = !reply && event.out === UPLINK && inBridge(config, after.src);
    const detail = event.rule
      ? say('The last hook. `{rule}` rewrites the source {a} to {b}, the address of the outgoing interface. conntrack now holds both versions, so the reply can be translated back.', 'Hook cuối cùng. `{rule}` đổi nguồn {a} thành {b}, địa chỉ của interface đi ra. Giờ conntrack giữ cả hai phiên bản, nên gói trả lời sẽ được đổi ngược lại.', { rule: event.rule, a: from.src, b: to.src })
      : from.src !== to.src
        ? say('conntrack replaces the source {a} with {b}: the client must get its answer from the address it connected to.', 'conntrack thay nguồn {a} bằng {b}: client phải nhận câu trả lời từ đúng địa chỉ nó đã kết nối tới.', { a: from.src, b: to.src })
        : leaks
          ? say('No nat rule matches a packet leaving through `{out}`, so it goes out with its private source {src}, which means nothing outside this host.', 'Không luật nat nào khớp với gói đi ra qua `{out}`, nên nó đi ra với nguồn riêng {src}, một địa chỉ vô nghĩa bên ngoài host này.', { out: event.out, src: after.src })
          : L('The last hook. Nothing to translate here.', 'Hook cuối cùng. Ở đây không có gì cần chuyển đổi.');
    t.local('host', { title: same('POSTROUTING'), detail, status: leaks ? 'error' : 'info', state: [hooksPanel(), conntrackPanel(event.connection, icmp), capturePanel(seen(event))] });
  };

  const arpSteps = (event: Extract<HostEvent, { type: 'arp' }>) => {
    const asker = byName(event.asker);
    const owner = event.owner === null ? undefined : byName(event.owner);
    const ownerMac = owner?.mac ?? bridge.mac;
    if (event.owner === null) {
      const plugged = asker?.attached ?? true;
      t.local(asker?.name ?? 'host', {
        title: L('ARP: nobody answers', 'ARP: không ai trả lời'),
        detail: join(
          say('Who has {ip}?', 'Ai có {ip}?', { ip: event.target }),
          plugged
            ? say('The bridge floods the question to every port, but no port leads to {ip}: its veth end is not attached to `{br}`.', 'Bridge phát câu hỏi ra mọi port, nhưng không port nào dẫn tới {ip}: đầu veth của nó chưa được gắn vào `{br}`.', { ip: event.target, br: bridge.name })
            : say('The question never gets anywhere: `{veth}` is not attached to `{br}`.', 'Câu hỏi không đi tới đâu: `{veth}` chưa được gắn vào `{br}`.', { veth: asker?.veth ?? '', br: bridge.name }),
          L('After three tries the kernel reports `Destination Host Unreachable`.', 'Sau ba lần thử, kernel báo `Destination Host Unreachable`.'),
        ),
        status: 'dropped',
        state: [fdbPanel(config, event.fdb)],
      });
      shownFdb = event.fdb;
      return;
    }
    if (!stage.arpInFull || !asker) {
      t.local('bridge', {
        title: say('ARP for {ip}', 'ARP cho {ip}', { ip: event.target }),
        detail: say('{who} asks for {ip}, and {mac} answers. Reading the source addresses of both frames, `{br}` learns which port leads to which MAC address.', '{who} hỏi {ip}, và {mac} trả lời. Nhờ đọc địa chỉ nguồn của cả hai frame, `{br}` học được port nào dẫn tới địa chỉ MAC nào.', { who: asker ? `netns ${asker.name}` : 'forge', ip: event.target, mac: ownerMac, br: bridge.name }),
        state: [fdbPanel(config, event.fdb)],
      });
      shownFdb = event.fdb;
      return;
    }
    const target = owner?.name ?? 'host';
    const arpPacket = (kind: 'request' | 'reply'): Packet => ({
      id: `arp-${kind}-${event.target}`,
      summary: kind === 'request' ? `ARP, Request who-has ${event.target} tell ${asker.ip}, length 28` : `ARP, Reply ${event.target} is-at ${ownerMac}, length 28`,
      tone: 'arp',
      layers: [
        { name: 'Ethernet', fields: [{ name: 'Source MAC', value: kind === 'request' ? asker.mac : ownerMac }, { name: 'Destination MAC', value: kind === 'request' ? 'ff:ff:ff:ff:ff:ff' : asker.mac }, { name: 'EtherType', value: '0x0806 (ARP)' }] },
        { name: 'ARP', fields: [{ name: 'Operation', value: kind === 'request' ? '1 (request)' : '2 (reply)' }, { name: 'Sender', value: kind === 'request' ? `${asker.mac} · ${asker.ip}` : `${ownerMac} · ${event.target}` }, { name: 'Target IP', value: kind === 'request' ? event.target : asker.ip }] },
      ],
    });
    const afterRequest = [...shownFdb.filter(([mac]) => mac !== asker.mac), [asker.mac, asker.veth]];
    t.hop(asker.name, 'bridge', { title: L('ARP request', 'ARP request'), detail: say('“Who has {ip}? Tell {me}.” A broadcast frame, because netns {ns} does not know the MAC address yet.', '“Ai có {ip}? Hãy báo cho {me}.” Một frame broadcast, vì netns {ns} chưa biết địa chỉ MAC.', { ip: event.target, me: asker.ip, ns: asker.name }), packet: arpPacket('request'), duration: 1 });
    t.local('bridge', { title: L('Learn, then flood', 'Học, rồi phát tràn'), detail: say('`{br}` does what a switch does: it notes that {mac} is behind port `{veth}`, then sends the broadcast out of every other port and to the host’s own interface `{br}`.', '`{br}` làm đúng việc của một switch: nó ghi lại rằng {mac} nằm sau port `{veth}`, rồi gửi broadcast ra mọi port khác và tới interface `{br}` của chính host.', { br: bridge.name, mac: asker.mac, veth: asker.veth }), state: [fdbPanel(config, afterRequest)] });
    t.hop('bridge', target, { title: L('ARP request', 'ARP request'), detail: say('{ip} is its address, so it will answer. Everyone else ignores the question.', '{ip} là địa chỉ của nó, nên nó sẽ trả lời. Những bên khác bỏ qua câu hỏi.', { ip: event.target }), packet: arpPacket('request'), duration: 1 });
    t.hop(target, 'bridge', { title: L('ARP reply', 'ARP reply'), detail: say('“{ip} is at {mac}.” A unicast frame back to {to}.', '“{ip} ở {mac}.” Một frame unicast gửi về {to}.', { ip: event.target, mac: ownerMac, to: asker.mac }), packet: arpPacket('reply'), duration: 1 });
    t.hop('bridge', asker.name, { title: L('ARP reply', 'ARP reply'), detail: say('The bridge learned {mac} from the reply and already knows port `{veth}`, so nothing is flooded this time.', 'Bridge học được {mac} từ gói trả lời và đã biết port `{veth}`, nên lần này không phải phát tràn.', { mac: ownerMac, veth: asker.veth }), packet: arpPacket('reply'), duration: 1, state: [fdbPanel(config, event.fdb)] });
    shownFdb = event.fdb;
  };

  const step = (event: HostEvent) => {
    if (event.packet !== currentPacket) {
      currentPacket = event.packet;
      hookRows = [];
    }
    switch (event.type) {
      case 'route': {
        if (!event.ok) return;
        t.local(event.ns, {
          title: say('Route lookup in netns {ns}', 'Tra bảng định tuyến trong netns {ns}', { ns: event.ns }),
          detail:
            event.via === null
              ? say('{dst} is inside {prefix}, the connected route on `eth0`: a neighbour, reached directly on layer 2. No router is needed.', '{dst} nằm trong {prefix}, tuyến nối trực tiếp trên `eth0`: một láng giềng, tới được thẳng ở tầng 2. Không cần router nào.', { dst: event.dst, prefix: bridge.prefix })
              : say('The namespace has its own routing table: {dst} matches only `default via {via}`, the address of `{br}` on the host.', 'Namespace có bảng định tuyến riêng: {dst} chỉ khớp `default via {via}`, địa chỉ của `{br}` trên host.', { dst: event.dst, via: event.via, br: bridge.name }),
        });
        return;
      }
      case 'arp':
        arpSteps(event);
        return;
      case 'hop': {
        const { from, to, pkt } = event;
        const inside = from === 'bridge' || to === 'bridge';
        t.hop(from, to, {
          title: TITLES[pkt.kind],
          detail: hopDetail(event),
          packet: packetView(pkt, `${pkt.kind}-${event.packet}`, inside ? macs(pkt) : undefined),
          duration: from === 'outside' || to === 'outside' ? 7 : 1,
          wait: Math.max(0, Math.floor(event.at / 1000) - t.now),
          ...(sim.capture.length > 0 ? { state: [capturePanel(seen(event))] } : {}),
        });
        return;
      }
      case 'hook':
        hookStep(event);
        return;
      case 'drop': {
        const { drop } = event;
        // FORWARD drops and unanswered ARP have already been shown by the step that decided them.
        if (drop.reason === 'forward' || drop.reason === 'no-arp') return;
        if (drop.reason === 'no-route') {
          const request = drop.pkt.kind === 'SYN' || drop.pkt.kind === 'echo request';
          t.local(drop.where, {
            title: same('Network is unreachable'),
            detail: say('The routing table of netns {ns} holds one entry, the connected {prefix}. Nothing matches {dst}, so the kernel refuses to send.', 'Bảng định tuyến của netns {ns} chỉ có một mục, mạng nối trực tiếp {prefix}. Không gì khớp {dst}, nên kernel từ chối gửi.', { ns: drop.where, prefix: bridge.prefix, dst: drop.pkt.dst }),
            status: 'dropped',
          });
          if (!request) t.annotate({ detail: say('The request arrived, but netns {ns} has no route back to {dst}: the answer cannot leave.', 'Yêu cầu đã tới nơi, nhưng netns {ns} không có tuyến về {dst}: câu trả lời không đi ra được.', { ns: drop.where, dst: drop.pkt.dst }) });
          return;
        }
        if (drop.reason === 'no-forwarding') {
          t.local('host', {
            title: L('ip_forward is 0', 'ip_forward bằng 0'),
            detail: say('This machine is a host, not a router: a packet that came in on `{in}` and belongs out of `{out}` is discarded before FORWARD. No ICMP error is sent; only the counter `IpInAddrErrors` moves (`nstat -az IpInAddrErrors`).', 'Máy này là một host, không phải router: gói vào từ `{in}` mà phải ra `{out}` bị vứt bỏ trước FORWARD. Không có lỗi ICMP nào được gửi; chỉ bộ đếm `IpInAddrErrors` tăng (`nstat -az IpInAddrErrors`).', { in: drop.in ?? '', out: drop.out ?? '' }),
            status: 'dropped',
            state: [hooksPanel(), capturePanel(seen(event))],
          });
          return;
        }
        t.local('router', {
          title: L('A source nobody can answer', 'Một địa chỉ nguồn không ai trả lời được'),
          detail: say('The source is still {src}. The office router accepts only {lan} from the inside and has no route to {prefix}, so it drops the packet; even if it did not, the reply could never find its way back.', 'Nguồn vẫn là {src}. Router văn phòng chỉ nhận {lan} từ bên trong và không có tuyến tới {prefix}, nên nó bỏ gói; mà dù không bỏ, gói trả lời cũng không bao giờ tìm được đường về.', { src: drop.pkt.src, lan: LAN.prefix, prefix: bridge.prefix }),
          status: 'dropped',
          state: [capturePanel(seen(event))],
        });
        return;
      }
      case 'answered': {
        const icmp = isIcmp(event.pkt.kind);
        t.local(event.by, {
          title: icmp ? L('Reply received', 'Đã nhận trả lời') : L('Connection established', 'Kết nối được thiết lập'),
          detail: icmp ? say('{dst} answered.', '{dst} đã trả lời.', { dst: event.pkt.dst }) : L('The ACK follows the same path, and from now on conntrack translates every packet without reading the nat rules again.', 'Gói ACK đi theo đúng đường đó, và từ giờ conntrack chuyển đổi mọi gói mà không đọc lại luật nat.'),
          status: 'success',
          state: [...(event.connection ? [conntrackPanel(event.connection, icmp)] : []), capturePanel(seen(event))],
        });
        return;
      }
      case 'gave-up':
        t.local(event.ns, {
          title: L('Timeout', 'Hết giờ'),
          detail: say('No answer in {s} s; packets sent: {n}. From here every silent drop looks the same; only a capture on each interface shows how far the packet got.', 'Không có trả lời trong {s} s; số gói đã gửi: {n}. Nhìn từ đây mọi kiểu bỏ gói im lặng đều giống nhau; chỉ bắt gói trên từng interface mới cho biết gói đi được tới đâu.', { n: event.attempts, s: event.waited }),
          status: 'error',
          wait: Math.max(0, Math.floor(event.at / 1000) - t.now),
          state: [capturePanel(seen(event))],
        });
        return;
    }
  };

  return {
    play() {
      for (; cursor < sim.events.length; cursor += 1) {
        const event = sim.events[cursor];
        if (event) step(event);
      }
    },
  };
}
