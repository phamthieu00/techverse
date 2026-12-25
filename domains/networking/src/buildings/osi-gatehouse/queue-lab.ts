import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { num, say } from '../../sim';
import { END, judgeCall, runUplink, STEADY_FROM, type Discipline, type Uplink } from './latency';
import { FRAMING, HOME, JITTER_BUFFER, ms, queuePanel, UPLINK_LANES, UPLINK_LINKS, UPLINK_NODES } from './latency-scenes';

export const LIMITS = { p95Ms: 10, broken: 0.01, share: 0.85 } as const;
const DISCIPLINES: Discipline[] = ['fifo', 'codel', 'fq_codel'];

export function uplinkOf(config: LabConfig): Uplink {
  const lineMbps = config.line === '50' ? 50 : 20;
  const shaper = Number(config.shaper);
  return {
    ...HOME,
    lineMbps,
    uploads: 4,
    shaperMbps: Number.isFinite(shaper) && shaper > 0 ? (lineMbps * shaper) / 100 : null,
    countFraming: config.framing === true,
    discipline: DISCIPLINES.find((value) => value === config.discipline) ?? 'fifo',
    routerBufferBytes: Math.min(1_000_000, Math.max(32_000, Number(config.buffer) || 1_000_000)),
  };
}

const mbps = (value: number): LocalizedText => num(`${value.toFixed(1)} Mbps`);

function commands(link: Uplink): string[] {
  const rate = link.shaperMbps;
  const leaf = link.discipline === 'fifo' ? `bfifo limit ${link.routerBufferBytes}` : link.discipline;
  if (rate === null) return [`tc qdisc replace dev eth0 root ${leaf}`];
  return [
    'tc qdisc replace dev eth0 root handle 1: htb default 10',
    `tc class add dev eth0 parent 1: classid 1:10 htb rate ${rate * 1000}kbit${link.countFraming ? ` overhead ${FRAMING}` : ''}`,
    `tc qdisc add dev eth0 parent 1:10 ${leaf}`,
  ];
}

