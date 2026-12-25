import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { MSS, rate, runTransfer, usableWindow, windowMbps, type Algorithm, type Path, type Round, type Run } from './long-path';
import { mb, MiB, seconds, socketPanel } from './long-path-scenes';

/**
 * A nightly archive copy between two continents runs at 9.5 Mbps on a clean
 * 1 Gbps link. The hosts are tuned for it (`tcp_rmem` up to 64 MiB), but the
 * receiving daemon calls `setsockopt(SO_RCVBUF, 4 MiB)`. That does two things:
 * it switches off receive autotuning for the socket, so `tcp_rmem` no longer
 * applies, and the kernel silently clamps the request to `net.core.rmem_max`,
 * 212992 bytes before Linux 6.18. It then doubles the value for its own
 * bookkeeping, which is the `rb425984` that `ss -tm` shows.
 */

export const PATH: Path = { mbps: 1000, rttMs: 180, queueBytes: 8_000_000, lossEvery: 0 };
export const JOB_BYTES = 200e9;
export const DEADLINE_HOURS = 4;
/** Long enough for the ramp-up to be over; the rest of the night looks the same. */
const SAMPLE_SECONDS = 120;
const RMEM_MAX = 212_992;
const TUNED = 64 * MiB;

const SENDER = '198.51.100.20';
const RECEIVER = '203.0.113.30';
const PORT = 8730;

export interface World {
  algorithm: Algorithm;
  streams: number;
  /** What the receiving daemon passes to SO_RCVBUF, or null when it leaves the socket alone. */
  soRcvbuf: number | null;
  tcpRmemMax: number;
  tcpWmemMax: number;
}

export const BROKEN: World = { algorithm: 'cubic', streams: 1, soRcvbuf: 4 * MiB, tcpRmemMax: TUNED, tcpWmemMax: TUNED };

export type FixId = 'bbr' | 'sysctl' | 'bigger-rcvbuf' | 'shards' | 'autotune';

export function worldFor(fix?: string): World {
  switch (fix) {
    case 'bbr':
      return { ...BROKEN, algorithm: 'bbr' };
    case 'sysctl':
      return { ...BROKEN, tcpRmemMax: 256 * MiB, tcpWmemMax: 256 * MiB };
    case 'bigger-rcvbuf':
      return { ...BROKEN, soRcvbuf: 32 * MiB };
    case 'shards':
      return { ...BROKEN, streams: 8 };
    case 'autotune':
      return { ...BROKEN, soRcvbuf: null };
    default:
      return BROKEN;
  }
}

/** `sk_rcvbuf` as the kernel ends up with it: clamped to rmem_max and doubled, or whatever autotuning may reach. */
export const receiveBuffer = (world: World) => (world.soRcvbuf === null ? world.tcpRmemMax : Math.min(world.soRcvbuf, RMEM_MAX) * 2);
/** The scale factor offered in the SYN-ACK: just large enough for the largest window this socket may have. */
export const windowScale = (space: number) => Math.min(14, Math.max(0, Math.floor(Math.log2(space)) - 15));

export function runWorld(world: World, maxSeconds = SAMPLE_SECONDS): Run {
  return runTransfer(PATH, { algorithm: world.algorithm, streams: world.streams, rcvWindow: usableWindow(receiveBuffer(world)), sndWindow: usableWindow(world.tcpWmemMax), paceMbps: null }, { maxSeconds });
}

export const jobHours = (run: Run) => (JOB_BYTES * 8) / (run.steadyMbps * 1e6) / 3600;

// --- Trace -------------------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'export', kind: 'server', label: L('export-1 (Frankfurt)', 'export-1 (Frankfurt)'), caption: SENDER, position: { x: 0, y: 60 } },
  { id: 'wan', kind: 'internet', label: L('Leased line', 'Đường thuê riêng'), caption: '1 Gbps, 180 ms', position: { x: 300, y: 60 } },
  { id: 'archive', kind: 'storage', label: L('archive-1 (Singapore)', 'archive-1 (Singapore)'), caption: RECEIVER, position: { x: 600, y: 60 } },
];
const LINKS: TraceLink[] = [
  { id: 'export-wan', a: 'export', b: 'wan' },
  { id: 'wan-archive', a: 'wan', b: 'archive' },
];

const hoursText = (value: number) => num(value >= 10 ? value.toFixed(0) : value.toFixed(1));

