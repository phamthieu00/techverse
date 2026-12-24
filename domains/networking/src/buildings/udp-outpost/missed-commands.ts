import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Packet, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * EV chargers reach their control server over LTE. Each cabinet has a Linux
 * router that masquerades the charger, and the router's own address is in the
 * carrier's shared space (100.64.0.0/10), so a carrier-grade NAT sits in front
 * of it. The charger agent sends a heartbeat every 60 s; the carrier forgets an
 * idle UDP mapping after 30 s, so a command that comes later than that after
 * the last outbound packet has nowhere to go.
 *
 * The router's conntrack follows the Linux rules (`nf_conntrack_proto_udp.c`):
 * an entry lives `nf_conntrack_udp_timeout` seconds until it has seen traffic
 * both ways for more than 2 s, then `nf_conntrack_udp_timeout_stream` seconds
 * and it is marked ASSURED. Every packet in either direction refreshes it. The
 * carrier NAT is modelled as RFC 4787 allows: endpoint-independent mapping,
 * refreshed by outbound packets only, silently dropping inbound packets that
 * match no mapping, and allocating a new external port for each new mapping.
 */

export const ADDR = {
  charger: '192.168.8.20',
  routerLan: '192.168.8.1',
  routerWan: '100.64.37.14',
  carrierPublic: '203.0.113.77',
  server: '198.51.100.40',
} as const;

export const AGENT_PORT = 40001;
export const CONTROL_PORT = 7400;
const FIRST_CARRIER_PORT = 31744;
/** Measured idle timeout of the carrier's NAT for UDP. */
export const CARRIER_TIMEOUT = 30_000;
const ACK_WAIT = 2_000;
const STREAM_AFTER = 2_000;
export const WINDOW = 240_000;
const FIRST_HEARTBEAT = 3_000;
/** When the operators pressed buttons in the control panel, in ms from 21:00:00. */
export const COMMAND_TIMES = [12_000, 50_000, 86_000, 140_000, 178_000, 200_000, 235_000];
const COMMAND_TEXT = ['unlock connector 1', 'set power limit 22 kW', 'unlock connector 2', 'start session 8812', 'unlock connector 1', 'stop session 8812', 'set power limit 11 kW'];

const LATENCY = { 'charger-router': 2, 'router-carrier': 25, 'carrier-server': 15 } as const;
const BYTES = { heartbeat: 24, 'hb-ack': 8, command: 96, 'cmd-ack': 16 } as const;

export interface World {
  heartbeat: number;
  udpTimeout: number;
  udpStreamTimeout: number;
  portForward: boolean;
  commandAttempts: number;
}

export const BROKEN: World = { heartbeat: 60_000, udpTimeout: 30, udpStreamTimeout: 120, portForward: false, commandAttempts: 1 };

type Kind = keyof typeof BYTES;
type Node = 'charger' | 'router' | 'carrier' | 'server';

interface Pkt {
  kind: Kind;
  /** Command number for commands and their acks; heartbeat number otherwise. */
  n: number;
  attempt: number;
  /** Carrier's external port: stamped on the way up, the destination on the way down. */
  port: number;
}

interface Arrival {
  at: number;
  node: Node;
  dir: 'up' | 'down';
  pkt: Pkt;
  seq: number;
}

export interface CaptureLine {
  at: number;
  where: 'server' | 'router';
  dir: 'in' | 'out';
  kind: Kind;
  port: number;
}

export interface CommandResult {
  n: number;
  text: string;
  sentAt: number;
  attempts: number;
  ports: number[];
  ackedAt: number | null;
}

export interface ConntrackUpdate {
  at: number;
  created: number;
  expires: number;
  assured: boolean;
}

export interface Mapping {
  port: number;
  created: number;
  /** When the mapping expired or was last seen alive at the end of the window. */
  lastOutbound: number;
}

export interface Run {
  world: World;
  commands: CommandResult[];
  capture: CaptureLine[];
  mappings: Mapping[];
  conntrack: ConntrackUpdate[];
  log: { at: number; text: string }[];
  drops: { at: number; node: Node; kind: Kind; n: number; reason: 'carrier-no-mapping' | 'router-no-entry' }[];
  build(t: TraceBuilder): void;
}

const NODES: TraceNode[] = [
  { id: 'charger', kind: 'client', label: L('Charger agent', 'Agent trạm sạc'), caption: `${ADDR.charger}:${AGENT_PORT}`, position: { x: 0, y: 150 } },
  { id: 'router', kind: 'router', label: L('Cabinet LTE router', 'Router LTE trong tủ'), caption: `${ADDR.routerLan} · ${ADDR.routerWan}`, position: { x: 230, y: 150 } },
  { id: 'carrier', kind: 'nat', label: L('Carrier-grade NAT', 'NAT của nhà mạng (CGNAT)'), caption: ADDR.carrierPublic, position: { x: 470, y: 150 } },
  { id: 'server', kind: 'server', label: L('control.fleet.example', 'control.fleet.example'), caption: `${ADDR.server}:${CONTROL_PORT}`, position: { x: 720, y: 150 } },
];
const LINKS: TraceLink[] = [
  { id: 'charger-router', a: 'charger', b: 'router', label: 'lan0' },
  { id: 'router-carrier', a: 'router', b: 'carrier', label: 'wwan0 · LTE' },
  { id: 'carrier-server', a: 'carrier', b: 'server' },
];