export function queueTrace(link: Uplink): Trace {
  const run = runUplink(link);
  const call = judgeCall(run.call, STEADY_FROM, END, link.oneWayMs, JITTER_BUFFER);
  const broken = call.lost + call.late;
  const share = run.uploadMbps / link.lineMbps;
  const t = traceBuilder({ id: 'queue-lab', title: L('One call and four uploads', 'Một cuộc gọi và bốn lượt tải lên'), nodes: UPLINK_NODES, links: UPLINK_LINKS, lanes: UPLINK_LANES });
  t.phase(L('Configuration', 'Cấu hình'));
  t.local('router', { title: L('What the router runs', 'Router đang chạy gì'), detail: say('The line carries {m} Mbps including its own framing of {f} bytes per packet.', 'Đường truyền chở {m} Mbps, tính cả phần đóng khung {f} byte mỗi gói của nó.', { m: link.lineMbps, f: FRAMING }), state: [{ id: 'tc', nodeId: 'router', title: L('Commands', 'Các lệnh'), rows: commands(link).map((line) => [line]) }] });
  t.phase(L('Traffic', 'Lưu lượng'));
  t.hop('phone', 'router', { title: L('The call starts', 'Cuộc gọi bắt đầu'), detail: L('50 packets per second, 200 bytes each.', '50 gói mỗi giây, mỗi gói 200 byte.'), duration: 2 });
  t.hop('laptop', 'router', { title: L('Second 2: four uploads', 'Giây thứ 2: bốn lượt tải lên'), detail: L('Four TCP streams, each looking for as much as it can get.', 'Bốn luồng TCP, luồng nào cũng tìm cách lấy nhiều nhất có thể.'), wait: Math.max(0, 2000 - t.now) });
  for (const second of [3, 10, 19]) {
    const queue = run.queues.find((entry) => entry.at === second * 1000);
    if (!queue) continue;
    const window = judgeCall(run.call, second * 1000, second * 1000 + 1000, link.oneWayMs, JITTER_BUFFER);
    const inModem = queue.modem > queue.router;
    t.hop(inModem ? 'modem' : 'router', inModem ? 'far' : 'modem', {
      title: say('Second {s}: voice waits {w}', 'Giây {s}: gói thoại chờ {w}', { s: second, w: ms(window.medianMs, 1) }),
      detail: inModem
        ? L('The longer queue is in the modem. Nothing you configure on the router’s queue acts there.', 'Hàng đợi dài hơn nằm ở modem. Không cấu hình nào cho hàng đợi của router tác động được tới đó.')
        : L('The longer queue is in the router, so your queue discipline decides who waits.', 'Hàng đợi dài hơn nằm ở router, nên cơ chế hàng đợi bạn chọn quyết định ai phải chờ.'),
      status: window.medianMs > LIMITS.p95Ms ? 'error' : 'delivered',
      wait: Math.max(0, second * 1000 - t.now),
      state: [queuePanel(link, queue)],
    });
  }
  const smooth = call.p95Ms <= LIMITS.p95Ms;
  const whole = broken <= LIMITS.broken;
  const used = share >= LIMITS.share;
  const ok = smooth && whole && used;
  t.phase(L('Result', 'Kết quả'));
  t.local('far', {
    title: ok ? L('A clear call and a fast upload', 'Cuộc gọi rõ và tải lên nhanh') : L('Not there yet', 'Chưa đạt'),
    detail: say('Measured from second 5 to 20, after the start-up of the uploads.', 'Đo từ giây 5 tới 20, sau giai đoạn khởi động của các lượt tải lên.'),
    status: ok ? 'success' : 'error',
    state: [
      {
        id: 'result',
        nodeId: 'far',
        title: L('The two sides', 'Hai phía'),
        rows: [
          { label: L('voice waits, median', 'gói thoại chờ, trung vị'), value: ms(call.medianMs, 1) },
          { label: L('voice waits, 95% below', 'gói thoại chờ, 95% dưới'), value: ms(call.p95Ms, 1) },
          { label: L('voice packets lost or too late', 'gói thoại mất hoặc quá muộn'), value: num(`${(broken * 100).toFixed(1)}%`) },
          { label: L('uploads together', 'tổng các lượt tải lên'), value: mbps(run.uploadMbps) },
          { label: L('dropped by router / modem', 'bị bỏ ở router / modem'), value: `${run.routerDrops} / ${run.modemDrops}` },
        ],
      },
    ],
  });
  return t.build(
    { ok, code: ok ? 'balanced' : !smooth ? 'queueing' : !whole ? 'gaps' : 'wasted-line', summary: say('Voice waits up to {w}, the uploads get {u} of {m} Mbps.', 'Gói thoại chờ tới {w}, các lượt tải lên được {u} trên {m} Mbps.', { w: ms(call.p95Ms, 1), u: num(run.uploadMbps.toFixed(1)), m: link.lineMbps }) },
    { p95Ms: Number(call.p95Ms.toFixed(1)), broken: Number(broken.toFixed(4)), uploadMbps: Number(run.uploadMbps.toFixed(1)), share: Number(share.toFixed(3)), modemDrops: run.modemDrops },
  );
}