export function copyTrace(world: World, id: string): Trace {
  const run = runWorld(world);
  const window = usableWindow(receiveBuffer(world));
  const hours = jobHours(run);
  const ok = hours <= DEADLINE_HOURS;
  const at = (test: (round: Round) => boolean): Round => run.rounds.find(test) ?? (run.rounds[run.rounds.length - 1] as Round);
  const half = PATH.rttMs / 2;
  const t = traceBuilder({ id, title: L('The nightly archive copy', 'Lần copy lưu trữ hằng đêm'), nodes: NODES, links: LINKS, lanes: ['export', 'wan', 'archive'] });

  t.phase(L('01:00, the connection opens', '01:00, kết nối được mở'));
  t.hop('export', 'wan', { title: L('SYN', 'SYN'), detail: say('export-1 opens {n} connection(s) to archive-1 on port {port}.', 'export-1 mở {n} kết nối tới archive-1 ở cổng {port}.', { n: world.streams, port: PORT }), duration: half });
  t.hop('wan', 'archive', { title: L('SYN arrives', 'SYN tới nơi'), detail: L('The daemon’s socket gets its receive buffer before the handshake, because the window scale is agreed in the SYN exchange and cannot change later.', 'Socket của daemon có bộ đệm nhận trước khi bắt tay, vì hệ số window scale được thống nhất trong lúc trao đổi SYN và về sau không đổi được.'), duration: half });
  t.hop('archive', 'wan', { title: L('SYN-ACK', 'SYN-ACK'), detail: say('The answer carries window scale {s}.', 'Gói trả lời mang window scale {s}.', { s: windowScale(window) }), duration: half });
  t.hop('wan', 'export', { title: L('Connected', 'Đã kết nối'), detail: say('One round trip: {rtt} ms.', 'Một vòng khứ hồi: {rtt} ms.', { rtt: PATH.rttMs }), duration: half });

  t.phase(L('Ramp-up', 'Tăng tốc'));
  for (const round of [at((entry) => entry.index === 2), at((entry) => entry.at >= 1.2)]) {
    t.hop('export', 'wan', {
      title: say('t = {t} s: {r}', 't = {t} s: {r}', { t: seconds(round.at), r: rate(round.mbps) }),
      detail: say('{n} segments in flight on stream 1 out of a congestion window of {c}.', '{n} segment trên đường ở luồng 1, trong khi congestion window là {c}.', { n: round.inflight, c: round.cwnd }),
      duration: half,
      wait: Math.max(0, round.at * 1000 - t.now),
      state: [socketPanel(round, PATH)],
    });
  }
  t.phase(L('The rest of the night', 'Phần còn lại của đêm'));
  const last = at((entry) => entry.at >= SAMPLE_SECONDS - 1);
  t.hop('export', 'wan', {
    title: say('t = {t} s: {r}', 't = {t} s: {r}', { t: seconds(last.at), r: rate(last.mbps) }),
    detail: say('{n} segments per stream and round trip. Dropped so far: {d}.', '{n} segment cho mỗi luồng trong mỗi vòng khứ hồi. Đã bị bỏ tới lúc này: {d}.', { n: last.inflight, d: run.retransmitted }),
    status: ok ? 'delivered' : 'error',
    duration: half,
    wait: Math.max(0, last.at * 1000 - t.now),
    state: [socketPanel(last, PATH)],
  });
  t.hop('wan', 'archive', {
    title: say('{h} hours for {gb} GB', '{h} giờ cho {gb} GB', { h: hoursText(hours), gb: JOB_BYTES / 1e9 }),
    detail: say('At {r} the job takes {h} hours; the maintenance window is {w} hours long.', 'Với {r}, công việc mất {h} giờ; cửa sổ bảo trì dài {w} giờ.', { r: rate(run.steadyMbps), h: hoursText(hours), w: DEADLINE_HOURS }),
    status: ok ? 'success' : 'error',
    duration: half,
  });
  return t.build(
    { ok, code: ok ? 'on-time' : 'too-slow', summary: say('{gb} GB at {r}: {h} hours, with {w} available.', '{gb} GB với {r}: {h} giờ, trong khi chỉ có {w} giờ.', { gb: JOB_BYTES / 1e9, r: rate(run.steadyMbps), h: hoursText(hours), w: DEADLINE_HOURS }) },
    { mbps: Number(run.steadyMbps.toFixed(1)), hours: Number(hours.toFixed(1)), windowBytes: window, utilisation: Number((run.steadyMbps / PATH.mbps).toFixed(3)) },
  );
}

