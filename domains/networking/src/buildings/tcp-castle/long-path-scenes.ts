import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { bdpBytes, bdpSegments, MSS, rate, runTransfer, usableWindow, windowMbps, type Path, type Round, type Run, type Transfer } from './long-path';

export const MiB = 1024 * 1024;

/** Frankfurt to Singapore: 1 Gbps at the narrowest link, 160 ms, and a rare loss on the way. */
export const LONG_PATH: Path = { mbps: 1000, rttMs: 160, queueBytes: 8_000_000, lossEvery: 100_000 };

export const SENDER_IP = '198.51.100.20';
export const RECEIVER_IP = '203.0.113.30';

export const nodes = (senderCaption: string = SENDER_IP, receiverCaption: string = RECEIVER_IP): TraceNode[] => [
  { id: 'sender', kind: 'server', label: L('Sender (Frankfurt)', 'Bên gửi (Frankfurt)'), caption: senderCaption, position: { x: 0, y: 60 } },
  { id: 'router', kind: 'router', label: L('Narrowest router', 'Router hẹp nhất'), caption: L('1 Gbps, finite queue', '1 Gbps, hàng đợi hữu hạn'), position: { x: 300, y: 60 } },
  { id: 'receiver', kind: 'server', label: L('Receiver (Singapore)', 'Bên nhận (Singapore)'), caption: receiverCaption, position: { x: 600, y: 60 } },
];

export const LINKS: TraceLink[] = [
  { id: 'sender-router', a: 'sender', b: 'router' },
  { id: 'router-receiver', a: 'router', b: 'receiver' },
];

export const LANES = ['sender', 'router', 'receiver'];

export const mb = (bytes: number): LocalizedText => num(`${(bytes / 1e6).toFixed(bytes < 1e6 ? 2 : 1)} MB`);
export const seconds = (value: number): LocalizedText => num(value < 10 ? value.toFixed(2) : value.toFixed(1));

/** The figures `ss -ti` prints for the first stream, plus the queue it causes. */
export function socketPanel(round: Round, path: Path): StatePanel {
  return {
    id: 'socket',
    nodeId: 'sender',
    title: say('Stream 1, t = {t} s', 'Luồng 1, t = {t} s', { t: seconds(round.at) }),
    rows: [
      { label: L('phase', 'pha'), value: round.phase },
      { label: 'cwnd', value: `${round.cwnd}` },
      { label: 'ssthresh', value: round.ssthresh === null ? L('not set', 'chưa đặt') : `${round.ssthresh}` },
      { label: L('in flight', 'đang trên đường'), value: say('{n} ({b})', '{n} ({b})', { n: round.inflight, b: mb(round.inflight * MSS) }), changed: true },
      { label: 'rtt', value: `${round.rttMs.toFixed(0)} ms` },
      { label: L('delivery rate, all streams', 'tốc độ giao, mọi luồng'), value: rate(round.mbps), changed: true },
      { label: L('pipe in use', 'phần ống đang dùng'), value: `${Math.min(100, Math.round((round.sent / bdpSegments(path)) * 100))}%` },
    ],
  };
}

/** One round trip as three steps: the window goes out, the bottleneck handles it, the ACKs come back. */
function showRound(t: TraceBuilder, round: Round, path: Path, note: LocalizedText, wait = 0) {
  const half = Math.max(1, Math.round(path.rttMs / 2));
  t.hop('sender', 'router', {
    title: say('t = {t} s: {n} segments', 't = {t} s: {n} segment', { t: seconds(round.at), n: round.sent }),
    detail: note,
    status: round.dropped > 0 ? 'error' : 'delivered',
    duration: half,
    wait,
    state: [
      socketPanel(round, path),
      {
        id: 'queue',
        nodeId: 'router',
        title: L('Queue at the narrowest link', 'Hàng đợi ở chặng hẹp nhất'),
        rows: [
          { label: L('waiting', 'đang chờ'), value: `${round.queueMs.toFixed(0)} ms` },
          { label: L('dropped or lost this round', 'bị bỏ hoặc mất trong vòng này'), value: String(round.dropped), changed: round.dropped > 0 },
        ],
      },
    ],
  });
}

// --- Scenario 1: the receive window is the limit ------------------------------------------------

/** A receiver with `tcp_rmem` max of 6 MiB (the default before Linux 6.16) on a clean path. */
export const SMALL_WINDOW: Transfer = { algorithm: 'cubic', streams: 1, rcvWindow: usableWindow(6 * MiB), sndWindow: usableWindow(64 * MiB), paceMbps: null };