const latency = (a: Node, b: Node) => LATENCY[`${a}-${b}` as keyof typeof LATENCY] ?? LATENCY[`${b}-${a}` as keyof typeof LATENCY];

const KIND_TEXT: Record<Kind, LocalizedText> = {
  heartbeat: L('Heartbeat', 'Heartbeat'),
  'hb-ack': L('Heartbeat ack', 'Ack heartbeat'),
  command: L('Command', 'Lệnh'),
  'cmd-ack': L('Command ack', 'Ack lệnh'),
};

function packetFor(pkt: Pkt, dir: 'up' | 'down', at: Node): Packet {
  // Addresses as they look on the segment the packet is about to cross.
  const inside = at === 'charger' || (at === 'router' && dir === 'down');
  const carrierSide = (at === 'router' && dir === 'up') || (at === 'carrier' && dir === 'down');
  const client = inside ? `${ADDR.charger}.${AGENT_PORT}` : carrierSide ? `${ADDR.routerWan}.${AGENT_PORT}` : `${ADDR.carrierPublic}.${pkt.port}`;
  const server = `${ADDR.server}.${CONTROL_PORT}`;
  const [src, dst] = dir === 'up' ? [client, server] : [server, client];
  const bytes = BYTES[pkt.kind];
  return {
    id: `${pkt.kind}-${pkt.n}-${pkt.attempt}`,
    summary: `${src} > ${dst}: UDP, length ${bytes}`,
    tone: 'udp',
    layers: [
      { name: 'UDP', fields: [{ name: 'Source port', value: src.split('.').pop() ?? '' }, { name: 'Destination port', value: dst.split('.').pop() ?? '' }, { name: 'Length', value: String(bytes + 8) }] },
      { name: 'Agent protocol', fields: [{ name: 'Type', value: pkt.kind }, { name: pkt.kind.startsWith('c') ? 'Command' : 'Heartbeat', value: String(pkt.n) }] },
    ],
  };
}

