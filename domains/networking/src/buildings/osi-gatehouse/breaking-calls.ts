import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { END, judgeCall, MSS, runUplink, serializationMs, STEADY_FROM, UPLOAD_START, type CallReport, type Uplink, type UplinkRun } from './latency';
import { FRAMING, ms, queuePanel, UPLINK_LANES, UPLINK_LINKS, UPLINK_NODES } from './latency-scenes';

/**
 * An office with 40 Mbps up. The Linux router runs fq_codel on its 1 Gbps port,
 * where no queue ever forms; the modem behind it holds 2 MB in one FIFO.
 */

export interface World {
  link: Uplink;
  jitterBufferMs: number;
}

export const BROKEN: World = {
  link: { lineMbps: 40, framing: FRAMING, modemBufferBytes: 2_000_000, oneWayMs: 12, shaperMbps: null, countFraming: false, discipline: 'fq_codel', routerBufferBytes: 1_000_000, uploads: 1 },
  jitterBufferMs: 60,
};
export const LIMITS = { broken: 0.01, mouthToEarMs: 150 } as const;

export type FixId = 'faster-line' | 'mark-ef' | 'shape' | 'jitter-buffer' | 'plain-cake';

export function worldFor(fix?: string): World {
  const { link } = BROKEN;
  switch (fix) {
    case 'faster-line':
      return { ...BROKEN, link: { ...link, lineMbps: 80 } };
    case 'jitter-buffer':
      return { ...BROKEN, jitterBufferMs: 450 };
    case 'shape':
      return { ...BROKEN, link: { ...link, shaperMbps: 38, countFraming: true } };
    // A mark does not change the order in the modem's only queue, and cake without
    // a bandwidth sends as fast as the port: both leave every packet where it was.
    default:
      return BROKEN;
  }
}

export function measure(world: World): { run: UplinkRun; call: CallReport; ok: boolean } {
  const run = runUplink(world.link);
  const call = judgeCall(run.call, STEADY_FROM, END, world.link.oneWayMs, world.jitterBufferMs);
  return { run, call, ok: call.lost + call.late <= LIMITS.broken && call.mouthToEarMs <= LIMITS.mouthToEarMs };
}

const percent = (share: number) => num(`${(share * 100).toFixed(1)}%`);

function callTrace(world: World, id: string, note?: LocalizedText): Trace {
  const { run, call, ok } = measure(world);
  const { link } = world;
  const queue = (second: number) => run.queues.find((entry) => entry.at === second * 1000) ?? { at: second * 1000, router: 0, modem: 0 };
  const t = traceBuilder({ id, title: L('A call while a file goes up', 'Cuộc gọi trong lúc một file đang tải lên'), nodes: UPLINK_NODES, links: UPLINK_LINKS, lanes: UPLINK_LANES });
  if (note) t.local('router', { title: L('The change', 'Thay đổi'), detail: note });
  t.phase(L('Nobody uploads', 'Không ai tải lên'));
  const idle = judgeCall(run.call, 0, UPLOAD_START, link.oneWayMs, world.jitterBufferMs);
  t.hop('phone', 'router', { title: L('Voice', 'Gói thoại'), detail: L('A packet every 20 ms.', 'Cứ 20 ms một gói.'), duration: 2 });
  t.hop('router', 'modem', { title: L('On to the modem', 'Sang modem'), detail: L('Both queues are empty.', 'Cả hai hàng đợi đều trống.'), duration: 1 });
  t.hop('modem', 'far', { title: L('Clear', 'Nghe rõ'), detail: say('{w} of waiting, {o} of distance.', 'Chờ {w}, đi đường {o}.', { w: ms(idle.medianMs, 1), o: ms(link.oneWayMs) }), status: 'success', duration: link.oneWayMs });
  t.phase(L('The upload starts', 'Lần tải lên bắt đầu'));
  t.hop('laptop', 'router', { title: L('A 4 GB video', 'Một video 4 GB'), detail: L('One TCP stream, sending as much as the path accepts.', 'Một luồng TCP, gửi nhiều đến mức đường truyền chịu nhận.'), wait: Math.max(0, UPLOAD_START - t.now) });
  for (const second of [4, 12]) {
    const window = judgeCall(run.call, second * 1000, second * 1000 + 1000, link.oneWayMs, world.jitterBufferMs);
    t.hop('router', 'modem', { title: say('Second {s}: voice waits {w}', 'Giây {s}: gói thoại chờ {w}', { s: second, w: ms(window.medianMs, 1) }), detail: L('Median of the packets sent in this second, over both queues.', 'Trung vị của các gói gửi trong giây này, tính cả hai hàng đợi.'), status: window.medianMs > world.jitterBufferMs ? 'error' : 'delivered', wait: Math.max(0, second * 1000 - t.now), state: [queuePanel(link, queue(second))] });
  }
  t.hop('modem', 'far', {
    title: ok ? L('Clear, and the upload runs', 'Nghe rõ, và vẫn đang tải lên') : L('The other side hears nothing, or hears it far too late', 'Bên kia không nghe thấy gì, hoặc nghe trễ hẳn'),
    detail: say('{b} of the packets were lost or came too late for the jitter buffer. From mouth to ear it takes {m}.', '{b} số gói bị mất hoặc tới quá muộn với jitter buffer. Từ miệng tới tai mất {m}.', { b: percent(call.lost + call.late), m: ms(call.mouthToEarMs) }),
    status: ok ? 'success' : 'error',
    duration: Math.max(1, Math.round(call.medianMs + link.oneWayMs)),
  });
  return t.build(
    { ok, code: ok ? 'clear' : 'broken-call', summary: say('Lost or late: {b}. Mouth to ear: {m}. Upload: {u}.', 'Mất hoặc muộn: {b}. Miệng tới tai: {m}. Tải lên: {u}.', { b: percent(call.lost + call.late), m: ms(call.mouthToEarMs), u: num(`${run.uploadMbps.toFixed(1)} Mbps`) }) },
    { broken: Number((call.lost + call.late).toFixed(4)), mouthToEarMs: Math.round(call.mouthToEarMs), uploadMbps: Number(run.uploadMbps.toFixed(1)) },
  );
}