export function windowLimitedScenario(): Trace {
  const path: Path = { ...LONG_PATH, lossEvery: 0 };
  const run = runTransfer(path, SMALL_WINDOW, { maxSeconds: 20 });
  const at = (index: number): Round => run.rounds[index] ?? (run.rounds[0] as Round);
  const full = run.rounds.findIndex((round) => round.limit === 'rwnd');
  const last = at(run.rounds.length - 1);
  const t = traceBuilder({ id: 'tcp-window-limited', title: L('A long path and a 3 MB window', 'Đường dài và cửa sổ 3 MB'), nodes: nodes(), links: LINKS, lanes: LANES });

  t.phase(L('How much fits in the pipe', 'Ống chứa được bao nhiêu'));
  t.local('router', {
    title: L('Bandwidth-delay product', 'Tích băng thông và độ trễ'),
    detail: say(
      '{mbps} Mbps for {rtt} ms is {bdp}: that many bytes must be on their way at any moment for the link to be busy all the time. In full segments of {mss} bytes it is {n}.',
      '{mbps} Mbps trong {rtt} ms là {bdp}: muốn đường truyền luôn bận thì tại mọi thời điểm phải có chừng ấy byte đang trên đường. Tính theo segment đầy {mss} byte thì là {n}.',
      { mbps: path.mbps, rtt: path.rttMs, bdp: mb(bdpBytes(path)), mss: MSS, n: Math.round(bdpSegments(path)) },
    ),
  });
  t.local('receiver', {
    title: L('What the receiver can offer', 'Bên nhận cho được bao nhiêu'),
    detail: say(
      'The receive buffer may grow to 6 MiB. About half of it is bookkeeping, so the window it advertises stops at {w}.',
      'Bộ đệm nhận được phép lớn tới 6 MiB. Khoảng một nửa dành cho phần quản lý, nên cửa sổ nó quảng bá dừng ở {w}.',
      { w: mb(SMALL_WINDOW.rcvWindow) },
    ),
    state: [{ id: 'rmem', nodeId: 'receiver', title: L('Receive side', 'Phía nhận'), rows: [['$ sysctl net.ipv4.tcp_rmem'], [`net.ipv4.tcp_rmem = 4096\t131072\t${6 * MiB}`]] }],
  });
  t.phase(L('Slow start', 'Slow start'));
  showRound(t, at(0), path, L('Nobody knows the path yet, so the sender starts with 10 segments, the initial window of RFC 6928, and waits for ACKs.', 'Chưa ai biết đường truyền thế nào, nên bên gửi bắt đầu với 10 segment, cửa sổ khởi đầu theo RFC 6928, rồi chờ ACK.'));
  t.hop('router', 'receiver', { title: L('10 segments arrive', '10 segment tới nơi'), detail: L('The narrowest link needs a fraction of a millisecond for them and is idle for the rest of the round trip.', 'Chặng hẹp nhất chỉ cần một phần mili giây cho chúng, phần còn lại của vòng khứ hồi nó ngồi không.'), duration: 40 });
  t.hop('receiver', 'router', { title: L('ACKs', 'Các gói ACK'), detail: L('Every ACK lets one more segment out and adds one to the congestion window: it doubles per round trip.', 'Mỗi ACK cho thêm một segment ra và cộng một vào congestion window: cửa sổ nhân đôi sau mỗi vòng khứ hồi.'), duration: 40 });
  showRound(t, at(4), path, say('Four round trips later the window is {n}. The growth is exponential, but every doubling still costs {rtt} ms.', 'Bốn vòng khứ hồi sau, cửa sổ là {n}. Tăng theo cấp số nhân, nhưng mỗi lần nhân đôi vẫn tốn {rtt} ms.', { n: at(4).inflight, rtt: path.rttMs }), 480);
  t.phase(L('The receive window takes over', 'Receive window lên nắm quyền'));
  showRound(t, at(full), path, say('After {s} s the congestion window would allow {c} segments, but the receiver has offered room for only {n}. From here on more congestion window changes nothing.', 'Sau {s} s, congestion window cho phép {c} segment, nhưng bên nhận chỉ mời chỗ cho {n}. Từ đây trở đi, congestion window lớn hơn cũng không đổi được gì.', { s: seconds(at(full).at), c: at(full).cwnd, n: at(full).inflight }), 480);
  t.hop('router', 'receiver', { title: L('A burst, then silence', 'Một đợt, rồi im lặng'), detail: say('The router forwards {w} in {ms} ms and then has nothing to do until the next ACKs return.', 'Router chuyển {w} trong {ms} ms rồi không có gì làm cho tới khi loạt ACK kế tiếp quay về.', { w: mb(at(full).inflight * MSS), ms: Math.round((at(full).inflight / bdpSegments(path)) * path.rttMs) }), duration: 80 });
  t.phase(L('Twenty seconds in', 'Sau hai mươi giây'));
  t.local('sender', {
    title: say('Stuck at {r}', 'Kẹt ở {r}', { r: rate(last.mbps) }),
    detail: say(
      'One window per round trip is the ceiling: {w} / {rtt} ms = {r}. No loss, no queue, no busy CPU, and {free}% of the link is empty.',
      'Trần là một cửa sổ cho mỗi vòng khứ hồi: {w} / {rtt} ms = {r}. Không mất gói, không hàng đợi, CPU không bận, và {free}% đường truyền để trống.',
      { w: mb(SMALL_WINDOW.rcvWindow), rtt: path.rttMs, r: rate(windowMbps(SMALL_WINDOW.rcvWindow, path.rttMs)), free: Math.round(100 - (last.mbps / path.mbps) * 100) },
    ),
    status: 'error',
    wait: Math.max(0, last.at * 1000 - t.now),
    state: [socketPanel(last, path)],
  });
  return t.build(
    { ok: false, code: 'rwnd-limited', summary: say('The link carries 1 Gbps, the stream gets {r}: the receive window is smaller than the bandwidth-delay product.', 'Đường truyền chở được 1 Gbps, luồng chỉ được {r}: receive window nhỏ hơn tích băng thông và độ trễ.', { r: rate(last.mbps) }) },
    { mbps: Math.round(last.mbps), limit: last.limit },
  );
}

