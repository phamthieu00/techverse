import type { LocalizedText } from '@techverse/i18n';
import type { StatePanel } from '@techverse/lab-engine';
import { formatIp, type Ip } from './addr';
import type { Delivery, Sim } from './engine';
import type { AppPayload, TcpFlag } from './model';
import { join, plain, say } from './text';

/**
 * A TCP stack small enough to read: the three-way handshake, data with
 * sequence and acknowledgement numbers, the four-segment close with
 * TIME_WAIT, RST for a closed port, and SYN retransmission with Linux's
 * timers when nothing answers. Numbers match the TCP lesson: the client's
 * initial sequence number is 1000 and the server's is 5000.
 */
export const CLIENT_ISN = 1000;
export const SERVER_ISN = 5000;
export const CLIENT_PORT = 51514;
const CLIENT_WINDOW = 64240;
const SERVER_WINDOW = 65160;
/** Linux `tcp_syn_retries = 6`: retransmissions at 1, 3, 7, 15, 31 and 63 s, failure at about 127 s. */
const SYN_RETRY_AT = [1000, 3000, 7000, 15000, 31000, 63000];
const SYN_GIVE_UP_AT = 127000;
const TIME_WAIT_MS = 60000;

export type TcpState = 'CLOSED' | 'LISTEN' | 'SYN_SENT' | 'SYN_RECEIVED' | 'ESTABLISHED' | 'FIN_WAIT_1' | 'FIN_WAIT_2' | 'CLOSE_WAIT' | 'LAST_ACK' | 'TIME_WAIT';

interface Side {
  device: string;
  /** This side's own address and port, as it sees them. */
  ip: Ip;
  port: number;
  /** The peer as this side addresses it (NAT may make the two views differ). */
  peerIp: Ip;
  peerPort: number;
  /** Next sequence number this side will send. */
  seq: number;
  /** Next byte this side expects from the peer. */
  ack: number;
  state: TcpState;
  window: number;
}

export interface TcpConnection {
  sim: Sim;
  client: Side;
  server: Side;
}

export type ConnectResult =
  | { status: 'established'; conn: TcpConnection; elapsed: number }
  | { status: 'refused'; by: 'rst' | 'icmp'; elapsed: number; delivery: Delivery }
  | { status: 'unreachable'; errno: 'EHOSTUNREACH' | 'ENETUNREACH'; elapsed: number; delivery: Delivery }
  | { status: 'timeout'; elapsed: number; delivery: Delivery };

export interface ConnectOptions {
  client: string;
  /** The address the client dials: the server's own, or a port-forwarding router's. */
  serverIp: Ip;
  port: number;
  clientPort?: number;
  /** Narration for the first SYN. */
  detail?: LocalizedText;
  /** Show every retransmission up to the give-up time instead of the first two and a summary. */
  allRetries?: boolean;
}

const label = (flags: TcpFlag[]) => plain(flags.join(', '));

function panel(conn: TcpConnection, changed: 'client' | 'server' | 'both'): StatePanel {
  const { sim, client, server } = conn;
  const endpoint = (side: Side) => say('{name} {ip}:{port}', '{name} {ip}:{port}', { name: sim.label(side.device), ip: formatIp(side.ip), port: side.port });
  return {
    id: 'tcp-state',
    title: say('TCP connection state', 'Trạng thái kết nối TCP'),
    rows: [
      { label: endpoint(client), value: client.state, changed: changed !== 'server' },
      { label: endpoint(server), value: server.state, changed: changed !== 'client' },
    ],
  };
}

interface SegmentOptions {
  flags: TcpFlag[];
  length?: number;
  app?: AppPayload;
  title?: LocalizedText;
  detail?: LocalizedText;
  wait?: number;
}