export function simulate(world: World): Run {
  const queue: Arrival[] = [];
  let seq = 0;
  const push = (arrival: Omit<Arrival, 'seq'>) => {
    queue.push({ ...arrival, seq: seq++ });
  };
  const steps: ((t: TraceBuilder) => void)[] = [];
  const capture: CaptureLine[] = [];
  const conntrack: ConntrackUpdate[] = [];
  const log: Run['log'] = [];
  const drops: Run['drops'] = [];
  const mappings: Mapping[] = [];
  let mapping: { port: number; expires: number } | null = null;
  let nextPort = FIRST_CARRIER_PORT;
  const ct: { entry: { created: number; expires: number; seenReply: boolean; assured: boolean } | null } = { entry: null };
  let known: number | null = null;
  const commands: CommandResult[] = COMMAND_TIMES.map((sentAt, index) => ({ n: index + 1, text: COMMAND_TEXT[index] ?? '', sentAt, attempts: 0, ports: [], ackedAt: null }));
  const timers: { at: number; command: number }[] = [];

  const hop = (at: number, from: Node, to: Node, pkt: Pkt, dir: 'up' | 'down', detail: LocalizedText) => {
    const packet = packetFor(pkt, dir, from);
    steps.push((t) => t.hop(from, to, { title: KIND_TEXT[pkt.kind], detail, packet, wait: Math.max(0, at - t.now), duration: latency(from, to) }));
    push({ at: at + latency(from, to), node: to, dir, pkt });
  };
  const local = (at: number, node: Node, title: LocalizedText, detail: LocalizedText, status: 'info' | 'error' | 'dropped' | 'success') => {
    steps.push((t) => t.local(node, { title, detail, wait: Math.max(0, at - t.now), status }));
  };

  for (let at = FIRST_HEARTBEAT, n = 1; at < WINDOW; at += world.heartbeat, n += 1) {
    push({ at, node: 'charger', dir: 'up', pkt: { kind: 'heartbeat', n, attempt: 1, port: 0 } });
  }
  const sendCommand = (at: number, command: CommandResult) => {
    if (known === null) return;
    command.attempts += 1;
    command.ports.push(known);
    log.push({ at, text: `command ${command.n} "${command.text}" -> ${ADDR.carrierPublic}:${known} (attempt ${command.attempts}/${world.commandAttempts})` });
    capture.push({ at, where: 'server', dir: 'out', kind: 'command', port: known });
    hop(at, 'server', 'carrier', { kind: 'command', n: command.n, attempt: command.attempts, port: known }, 'down', command.attempts === 1 ? say('An operator presses “{text}”. The server sends it to {ip}:{port}, where the last heartbeat came from.', 'Một nhân viên vận hành bấm “{text}”. Máy chủ gửi lệnh tới {ip}:{port}, nơi heartbeat gần nhất xuất phát.', { text: command.text, ip: ADDR.carrierPublic, port: known }) : say('No ack yet: attempt {n} of {total}, to {ip}:{port}.', 'Chưa có ack: lần {n}/{total}, tới {ip}:{port}.', { n: command.attempts, total: world.commandAttempts, ip: ADDR.carrierPublic, port: known }));
    timers.push({ at: at + ACK_WAIT, command: command.n });
  };

  const refresh = (at: number, reply: boolean) => {
    let entry = ct.entry;
    if (!entry || at >= entry.expires) {
      if (reply) return false;
      entry = { created: at, expires: at + world.udpTimeout * 1000, seenReply: false, assured: false };
      ct.entry = entry;
    } else {
      if (reply) entry.seenReply = true;
      const stream = entry.seenReply && at > entry.created + STREAM_AFTER;
      if (stream) entry.assured = true;
      entry.expires = at + (stream ? world.udpStreamTimeout : world.udpTimeout) * 1000;
    }
    conntrack.push({ at, created: entry.created, expires: entry.expires, assured: entry.assured });
    return true;
  };

  for (;;) {
    const nextArrival = queue.reduce<Arrival | null>((best, item) => (!best || item.at < best.at || (item.at === best.at && item.seq < best.seq) ? item : best), null);
    const pendingCommand = commands.find((command) => command.attempts === 0 && command.sentAt <= WINDOW);
    const nextTimer = timers.reduce<{ at: number; command: number } | null>((best, item) => (!best || item.at < best.at ? item : best), null);
    const candidates = [nextArrival?.at, pendingCommand?.sentAt, nextTimer?.at].filter((value): value is number => value !== undefined);
    if (candidates.length === 0) break;
    const now = Math.min(...candidates);

    if (pendingCommand && pendingCommand.sentAt === now && (!nextArrival || nextArrival.at > now)) {
      if (known === null) pendingCommand.attempts = -1;
      else sendCommand(now, pendingCommand);
      continue;
    }
    if (nextTimer && nextTimer.at === now && (!nextArrival || nextArrival.at > now)) {
      timers.splice(timers.indexOf(nextTimer), 1);
      const command = commands[nextTimer.command - 1];
      if (!command || command.ackedAt !== null) continue;
      if (command.attempts < world.commandAttempts) {
        sendCommand(now, command);
      } else {
        log.push({ at: now, text: `command ${command.n}: no ack after ${ACK_WAIT} ms (attempt ${command.attempts}/${world.commandAttempts}), giving up` });
        local(now, 'server', say('Command {n}: no ack', 'Lệnh {n}: không có ack', { n: command.n }), say('{ms} ms without an answer. `sendto()` succeeded every time, so the server has no error to report: only silence. It gives up after {attempts} attempt(s).', '{ms} ms không có câu trả lời. `sendto()` lần nào cũng thành công, nên máy chủ không có lỗi nào để báo: chỉ có im lặng. Nó bỏ cuộc sau {attempts} lần thử.', { ms: ACK_WAIT, attempts: command.attempts }), 'error');
      }
      continue;
    }
    if (!nextArrival) break;
    queue.splice(queue.indexOf(nextArrival), 1);
    const { node, dir, pkt } = nextArrival;
    if (dir === 'up') {
      if (node === 'charger') {
        hop(now, 'charger', 'router', pkt, 'up', pkt.kind === 'heartbeat' ? say('Heartbeat {n} from the agent’s socket, source port {port}.', 'Heartbeat {n} từ socket của agent, cổng nguồn {port}.', { n: pkt.n, port: AGENT_PORT }) : say('The charger acknowledges command {n}.', 'Trạm sạc xác nhận lệnh {n}.', { n: pkt.n }));
      } else if (node === 'router') {
        const fresh = !ct.entry || now >= ct.entry.expires;
        refresh(now, false);
        capture.push({ at: now, where: 'router', dir: 'out', kind: pkt.kind, port: AGENT_PORT });
        hop(now, 'router', 'carrier', pkt, 'up', fresh ? say('No conntrack entry for this flow: the router creates one and masquerades the source to {ip}:{port}.', 'Chưa có mục conntrack cho luồng này: router tạo mục mới và masquerade nguồn thành {ip}:{port}.', { ip: ADDR.routerWan, port: AGENT_PORT }) : say('Masqueraded to {ip}:{port}; the conntrack entry is refreshed.', 'Được masquerade thành {ip}:{port}; mục conntrack được làm mới.', { ip: ADDR.routerWan, port: AGENT_PORT }));
      } else if (node === 'carrier') {
        const fresh = !mapping || now >= mapping.expires;
        if (fresh) {
          mapping = { port: nextPort, expires: now + CARRIER_TIMEOUT };
          mappings.push({ port: nextPort, created: now, lastOutbound: now });
          nextPort += 1;
        } else if (mapping) {
          mapping.expires = now + CARRIER_TIMEOUT;
        }
        const current = mappings[mappings.length - 1];
        if (current) current.lastOutbound = now;
        const port = mapping?.port ?? 0;
        hop(now, 'carrier', 'server', { ...pkt, port }, 'up', fresh ? say('The carrier has no mapping for {ip}:{local} any more: it allocates a new one, {pub}:{port}.', 'Nhà mạng không còn ánh xạ nào cho {ip}:{local}: nó cấp ánh xạ mới, {pub}:{port}.', { ip: ADDR.routerWan, local: AGENT_PORT, pub: ADDR.carrierPublic, port }) : say('Same mapping, {pub}:{port}; its idle timer restarts.', 'Vẫn ánh xạ {pub}:{port}; bộ đếm thời gian rảnh khởi động lại.', { pub: ADDR.carrierPublic, port }));
      } else {
        capture.push({ at: now, where: 'server', dir: 'in', kind: pkt.kind, port: pkt.port });
        if (pkt.kind === 'heartbeat') {
          if (known !== pkt.port) log.push({ at: now, text: `heartbeat from ${ADDR.carrierPublic}:${pkt.port}${known === null ? '' : `, address changed (was :${known})`}` });
          known = pkt.port;
          capture.push({ at: now, where: 'server', dir: 'out', kind: 'hb-ack', port: pkt.port });
          hop(now, 'server', 'carrier', { kind: 'hb-ack', n: pkt.n, attempt: 1, port: pkt.port }, 'down', say('The server records {ip}:{port} as the charger’s address and acknowledges.', 'Máy chủ ghi {ip}:{port} là địa chỉ của trạm sạc và gửi xác nhận.', { ip: ADDR.carrierPublic, port: pkt.port }));
        } else if (pkt.kind === 'cmd-ack') {
          const command = commands[pkt.n - 1];
          if (command && command.ackedAt === null) {
            command.ackedAt = now;
            log.push({ at: now, text: `command ${command.n} acked in ${now - command.sentAt} ms` });
            local(now, 'server', say('Command {n} acknowledged', 'Lệnh {n} đã được xác nhận', { n: command.n }), say('“{text}” reached the charger {ms} ms after the button was pressed.', '“{text}” tới trạm sạc {ms} ms sau khi nút được bấm.', { text: command.text, ms: now - command.sentAt }), 'success');
          }
        }
      }
      continue;
    }
    // Downstream.
    if (node === 'carrier') {
      if (!mapping || now >= mapping.expires || mapping.port !== pkt.port) {
        drops.push({ at: now, node, kind: pkt.kind, n: pkt.n, reason: 'carrier-no-mapping' });
        local(now, 'carrier', say('{what} dropped', '{what} bị bỏ', { what: KIND_TEXT[pkt.kind] }), say('Nothing has left {ip}:{local} for more than {s} s, so the carrier has forgotten {pub}:{port}. The datagram matches no mapping and is discarded without an ICMP error.', 'Đã hơn {s} s không có gì đi ra từ {ip}:{local}, nên nhà mạng đã quên {pub}:{port}. Datagram không khớp ánh xạ nào và bị bỏ mà không có lỗi ICMP nào.', { ip: ADDR.routerWan, local: AGENT_PORT, s: CARRIER_TIMEOUT / 1000, pub: ADDR.carrierPublic, port: pkt.port }), 'dropped');
        continue;
      }
      hop(now, 'carrier', 'router', pkt, 'down', say('The mapping {pub}:{port} is alive: rewritten to {ip}:{local}.', 'Ánh xạ {pub}:{port} còn sống: được đổi thành {ip}:{local}.', { pub: ADDR.carrierPublic, port: pkt.port, ip: ADDR.routerWan, local: AGENT_PORT }));
    } else if (node === 'router') {
      const alive = refresh(now, true);
      if (!alive && !world.portForward) {
        drops.push({ at: now, node, kind: pkt.kind, n: pkt.n, reason: 'router-no-entry' });
        local(now, 'router', say('{what} dropped', '{what} bị bỏ', { what: KIND_TEXT[pkt.kind] }), L('No conntrack entry matches and nothing listens on the router: the INPUT policy drops it.', 'Không mục conntrack nào khớp và không có gì lắng nghe trên router: chính sách INPUT bỏ nó.'), 'dropped');
        continue;
      }
      capture.push({ at: now, where: 'router', dir: 'in', kind: pkt.kind, port: AGENT_PORT });
      hop(now, 'router', 'charger', pkt, 'down', L('conntrack matches the reply direction and un-masquerades it to the charger.', 'conntrack khớp chiều trả lời và đổi địa chỉ ngược về trạm sạc.'));
    } else if (node === 'charger') {
      if (pkt.kind === 'command') {
        local(now, 'charger', say('Command {n} executed', 'Lệnh {n} được thực hiện', { n: pkt.n }), say('The charger runs “{text}” and acknowledges it.', 'Trạm sạc chạy “{text}” và gửi xác nhận.', { text: commands[pkt.n - 1]?.text ?? '' }), 'success');
        push({ at: now, node: 'charger', dir: 'up', pkt: { kind: 'cmd-ack', n: pkt.n, attempt: pkt.attempt, port: 0 } });
      }
    }
  }

  return {
    world,
    commands,
    capture: capture.sort((a, b) => a.at - b.at),
    mappings,
    conntrack,
    log,
    drops,
    build(t) {
      for (const step of steps) step(t);
    },
  };
}