export const queueLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('While four uploads run, 95% of the voice packets wait at most 10 ms in queues, at most 1% are lost or late, and the uploads still get 85% of the line.', 'Trong khi bốn lượt tải lên đang chạy, 95% gói thoại chờ trong hàng đợi tối đa 10 ms, tối đa 1% bị mất hoặc tới muộn, và các lượt tải lên vẫn được 85% đường truyền.'),
  brief: L(
    'A small office has one internet line. A Linux router stands in front of a modem from the provider. The modem sends **20 Mbps** and can hold **1 MB** in a single queue; you cannot configure it. The router is yours: how fast it hands packets to the modem, and how it orders the packets that have to wait. Before you turn a knob, ask in which of the two boxes the queue stands. The line counts 22 bytes of framing on every packet, which a shaper on the router does not know unless you tell it.',
    'Một văn phòng nhỏ có một đường internet. Một router Linux đứng trước modem của nhà mạng. Modem gửi **20 Mbps** và chứa được **1 MB** trong một hàng đợi duy nhất; bạn không cấu hình được nó. Router thì là của bạn: nó giao gói cho modem nhanh tới đâu, và xếp thứ tự các gói phải chờ ra sao. Trước khi vặn núm nào, hãy hỏi hàng đợi đang nằm ở thiết bị nào trong hai cái. Đường truyền tính thêm 22 byte đóng khung cho mỗi gói, điều mà shaper trên router không biết nếu bạn không nói.',
  ),
  params: [
    { id: 'line', kind: 'select', label: L('Upload speed of the contract', 'Tốc độ tải lên theo hợp đồng'), options: [{ value: '20', label: L('20 Mbps', '20 Mbps') }, { value: '50', label: L('50 Mbps', '50 Mbps') }], default: '20' },
    { id: 'shaper', kind: 'select', label: L('Router sends at most', 'Router gửi tối đa'), help: L('In percent of the contract speed.', 'Tính theo phần trăm tốc độ hợp đồng.'), options: [{ value: 'none', label: L('No limit (1 Gbps port)', 'Không giới hạn (cổng 1 Gbps)') }, ...[80, 95, 100, 120].map((value) => ({ value: String(value), label: L(`${value}%`, `${value}%`) }))], default: 'none' },
    { id: 'framing', kind: 'toggle', label: L('Shaper counts the 22 bytes of framing', 'Shaper tính cả 22 byte đóng khung'), default: false },
    { id: 'discipline', kind: 'select', label: L('Queue discipline on the router', 'Cơ chế hàng đợi trên router'), options: [{ value: 'fifo', label: L('FIFO: one queue, drop when full', 'FIFO: một hàng, đầy thì bỏ') }, { value: 'codel', label: L('CoDel: one queue, drop when packets wait too long', 'CoDel: một hàng, bỏ khi gói chờ quá lâu') }, { value: 'fq_codel', label: L('fq_codel: a CoDel queue per flow', 'fq_codel: mỗi luồng một hàng CoDel') }], default: 'fifo' },
    { id: 'buffer', kind: 'select', label: L('Size of the FIFO', 'Kích thước của FIFO'), help: L('CoDel and fq_codel limit waiting time instead and ignore this.', 'CoDel và fq_codel giới hạn thời gian chờ nên bỏ qua mục này.'), options: [{ value: '32000', label: L('32 KB', '32 KB') }, { value: '128000', label: L('128 KB', '128 KB') }, { value: '1000000', label: L('1 MB', '1 MB') }], default: '1000000' },
  ],
  simulate: (config) => queueTrace(uplinkOf(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const p95 = Number(facts.p95Ms);
    const broken = Number(facts.broken);
    const share = Number(facts.share);
    return [
      { id: 'delay', label: L('95% of the voice packets wait at most 10 ms', '95% gói thoại chờ tối đa 10 ms'), passed: p95 <= LIMITS.p95Ms, detail: say('95% wait {w} or less. The queue panels show in which box.', '95% chờ từ {w} trở xuống. Bảng hàng đợi cho thấy chờ ở thiết bị nào.', { w: ms(p95, 1) }) },
      { id: 'gaps', label: L('At most 1% of the voice packets are lost or too late', 'Tối đa 1% gói thoại bị mất hoặc quá muộn'), passed: broken <= LIMITS.broken, detail: say('{b}% did not make it into the phone’s 60 ms jitter buffer in time.', '{b}% không kịp vào jitter buffer 60 ms của điện thoại.', { b: num((broken * 100).toFixed(1)) }) },
      { id: 'upload', label: L('The uploads get at least 85% of the line', 'Các lượt tải lên được ít nhất 85% đường truyền'), passed: share >= LIMITS.share, detail: say('{u}, or {s}% of the line.', '{u}, tức {s}% đường truyền.', { u: mbps(Number(facts.uploadMbps)), s: Math.round(share * 100) }) },
    ];
  },
};