function segment(sim: Sim, from: Side, options: SegmentOptions, seq = from.seq): Delivery {
  return sim.send(
    from.device,
    {
      src: from.ip,
      dst: from.peerIp,
      proto: 'tcp',
      sport: from.port,
      dport: from.peerPort,
      tcp: { flags: options.flags, seq, ack: from.ack, window: from.window },
      length: options.length ?? 0,
      ...(options.app ? { app: options.app } : {}),
    },
    { title: options.title ?? label(options.flags), ...(options.detail ? { detail: options.detail } : {}), ...(options.wait ? { wait: options.wait } : {}) },
  );
}

const listens = (sim: Sim, device: string, ip: Ip, port: number) =>
  (sim.device(device).listen?.tcp ?? []).some((listener) => listener.port === port && (listener.address === undefined || listener.address === '0.0.0.0' || listener.address === formatIp(ip)));

/** What a connect() that met an ICMP error reports, as Linux does in SYN_SENT. */
function icmpOutcome(delivery: Delivery): { status: 'refused' | 'unreachable'; errno?: 'EHOSTUNREACH' | 'ENETUNREACH' } | null {
  const icmp = delivery.icmp;
  if (!icmp?.ok || !icmp.packet.icmp) return null;
  const { type, code } = icmp.packet.icmp;
  if (type === 3 && code === 3) return { status: 'refused' };
  if (type === 3 && code === 0) return { status: 'unreachable', errno: 'ENETUNREACH' };
  return { status: 'unreachable', errno: 'EHOSTUNREACH' };
}