// --- Diagnostics, all from the broken office -------------------------------------------------------------

const CALL_SERVER = '198.51.100.40';
const BASE_RTT = 2 * BROKEN.link.oneWayMs;

/** What packets in the modem's queue experience, one sample per second. A small ping waits as long as a voice packet does. */
function pings(from: number, to: number): number[] {
  const { run } = measure(BROKEN);
  return run.call.filter((sample) => sample.at % 1000 === 0 && sample.at >= from && sample.at < to).flatMap((sample) => (sample.waitMs === null ? [] : [BASE_RTT + sample.waitMs]));
}

function stats(values: number[]) {
  const avg = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / Math.max(1, values.length));
  return { min: Math.min(...values), avg, max: Math.max(...values), deviation };
}

function pingBlock(title: string, values: number[], sent: number): string[] {
  const { min, avg, max, deviation } = stats(values);
  return [`# ${title}`, `$ ping -c ${sent} ${CALL_SERVER} | tail -2`, `${sent} packets transmitted, ${values.length} received, ${Math.round(((sent - values.length) / sent) * 100)}% packet loss, time ${(sent - 1) * 1001}ms`, `rtt min/avg/max/mdev = ${[min, avg, max, deviation].map((value) => value.toFixed(3)).join('/')} ms`];
}

const pingTwice = () => [...pingBlock('nobody uploads', pings(0, UPLOAD_START), 2), '', ...pingBlock('during the upload', pings(STEADY_FROM, END), (END - STEADY_FROM) / 1000)].join('\n');

/** The provider's first router answers one probe in five: it limits how many ICMP errors it creates. */
const ANSWERS_ONE_IN = 5;

function mtr(): string {
  const loaded = pings(STEADY_FROM, END);
  const sent = loaded.length;
  const row = (hop: number, name: string, values: number[], answered = values.length) => {
    const { min, avg, max, deviation } = stats(values);
    const last = values[values.length - 1] ?? 0;
    const loss = `${(((sent - answered) / sent) * 100).toFixed(1)}%`;
    return `  ${hop}.|-- ${name.padEnd(21)} ${loss.padStart(6)} ${String(sent).padStart(5)} ${[last, avg, min, max, deviation].map((value) => value.toFixed(1).padStart(6)).join(' ')}`;
  };
  const scaled = (share: number) => loaded.map((value) => value - BASE_RTT * (1 - share));
  const limited = scaled(0.3).filter((_, index) => index % ANSWERS_ONE_IN === 0);
  return [
    '# during the upload',
    `$ mtr -rwn -c ${sent} ${CALL_SERVER}`,
    `HOST: office-pc                Loss%   Snt   Last    Avg   Best   Wrst  StDev`,
    row(1, '192.168.10.1', loaded.map((_, index) => 0.4 + (index % 3) * 0.1)),
    row(2, '203.0.113.1', limited),
    row(3, '203.0.113.77', scaled(0.6)),
    row(4, CALL_SERVER, loaded),
  ].join('\n');
}