// --- Diagnostics, all from the broken world ------------------------------------------------------------

/** Three significant digits and a unit, as `sprint_bw` in iproute2 prints it. */
function bw(bitsPerSecond: number): string {
  const [value, unit] = bitsPerSecond >= 1e9 ? [bitsPerSecond / 1e9, 'G'] : bitsPerSecond >= 1e6 ? [bitsPerSecond / 1e6, 'M'] : [bitsPerSecond / 1e3, 'k'];
  return `${Number(value.toPrecision(3))}${unit}bps`;
}

function senderSocket(): string {
  const run = runWorld(BROKEN);
  const last = run.rounds[run.rounds.length - 1] as Round;
  const busy = Math.round(run.seconds * 1000);
  const acked = Math.round(run.deliveredBytes);
  const window = usableWindow(receiveBuffer(BROKEN));
  const send = (last.cwnd * MSS * 8) / (PATH.rttMs / 1000);
  const segments = Math.round(run.deliveredBytes / MSS);
  // Autotuning keeps about two congestion windows of data in the send buffer.
  const sendQueue = 2 * last.cwnd * MSS;
  return [
    `$ ss -tin dst ${RECEIVER}`,
    'State  Recv-Q  Send-Q       Local Address:Port       Peer Address:Port',
    `ESTAB  0       ${sendQueue}         ${SENDER}:41822      ${RECEIVER}:${PORT}`,
    `\t cubic wscale:${windowScale(window)},${windowScale(TUNED)} rto:${PATH.rttMs + 200} rtt:${PATH.rttMs}/0.4 mss:${MSS} pmtu:1500 rcvmss:536 advmss:${MSS} cwnd:${last.cwnd} bytes_sent:${acked + last.inflight * MSS} bytes_acked:${acked} segs_out:${segments + last.inflight} segs_in:${Math.round(segments / 2)} data_segs_out:${segments + last.inflight} send ${bw(send)} lastrcv:${busy} pacing_rate ${bw(send * 2)} delivery_rate ${bw(last.mbps * 1e6)} delivered:${segments} busy:${busy}ms rwnd_limited:${Math.round(busy * run.limited.rwnd)}ms(${(run.limited.rwnd * 100).toFixed(1)}%) unacked:${last.inflight} notsent:${sendQueue - last.inflight * MSS} minrtt:${PATH.rttMs} snd_wnd:${window}`,
  ].join('\n');
}

function receiverSocket(): string {
  return [
    `$ ss -tnm src ${RECEIVER}`,
    'State  Recv-Q  Send-Q       Local Address:Port       Peer Address:Port',
    `ESTAB  0       0            ${RECEIVER}:${PORT}      ${SENDER}:41822`,
    `\t skmem:(r0,rb${receiveBuffer(BROKEN)},t0,tb87040,f0,w0,o0,bl0,d0)`,
    '',
    '$ top -b -n1 | grep archived',
    '   2210 archive   20   0  182340  21460  11200 S   0.7   0.1   0:41.18 archived',
  ].join('\n');
}

function sysctls(): string {
  return [
    `$ for h in export-1 archive-1; do echo "== $h"; ssh $h 'uname -r; sysctl net.core.rmem_max net.ipv4.tcp_rmem net.ipv4.tcp_wmem net.ipv4.tcp_window_scaling'; done`,
    ...['export-1', 'archive-1'].flatMap((host) => [`== ${host}`, '6.8.0-51-generic', `net.core.rmem_max = ${RMEM_MAX}`, `net.ipv4.tcp_rmem = 4096\t131072\t${BROKEN.tcpRmemMax}`, `net.ipv4.tcp_wmem = 4096\t16384\t${BROKEN.tcpWmemMax}`, 'net.ipv4.tcp_window_scaling = 1']),
  ].join('\n');
}

