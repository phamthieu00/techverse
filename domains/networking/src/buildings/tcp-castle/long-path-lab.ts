import { L } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { join, num, say } from '../../sim';
import { bdpBytes, bdpSegments, rate, runTransfer, usableWindow, windowMbps, type Algorithm, type Limit, type Run, type Transfer } from './long-path';
import { LANES, LINKS, LONG_PATH, mb, MiB, nodes, seconds, socketPanel } from './long-path-scenes';

/**
 * One 5 GB file over the long path. Three things are judged: how long it takes,
 * the queueing delay it causes to everyone else on the link, and how much of it
 * had to be sent twice.
 */

export const FILE_BYTES = 5_000_000_000;
export const LIMITS = { seconds: 50, queueMs: 10, retrans: 0.001 } as const;
const GIVE_UP = 1200;

const ALGORITHMS: Algorithm[] = ['reno', 'cubic', 'bbr'];

const number = (value: unknown, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function labTransfer(config: LabConfig): Transfer {
  const pace = Number(config.pacing);
  return {
    algorithm: ALGORITHMS.find((value) => value === config.algorithm) ?? 'cubic',
    streams: Math.min(16, Math.round(number(config.streams, 1))),
    rcvWindow: usableWindow(number(config.rmem, 6) * MiB),
    sndWindow: usableWindow(number(config.wmem, 4) * MiB),
    paceMbps: Number.isFinite(pace) && pace > 0 ? pace : null,
  };
}

const LIMIT_TEXT: Record<Limit, { en: string; vi: string }> = {
  cwnd: L('the congestion window', 'congestion window'),
  rwnd: L('the receive window', 'receive window'),
  sndbuf: L('the send buffer', 'bộ đệm gửi'),
  pacing: L('the pacing cap', 'mức trần pacing'),
};

function tuningPanel(transfer: Transfer): StatePanel {
  return {
    id: 'tuning',
    nodeId: 'sender',
    title: L('Settings of this run', 'Thiết lập của lần chạy này'),
    rows: [
      ['# receiver'],
      [`net.ipv4.tcp_rmem = 4096\t131072\t${transfer.rcvWindow * 2}`],
      ['# sender'],
      [`net.ipv4.tcp_wmem = 4096\t16384\t${transfer.sndWindow * 2}`],
      [`net.ipv4.tcp_congestion_control = ${transfer.algorithm}`],
      [`tc qdisc replace dev eth0 root fq${transfer.paceMbps === null ? '' : ` maxrate ${transfer.paceMbps}mbit`}`],
    ],
  };
}

export function copyTrace(transfer: Transfer): Trace {
  const path = LONG_PATH;
  const run: Run = runTransfer(path, transfer, { bytes: FILE_BYTES, maxSeconds: GIVE_UP });
  const t = traceBuilder({ id: 'tcp-long-path-lab', title: L('5 GB from Frankfurt to Singapore', '5 GB từ Frankfurt tới Singapore'), nodes: nodes(), links: LINKS, lanes: LANES });
  const perStream = Math.min(transfer.rcvWindow, transfer.sndWindow);
  const half = path.rttMs / 2;

  t.phase(L('Before the copy', 'Trước khi copy'));
  t.local('sender', {
    title: L('The arithmetic', 'Phép tính'),
    detail: say(
      'The pipe holds {bdp}. With these buffers one stream can keep at most {w} in flight, so {n} stream(s) cannot exceed {r} together, whatever the algorithm does.',
      'Ống chứa {bdp}. Với bộ đệm này mỗi luồng giữ được tối đa {w} trên đường, nên {n} luồng cộng lại không thể vượt {r}, bất kể thuật toán làm gì.',
      { bdp: mb(bdpBytes(path)), w: mb(perStream), n: transfer.streams, r: rate(Math.min(path.mbps, windowMbps(perStream, path.rttMs) * transfer.streams)) },
    ),
    state: [tuningPanel(transfer)],
  });

  // The rounds worth looking at: the start, the first loss, the longest queue, the middle and the end.
  const worst = run.rounds.reduce((best, round) => (round.queueMs > best.queueMs ? round : best), run.rounds[0] ?? null);
  const picks = [run.rounds[0], run.rounds[5], run.rounds.find((round) => round.dropped > 0), worst, run.rounds.find((round) => round.at > run.seconds / 2), run.rounds[run.rounds.length - 1]];
  const shown = [...new Set(picks)].filter((round) => round !== undefined && round !== null).sort((a, b) => a.index - b.index);
  t.phase(L('The copy', 'Quá trình copy'));
  for (const round of shown) {
    const elapsed = t.now;
    t.hop('sender', 'router', {
      title: say('t = {t} s: {r}', 't = {t} s: {r}', { t: seconds(round.at), r: rate(round.mbps) }),
      detail: join(
        say('All streams together have {n} segments in flight; the pipe holds {bdp}. Stream 1 is held back by {limit}.', 'Mọi luồng cộng lại có {n} segment trên đường; ống chứa {bdp}. Luồng 1 bị giữ lại bởi {limit}.', { n: round.sent, bdp: Math.round(bdpSegments(path)), limit: LIMIT_TEXT[round.limit] }),
        round.queueMs >= 1 && say('What does not fit waits in the router: {q} ms for every packet on this link, also other people’s.', 'Phần không vừa phải chờ trong router: {q} ms cho mọi gói tin trên đường này, kể cả của người khác.', { q: round.queueMs.toFixed(0) }),
        round.dropped > 0 && say('{d} segment(s) lost in this round.', '{d} segment bị mất trong vòng này.', { d: round.dropped }),
      ),
      status: round.dropped > 0 ? 'error' : 'delivered',
      duration: half,
      wait: Math.max(0, round.at * 1000 - elapsed),
      state: [socketPanel(round, path)],
    });
  }
  const goodput = run.averageMbps;
  t.hop('router', 'receiver', {
    title: run.done ? L('The last byte arrives', 'Byte cuối cùng tới nơi') : L('Still not finished', 'Vẫn chưa xong'),
    detail: say('{gb} GB in {s} s: {r} on average.', '{gb} GB trong {s} s: trung bình {r}.', { gb: num((run.deliveredBytes / 1e9).toFixed(1)), s: seconds(run.seconds), r: rate(goodput) }),
    duration: half,
  });

  const fast = run.done && run.seconds <= LIMITS.seconds;
  const polite = run.p95QueueMs <= LIMITS.queueMs;
  const clean = run.retransShare <= LIMITS.retrans;
  const ok = fast && polite && clean;
  const mainLimit = (Object.keys(run.limited) as Limit[]).reduce((best, limit) => (run.limited[limit] > run.limited[best] ? limit : best), 'cwnd');
  t.phase(L('Result', 'Kết quả'));
  t.local('receiver', {
    title: ok ? L('Fast and considerate', 'Nhanh mà vẫn nể người khác') : L('Not there yet', 'Chưa đạt'),
    detail: say('For {p}% of the time stream 1 was held back by {limit}.', 'Trong {p}% thời gian, luồng 1 bị giữ lại bởi {limit}.', { p: Math.round(run.limited[mainLimit] * 100), limit: LIMIT_TEXT[mainLimit] }),
    status: ok ? 'success' : 'error',
    state: [
      {
        id: 'result',
        nodeId: 'receiver',
        title: L('The copy in numbers', 'Lần copy qua các con số'),
        rows: [
          { label: L('time', 'thời gian'), value: say('{s} s', '{s} s', { s: seconds(run.seconds) }) },
          { label: L('average rate', 'tốc độ trung bình'), value: rate(goodput) },
          { label: L('queueing delay, 95% of the time below', 'trễ hàng đợi, 95% thời gian dưới'), value: `${run.p95QueueMs.toFixed(0)} ms` },
          { label: L('retransmitted', 'gửi lại'), value: `${(run.retransShare * 100).toFixed(3)}%` },
        ],
      },
    ],
  });
  return t.build(
    {
      ok,
      code: ok ? 'tuned' : !fast ? 'too-slow' : !polite ? 'queue-builder' : 'wasteful',
      summary: say('{r} on average, {s} s, and {q} ms of extra delay for the neighbours.', 'Trung bình {r}, {s} s, và thêm {q} ms độ trễ cho hàng xóm.', { r: rate(goodput), s: seconds(run.seconds), q: run.p95QueueMs.toFixed(0) }),
    },
    { done: run.done, seconds: Number(run.seconds.toFixed(1)), mbps: Math.round(goodput), queueMs: Number(run.p95QueueMs.toFixed(1)), retransShare: Number(run.retransShare.toFixed(6)), limit: mainLimit },
  );
}

const mib = (value: number) => ({ value: String(value), label: L(`${value} MiB`, `${value} MiB`) });

export const longPathLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Copy 5 GB in at most 50 s without adding more than 10 ms of queueing delay for the other users of the link, and with at most 0.1% of the data sent twice.',
    'Copy 5 GB trong tối đa 50 s mà không làm những người dùng chung đường truyền trễ thêm quá 10 ms, và phải gửi lại không quá 0,1% dữ liệu.',
  ),
  brief: L(
    'A backup of 5 GB goes from Frankfurt to Singapore every hour. The narrowest link carries **1 Gbps**, the round trip is **160 ms**, its router can queue 8 MB, and one segment in 100,000 is lost for reasons that have nothing to do with load. The office’s video calls use the same link. The machines still have the buffer limits that were the default before Linux 6.16. Work out the bandwidth-delay product first, then decide what each setting has to be. A buffer of N bytes gives a window of about N/2. There is more than one good answer.',
    'Cứ mỗi giờ, một bản backup 5 GB đi từ Frankfurt tới Singapore. Chặng hẹp nhất chở **1 Gbps**, vòng khứ hồi là **160 ms**, router ở đó xếp hàng được 8 MB, và cứ 100.000 segment thì mất một vì lý do không liên quan tới tải. Các cuộc gọi video của văn phòng dùng chung đường này. Hai máy vẫn giữ giới hạn bộ đệm mặc định của Linux trước bản 6.16. Hãy tính tích băng thông và độ trễ trước, rồi quyết định từng thiết lập. Bộ đệm N byte cho cửa sổ khoảng N/2. Có nhiều hơn một đáp án tốt.',
  ),
  params: [
    { id: 'rmem', kind: 'select', label: L('Receiver: largest `tcp_rmem`', 'Bên nhận: `tcp_rmem` lớn nhất'), options: [6, 16, 64, 256].map(mib), default: '6' },
    { id: 'wmem', kind: 'select', label: L('Sender: largest `tcp_wmem`', 'Bên gửi: `tcp_wmem` lớn nhất'), options: [4, 16, 64, 256].map(mib), default: '4' },
    {
      id: 'algorithm',
      kind: 'select',
      label: L('Sender: congestion control', 'Bên gửi: điều khiển tắc nghẽn'),
      options: [
        { value: 'reno', label: L('reno', 'reno') },
        { value: 'cubic', label: L('cubic (the default)', 'cubic (mặc định)') },
        { value: 'bbr', label: L('bbr', 'bbr') },
      ],
      default: 'cubic',
    },
    {
      id: 'pacing',
      kind: 'select',
      label: L('Sender: `fq maxrate`, per stream', 'Bên gửi: `fq maxrate`, cho mỗi luồng'),
      help: L('A ceiling on how fast one stream may leave the machine.', 'Mức trần tốc độ mà một luồng được rời khỏi máy.'),
      options: [{ value: 'none', label: L('No cap', 'Không giới hạn') }, ...[900, 225, 55].map((value) => ({ value: String(value), label: L(`${value} Mbit/s`, `${value} Mbit/s`) }))],
      default: 'none',
    },
    { id: 'streams', kind: 'select', label: L('Parallel streams', 'Số luồng song song'), options: [1, 4, 16].map((value) => ({ value: String(value), label: L(String(value), String(value)) })), default: '1' },
  ],
  simulate: (config) => copyTrace(labTransfer(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const time = Number(facts.seconds);
    const queue = Number(facts.queueMs);
    const retrans = Number(facts.retransShare);
    const limit = LIMIT_TEXT[(String(facts.limit) in LIMIT_TEXT ? String(facts.limit) : 'cwnd') as Limit];
    return [
      {
        id: 'fast',
        label: L('The copy finishes within 50 s', 'Copy xong trong vòng 50 s'),
        passed: facts.done === true && time <= LIMITS.seconds,
        detail: say('{s} s at {r} on average. What held stream 1 back most of the time was {limit}.', '{s} s với tốc độ trung bình {r}. Thứ giữ luồng 1 lại trong phần lớn thời gian là {limit}.', { s: num(String(time)), r: rate(Number(facts.mbps)), limit }),
      },
      {
        id: 'polite',
        label: L('Video calls wait at most 10 ms more', 'Cuộc gọi video chờ thêm tối đa 10 ms'),
        passed: queue <= LIMITS.queueMs,
        detail: say('95% of the time the router’s queue adds {q} ms or less. A sender that puts more in flight than the pipe holds gains no speed, only a queue.', 'Trong 95% thời gian, hàng đợi của router thêm {q} ms trở xuống. Bên gửi thả lên đường nhiều hơn sức chứa của ống thì không nhanh hơn, chỉ có thêm hàng đợi.', { q: num(String(queue)) }),
      },
      {
        id: 'clean',
        label: L('At most 0.1% of the data is sent twice', 'Tối đa 0,1% dữ liệu phải gửi lại'),
        passed: retrans <= LIMITS.retrans,
        detail: say('{p}% was retransmitted. The path itself loses 0.001%; anything above that is an overflowing queue.', 'Đã gửi lại {p}%. Bản thân đường truyền chỉ mất 0,001%; phần vượt quá là do hàng đợi tràn.', { p: num((retrans * 100).toFixed(3)) }),
      },
    ];
  },
};