function qdisc(): string {
  const { run } = measure(BROKEN);
  const last = run.queues[run.queues.length - 1];
  return [
    '# on the router, during the upload',
    '$ tc -s qdisc show dev eth0',
    'qdisc fq_codel 0: root refcnt 2 limit 10240p flows 1024 quantum 1514 target 5ms interval 100ms memory_limit 32Mb ecn drop_batch 64',
    ` Sent ${run.uploadBytes} bytes ${run.uploadPackets} pkt (dropped ${run.routerDrops}, overlimits 0 requeues 0)`,
    ` backlog ${last?.router ?? 0}b 0p requeues 0`,
    '',
    '$ ethtool eth0 | grep Speed',
    '\tSpeed: 1000Mb/s',
  ].join('\n');
}

function throughput(): string {
  const { run } = measure(BROKEN);
  // iperf3 counts TCP payload, not the 52 bytes of headers.
  const goodput = (run.uploadMbps * MSS) / 1500;
  const megabytes = (goodput * 10) / 8 / 1.048576;
  return ['# at night, nobody else in the office', `$ iperf3 -c ${CALL_SERVER} -t 10 | grep receiver`, `[  5]   0.00-10.01  sec  ${megabytes.toFixed(1)} MBytes  ${goodput.toFixed(1)} Mbits/sec                  receiver`].join('\n');
}

function callReport(): string {
  const { run } = measure(BROKEN);
  const line = (label: string, from: number, to: number) => {
    const report = judgeCall(run.call, from, to, BROKEN.link.oneWayMs, BROKEN.jitterBufferMs);
    return `${label.padEnd(12)} ${`${report.jitterMs.toFixed(1)} ms`.padStart(9)} ${`${(report.lost * 100).toFixed(1)}%`.padStart(8)} ${`${(report.late * 100).toFixed(1)}%`.padStart(10)} ${`${report.mouthToEarMs.toFixed(0)} ms`.padStart(13)}`;
  };
  return ['period          jitter     lost   too late  mouth-to-ear', line('before', 0, UPLOAD_START), line('upload', STEADY_FROM, END)].join('\n');
}

// --- The challenge -----------------------------------------------------------------------------------------

const modemMs = (mbps: number) => ms(serializationMs(BROKEN.link.modemBufferBytes, mbps));

const FEEDBACK: Record<FixId, LocalizedText> = {
  'faster-line': say('Better numbers, same fault. TCP takes whatever the line offers and still fills the modem’s 2 MB, which now drain in {b} instead of {a}. The next backup breaks the calls again, at a higher price.', 'Con số đẹp hơn, lỗi vẫn thế. TCP lấy hết những gì đường truyền có và vẫn lấp đầy 2 MB của modem, giờ xả hết trong {b} thay vì {a}. Lần sao lưu kế tiếp lại làm vỡ cuộc gọi, với giá đắt hơn.', { a: modemMs(40), b: modemMs(80) }),
  'mark-ef': L('A DSCP mark is a request to whoever manages the queue. This modem has one queue and does not look at marks, so the voice packets stand in the same place as before, now with a label. Marks help only where a device you control sorts by them.', 'Dấu DSCP là một lời đề nghị gửi tới bên quản lý hàng đợi. Modem này chỉ có một hàng và không nhìn dấu, nên gói thoại vẫn đứng đúng chỗ cũ, chỉ thêm cái nhãn. Dấu chỉ có ích ở nơi có thiết bị do bạn kiểm soát xếp hàng theo dấu.'),
  shape: L('The router now hands packets over slightly slower than the line can send them. The modem’s queue stays nearly empty, the waiting happens in the router, and there cake gives each flow its own queue and drops early enough for TCP to slow down. The upload gives up a few percent.', 'Router giờ giao gói chậm hơn khả năng của đường truyền một chút. Hàng đợi ở modem gần như trống, việc chờ diễn ra ở router, và ở đó cake cho mỗi luồng một hàng riêng, đồng thời bỏ gói đủ sớm để TCP giảm tốc. Lần tải lên chỉ nhường vài phần trăm.'),
  'jitter-buffer': L('No more gaps, because the phone now waits for the slowest packet. But everything you say arrives half a second later, and people talk over each other. A jitter buffer smooths out variation; it cannot give delay back.', 'Hết đứt quãng, vì điện thoại giờ chờ cả gói chậm nhất. Nhưng điều bạn nói tới nơi muộn nửa giây, và mọi người nói đè lên nhau. Jitter buffer làm phẳng sự biến động; nó không trả lại được độ trễ.'),
  'plain-cake': L('Without a `bandwidth` cake does not shape. It sends at the speed of the port, 1 Gbps, exactly like the fq_codel it replaces, and its queue stays just as empty. The best queue discipline does nothing on a device where nothing queues.', 'Không có `bandwidth` thì cake không giới hạn tốc độ. Nó gửi theo tốc độ cổng, 1 Gbps, y như fq_codel mà nó thay thế, và hàng đợi của nó cũng trống y như vậy. Cơ chế hàng đợi tốt nhất cũng vô dụng trên thiết bị không có gì xếp hàng.'),
};