// --- Fixes, worlds and traces ------------------------------------------------------------

type FixId = 'heartbeat-25' | 'heartbeat-45' | 'router-timeouts' | 'port-forward' | 'server-retries';

export function worldFor(fix?: string): World {
  switch (fix) {
    case 'heartbeat-25':
      return { ...BROKEN, heartbeat: 25_000 };
    case 'heartbeat-45':
      return { ...BROKEN, heartbeat: 45_000 };
    case 'router-timeouts':
      return { ...BROKEN, udpTimeout: 180, udpStreamTimeout: 300 };
    case 'port-forward':
      return { ...BROKEN, portForward: true };
    case 'server-retries':
      return { ...BROKEN, commandAttempts: 3 };
    default:
      return BROKEN;
  }
}

const delivered = (run: Run) => run.commands.filter((command) => command.ackedAt !== null).length;

export function runTrace(run: Run, id: string): Trace {
  const t = traceBuilder({ id, title: L('Four minutes of one charger', 'Bốn phút của một trạm sạc'), nodes: NODES, links: LINKS, lanes: ['charger', 'router', 'carrier', 'server'] });
  t.phase(say('Heartbeat every {s} s, {n} commands', 'Heartbeat mỗi {s} s, {n} lệnh', { s: run.world.heartbeat / 1000, n: run.commands.length }));
  run.build(t);
  const ok = delivered(run) === run.commands.length;
  t.local('server', {
    title: L('Result', 'Kết quả'),
    detail: say('{ok} of {n} commands acknowledged. The carrier allocated {m} different public ports in four minutes.', '{ok}/{n} lệnh được xác nhận. Nhà mạng đã cấp {m} cổng công khai khác nhau trong bốn phút.', { ok: delivered(run), n: run.commands.length, m: run.mappings.length }),
    wait: 1,
    status: ok ? 'success' : 'error',
    state: [{ id: 'commands', nodeId: 'server', title: L('Commands', 'Các lệnh'), columns: ['#', L('sent', 'gửi lúc'), L('command', 'lệnh'), L('attempts', 'số lần gửi'), L('result', 'kết quả')], rows: run.commands.map((command) => [String(command.n), stamp(command.sentAt), command.text, String(Math.max(0, command.attempts)), command.ackedAt === null ? L('no ack', 'không có ack') : say('acked +{ms} ms', 'đã ack +{ms} ms', { ms: command.ackedAt - command.sentAt })]) }],
  });
  return t.build(
    {
      ok,
      code: ok ? 'all-delivered' : 'commands-lost',
      summary: ok ? say('All {n} commands reached the charger.', 'Cả {n} lệnh đều tới trạm sạc.', { n: run.commands.length }) : say('{lost} of {n} commands vanished between the server and the charger, without a single error.', '{lost}/{n} lệnh biến mất giữa máy chủ và trạm sạc, không có một lỗi nào.', { lost: run.commands.length - delivered(run), n: run.commands.length }),
    },
    { delivered: delivered(run), lost: run.commands.length - delivered(run), mappings: run.mappings.length, heartbeat: run.world.heartbeat },
  );
}