export function connect(sim: Sim, options: ConnectOptions): ConnectResult {
  const start = sim.now;
  const clientIp = sim.ip(options.client);
  const client: Side = {
    device: options.client,
    ip: clientIp,
    port: options.clientPort ?? CLIENT_PORT,
    peerIp: options.serverIp,
    peerPort: options.port,
    seq: CLIENT_ISN,
    ack: 0,
    state: 'SYN_SENT',
    window: CLIENT_WINDOW,
  };
  const dial = `${formatIp(options.serverIp)}:${options.port}`;

  let delivery = segment(sim, client, {
    flags: ['SYN'],
    detail:
      options.detail ??
      say(
        '{name} calls connect() to {dial}. It picks an initial sequence number, {isn}, and sends a SYN: “I want to talk, and my bytes will be counted from here.”',
        '{name} gọi connect() tới {dial}. Nó chọn số thứ tự ban đầu {isn} và gửi SYN: “Tôi muốn nói chuyện, và các byte của tôi sẽ được đếm từ đây.”',
        { name: sim.device(options.client).label, dial, isn: CLIENT_ISN },
      ),
  });

  // Nothing came back: retransmit on Linux's schedule.
  let retry = 0;
  const shown = options.allRetries ? SYN_RETRY_AT.length : 2;
  while (!delivery.ok && !icmpOutcome(delivery) && retry < shown) {
    const previous = retry === 0 ? 0 : (SYN_RETRY_AT[retry - 1] ?? 0);
    const at = SYN_RETRY_AT[retry] ?? 0;
    delivery = segment(sim, client, {
      flags: ['SYN'],
      title: say('SYN (retransmission)', 'SYN (gửi lại)'),
      detail: say(
        'No SYN-ACK, no error: silence. After {after} s the retransmission timer fires and the client sends the same SYN again, with the same sequence number {isn}. The timer then doubles.',
        'Không có SYN-ACK, cũng không có lỗi: chỉ có im lặng. Sau {after} giây, bộ hẹn giờ truyền lại kích hoạt và client gửi lại đúng gói SYN đó, cùng số thứ tự {isn}. Sau đó bộ hẹn giờ tăng gấp đôi.',
        { after: (at - previous) / 1000, isn: CLIENT_ISN },
      ),
      wait: Math.max(0, start + at - sim.now),
    });
    retry += 1;
  }

  const failed = icmpOutcome(delivery);
  if (failed) {
    client.state = 'CLOSED';
    const refused = failed.status === 'refused';
    sim.local(options.client, {
      title: refused ? plain('ECONNREFUSED') : plain(failed.errno ?? 'EHOSTUNREACH'),
      detail: refused
        ? say('An ICMP port unreachable message arrives while the socket is in SYN_SENT. Linux treats it as a hard error and connect() fails at once: “Connection refused”.', 'Một thông điệp ICMP port unreachable tới khi socket đang ở SYN_SENT. Linux coi đó là lỗi cứng và connect() thất bại ngay: “Connection refused”.')
        : say('An ICMP {what} message arrives while the socket is in SYN_SENT, and Linux aborts the attempt immediately: “{text}”.', 'Một thông điệp ICMP {what} tới khi socket đang ở SYN_SENT, và Linux huỷ lần kết nối ngay lập tức: “{text}”.', {
            what: delivery.icmp?.packet.icmp?.type === 11 ? 'time exceeded' : 'destination unreachable',
            text: failed.errno === 'ENETUNREACH' ? 'Network is unreachable' : 'No route to host',
          }),
      status: 'error',
    });
    const elapsed = sim.now - start;
    return refused ? { status: 'refused', by: 'icmp', elapsed, delivery } : { status: 'unreachable', errno: failed.errno ?? 'EHOSTUNREACH', elapsed, delivery };
  }

  if (!delivery.ok) {
    if (delivery.code === 'host-unreachable' && delivery.at === options.client) {
      client.state = 'CLOSED';
      sim.local(options.client, {
        title: plain('EHOSTUNREACH'),
        detail: say('The next hop never answered ARP, so the SYN was never sent. connect() fails with “No route to host”.', 'Chặng kế tiếp không bao giờ trả lời ARP, nên gói SYN chưa từng được gửi. connect() thất bại với lỗi “No route to host”.'),
        status: 'error',
      });
      return { status: 'unreachable', errno: 'EHOSTUNREACH', elapsed: sim.now - start, delivery };
    }
    client.state = 'CLOSED';
    const remaining = SYN_RETRY_AT.slice(retry).map((at) => at / 1000);
    sim.local(options.client, {
      title: plain('ETIMEDOUT'),
      detail: join(
        remaining.length > 0
          ? say('{count} more retransmissions follow at {times} s, each lost the same way.', 'Thêm {count} lần gửi lại nữa ở các mốc {times} giây, lần nào cũng mất theo cùng một cách.', { count: remaining.length, times: remaining.join(', ') })
          : undefined,
        say('At about {total} s after the first SYN, connect() gives up: “Connection timed out”. A silent drop costs the user minutes; a refusal costs milliseconds.', 'Khoảng {total} giây sau gói SYN đầu tiên, connect() bỏ cuộc: “Connection timed out”. Một lần drop im lặng khiến người dùng mất vài phút; một lần từ chối chỉ tốn vài mili giây.', {
          total: SYN_GIVE_UP_AT / 1000,
        }),
      ),
      status: 'error',
      wait: Math.max(0, start + SYN_GIVE_UP_AT - sim.now),
    });
    return { status: 'timeout', elapsed: sim.now - start, delivery };
  }

  // The SYN arrived. The server sees the client as NAT made it look.
  const arrived = delivery.packet;
  const serverDevice = delivery.at;
  const server: Side = {
    device: serverDevice,
    ip: arrived.dst,
    port: arrived.dport ?? options.port,
    peerIp: arrived.src,
    peerPort: arrived.sport ?? client.port,
    seq: SERVER_ISN,
    ack: CLIENT_ISN + 1,
    state: 'LISTEN',
    window: SERVER_WINDOW,
  };
  client.seq = CLIENT_ISN + 1;
  const conn: TcpConnection = { sim, client, server };

  if (!listens(sim, serverDevice, arrived.dst, server.port)) {
    server.state = 'CLOSED';
    const rst = segment(sim, server, {
      flags: ['RST', 'ACK'],
      detail: say(
        'The SYN reached {name}, but no program is listening on {ip}:{port}. The kernel answers for it with RST, ACK (ack={ack}): “nobody here”.',
        'Gói SYN đã tới {name}, nhưng không có chương trình nào lắng nghe trên {ip}:{port}. Nhân hệ điều hành trả lời thay bằng RST, ACK (ack={ack}): “ở đây không có ai cả”.',
        { name: sim.device(serverDevice).label, ip: formatIp(server.ip), port: server.port, ack: server.ack },
      ),
    }, 0);
    client.state = 'CLOSED';
    if (rst.ok) {
      sim.local(options.client, {
        title: plain('ECONNREFUSED'),
        detail: say('The RST arrives in SYN_SENT and the attempt ends immediately: “Connection refused”. The host is up and reachable; the port is closed.', 'Gói RST tới khi đang ở SYN_SENT và lần kết nối kết thúc ngay: “Connection refused”. Máy chủ vẫn hoạt động và tới được; chỉ là cổng đang đóng.'),
        status: 'error',
        state: [panel(conn, 'client')],
      });
    }
    return { status: 'refused', by: 'rst', elapsed: sim.now - start, delivery: rst };
  }

  server.state = 'SYN_RECEIVED';
  sim.annotate({ state: [panel(conn, 'server')] });
  const synAck = segment(sim, server, {
    flags: ['SYN', 'ACK'],
    detail: say(
      '{name} is listening on port {port}. It replies SYN, ACK: its own initial sequence number is {isn}, and ack={ack} means “I got your SYN; send byte {ack} next”.',
      '{name} đang lắng nghe trên cổng {port}. Nó trả lời SYN, ACK: số thứ tự ban đầu của nó là {isn}, và ack={ack} nghĩa là “Tôi đã nhận SYN của bạn; hãy gửi byte {ack} tiếp theo”.',
      { name: sim.device(serverDevice).label, port: server.port, isn: SERVER_ISN, ack: server.ack },
    ),
  });
  server.seq = SERVER_ISN + 1;
  if (!synAck.ok) return { status: 'timeout', elapsed: sim.now - start, delivery: synAck };
  client.ack = SERVER_ISN + 1;
  client.state = 'ESTABLISHED';
  sim.annotate({ state: [panel(conn, 'client')] });

  const ack = segment(sim, client, {
    flags: ['ACK'],
    detail: say(
      'The client acknowledges the server’s SYN with ack={ack}. For the client the connection is already ESTABLISHED; once this ACK lands, it is for the server too.',
      'Client xác nhận SYN của server bằng ack={ack}. Với client, kết nối đã ở trạng thái ESTABLISHED; khi gói ACK này tới nơi, server cũng vậy.',
      { ack: client.ack },
    ),
  });
  if (ack.ok) {
    server.state = 'ESTABLISHED';
    sim.annotate({ state: [panel(conn, 'server')] });
  }
  return { status: 'established', conn, elapsed: sim.now - start };
}