// --- Scenario 2: one lost segment, repaired with SACK ---------------------------------------------

export interface Recovery {
  /** Cumulative ACK and SACK block the receiver sends for each segment that arrives, in order. */
  acks: { arrived: number; ack: number; sack: [number, number] | null }[];
  /** After how many duplicate ACKs the segment is resent. */
  dupThreshold: number;
  finalAck: number;
}

/** Segments 1..`count` leave together and `lost` does not arrive. Byte numbers start at 1. */
export function recover(count: number, lost: number): Recovery {
  const start = (segment: number) => (segment - 1) * MSS + 1;
  const acks: Recovery['acks'] = [];
  for (let segment = 1; segment <= count; segment += 1) {
    if (segment === lost) continue;
    acks.push(segment < lost ? { arrived: segment, ack: start(segment + 1), sack: null } : { arrived: segment, ack: start(lost), sack: [start(lost + 1), start(segment + 1)] });
  }
  return { acks, dupThreshold: 3, finalAck: start(count + 1) };
}

export function fastRetransmitScenario(): Trace {
  const count = 10;
  const lost = 4;
  const recovery = recover(count, lost);
  const rtt = LONG_PATH.rttMs;
  const quarter = rtt / 4;
  const holeStart = (lost - 1) * MSS + 1;
  const reduced = Math.floor(count * 0.7);
  const duplicates = recovery.acks.filter((entry) => entry.sack !== null);
  const trigger = duplicates[recovery.dupThreshold - 1];
  const t = traceBuilder({ id: 'tcp-fast-retransmit', title: L('One segment lost, repaired in one round trip', 'Mất một segment, sửa xong trong một vòng khứ hồi'), nodes: nodes(), links: LINKS, lanes: LANES });
  const ackPanel = (rows: Recovery['acks']): StatePanel => ({
    id: 'acks',
    nodeId: 'sender',
    title: L('ACKs, in the order they arrive', 'Các ACK theo thứ tự tới nơi'),
    columns: [L('caused by', 'do'), 'ack', 'SACK'],
    rows: rows.map((entry) => [`#${entry.arrived}`, String(entry.ack), entry.sack ? `${entry.sack[0]}-${entry.sack[1]}` : '-']),
  });

  t.phase(L('The loss', 'Mất gói'));
  t.hop('sender', 'router', { title: say('{n} segments leave', '{n} segment rời đi', { n: count }), detail: say('A window of {n} segments of {mss} bytes: bytes 1 to {last}.', 'Một cửa sổ {n} segment, mỗi segment {mss} byte: byte 1 tới {last}.', { n: count, mss: MSS, last: count * MSS }), duration: quarter });
  t.local('router', { title: say('Segment {n} is dropped', 'Segment {n} bị bỏ', { n: lost }), detail: L('Nobody tells the sender. IP has no such message for a full queue; the only sign will be what the receiver says.', 'Không ai báo cho bên gửi. IP không có thông điệp nào cho việc hàng đợi đầy; dấu hiệu duy nhất sẽ là những gì bên nhận nói.'), status: 'dropped' });
  t.hop('router', 'receiver', { title: say('{n} segments arrive', '{n} segment tới nơi', { n: count - 1 }), detail: say('Segments 1 to {before} are in order. From {after} on there is a hole in front.', 'Segment 1 tới {before} đúng thứ tự. Từ segment {after} trở đi, phía trước có một lỗ hổng.', { before: lost - 1, after: lost + 1 }), duration: quarter });
  t.local('receiver', {
    title: L('Out-of-order data is kept', 'Dữ liệu sai thứ tự được giữ lại'),
    detail: say('The application may only read up to byte {b}. The rest waits in the receive buffer, using up window, until the hole is filled.', 'Ứng dụng chỉ được đọc tới byte {b}. Phần còn lại nằm chờ trong bộ đệm nhận, chiếm chỗ của cửa sổ, cho tới khi lỗ hổng được lấp.', { b: holeStart - 1 }),
    state: [{ id: 'rcv', nodeId: 'receiver', title: L('Receive buffer', 'Bộ đệm nhận'), rows: [{ label: L('next byte expected', 'byte đang chờ'), value: String(holeStart), changed: true }, { label: L('held out of order', 'đang giữ, sai thứ tự'), value: `${duplicates.length} × ${MSS}` }] }],
  });
  t.phase(L('Detection', 'Phát hiện'));
  t.hop('receiver', 'router', {
    title: say('{n} duplicate ACKs', '{n} ACK trùng', { n: duplicates.length }),
    detail: say('Each segment behind the hole triggers an ACK that repeats {ack}, the byte still missing. The SACK option adds what did arrive, so the sender knows that exactly one segment is missing.', 'Mỗi segment phía sau lỗ hổng sinh ra một ACK lặp lại {ack}, byte còn thiếu. Option SACK nói thêm phần nào đã tới, nên bên gửi biết chỉ thiếu đúng một segment.', { ack: holeStart }),
    duration: quarter,
    state: [ackPanel(recovery.acks)],
  });
  t.hop('router', 'sender', { title: L('The third duplicate arrives', 'ACK trùng thứ ba tới nơi'), detail: say('One or two duplicates can be mere reordering. At the third ({sack} covered) the sender treats the segment as lost. Linux reaches the same verdict by time as well (RACK).', 'Một hai ACK trùng có thể chỉ là đảo thứ tự. Tới cái thứ ba (đã có {sack}), bên gửi coi segment là đã mất. Linux còn kết luận bằng thời gian (RACK).', { sack: trigger?.sack ? `${trigger.sack[0]}-${trigger.sack[1]}` : '' }), duration: quarter });
  t.phase(L('Repair', 'Sửa chữa'));
  t.local('sender', {
    title: L('Fast recovery', 'Fast recovery'),
    detail: say('The loss is read as congestion: CUBIC multiplies the window by 0.7, from {a} to {b}. It does not start again from 10, because ACKs are still arriving: the path works.', 'Mất gói được hiểu là tắc nghẽn: CUBIC nhân cửa sổ với 0,7, từ {a} xuống {b}. Nó không bắt đầu lại từ 10, vì ACK vẫn đang về: đường truyền vẫn thông.', { a: count, b: reduced }),
    state: [{ id: 'cc', nodeId: 'sender', title: L('Congestion control', 'Điều khiển tắc nghẽn'), rows: [{ label: 'cwnd', value: `${count} → ${reduced}`, changed: true }, { label: 'ssthresh', value: String(reduced), changed: true }, { label: 'retrans', value: '1/1', changed: true }] }],
  });
  t.hop('sender', 'router', { title: say('Segment {n} again', 'Gửi lại segment {n}', { n: lost }), detail: L('Only the missing segment is sent. Without SACK the sender could repair just one hole per round trip, or would resend data that had arrived.', 'Chỉ segment còn thiếu được gửi. Không có SACK, bên gửi chỉ sửa được một lỗ hổng mỗi vòng khứ hồi, hoặc phải gửi lại cả dữ liệu đã tới.'), duration: quarter });
  t.hop('router', 'receiver', { title: L('The hole is filled', 'Lỗ hổng được lấp'), detail: say('The application can read all {n} bytes at once.', 'Ứng dụng đọc được ngay toàn bộ {n} byte.', { n: count * MSS }), duration: quarter });
  t.hop('receiver', 'router', { title: say('ACK {n}', 'ACK {n}', { n: recovery.finalAck }), detail: L('One cumulative ACK covers everything.', 'Một ACK cộng dồn xác nhận tất cả.'), duration: quarter });
  t.hop('router', 'sender', { title: L('Recovered', 'Đã hồi phục'), detail: say('The loss cost the reader one extra round trip, {rtt} ms. Had the last segment of the burst been lost, no duplicates would have come and only a timer would have noticed.', 'Lần mất gói này khiến bên đọc chờ thêm một vòng khứ hồi, {rtt} ms. Nếu segment cuối của đợt bị mất thì không có ACK trùng nào, và chỉ có bộ đếm thời gian phát hiện ra.', { rtt }), status: 'success', duration: quarter });
  return t.build({ ok: true, code: 'recovered', summary: say('Segment {n} was detected by duplicate ACKs and repaired one round trip later; the window fell to 0.7 of its size.', 'Segment {n} được phát hiện nhờ ACK trùng và sửa xong sau một vòng khứ hồi; cửa sổ còn 0,7 kích thước cũ.', { n: lost }) }, { duplicates: duplicates.length, cwndAfter: reduced });
}