// --- Diagnostics -------------------------------------------------------------------------

export function stamp(ms: number): string {
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `21:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

function serverCapture(run: Run): string {
  const lines = [`# control.fleet.example`, `$ sudo tcpdump -ni eth0 -tttt udp port ${CONTROL_PORT}`];
  for (const line of run.capture.filter((item) => item.where === 'server')) {
    const remote = `${ADDR.carrierPublic}.${line.port}`;
    const local = `${ADDR.server}.${CONTROL_PORT}`;
    lines.push(`2026-12-23 ${stamp(line.at)} IP ${line.dir === 'in' ? `${remote} > ${local}` : `${local} > ${remote}`}: UDP, length ${BYTES[line.kind]}`);
  }
  const count = lines.length - 2;
  lines.push('^C', `${count} packets captured`, `${count} packets received by filter`, '0 packets dropped by kernel');
  return lines.join('\n');
}

function routerCapture(run: Run): string {
  const lines = [`# cabinet router CP-0117`, `$ sudo tcpdump -ni wwan0 -tttt udp port ${CONTROL_PORT}`];
  for (const line of run.capture.filter((item) => item.where === 'router')) {
    const local = `${ADDR.routerWan}.${AGENT_PORT}`;
    const remote = `${ADDR.server}.${CONTROL_PORT}`;
    lines.push(`2026-12-23 ${stamp(line.at)} IP ${line.dir === 'out' ? `${local} > ${remote}` : `${remote} > ${local}`}: UDP, length ${BYTES[line.kind]}`);
  }
  const count = lines.length - 2;
  lines.push('^C', `${count} packets captured`, `${count} packets received by filter`, '0 packets dropped by kernel');
  return lines.join('\n');
}