export interface DataOptions {
  bytes: number;
  title?: LocalizedText;
  detail?: LocalizedText;
  app?: AppPayload;
}

/** Sends `bytes` from one side. The receiver does not acknowledge by itself: call `acknowledge`, or reply with data. */
export function send(conn: TcpConnection, from: 'client' | 'server', options: DataOptions): Delivery {
  const side = conn[from];
  const peer = from === 'client' ? conn.server : conn.client;
  const first = side.seq;
  const delivery = segment(conn.sim, side, {
    flags: ['PSH', 'ACK'],
    length: options.bytes,
    ...(options.app ? { app: options.app } : {}),
    title: options.title ?? say('Data ({bytes} bytes)', 'Dữ liệu ({bytes} byte)', { bytes: options.bytes }),
    detail: join(
      options.detail,
      say('Sequence number {seq} labels the first of these {bytes} bytes (bytes {seq} to {last}).', 'Số thứ tự {seq} đánh dấu byte đầu tiên trong {bytes} byte này (từ byte {seq} đến {last}).', { seq: first, bytes: options.bytes, last: first + options.bytes - 1 }),
    ),
  });
  side.seq += options.bytes;
  if (delivery.ok) peer.ack = side.seq;
  return delivery;
}

export function acknowledge(conn: TcpConnection, from: 'client' | 'server', detail?: LocalizedText): Delivery {
  const side = conn[from];
  return segment(conn.sim, side, {
    flags: ['ACK'],
    detail: detail ?? say('A pure acknowledgement: ack={ack} says every byte before {ack} has arrived, so the sender can forget it.', 'Một gói xác nhận thuần: ack={ack} báo rằng mọi byte trước {ack} đã tới nơi, nên bên gửi có thể quên chúng đi.', { ack: side.ack }),
  });
}