// --- Scenario 3: CUBIC and BBR on the same lossy path ------------------------------------------------

const BIG: Omit<Transfer, 'algorithm'> = { streams: 1, rcvWindow: usableWindow(64 * MiB), sndWindow: usableWindow(64 * MiB), paceMbps: null };

export const compareRuns = (): { cubic: Run; bbr: Run } => ({
  cubic: runTransfer(LONG_PATH, { algorithm: 'cubic', ...BIG }, { maxSeconds: 60 }),
  bbr: runTransfer(LONG_PATH, { algorithm: 'bbr', ...BIG }, { maxSeconds: 60 }),
});

export function cubicVersusBbrScenario(): Trace {
  const { cubic, bbr } = compareRuns();
  const path = LONG_PATH;
  const pick = (run: Run, test: (round: Round) => boolean): Round => run.rounds.find(test) ?? (run.rounds[run.rounds.length - 1] as Round);
  const t = traceBuilder({ id: 'tcp-cubic-bbr', title: L('Large buffers, rare loss: CUBIC, then BBR', 'Bộ đệm lớn, mất gói hiếm: CUBIC, rồi BBR'), nodes: nodes(), links: LINKS, lanes: LANES });

  t.phase(L('CUBIC', 'CUBIC'));
  const overshoot = pick(cubic, (round) => round.dropped > 0);
  showRound(t, overshoot, path, say('Slow start doubled once too often: {sent} segments against a pipe of {bdp} and a queue that is now full. {d} segments are dropped.', 'Slow start nhân đôi quá một lần: {sent} segment trong khi ống chứa {bdp} và hàng đợi nay đã đầy. {d} segment bị bỏ.', { sent: overshoot.sent, bdp: Math.round(bdpSegments(path)), d: overshoot.dropped }));
  const after = pick(cubic, (round) => round.at > overshoot.at);
  showRound(t, after, path, L('The window falls to 0.7 of its size. That is still more than the pipe holds, so the link stays full for the moment.', 'Cửa sổ giảm còn 0,7. Mức đó vẫn lớn hơn sức chứa của ống, nên lúc này đường truyền vẫn đầy.'));
  const low = cubic.rounds.reduce((best, round) => (round.at > 5 && round.inflight < best.inflight ? round : best), after);
  showRound(t, low, path, say('Then one segment in {n} is lost, not because of congestion. CUBIC cannot tell the difference and cuts again. By t = {s} s it is at {r}.', 'Rồi cứ {n} segment lại mất một, không phải do tắc nghẽn. CUBIC không phân biệt được nên lại cắt. Tới t = {s} s, nó còn {r}.', { n: num(path.lossEvery.toLocaleString('en-US')), s: seconds(low.at), r: rate(low.mbps) }));
  t.local('sender', {
    title: say('CUBIC after 60 s: {r} on average', 'CUBIC sau 60 s: trung bình {r}', { r: rate(cubic.averageMbps) }),
    detail: L('After each cut the window needs many seconds to climb back, and on this path the next loss comes first. Buffers are large, the link is mostly empty, and the congestion window is the limit.', 'Sau mỗi lần cắt, cửa sổ cần nhiều giây mới leo lại được, và trên đường này lần mất gói kế tiếp tới trước. Bộ đệm lớn, đường truyền phần lớn để trống, và giới hạn chính là congestion window.'),
    status: 'error',
  });

  t.phase(L('BBR', 'BBR'));
  const peak = pick(bbr, (round) => round.phase === 'startup' && round.queueMs > 0);
  showRound(t, peak, path, say('BBR also doubles at first, but it watches the delivery rate. The rate stops growing at {r} while the round trip gets longer: the pipe is full.', 'BBR lúc đầu cũng nhân đôi, nhưng nó theo dõi tốc độ giao. Tốc độ ngừng tăng ở {r} trong khi vòng khứ hồi dài ra: ống đã đầy.', { r: rate(peak.mbps) }));
  const cruise = pick(bbr, (round) => round.phase === 'probe bandwidth' && round.queueMs === 0);
  showRound(t, cruise, path, L('It drains the queue it made and then sends at the measured rate, with about one bandwidth-delay product in flight.', 'Nó rút hết hàng đợi do mình tạo ra rồi gửi đúng tốc độ đã đo, giữ khoảng một tích băng thông và độ trễ trên đường.'));
  const probe = pick(bbr, (round) => round.at > cruise.at && round.queueMs > 0);
  showRound(t, probe, path, say('One round in eight it sends 25% faster to look for more bandwidth. There is none, so for one round trip a queue of {q} ms appears.', 'Cứ tám vòng có một vòng nó gửi nhanh hơn 25% để tìm thêm băng thông. Không có thêm, nên trong một vòng khứ hồi xuất hiện hàng đợi {q} ms.', { q: probe.queueMs.toFixed(0) }));
  const lossy = pick(bbr, (round) => round.at > probe.at && round.dropped > 0 && round.queueMs === 0);
  showRound(t, lossy, path, L('A segment is lost here too. It is resent, but the measured rate has not changed, so the window has not either.', 'Ở đây cũng mất một segment. Nó được gửi lại, nhưng tốc độ đo được không đổi, nên cửa sổ cũng không đổi.'));
  t.local('sender', {
    title: say('BBR after 60 s: {r} on average', 'BBR sau 60 s: trung bình {r}', { r: rate(bbr.averageMbps) }),
    detail: L('The price is the queue it builds while probing, which everyone who shares the link pays, and an uneven share for CUBIC streams beside it.', 'Cái giá là hàng đợi nó dựng lên khi thăm dò, mà mọi người dùng chung đường truyền cùng chịu, và phần chia không đều cho các luồng CUBIC bên cạnh.'),
    status: 'success',
    state: [
      {
        id: 'compare',
        nodeId: 'sender',
        title: L('Same path, same buffers, 60 s', 'Cùng đường, cùng bộ đệm, 60 s'),
        columns: ['', 'CUBIC', 'BBR'],
        rows: [
          [L('average rate', 'tốc độ trung bình'), rate(cubic.averageMbps), rate(bbr.averageMbps)],
          [L('retransmitted', 'gửi lại'), `${(cubic.retransShare * 100).toFixed(3)}%`, `${(bbr.retransShare * 100).toFixed(3)}%`],
          [L('queueing delay, 95% of the time below', 'trễ hàng đợi, 95% thời gian dưới'), `${cubic.p95QueueMs.toFixed(0)} ms`, `${bbr.p95QueueMs.toFixed(0)} ms`],
        ],
      },
    ],
  });
  return t.build(
    { ok: true, code: 'compared', summary: say('With the same buffers and the same losses CUBIC averages {c} and BBR {b}.', 'Cùng bộ đệm và cùng mức mất gói, CUBIC đạt trung bình {c} còn BBR {b}.', { c: rate(cubic.averageMbps), b: rate(bbr.averageMbps) }) },
    { cubicMbps: Math.round(cubic.averageMbps), bbrMbps: Math.round(bbr.averageMbps) },
  );
}