function serverLog(run: Run): string {
  return [`$ journalctl -u fleet-control --since 21:00 -o short-precise | grep CP-0117`, ...[...run.log].sort((a, b) => a.at - b.at).map((entry) => `Dec 23 ${stamp(entry.at)}000 control fleet-control[2231]: CP-0117 ${entry.text}`)].join('\n');
}

function wwanAddress(): string {
  return [
    `# cabinet router CP-0117`,
    `$ ip -4 addr show wwan0`,
    `4: wwan0: <POINTOPOINT,MULTICAST,NOARP,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UNKNOWN group default qlen 1000`,
    `    inet ${ADDR.routerWan}/30 brd 100.64.37.15 scope global wwan0`,
    `       valid_lft forever preferred_lft forever`,
  ].join('\n');
}

/** `conntrack -L` on the router at the moment the first lost command left the server. */
function conntrackAtLoss(run: Run): string {
  const lost = run.commands.find((command) => command.ackedAt === null);
  const moment = lost ? lost.sentAt + 100 : WINDOW;
  const lines = [`# cabinet router CP-0117, at ${stamp(moment)}${lost ? `, while command ${lost.n} is waiting for its ack` : ''}`, `$ sudo conntrack -L -p udp --dport ${CONTROL_PORT}`];
  const update = [...run.conntrack].reverse().find((item) => item.at <= moment);
  if (update && moment < update.expires) {
    const remaining = Math.floor((update.expires - moment) / 1000);
    lines.push(`udp      17 ${remaining} src=${ADDR.charger} dst=${ADDR.server} sport=${AGENT_PORT} dport=${CONTROL_PORT} src=${ADDR.server} dst=${ADDR.routerWan} sport=${CONTROL_PORT} dport=${AGENT_PORT} ${update.assured ? '[ASSURED] ' : ''}mark=0 use=1`);
    lines.push('conntrack v1.4.7 (conntrack-tools): 1 flow entries have been shown.');
  } else {
    lines.push('conntrack v1.4.7 (conntrack-tools): 0 flow entries have been shown.');
  }
  return lines.join('\n');
}

function sysctl(run: Run): string {
  return [
    `# cabinet router CP-0117`,
    `$ sysctl net.netfilter.nf_conntrack_udp_timeout net.netfilter.nf_conntrack_udp_timeout_stream`,
    `net.netfilter.nf_conntrack_udp_timeout = ${run.world.udpTimeout}`,
    `net.netfilter.nf_conntrack_udp_timeout_stream = ${run.world.udpStreamTimeout}`,
  ].join('\n');
}

// --- The challenge -----------------------------------------------------------------------

const FEEDBACK: Record<FixId, LocalizedText> = {
  'heartbeat-25': L(
    'With a heartbeat every 25 s, no more than 25 s ever pass without an outbound packet, so the carrier’s 30-second mapping never expires and the public port stays the same all evening. Every command finds the mapping alive. 25 s is the same margin WireGuard recommends for `PersistentKeepalive`.',
    'Với heartbeat mỗi 25 s, không bao giờ quá 25 s trôi qua mà không có gói đi ra, nên ánh xạ 30 giây của nhà mạng không bao giờ hết hạn và cổng công khai giữ nguyên cả buổi tối. Mọi lệnh đều gặp ánh xạ còn sống. 25 s cũng chính là khoảng an toàn WireGuard khuyên dùng cho `PersistentKeepalive`.',
  ),
  'heartbeat-45': L(
    'Better, but still longer than the carrier’s 30 s. Whenever a command comes more than 30 s after the last heartbeat or ack, the mapping is already gone. The keepalive has to be shorter than the shortest idle timeout on the path, not merely shorter than before.',
    'Đỡ hơn, nhưng vẫn dài hơn 30 s của nhà mạng. Hễ một lệnh đến muộn hơn 30 s sau heartbeat hay ack cuối cùng, ánh xạ đã mất. Keepalive phải ngắn hơn idle timeout ngắn nhất trên đường đi, chứ không chỉ ngắn hơn trước.',
  ),
  'router-timeouts': L(
    'The router was never the one forgetting: `conntrack -L` showed its entry ASSURED with plenty of time left while commands were being lost, and its `wwan0` capture shows those commands never arrived. The mapping that expires belongs to the carrier’s NAT, upstream of `100.64.37.14`, and no sysctl on the router changes it.',
    'Router chưa bao giờ là bên quên: `conntrack -L` cho thấy mục của nó ASSURED và còn nhiều thời gian trong lúc các lệnh bị mất, và bản bắt gói trên `wwan0` cho thấy các lệnh đó không bao giờ tới. Ánh xạ hết hạn thuộc về NAT của nhà mạng, phía trên `100.64.37.14`, và không sysctl nào trên router thay đổi được nó.',
  ),
  'port-forward': L(
    'A port forward only helps if packets reach the router. The router’s address `100.64.37.14` is in the carrier’s shared address space; the internet sees `203.0.113.77`, which belongs to the carrier’s NAT, and that NAT drops anything that matches no mapping. You cannot forward a port through a CGNAT you do not control.',
    'Port forward chỉ có ích nếu gói tới được router. Địa chỉ `100.64.37.14` của router nằm trong dải địa chỉ dùng chung của nhà mạng; Internet chỉ thấy `203.0.113.77`, thuộc NAT của nhà mạng, và NAT đó bỏ mọi thứ không khớp ánh xạ nào. Bạn không thể forward cổng qua một CGNAT không thuộc quyền kiểm soát của mình.',
  ),
  'server-retries': L(
    'Retrying is right for loss, but this is not loss: the mapping is gone and every retry within 4 s hits the same empty port. A retry only helps if a heartbeat happens to create a new mapping in between, and then the server must also use the new port. Still lost.',
    'Gửi lại là đúng khi mất gói, nhưng đây không phải mất gói: ánh xạ đã mất và mọi lần gửi lại trong 4 s đều rơi vào cùng một cổng trống. Gửi lại chỉ có ích nếu tình cờ có một heartbeat tạo ánh xạ mới ở giữa, và khi đó máy chủ còn phải dùng cổng mới. Vẫn mất.',
  ),
};

