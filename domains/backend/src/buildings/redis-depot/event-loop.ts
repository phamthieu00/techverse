import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, say } from '../../text';
import { cli, cliInline, hexId, seeded, terminal, type Reply } from './redis';

/**
 * One Redis main thread serving three API instances and a reporting cron job.
 * Commands are executed one at a time in the order they arrive; a command
 * that arrives while another runs waits in its socket buffer. Times are in
 * microseconds; the trace timeline shows milliseconds.
 *
 * Costs are rounded figures, not benchmarks: a few microseconds for a
 * single-key command, and 40 ns per key for a full keyspace walk, which is
 * the figure the `KEYS` documentation gives (about 40 ms for one million keys
 * on an entry-level laptop).
 */

export const ONE_WAY_US = 250;
export const KEYS_IN_DB = 12_000_000;
const NS_PER_KEY = 40;
export const KEYS_COST_US = (KEYS_IN_DB * NS_PER_KEY) / 1000;
const SCAN_COUNT = 1000;
const SCAN_COST_US = (SCAN_COUNT * NS_PER_KEY) / 1000 + 5;
/** 12 million keys live in a hash table of 2^24 buckets (load factor about 0.72). */
const TABLE_BITS = 24;
const BUCKETS_PER_SCAN = Math.round(SCAN_COUNT / (KEYS_IN_DB / 2 ** TABLE_BITS));
const SESSIONS = 61_240;
export const CLIENT_TIMEOUT_US = 200_000;
/** `slowlog-log-slower-than` default: 10,000 µs. */
const SLOWLOG_THRESHOLD_US = 10_000;

type Client = 'api-1' | 'api-2' | 'api-3' | 'cron';

interface Cmd {
  client: Client;
  text: string;
  sentUs: number;
  costUs: number;
  reply: Reply;
  /** Shown instead of the reply when the reply is too big for a title. */
  replyLabel?: string;
  /** The client library's socket timeout, if it has one. */
  timeoutUs?: number;
}

export interface Executed extends Cmd {
  seq: number;
  arriveUs: number;
  startUs: number;
  endUs: number;
  replyUs: number;
  waitedUs: number;
  timedOut: boolean;
}

/** Single-threaded, first come first served. `next` lets a client send its next command when a reply arrives. */
export function execute(initial: Cmd[], next?: (done: Executed) => Cmd | undefined): Executed[] {
  const pending = [...initial];
  const done: Executed[] = [];
  let free = 0;
  while (pending.length > 0) {
    let best = 0;
    pending.forEach((candidate, index) => {
      const current = pending[best];
      if (current && candidate.sentUs < current.sentUs) best = index;
    });
    const [cmd] = pending.splice(best, 1);
    if (!cmd) break;
    const arriveUs = cmd.sentUs + ONE_WAY_US;
    const startUs = Math.max(arriveUs, free);
    const endUs = startUs + cmd.costUs;
    free = endUs;
    const replyUs = endUs + ONE_WAY_US;
    const executed: Executed = {
      ...cmd,
      seq: done.length,
      arriveUs,
      startUs,
      endUs,
      replyUs,
      waitedUs: startUs - arriveUs,
      timedOut: cmd.timeoutUs !== undefined && replyUs - cmd.sentUs > cmd.timeoutUs,
    };
    done.push(executed);
    const follow = next?.(executed);
    if (follow) pending.push(follow);
  }
  return done;
}

// --- Trace ---------------------------------------------------------------------------------