function pathCheck(): string {
  const used = runWorld(BROKEN).steadyMbps;
  return [
    `$ ping -c 100 -i 0.2 ${RECEIVER} | tail -2`,
    '100 packets transmitted, 100 received, 0% packet loss, time 19821ms',
    `rtt min/avg/max/mdev = ${PATH.rttMs}.011/${PATH.rttMs}.094/${PATH.rttMs}.402/0.071 ms`,
    '',
    '$ sar -n DEV 10 1 | grep -E "IFACE|eth0" | tail -2',
    'Average:        IFACE   rxpck/s   txpck/s    rxkB/s    txkB/s   rxcmp/s   txcmp/s  rxmcst/s   %ifutil',
    `Average:         eth0    ${((used * 1e6) / 8 / MSS / 2).toFixed(2)}    ${((used * 1e6) / 8 / MSS).toFixed(2)}     ${(((used * 1e6) / 8 / MSS / 2) * 0.064).toFixed(2)}   ${((used * 1e6) / 8 / 1024 * 1.045).toFixed(2)}      0.00      0.00      0.00      ${((used * 1.045 * 100) / 1000).toFixed(2)}`,
  ].join('\n');
}

function iperf(): string {
  const run = runWorld({ ...BROKEN, soRcvbuf: null }, 30);
  const bytes = run.deliveredBytes;
  const average = (bytes * 8) / run.seconds / 1e6;
  return [
    `$ iperf3 -c ${RECEIVER} -t 30          # one stream, default socket options`,
    '[ ID] Interval           Transfer     Bitrate         Retr',
    `[  5]   0.00-${run.seconds.toFixed(2)}  sec  ${(bytes / 1024 ** 3).toFixed(2)} GBytes   ${Math.round(average)} Mbits/sec  ${run.retransmitted}             sender`,
    '',
    'iperf Done.',
  ].join('\n');
}

function daemonConfig(): string {
  return [
    '$ cat /etc/archived/archived.toml',
    '[listen]',
    `address = "0.0.0.0:${PORT}"`,
    'tls = false            # private leased line',
    'nodelay = true',
    `so_rcvbuf = ${BROKEN.soRcvbuf ?? ''}    # 4 MiB, "bigger buffer for the long line"`,
    '',
    '[storage]',
    'path = "/srv/archive"',
    'writers = 4',
    'fsync = "on-close"',
  ].join('\n');
}

// --- The challenge ---------------------------------------------------------------------------------------

const windowNow = usableWindow(receiveBuffer(BROKEN));

const FEEDBACK: Record<FixId, LocalizedText> = {
  bbr: say(
    'Still {r}. A congestion control algorithm decides how much the network can take, and the network was never the limit: nothing is lost and the congestion window is already larger than what is in flight. The sender stops because the receiver’s window of {w} is full.',
    'Vẫn {r}. Thuật toán điều khiển tắc nghẽn quyết định mạng chịu được bao nhiêu, mà mạng chưa bao giờ là giới hạn: không mất gói nào và congestion window vốn đã lớn hơn lượng đang trên đường. Bên gửi dừng vì cửa sổ {w} của bên nhận đã đầy.',
    { r: rate(windowMbps(windowNow, PATH.rttMs)), w: mb(windowNow) },
  ),
  sysctl: L(
    'No change. `tcp_rmem` is the limit for **autotuning**, and this socket has none: a call to `setsockopt(SO_RCVBUF)` locks the buffer, and `tcp_rmem` is ignored from then on. The 64 MiB that were already configured had the same non-effect.',
    'Không đổi gì. `tcp_rmem` là giới hạn cho **autotuning**, mà socket này không có: lời gọi `setsockopt(SO_RCVBUF)` khoá bộ đệm lại, và từ đó `tcp_rmem` bị bỏ qua. Mức 64 MiB cấu hình sẵn cũng vô tác dụng y như vậy.',
  ),
  'bigger-rcvbuf': say(
    'The daemon now asks for 32 MiB and gets exactly what it got before. `setsockopt` succeeds, but the kernel clamps the value to `net.core.rmem_max` = {max} without an error. `getsockopt` or `rb` in `ss -tm` shows the truth.',
    'Daemon giờ xin 32 MiB và nhận đúng bằng lần trước. `setsockopt` thành công, nhưng kernel cắt giá trị xuống `net.core.rmem_max` = {max} mà không báo lỗi. `getsockopt` hoặc `rb` trong `ss -tm` mới cho thấy sự thật.',
    { max: num(RMEM_MAX.toLocaleString('en-US')) },
  ),
  shards: L(
    'Eight connections carry eight windows per round trip, so the copy is eight times faster, and still misses the deadline while 90% of the line stays empty. It is a workaround: every connection is held back exactly as before.',
    'Tám kết nối chở tám cửa sổ mỗi vòng khứ hồi, nên copy nhanh gấp tám, mà vẫn trễ hạn trong khi 90% đường truyền để trống. Đây chỉ là cách đi vòng: từng kết nối vẫn bị giữ lại y như cũ.',
  ),
  autotune: L(
    'Without `SO_RCVBUF` the kernel measures how fast the daemon reads and grows the buffer up to the 64 MiB that `tcp_rmem` allows. The window passes the bandwidth-delay product of 22.5 MB, and now the link itself is the limit.',
    'Không có `SO_RCVBUF`, kernel đo xem daemon đọc nhanh tới đâu rồi nới bộ đệm, tối đa 64 MiB theo `tcp_rmem`. Cửa sổ vượt qua tích băng thông và độ trễ 22,5 MB, và giờ giới hạn chính là đường truyền.',
  ),
};