/** The four-segment close; the side that closes first waits in TIME_WAIT. */
export function close(conn: TcpConnection, initiator: 'client' | 'server', options: { timeWait?: boolean } = {}): boolean {
  const { sim } = conn;
  const first = conn[initiator];
  const second = initiator === 'client' ? conn.server : conn.client;
  const firstName = sim.device(first.device).label;
  const secondName = sim.device(second.device).label;

  const fin1 = segment(sim, first, {
    flags: ['FIN', 'ACK'],
    detail: say('{name} has nothing more to send and calls close(): FIN, seq={seq}. A FIN uses one sequence number, like one byte.', '{name} không còn gì để gửi và gọi close(): FIN, seq={seq}. Một gói FIN chiếm một số thứ tự, như một byte.', { name: firstName, seq: first.seq }),
  });
  first.seq += 1;
  first.state = 'FIN_WAIT_1';
  if (!fin1.ok) return false;
  second.ack = first.seq;
  second.state = 'CLOSE_WAIT';
  sim.annotate({ state: [panel(conn, 'both')] });

  const ack1 = segment(sim, second, {
    flags: ['ACK'],
    detail: say('{name} acknowledges the FIN (ack={ack}). Its own direction is still open: it may keep sending until it closes too.', '{name} xác nhận gói FIN (ack={ack}). Chiều gửi của nó vẫn mở: nó vẫn có thể gửi tiếp cho tới khi cũng đóng lại.', { name: secondName, ack: second.ack }),
  });
  if (!ack1.ok) return false;
  first.ack = second.seq;
  first.state = 'FIN_WAIT_2';
  sim.annotate({ state: [panel(conn, initiator)] });

  const fin2 = segment(sim, second, {
    flags: ['FIN', 'ACK'],
    detail: say('Its application closes as well, so {name} sends its own FIN, seq={seq}.', 'Ứng dụng phía này cũng đóng, nên {name} gửi gói FIN của riêng mình, seq={seq}.', { name: secondName, seq: second.seq }),
  });
  second.seq += 1;
  second.state = 'LAST_ACK';
  if (!fin2.ok) return false;
  first.ack = second.seq;
  first.state = 'TIME_WAIT';
  sim.annotate({ state: [panel(conn, 'both')] });

  const ack2 = segment(sim, first, {
    flags: ['ACK'],
    detail: say('{name} acknowledges the last FIN (ack={ack}) and enters TIME_WAIT.', '{name} xác nhận gói FIN cuối cùng (ack={ack}) và chuyển sang TIME_WAIT.', { name: firstName, ack: first.ack }),
  });
  if (!ack2.ok) return false;
  second.state = 'CLOSED';
  sim.annotate({ state: [panel(conn, second === conn.client ? 'client' : 'server')] });

  if (options.timeWait !== false) {
    first.state = 'CLOSED';
    sim.local(first.device, {
      title: plain('TIME_WAIT → CLOSED'),
      detail: say(
        '{name} waits {seconds} s (Linux’s fixed 2×MSL) before forgetting the connection, in case its last ACK was lost and the FIN comes again, and so stray segments of this connection die out before the same ports are reused.',
        '{name} chờ {seconds} giây (2×MSL, cố định trên Linux) rồi mới quên kết nối, phòng khi gói ACK cuối bị mất và FIN được gửi lại, đồng thời để các segment lạc của kết nối này tan biến trước khi cặp cổng ấy được dùng lại.',
        { name: firstName, seconds: TIME_WAIT_MS / 1000 },
      ),
      wait: TIME_WAIT_MS,
      status: 'success',
      state: [panel(conn, initiator)],
    });
  }
  return true;
}