const attemptRun = (fix?: string) => simulate(worldFor(fix));

export const missedCommands: ChallengeDefinition = {
  brief: L(
    'A network of EV chargers is controlled from `control.fleet.example`. Each charger cabinet has a Linux LTE router that masquerades the charger’s agent. The agent sends a UDP heartbeat to port 7400 every 60 s, and the server pushes commands such as “unlock connector” to the address and port the last heartbeat came from; the charger acknowledges each one. Since the chargers moved from the depot’s fibre line to LTE, operators say remote commands work “about half the time”. When a command fails nothing errors anywhere: the button simply does nothing. Find out why, using one cabinet, CP-0117, over four minutes.',
    'Một mạng lưới trạm sạc xe điện được điều khiển từ `control.fleet.example`. Mỗi tủ trạm sạc có một router LTE chạy Linux, masquerade cho agent của trạm sạc. Agent gửi heartbeat UDP tới cổng 7400 mỗi 60 s, và máy chủ đẩy các lệnh như “mở khoá đầu sạc” tới đúng địa chỉ và cổng mà heartbeat gần nhất xuất phát; trạm sạc xác nhận từng lệnh. Từ khi các trạm sạc chuyển từ đường cáp quang của depot sang LTE, nhân viên vận hành nói lệnh từ xa chạy “khoảng một nửa số lần”. Khi một lệnh thất bại thì không có lỗi ở đâu cả: nút bấm đơn giản là không làm gì. Hãy tìm nguyên nhân, dựa trên một tủ, CP-0117, trong bốn phút.',
  ),
  objective: L('Every command sent to CP-0117 is acknowledged.', 'Mọi lệnh gửi tới CP-0117 đều được xác nhận.'),
  symptom: () => runTrace(attemptRun(), 'udp-missed-commands'),
  diagnostics: [
    { id: 'server-log', label: L('Control server log for CP-0117', 'Log của máy chủ điều khiển cho CP-0117'), command: 'journalctl -u fleet-control --since 21:00 | grep CP-0117', run: () => serverLog(attemptRun()) },
    { id: 'server-tcpdump', label: L('Capture on the control server', 'Bắt gói trên máy chủ điều khiển'), command: `tcpdump -ni eth0 udp port ${CONTROL_PORT}`, run: () => serverCapture(attemptRun()) },
    { id: 'router-tcpdump', label: L('Capture on the cabinet router’s LTE interface', 'Bắt gói trên interface LTE của router trong tủ'), command: `tcpdump -ni wwan0 udp port ${CONTROL_PORT}`, run: () => routerCapture(attemptRun()) },
    { id: 'conntrack', label: L('Router conntrack while a command is being lost', 'conntrack của router trong lúc một lệnh đang bị mất'), command: `conntrack -L -p udp --dport ${CONTROL_PORT}`, run: () => conntrackAtLoss(attemptRun()) },
    { id: 'wwan-addr', label: L('The router’s LTE address', 'Địa chỉ LTE của router'), command: 'ip -4 addr show wwan0', run: wwanAddress },
    { id: 'sysctl', label: L('Router UDP conntrack timeouts', 'Timeout conntrack UDP của router'), command: 'sysctl net.netfilter.nf_conntrack_udp_timeout{,_stream}', run: () => sysctl(attemptRun()) },
  ],
  fixes: [
    { id: 'router-timeouts', label: L('On the router, raise `nf_conntrack_udp_timeout` to 180 and `nf_conntrack_udp_timeout_stream` to 300', 'Trên router, tăng `nf_conntrack_udp_timeout` lên 180 và `nf_conntrack_udp_timeout_stream` lên 300') },
    { id: 'server-retries', label: L('On the server, retry each command 3 times, 2 s apart', 'Trên máy chủ, gửi lại mỗi lệnh 3 lần, cách nhau 2 s') },
    { id: 'port-forward', label: L('On the router, forward UDP 7400 to the charger', 'Trên router, forward UDP 7400 về trạm sạc') },
    { id: 'heartbeat-45', label: L('Set the agent’s heartbeat interval to 45 s', 'Đặt chu kỳ heartbeat của agent là 45 s') },
    { id: 'heartbeat-25', label: L('Set the agent’s heartbeat interval to 25 s', 'Đặt chu kỳ heartbeat của agent là 25 s') },
  ],
  attempt(fixId) {
    const run = attemptRun(fixId);
    const trace = runTrace(run, `udp-missed-commands-${fixId}`);
    const feedback = FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.');
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Compare the two captures. Which commands left the server but never reached `wwan0`? And look at the source port of the heartbeats in the server’s capture: why would it change when the agent never reopens its socket?', 'So sánh hai bản bắt gói. Những lệnh nào rời máy chủ nhưng không bao giờ tới `wwan0`? Và hãy nhìn cổng nguồn của các heartbeat trong bản bắt gói của máy chủ: vì sao nó lại đổi khi agent không hề mở lại socket?'),
    L('`100.64.0.0/10` is not a public range: RFC 6598 reserves it for carrier-grade NAT. So there are two NATs on the path, and the router’s conntrack is only one of them.', '`100.64.0.0/10` không phải dải công khai: RFC 6598 dành nó cho NAT cấp nhà mạng. Vậy là trên đường đi có hai NAT, và conntrack của router chỉ là một trong số đó.'),
    L('Measure the gap between each lost command and the last packet the charger sent before it. What is the largest gap that still worked? A NAT mapping lives only as long as the traffic that keeps it fresh.', 'Đo khoảng cách giữa mỗi lệnh bị mất và gói cuối cùng trạm sạc gửi trước đó. Khoảng cách lớn nhất vẫn chạy được là bao nhiêu? Một ánh xạ NAT chỉ sống chừng nào còn lưu lượng giữ cho nó tươi.'),
  ],
  solution: L(
    'Two NATs sit between the charger and the server: the cabinet router, and the carrier’s CGNAT in front of its `100.64.37.14` address. The carrier forgets an idle UDP mapping after about 30 s and only outbound packets refresh it. With a 60-second heartbeat, any command that arrives more than 30 s after the charger last sent something hits a public port that no longer leads anywhere, and the carrier drops it silently. The evidence: the server’s capture shows the command leaving, the router’s `wwan0` capture never sees it, the router’s own conntrack entry is ASSURED with time to spare, and the heartbeats come from a new public port after every long gap. The fix is a keepalive shorter than the shortest timeout on the path: a 25 s heartbeat keeps the mapping, and its port, alive. RFC 4787 asks NATs to keep UDP mappings for at least 2 minutes, but mobile carriers often use 30 to 60 s, so applications behind NAT should assume the worst. The longer-term alternatives are a protocol that keeps its own connection alive (QUIC, or MQTT over TCP with a keepalive), or reaching chargers through a VPN that sends keepalives itself.',
    'Giữa trạm sạc và máy chủ có hai NAT: router trong tủ, và CGNAT của nhà mạng đứng trước địa chỉ `100.64.37.14` của nó. Nhà mạng quên một ánh xạ UDP rảnh sau khoảng 30 s và chỉ gói đi ra mới làm mới nó. Với heartbeat 60 giây, mọi lệnh đến muộn hơn 30 s kể từ lần cuối trạm sạc gửi gì đó sẽ rơi vào một cổng công khai không còn dẫn tới đâu, và nhà mạng lặng lẽ bỏ nó. Bằng chứng: bản bắt gói trên máy chủ cho thấy lệnh rời đi, bản bắt gói trên `wwan0` của router không bao giờ thấy nó, mục conntrack của chính router vẫn ASSURED và còn dư thời gian, và heartbeat đến từ một cổng công khai mới sau mỗi khoảng lặng dài. Cách sửa là một keepalive ngắn hơn timeout ngắn nhất trên đường: heartbeat 25 s giữ cho ánh xạ, và cổng của nó, luôn sống. RFC 4787 yêu cầu NAT giữ ánh xạ UDP ít nhất 2 phút, nhưng nhà mạng di động thường dùng 30 đến 60 s, nên ứng dụng sau NAT nên giả định trường hợp xấu nhất. Về lâu dài có thể dùng một giao thức tự giữ kết nối sống (QUIC, hoặc MQTT trên TCP có keepalive), hoặc tiếp cận trạm sạc qua một VPN tự gửi keepalive.',
  ),
};