const CHANGE: Record<FixId, LocalizedText> = {
  'faster-line': L('The contract is changed to 80 Mbps up. Router and modem stay as they are.', 'Hợp đồng đổi sang 80 Mbps chiều lên. Router và modem giữ nguyên.'),
  'mark-ef': L('The phones now mark their packets with DSCP EF.', 'Điện thoại giờ đánh dấu gói bằng DSCP EF.'),
  shape: L('cake now limits eth0 to 38 Mbit/s and counts the framing of the line.', 'cake giờ giới hạn eth0 ở 38 Mbit/s và tính cả phần đóng khung của đường truyền.'),
  'jitter-buffer': L('The phones now hold back every packet for 450 ms.', 'Điện thoại giờ giữ lại mỗi gói 450 ms.'),
  'plain-cake': L('cake replaces fq_codel on eth0, with default settings.', 'cake thay cho fq_codel trên eth0, với thiết lập mặc định.'),
};

export const breakingCalls: ChallengeDefinition = {
  brief: L(
    'An office of twelve people has a line with 40 Mbps upstream, a Linux router and a modem from the provider. Calls are perfect all morning. Whenever somebody uploads a video or a backup starts, the others on calls hear fragments and then nothing, and web pages take seconds to open as well. When the upload ends, everything is fine again within a second. A colleague ran `mtr`, saw 80% loss at the provider’s router and has opened a ticket there. The phones work with a fixed jitter buffer of 60 ms. The provider answers that the line is healthy and delivers its full speed.',
    'Một văn phòng mười hai người có đường truyền 40 Mbps chiều lên, một router Linux và một modem của nhà mạng. Cả buổi sáng các cuộc gọi hoàn hảo. Hễ có người tải video lên hoặc một lần sao lưu bắt đầu là những người đang gọi nghe đứt quãng rồi im bặt, và trang web cũng mất vài giây mới mở. Khi tải lên xong, chỉ một giây sau mọi thứ lại bình thường. Một đồng nghiệp chạy `mtr`, thấy mất gói 80% ở router của nhà mạng và đã mở ticket. Điện thoại dùng jitter buffer cố định 60 ms. Nhà mạng trả lời rằng đường truyền khoẻ và đạt đủ tốc độ.',
  ),
  objective: L('During an upload at most 1% of the voice packets are lost or late, and speech takes at most 150 ms from mouth to ear.', 'Trong lúc tải lên, tối đa 1% gói thoại bị mất hoặc muộn, và tiếng nói mất tối đa 150 ms từ miệng tới tai.'),
  symptom: () => callTrace(BROKEN, 'breaking-calls'),
  diagnostics: [
    { id: 'ping', label: L('Round trip without and with an upload', 'Vòng khứ hồi khi không và khi đang tải lên'), command: `ping ${CALL_SERVER}`, run: pingTwice },
    { id: 'mtr', label: L('Delay and loss per hop', 'Độ trễ và mất gói theo từng chặng'), command: `mtr -rwn ${CALL_SERVER}`, run: mtr },
    { id: 'qdisc', label: L('Queue on the router’s port to the modem', 'Hàng đợi ở cổng router nối tới modem'), command: 'tc -s qdisc show dev eth0; ethtool eth0', run: qdisc },
    { id: 'throughput', label: L('Speed of the line', 'Tốc độ đường truyền'), command: `iperf3 -c ${CALL_SERVER} -t 10`, run: throughput },
    { id: 'call', label: L('Report of the phone system', 'Báo cáo của hệ thống điện thoại'), command: 'call-report --last', run: callReport },
  ],
  fixes: [
    { id: 'faster-line', label: L('Double the upload speed to 80 Mbps', 'Tăng gấp đôi tốc độ tải lên thành 80 Mbps') },
    { id: 'mark-ef', label: L('Mark the voice packets with DSCP EF on the phones', 'Đánh dấu DSCP EF cho gói thoại trên điện thoại') },
    { id: 'plain-cake', label: L('Router: `tc qdisc replace dev eth0 root cake`', 'Router: `tc qdisc replace dev eth0 root cake`') },
    { id: 'jitter-buffer', label: L('Enlarge the jitter buffer of the phones to 450 ms', 'Tăng jitter buffer của điện thoại lên 450 ms') },
    { id: 'shape', label: L('Router: `tc qdisc replace dev eth0 root cake bandwidth 38mbit overhead 22`', 'Router: `tc qdisc replace dev eth0 root cake bandwidth 38mbit overhead 22`') },
  ],
  attempt(fixId) {
    const known = fixId in FEEDBACK ? (fixId as FixId) : undefined;
    const trace = callTrace(worldFor(fixId), `breaking-calls-${fixId}`, known && CHANGE[known]);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the two pings. The path is the same and nothing is lost. What can add that much time to a packet, and disappear within a second when the upload ends?', 'So hai lần ping. Đường đi vẫn vậy và không mất gói nào. Thứ gì có thể cộng thêm chừng ấy thời gian cho một gói, rồi biến mất trong một giây khi tải lên xong?'),
    L('In `mtr`, loss that does not continue on the hops behind it is not loss of your traffic. Look for the hop from which the **delay** rises and stays high. Which box stands just before it?', 'Trong `mtr`, mất gói mà không kéo dài sang các chặng phía sau thì không phải là lưu lượng của bạn bị mất. Hãy tìm chặng mà từ đó **độ trễ** tăng và giữ ở mức cao. Thiết bị nào đứng ngay trước nó?'),
    L('The router’s queue is empty, because its port is 25 times as fast as the line. How do you make the queue form in the box that you control?', 'Hàng đợi của router trống, vì cổng của nó nhanh gấp 25 lần đường truyền. Làm sao để hàng đợi hình thành ở thiết bị mà bạn kiểm soát?'),
  ],
  solution: say(
    'This is bufferbloat. TCP speeds up until it loses a packet, and the modem does not drop anything before its 2 MB are full. At 40 Mbps they take {a} to drain, and every packet that arrives, voice or DNS or ping, waits that long. The delay begins between hop 1 and hop 2 of `mtr`, that is, in the modem. The 80% at hop 2 is a router that limits how many ICMP replies it writes; the hops behind it lose nothing. fq_codel on eth0 was a good idea in a place where no queue forms: `backlog 0b`, no drops. The cure is to own the queue: let the router send at about 95% of the line’s speed, with the framing counted, so that the waiting happens where fq_codel or cake decides. Every flow then has its own queue, the sparse voice flow passes the bulk one, and the upload is told early to slow down. Do the same for downloads with a second shaper on the incoming side.',
    'Đây là bufferbloat. TCP tăng tốc cho tới khi mất gói, mà modem thì không bỏ gói nào trước khi 2 MB của nó đầy. Ở 40 Mbps cần {a} để xả hết, và mọi gói tới nơi, dù là thoại, DNS hay ping, đều chờ chừng ấy. Độ trễ bắt đầu giữa chặng 1 và chặng 2 của `mtr`, tức là ở modem. Con số 80% ở chặng 2 là do router đó giới hạn số ICMP nó trả lời; các chặng phía sau không mất gì. fq_codel trên eth0 là ý hay đặt ở nơi không có hàng đợi: `backlog 0b`, không bỏ gói nào. Cách chữa là giành lấy hàng đợi: cho router gửi khoảng 95% tốc độ đường truyền, tính cả phần đóng khung, để việc chờ diễn ra ở nơi fq_codel hoặc cake quyết định. Khi đó mỗi luồng có hàng riêng, luồng thoại thưa thớt vượt qua luồng lớn, và bên tải lên được báo sớm để giảm tốc. Với chiều tải xuống, hãy làm tương tự bằng một shaper thứ hai ở phía đi vào.',
    { a: modemMs(40) },
  ),
};