const attemptTrace = (fix?: string) => copyTrace(worldFor(fix), fix ? `tcp-overseas-copy-${fix}` : 'tcp-overseas-copy');

export const overseasCopy: ChallengeDefinition = {
  brief: L(
    'Every night export-1 in Frankfurt sends 200 GB to the daemon `archived` on archive-1 in Singapore, over a leased line of 1 Gbps with a round trip of 180 ms. The job must fit between 01:00 and 05:00. Last month archive-1 replaced an older machine, and since then the copy has not finished once: it crawls at about 1% of the line. CPU, disks and the line are all idle, no packet is lost, and both machines were tuned for long paths years ago. Find what is holding the sender back.',
    'Mỗi đêm export-1 ở Frankfurt gửi 200 GB tới daemon `archived` trên archive-1 ở Singapore, qua một đường thuê riêng 1 Gbps với vòng khứ hồi 180 ms. Công việc phải nằm gọn trong khoảng 01:00 tới 05:00. Tháng trước archive-1 thay cho một máy cũ, và từ đó lần copy chưa hoàn tất lấy một lần: nó bò ở khoảng 1% đường truyền. CPU, đĩa và đường truyền đều rảnh, không mất gói nào, và cả hai máy đã được chỉnh cho đường dài từ nhiều năm trước. Hãy tìm thứ đang giữ bên gửi lại.',
  ),
  objective: L('The 200 GB arrive within the four-hour window.', '200 GB tới nơi trong cửa sổ bốn giờ.'),
  symptom: () => attemptTrace(),
  diagnostics: [
    { id: 'ss-sender', label: L('The connection as the sender sees it, after two minutes', 'Kết nối nhìn từ bên gửi, sau hai phút'), command: `ss -tin dst ${RECEIVER}`, run: senderSocket },
    { id: 'ss-receiver', label: L('Socket memory on the receiver', 'Bộ nhớ socket ở bên nhận'), command: `ss -tnm src ${RECEIVER}`, run: receiverSocket },
    { id: 'sysctl', label: L('Buffer limits on both machines', 'Giới hạn bộ đệm trên cả hai máy'), command: 'sysctl net.core.rmem_max net.ipv4.tcp_rmem', run: sysctls },
    { id: 'path', label: L('Loss, round trip and use of the line', 'Mất gói, vòng khứ hồi và mức dùng đường truyền'), command: `ping -c 100 ${RECEIVER}; sar -n DEV`, run: pathCheck },
    { id: 'iperf', label: L('A plain TCP test between the same machines', 'Thử TCP đơn giản giữa đúng hai máy đó'), command: `iperf3 -c ${RECEIVER} -t 30`, run: iperf },
    { id: 'config', label: L('Configuration of the receiving daemon', 'Cấu hình của daemon bên nhận'), command: 'cat /etc/archived/archived.toml', run: daemonConfig },
  ],
  fixes: [
    { id: 'bbr', label: L('Switch export-1 to BBR: `net.ipv4.tcp_congestion_control = bbr`', 'Chuyển export-1 sang BBR: `net.ipv4.tcp_congestion_control = bbr`') },
    { id: 'sysctl', label: L('Raise the largest `tcp_rmem` and `tcp_wmem` to 256 MiB on both machines', 'Nâng `tcp_rmem` và `tcp_wmem` lớn nhất lên 256 MiB trên cả hai máy') },
    { id: 'autotune', label: L('Remove `so_rcvbuf` from `archived.toml` and restart the daemon', 'Bỏ `so_rcvbuf` khỏi `archived.toml` và khởi động lại daemon') },
    { id: 'bigger-rcvbuf', label: L('Raise `so_rcvbuf` from 4 MiB to 32 MiB and restart the daemon', 'Tăng `so_rcvbuf` từ 4 MiB lên 32 MiB và khởi động lại daemon') },
    { id: 'shards', label: L('Split the job into 8 parallel connections', 'Chia công việc thành 8 kết nối song song') },
  ],
  attempt(fixId) {
    const trace = attemptTrace(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as FixId] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('In the sender’s `ss` output compare `cwnd` with `unacked`, and find the counter that says how long the sender was waiting for something other than the network.', 'Trong kết quả `ss` ở bên gửi, so `cwnd` với `unacked`, rồi tìm bộ đếm cho biết bên gửi đã chờ một thứ không phải là mạng trong bao lâu.'),
    L('Divide `snd_wnd` by the round trip. Then compare `rb` on the receiver with the last number of `tcp_rmem`: why does this socket not get what the machine allows?', 'Chia `snd_wnd` cho vòng khứ hồi. Rồi so `rb` ở bên nhận với con số cuối của `tcp_rmem`: vì sao socket này không được hưởng mức mà máy cho phép?'),
    L('`iperf3` sets no socket options and fills the line. Which option does the daemon set, and which sysctl limits that option?', '`iperf3` không đặt socket option nào và lấp đầy đường truyền. Daemon đặt option nào, và sysctl nào giới hạn option đó?'),
  ],
  solution: L(
    '`rwnd_limited` near 100% and `unacked` below `cwnd` say that the sender waits for the receiver’s window, not for the network. The window is 212,992 bytes, and 212,992 bytes per 180 ms is 9.5 Mbps, whatever the line can do. The machine allows 64 MiB, but only to sockets that leave the buffer to the kernel. `archived` calls `setsockopt(SO_RCVBUF, 4194304)`: this switches autotuning off for the socket, and the kernel clamps the request to `net.core.rmem_max`, 212,992 bytes on this 6.8 kernel, without an error. (`rb425984` is that value doubled for bookkeeping. Since Linux 6.18 the default of `rmem_max` is 4 MiB; the old machine probably had it raised.) Removing the option gives the socket back to autotuning, which grows it past the 22.5 MB the line needs. Raising `rmem_max` as well as `so_rcvbuf` would also work, but it fixes one number for every path; set `SO_RCVBUF` only when you want a smaller window than the kernel would choose. BBR, bigger `tcp_rmem` and a bigger `so_rcvbuf` alone all leave the same window in place.',
    '`rwnd_limited` gần 100% và `unacked` thấp hơn `cwnd` cho biết bên gửi đang chờ cửa sổ của bên nhận, không phải chờ mạng. Cửa sổ đó là 212.992 byte, và 212.992 byte mỗi 180 ms là 9,5 Mbps, bất kể đường truyền làm được gì. Máy cho phép 64 MiB, nhưng chỉ với những socket để kernel lo bộ đệm. `archived` gọi `setsockopt(SO_RCVBUF, 4194304)`: lời gọi này tắt autotuning cho socket, và kernel cắt yêu cầu xuống `net.core.rmem_max`, 212.992 byte trên kernel 6.8 này, mà không báo lỗi. (`rb425984` là giá trị ấy nhân đôi cho phần quản lý. Từ Linux 6.18, mặc định của `rmem_max` là 4 MiB; máy cũ có lẽ đã được nâng mức này.) Bỏ option đi là trả socket về cho autotuning, và nó nới cửa sổ vượt mức 22,5 MB mà đường truyền cần. Nâng `rmem_max` cùng với `so_rcvbuf` cũng được, nhưng như thế là chốt cứng một con số cho mọi đường; chỉ đặt `SO_RCVBUF` khi bạn muốn cửa sổ nhỏ hơn mức kernel sẽ chọn. BBR, `tcp_rmem` lớn hơn hay riêng `so_rcvbuf` lớn hơn đều để nguyên cửa sổ ấy.',
  ),
};