const NODES: TraceNode[] = [
  { id: 'api-1', kind: 'service', label: same('api-1'), caption: 'redis-py · socket_timeout=0.2', position: { x: 0, y: 0 } },
  { id: 'api-2', kind: 'service', label: same('api-2'), caption: 'redis-py · socket_timeout=0.2', position: { x: 0, y: 120 } },
  { id: 'api-3', kind: 'service', label: same('api-3'), caption: 'redis-py · socket_timeout=0.2', position: { x: 0, y: 240 } },
  { id: 'redis', kind: 'cache', label: same('Redis 7.2'), caption: say('10.0.2.5:6379 · {n}M keys', '10.0.2.5:6379 · {n} triệu key', { n: (KEYS_IN_DB / 1_000_000).toFixed(0) }), position: { x: 340, y: 120 } },
  { id: 'cron', kind: 'process', label: L('session-report cron', 'cron session-report'), caption: L('redis-cli · no timeout', 'redis-cli · không có timeout'), position: { x: 640, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'api-1-redis', a: 'api-1', b: 'redis', label: 'RESP', logical: true },
  { id: 'api-2-redis', a: 'api-2', b: 'redis', label: 'RESP', logical: true },
  { id: 'api-3-redis', a: 'api-3', b: 'redis', label: 'RESP', logical: true },
  { id: 'cron-redis', a: 'cron', b: 'redis', label: 'RESP', logical: true },
];

const us = (value: number) => digits(value);
const msValue = (valueUs: number) => Math.round(valueUs / 100) / 10;
/** Microseconds shown as milliseconds with one decimal, localized. */
const ms = (valueUs: number) => decimal(msValue(valueUs));

function threadPanel(executed: Executed[], atUs: number): StatePanel {
  const running = executed.find((cmd) => cmd.startUs <= atUs && cmd.endUs > atUs);
  const waiting = executed.filter((cmd) => cmd.arriveUs <= atUs && cmd.startUs > atUs);
  const finished = executed.filter((cmd) => cmd.endUs <= atUs).length;
  return {
    id: 'main-thread',
    nodeId: 'redis',
    title: L('Redis main thread', 'Luồng chính của Redis'),
    rows: [
      { label: L('executing', 'đang chạy'), value: running ? `${running.client}: ${running.text}` : L('(idle)', '(đang rảnh)'), changed: Boolean(running) },
      { label: L('waiting in socket buffers', 'đang chờ trong bộ đệm socket'), value: waiting.length > 0 ? waiting.map((cmd) => `${cmd.client}: ${cmd.text}`).join(' · ') : L('(none)', '(không có)'), changed: waiting.length > 0 },
      { label: L('commands finished', 'số lệnh đã xong'),value: String(finished) },
    ],
  };
}

type Event =
  | { kind: 'send' | 'start' | 'end' | 'reply' | 'timeout'; atUs: number; cmd: Executed; order: number }
  | { kind: 'note'; atUs: number; order: number; title: LocalizedText; detail: LocalizedText; state?: StatePanel[] };

interface RenderOptions {
  id: string;
  title: LocalizedText;
  intro: LocalizedText;
  executed: Executed[];
  ok: boolean;
  code: string;
  summary: LocalizedText;
  notes?: Extract<Event, { kind: 'note' }>[];
  final?: StatePanel[];
  facts?: Trace['facts'];
}

/** At the same instant: a long command finishes before the next one starts. */
const ORDER = { end: 0, send: 1, start: 2, timeout: 3, reply: 4, note: 5 } as const;

function render(options: RenderOptions): Trace {
  const { executed } = options;
  const t = traceBuilder({ id: options.id, title: options.title, nodes: NODES, links: LINKS, lanes: ['api-1', 'api-2', 'api-3', 'redis', 'cron'] });
  const events: Event[] = [];
  for (const cmd of executed) {
    events.push({ kind: 'send', atUs: cmd.sentUs, cmd, order: ORDER.send });
    events.push({ kind: 'start', atUs: cmd.startUs, cmd, order: ORDER.start });
    if (cmd.costUs >= 1000) events.push({ kind: 'end', atUs: cmd.endUs, cmd, order: ORDER.end });
    if (cmd.timedOut && cmd.timeoutUs !== undefined) events.push({ kind: 'timeout', atUs: cmd.sentUs + cmd.timeoutUs, cmd, order: ORDER.timeout });
    events.push({ kind: 'reply', atUs: cmd.replyUs, cmd, order: ORDER.reply });
  }
  events.push(...(options.notes ?? []));
  events.sort((a, b) => a.atUs - b.atUs || a.order - b.order || ('cmd' in a && 'cmd' in b ? a.cmd.seq - b.cmd.seq : 0));

  const wait = (atUs: number) => Math.max(0, atUs / 1000 - t.now);
  const previous = (cmd: Executed) => executed.find((other) => other.endUs === cmd.startUs && other !== cmd);

  t.phase(L('Setup', 'Thiết lập'));
  t.local('redis', { title: L('One thread executes every command', 'Một luồng thực thi mọi lệnh'), detail: options.intro, state: [threadPanel(executed, 0)] });
  t.phase(undefined);

  for (const event of events) {
    if (event.kind === 'note') {
      t.local('redis', { wait: wait(event.atUs), title: event.title, detail: event.detail, ...(event.state ? { state: event.state } : {}) });
      continue;
    }
    const { cmd } = event;
    switch (event.kind) {
      case 'send':
        t.hop(cmd.client, 'redis', {
          wait: wait(event.atUs),
          duration: 1,
          title: same(cmd.text),
          detail: say('{client} writes the command to its connection at {at} µs. It reaches Redis {oneWay} µs later.', '{client} ghi lệnh vào kết nối của mình tại {at} µs. Lệnh tới Redis sau {oneWay} µs.', { client: cmd.client, at: us(cmd.sentUs), oneWay: ONE_WAY_US }),
        });
        break;
      case 'start': {
        const before = previous(cmd);
        const detail =
          cmd.waitedUs > 0 && before
            ? say(
                'The command waited {waited} µs in the socket buffer while the main thread finished `{prev}` for {prevClient}. Now it runs, taking {cost} µs.',
                'Lệnh đã chờ {waited} µs trong bộ đệm socket trong lúc luồng chính làm xong `{prev}` cho {prevClient}. Giờ nó mới chạy, mất {cost} µs.',
                { waited: us(cmd.waitedUs), prev: before.text, prevClient: before.client, cost: us(cmd.costUs) },
              )
            : cmd.costUs >= 1000
              ? say(
                  'The main thread starts `{text}` and will not read another command until it is done: an estimated {cost} µs ({ms} ms).',
                  'Luồng chính bắt đầu `{text}` và sẽ không đọc thêm lệnh nào cho tới khi xong: ước tính {cost} µs ({ms} ms).',
                  { text: cmd.text, cost: us(cmd.costUs), ms: ms(cmd.costUs) },
                )
              : say('The main thread is free, so the command runs as soon as it is read. It takes {cost} µs.', 'Luồng chính đang rảnh, nên lệnh chạy ngay khi được đọc. Nó mất {cost} µs.', { cost: us(cmd.costUs) });
        t.local('redis', {
          wait: wait(event.atUs),
          title: say('Executes {client}: {text}', 'Thực thi {client}: {text}', { client: cmd.client, text: cmd.text }),
          detail,
          state: [threadPanel(executed, event.atUs)],
        });
        break;
      }
      case 'end':
        t.local('redis', {
          wait: wait(event.atUs),
          status: cmd.costUs > SLOWLOG_THRESHOLD_US ? 'error' : 'info',
          title: say('{text} done after {ms} ms', '{text} xong sau {ms} ms', { text: cmd.text, ms: ms(cmd.costUs) }),
          detail:
            cmd.costUs > SLOWLOG_THRESHOLD_US
              ? say(
                  'It ran longer than `slowlog-log-slower-than` (10,000 µs), so it is recorded in the slow log. Only now does the main thread read the commands that queued up behind it.',
                  'Lệnh chạy lâu hơn `slowlog-log-slower-than` (10.000 µs), nên bị ghi vào slow log. Chỉ đến bây giờ luồng chính mới đọc các lệnh đã xếp hàng phía sau nó.',
                )
              : L('The main thread moves on to the next command.', 'Luồng chính chuyển sang lệnh kế tiếp.'),
          state: [threadPanel(executed, event.atUs)],
        });
        break;
      case 'timeout':
        t.local(cmd.client, {
          wait: wait(event.atUs),
          status: 'error',
          title: same('redis.exceptions.TimeoutError: Timeout reading from socket'),
          detail: say(
            '{client} has waited {ms} ms for the reply to `{text}`. Its socket timeout fires, it closes the connection and the request fails. Redis has not even started on the command.',
            '{client} đã chờ {ms} ms cho phản hồi của `{text}`. Socket timeout nổ, nó đóng kết nối và yêu cầu thất bại. Redis thậm chí còn chưa bắt đầu chạy lệnh.',
            { client: cmd.client, ms: ms(cmd.timeoutUs ?? 0), text: cmd.text },
          ),
        });
        break;
      case 'reply':
        t.hop('redis', cmd.client, {
          wait: wait(event.atUs),
          duration: 1,
          status: cmd.timedOut ? 'dropped' : 'success',
          title: same(cmd.replyLabel ?? cliInline(cmd.reply)),
          detail: cmd.timedOut
            ? say('The reply arrives {ms} ms after the command was sent, on a connection {client} has already closed. It is thrown away.', 'Phản hồi tới nơi {ms} ms sau khi lệnh được gửi, trên một kết nối {client} đã đóng. Nó bị vứt bỏ.', { ms: ms(cmd.replyUs - cmd.sentUs), client: cmd.client })
            : say('{client} gets its reply {total} µs after sending: {waited} µs of that was waiting behind other commands.', '{client} nhận phản hồi {total} µs sau khi gửi: trong đó {waited} µs là thời gian chờ sau các lệnh khác.', { client: cmd.client, total: us(cmd.replyUs - cmd.sentUs), waited: us(cmd.waitedUs) }),
        });
        break;
    }
  }

  t.phase(L('Result', 'Kết quả'));
  t.local('redis', {
    wait: 1,
    status: options.ok ? 'success' : 'error',
    title: L('What the clients saw', 'Các client đã thấy gì'),
    detail: options.summary,
    state: [
      {
        id: 'latency',
        nodeId: 'redis',
        title: L('Per-command latency', 'Độ trễ từng lệnh'),
        columns: ['client', L('command', 'lệnh'), L('waited', 'đã chờ'), L('round trip', 'khứ hồi')],
        rows: executed.map((cmd) => [cmd.client, cmd.text, `${cmd.waitedUs} µs`, cmd.timedOut ? 'TimeoutError' : `${cmd.replyUs - cmd.sentUs} µs`]),
      },
      ...(options.final ?? []),
    ],
  });
  return t.build({ ok: options.ok, code: options.code, summary: options.summary }, options.facts);
}

function stats(executed: Executed[]) {
  const api = executed.filter((cmd) => cmd.client !== 'cron');
  return {
    maxApiWaitUs: Math.max(0, ...api.map((cmd) => cmd.waitedUs)),
    timeouts: executed.filter((cmd) => cmd.timedOut).length,
    slowCommands: executed.filter((cmd) => cmd.costUs > SLOWLOG_THRESHOLD_US).length,
  };
}

// --- Scenarios -----------------------------------------------------------------------------

const SESSION_JSON = '{"uid":4182,"cart":3}';
const api = (client: Client, sentUs: number, text: string, reply: Reply, costUs = 2): Cmd => ({ client, sentUs, text, reply, costUs, timeoutUs: CLIENT_TIMEOUT_US });

/** Three API instances, a few microseconds of work each. */
export function interleaved(): Trace {
  const executed = execute([
    api('api-1', 0, 'GET sess:9f3a1c', SESSION_JSON),
    api('api-2', 0, 'INCR rl:api:7710', 18, 1),
    api('api-3', 1, 'HGETALL user:4182', ['name', 'Lan', 'plan', 'pro'], 3),
    api('api-1', 600, 'ZINCRBY leaderboard:daily 15 user:4182', '1520', 4),
    api('api-2', 602, 'LPUSH queue:emails "{\\"to\\":4182}"', 37),
    api('api-3', 604, 'SISMEMBER beta:users 4182', 1, 1),
  ]);
  const s = stats(executed);
  return render({
    id: 'backend-redis-interleaved',
    title: L('Many clients, one thread', 'Nhiều client, một luồng'),
    intro: L(
      'Three API instances send commands at nearly the same moment. Redis reads them from the sockets and runs them strictly one after another on its main thread. Each command touches one key and takes a few microseconds, so the queue never grows.',
      'Ba instance API gửi lệnh gần như cùng một lúc. Redis đọc chúng từ các socket và chạy lần lượt từng lệnh một trên luồng chính. Mỗi lệnh chỉ đụng tới một key và mất vài micro giây, nên hàng đợi không bao giờ dài ra.',
    ),
    executed,
    ok: true,
    code: 'fast',
    summary: say(
      'Six commands from three clients, executed one at a time. The longest any command waited was {wait} µs: being single-threaded costs nothing while every command is O(1) or O(log N). It also makes each command atomic, with no locks.',
      'Sáu lệnh từ ba client, được thực thi lần lượt từng lệnh. Lâu nhất một lệnh phải chờ là {wait} µs: đơn luồng chẳng tốn gì chừng nào mọi lệnh đều là O(1) hoặc O(log N). Nó còn khiến mỗi lệnh là nguyên tử mà không cần lock.',
      { wait: s.maxApiWaitUs },
    ),
    facts: { ...s },
  });
}

/** The reporting cron job counts sessions with `KEYS` on a 12-million-key instance. */
export function keysStall(): Trace {
  const cost = KEYS_COST_US;
  const executed = execute([
    { client: 'cron', sentUs: 0, text: 'KEYS sess:*', costUs: cost, reply: [], replyLabel: `(${digits(SESSIONS).en} keys, ~3.1 MB reply)` },
    api('api-1', 1_000, 'GET sess:9f3a1c', SESSION_JSON),
    api('api-2', 1_500, 'INCR rl:api:7710', 18, 1),
    api('api-3', 2_000, 'HGETALL user:4182', ['name', 'Lan', 'plan', 'pro'], 3),
    // redis-py reconnects and the handler retries once.
    api('api-1', 202_000, 'GET sess:9f3a1c', SESSION_JSON),
  ]);
  const s = stats(executed);
  const keys = executed[0];
  const slowlog = terminal('slowlog', 'redis', L('Slow log afterwards', 'Slow log sau đó'), '127.0.0.1:6379> SLOWLOG GET 1', cli([[418, 1766491200, cost, ['KEYS', 'sess:*'], '10.0.4.12:51734', 'session-report']]));
  return render({
    id: 'backend-redis-keys-stall',
    title: L('KEYS stops the world', 'KEYS làm cả thế giới dừng lại'),
    intro: say(
      'Every five minutes a reporting job runs `KEYS sess:*` to count sessions. The instance holds {keys} keys, and `KEYS` must look at every one of them before it can reply, at roughly 40 ns per key. The API clients use a 200 ms socket timeout.',
      'Cứ năm phút một job báo cáo lại chạy `KEYS sess:*` để đếm session. Instance đang giữ {keys} key, và `KEYS` phải xem qua từng key một trước khi trả lời được, khoảng 40 ns cho mỗi key. Các client API dùng socket timeout 200 ms.',
      { keys: digits(KEYS_IN_DB) },
    ),
    executed,
    ok: false,
    code: 'blocked',
    summary: say(
      '`KEYS` held the main thread for {ms} ms. Every API command that arrived in that window waited behind it; {timeouts} of them hit the 200 ms socket timeout, including the retry, which only added load. One O(N) command is an outage for every client of the instance.',
      '`KEYS` chiếm luồng chính suốt {ms} ms. Mọi lệnh API tới trong khoảng đó đều phải chờ phía sau nó; {timeouts} lệnh chạm socket timeout 200 ms, kể cả lượt retry, vốn chỉ thêm tải. Một lệnh O(N) là một sự cố cho mọi client của instance.',
      { ms: ms(keys?.costUs ?? 0), timeouts: s.timeouts },
    ),
    final: [slowlog],
    facts: { ...s, keysMs: msValue(cost) },
  });
}

/** Reverse the low `bits` bits of `value`: how Redis' SCAN cursor advances through the table. */
function reverseBits(value: number, bits: number): number {
  let out = 0;
  for (let i = 0; i < bits; i += 1) out = (out << 1) | ((value >>> i) & 1);
  return out >>> 0;
}

/** The same report done with `SCAN … COUNT 1000`: many tiny slices instead of one long one. */
export function scanBatches(): Trace {
  const random = seeded(6379);
  const matches = [5, 4, 6];
  const scan = (iteration: number, cursor: number, sentUs: number): Cmd => {
    const nextCursor = reverseBits((iteration + 1) * BUCKETS_PER_SCAN, TABLE_BITS);
    const keys = Array.from({ length: matches[iteration] ?? 5 }, () => `sess:${hexId(random, 6)}`);
    return { client: 'cron', sentUs, text: `SCAN ${cursor} MATCH sess:* COUNT ${SCAN_COUNT}`, costUs: SCAN_COST_US, reply: [String(nextCursor), keys] };
  };
  let scans = 0;
  const executed = execute(
    [
      scan(0, 0, 0),
      api('api-1', 300, 'GET sess:9f3a1c', SESSION_JSON),
      api('api-2', 560, 'INCR rl:api:7710', 18, 1),
      api('api-3', 1_100, 'HGETALL user:4182', ['name', 'Lan', 'plan', 'pro'], 3),
      api('api-1', 1_330, 'GET sess:51be07', '{"uid":9035,"cart":0}'),
    ],
    (done) => {
      if (done.client !== 'cron') return undefined;
      scans += 1;
      const iteration = scans;
      if (iteration >= 3) return undefined;
      const reply = done.reply;
      const cursor = Array.isArray(reply) && typeof reply[0] === 'string' ? Number(reply[0]) : 0;
      return scan(iteration, cursor, done.replyUs);
    },
  );
  const s = stats(executed);
  const calls = Math.ceil(2 ** TABLE_BITS / BUCKETS_PER_SCAN);
  const loopUs = SCAN_COST_US + 2 * ONE_WAY_US;
  const lastScan = [...executed].reverse().find((cmd) => cmd.client === 'cron');
  return render({
    id: 'backend-redis-scan',
    title: L('SCAN in small slices', 'SCAN theo từng lát nhỏ'),
    intro: L(
      'The report now walks the keyspace with `SCAN cursor MATCH sess:* COUNT 1000`. Each call looks at about a thousand keys, returns the few that match and a cursor to continue from. The client sends the next call when the reply arrives, so API commands slot in between.',
      'Giờ báo cáo duyệt keyspace bằng `SCAN cursor MATCH sess:* COUNT 1000`. Mỗi lần gọi xem khoảng một nghìn key, trả về vài key khớp cùng một cursor để đi tiếp. Client gửi lượt gọi kế tiếp khi phản hồi tới, nên các lệnh API chen được vào giữa.',
    ),
    executed,
    notes: lastScan
      ? [
          {
            kind: 'note',
            atUs: lastScan.replyUs + 1,
            order: ORDER.note,
            title: say('… {more} more SCAN calls', '… thêm {more} lượt SCAN', { more: digits(calls - 3) }),
            detail: say(
              'The cursor runs through all {buckets} buckets of the hash table in reverse-binary order, which is why it looks random and why a resize during the walk does not make it miss keys. About {calls} calls in all: roughly {wall} s of wall-clock time for the job, but only {busy} s of main-thread time, spent {slice} µs at a time.',
              'Cursor đi qua toàn bộ {buckets} bucket của bảng băm theo thứ tự bit đảo ngược, vì thế nó trông như ngẫu nhiên và việc bảng giãn ra giữa chừng không làm sót key. Tổng cộng khoảng {calls} lượt gọi: chừng {wall} giây đồng hồ cho job, nhưng chỉ {busy} giây thời gian của luồng chính, chia thành từng lát {slice} µs.',
              { buckets: digits(2 ** TABLE_BITS), calls: digits(calls), wall: decimal(Math.round((calls * loopUs) / 100_000) / 10), busy: decimal(Math.round((calls * SCAN_COST_US) / 100_000) / 10), slice: SCAN_COST_US },
            ),
          },
        ]
      : [],
    ok: true,
    code: 'sliced',
    summary: say(
      'The report takes longer, but no API command waited more than {wait} µs and nothing timed out. `SCAN` may return a key twice and can miss keys added during the walk, so the count is approximate: fine for a report. For an exact live count, keep a counter or a set as sessions are created.',
      'Báo cáo chạy lâu hơn, nhưng không lệnh API nào phải chờ quá {wait} µs và không có timeout nào. `SCAN` có thể trả về một key hai lần và có thể bỏ sót key được thêm vào giữa chừng, nên con số chỉ gần đúng: đủ dùng cho báo cáo. Muốn đếm chính xác theo thời gian thực, hãy duy trì một counter hoặc một set ngay khi session được tạo.',
      { wait: s.maxApiWaitUs },
    ),
    facts: { ...s, scanCalls: calls },
  });
}
