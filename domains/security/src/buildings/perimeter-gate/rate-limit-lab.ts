import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { appendXff, clientAddress, take, type Bucket, type KeyMode } from './edge';

/**
 * Lab: one minute of traffic to POST /api/login behind a load balancer. Four
 * customers mistype their password, ten colleagues behind one office NAT log
 * in at nine o'clock, and a credential-stuffing bot sends two attempts a
 * second with a forged X-Forwarded-For on each. The learner picks how the
 * limiter identifies a client, the burst and the refill rate.
 */

export const LB_ADDR = '10.0.0.5';
export const TRUSTED = ['10.0.0.0/16'];
export const OFFICE = '203.0.113.50';
export const BOT = '192.0.2.66';
/** The most attempts the bot may get through in the minute. */
export const BOT_BUDGET = 20;

type Group = 'customers' | 'office' | 'bot';

export interface LoginRequest {
  group: Group;
  at: number;
  peer: string;
  /** X-Forwarded-For as the client sent it. */
  sentXff?: string;
}

const CUSTOMERS = ['198.51.100.23', '198.51.100.87', '203.0.113.141', '203.0.113.209'];

/** Deterministic forged addresses in 100.64.0.0/10, one per attempt. */
export function forged(index: number): string {
  return `100.${64 + (index % 64)}.${(index * 37) % 256}.${(index * 91 + 13) % 256}`;
}

export function traffic(): LoginRequest[] {
  const requests: LoginRequest[] = [];
  CUSTOMERS.forEach((peer, customer) => {
    const start = 5_000 + customer * 12_000;
    for (const offset of [0, 3_000, 8_000]) requests.push({ group: 'customers', at: start + offset, peer });
  });
  for (let index = 0; index < 10; index += 1) requests.push({ group: 'office', at: index * 2_000, peer: OFFICE });
  for (let index = 0; index < 120; index += 1) requests.push({ group: 'bot', at: index * 500, peer: BOT, sentXff: forged(index) });
  const order: Record<Group, number> = { customers: 0, office: 1, bot: 2 };
  return requests.sort((a, b) => a.at - b.at || order[a.group] - order[b.group]);
}

interface GroupResult {
  sent: number;
  allowed: number;
  limited: number;
  keys: Map<string, { sent: number; allowed: number }>;
  retryAfter: number;
  sampleXff: string;
}

export interface MinuteResult {
  groups: Record<Group, GroupResult>;
  buckets: number;
}

export function runMinute(mode: KeyMode, burst: number, perMinute: number): MinuteResult {
  const empty = (): GroupResult => ({ sent: 0, allowed: 0, limited: 0, keys: new Map(), retryAfter: 0, sampleXff: '' });
  const groups: Record<Group, GroupResult> = { customers: empty(), office: empty(), bot: empty() };
  const buckets = new Map<string, Bucket>();
  for (const request of traffic()) {
    const xff = appendXff(request.sentXff, request.peer);
    const key = clientAddress(mode, LB_ADDR, xff, TRUSTED);
    const result = take(buckets, key, request.at, burst, perMinute);
    const group = groups[request.group];
    group.sent += 1;
    if (group.sampleXff === '') group.sampleXff = xff;
    const perKey = group.keys.get(key) ?? { sent: 0, allowed: 0 };
    perKey.sent += 1;
    if (result.allowed) {
      group.allowed += 1;
      perKey.allowed += 1;
    } else {
      group.limited += 1;
      if (group.retryAfter === 0) group.retryAfter = result.retryAfter;
    }
    group.keys.set(key, perKey);
  }
  return { groups, buckets: buckets.size };
}

const KEY_CONFIG: Record<KeyMode, Label[]> = {
  'remote-addr': [L('# no realip module', '# không dùng module realip'),'limit_req_zone $binary_remote_addr zone=login:10m …;'],
  'xff-leftmost': ['map $http_x_forwarded_for $first_xff {', '  "~^(?<ip>[^,\\s]+)" $ip;', '  default $remote_addr;', '}', 'limit_req_zone $first_xff zone=login:10m …;'],
  'xff-trusted': ['set_real_ip_from 10.0.0.0/16;', 'real_ip_header X-Forwarded-For;', 'real_ip_recursive on;', 'limit_req_zone $binary_remote_addr zone=login:10m …;'],
};

const GROUPS: { id: Group; node: string; label: LocalizedText; detail: LocalizedText }[] = [
  {
    id: 'customers',
    node: 'customers',
    label: L('Four customers', 'Bốn khách hàng'),
    detail: L('Each one mistypes the password twice and gets it right on the third try, within eight seconds.', 'Mỗi người gõ sai mật khẩu hai lần và đúng ở lần thứ ba, trong vòng tám giây.'),
  },
  {
    id: 'office',
    node: 'office',
    label: L('Ten colleagues behind one office NAT', 'Mười đồng nghiệp sau một NAT văn phòng'),
    detail: { en: `Everyone in the office arrives at nine and logs in within twenty seconds. They all share the public address ${OFFICE}.`, vi: `Cả văn phòng đến lúc chín giờ và đăng nhập trong vòng hai mươi giây. Tất cả dùng chung địa chỉ công khai ${OFFICE}.` },
  },
  {
    id: 'bot',
    node: 'bot',
    label: L('A credential-stuffing bot', 'Một bot dò mật khẩu'),
    detail: { en: `${BOT} sends two leaked e-mail and password pairs a second for the whole minute, each with a different forged X-Forwarded-For.`, vi: `${BOT} gửi hai cặp e-mail và mật khẩu bị lộ mỗi giây trong suốt một phút, mỗi lần với một X-Forwarded-For giả khác nhau.` },
  },
];

function keyRows(group: GroupResult): Label[][] {
  const entries = [...group.keys.entries()];
  const shown = entries.slice(0, 3).map(([key, value]) => [key, String(value.sent), String(value.allowed), String(value.sent - value.allowed)]);
  return entries.length > 3 ? [...shown, [L(`… ${entries.length - 3} more keys`, `… thêm ${entries.length - 3} khoá`), '', '', '']] : shown;
}

export const loginRateLimitLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Configure the login limiter so every customer and every colleague can log in, while the bot gets at most ${BOT_BUDGET} of its 120 attempts through.`,
    `Cấu hình bộ giới hạn đăng nhập sao cho mọi khách hàng và mọi đồng nghiệp đều đăng nhập được, còn bot chỉ lọt được tối đa ${BOT_BUDGET} trong 120 lần thử.`,
  ),
  brief: L(
    `\`POST /api/login\` sits behind a load balancer at \`${LB_ADDR}\`, which appends the peer address to \`X-Forwarded-For\`. The limiter is a token bucket per client: it holds up to \`burst\` tokens, gains \`rate\` tokens per minute, and a request with no token left gets \`429 Too Many Requests\`. Choose how the limiter decides who the client is, then size the bucket. Each run replays the same minute of traffic: customers, an office behind NAT, and a bot that forges \`X-Forwarded-For\`.`,
    `\`POST /api/login\` nằm sau một load balancer tại \`${LB_ADDR}\`, thiết bị này nối địa chỉ peer vào \`X-Forwarded-For\`. Bộ giới hạn là một token bucket cho mỗi client: nó chứa tối đa \`burst\` token, nhận thêm \`rate\` token mỗi phút, và yêu cầu nào tới khi hết token sẽ nhận \`429 Too Many Requests\`. Hãy chọn cách bộ giới hạn xác định client là ai, rồi định cỡ bucket. Mỗi lần chạy phát lại cùng một phút lưu lượng: khách hàng, một văn phòng sau NAT, và một bot giả mạo \`X-Forwarded-For\`.`,
  ),
  params: [
    {
      id: 'key',
      kind: 'select',
      label: L('Client key', 'Khoá xác định client'),
      help: L('Which address each request is counted against.', 'Mỗi yêu cầu được tính cho địa chỉ nào.'),
      options: [
        { value: 'remote-addr', label: L('TCP peer address ($remote_addr)', 'Địa chỉ peer TCP ($remote_addr)') },
        { value: 'xff-leftmost', label: L('First entry of X-Forwarded-For', 'Entry đầu tiên của X-Forwarded-For') },
        { value: 'xff-trusted', label: L('Rightmost untrusted X-Forwarded-For entry, trusting 10.0.0.0/16', 'Entry không tin cậy ngoài cùng bên phải của X-Forwarded-For, tin 10.0.0.0/16') },
      ],
      default: 'remote-addr',
    },
    { id: 'burst', kind: 'number', label: L('Burst (bucket size)', 'Burst (kích thước bucket)'), min: 1, max: 100, step: 1, unit: 'req', default: 20 },
    { id: 'rate', kind: 'number', label: L('Refill rate', 'Tốc độ nạp lại'), min: 1, max: 120, step: 1, unit: 'req/min', default: 60 },
  ],
  simulate(config) {
    const mode = (['remote-addr', 'xff-leftmost', 'xff-trusted'].includes(String(config.key)) ? config.key : 'remote-addr') as KeyMode;
    const burst = Math.max(1, Math.round(Number(config.burst) || 1));
    const rate = Math.max(1, Math.round(Number(config.rate) || 1));
    const minute = runMinute(mode, burst, rate);
    const t = traceBuilder({
      id: 'security-login-rate-limit',
      title: L('One minute of logins', 'Một phút đăng nhập'),
      nodes: [
        { id: 'customers', kind: 'client', label: L('Customers', 'Khách hàng'), caption: L('4 home connections', '4 kết nối tại nhà'), position: { x: 0, y: 0 } },
        { id: 'office', kind: 'client', label: L('Office NAT', 'NAT văn phòng'), caption: OFFICE, position: { x: 0, y: 140 } },
        { id: 'bot', kind: 'user', label: L('Bot', 'Bot'), caption: BOT, position: { x: 0, y: 280 } },
        { id: 'lb', kind: 'loadbalancer', label: L('Load balancer', 'Load balancer'), caption: LB_ADDR, position: { x: 240, y: 140 } },
        { id: 'gateway', kind: 'service', label: L('nginx · limit_req', 'nginx · limit_req'), caption: '10.0.1.10', position: { x: 480, y: 140 } },
        { id: 'app', kind: 'server', label: L('auth-api', 'auth-api'), caption: 'POST /api/login', position: { x: 720, y: 140 } },
      ],
      links: [
        { id: 'customers-lb', a: 'customers', b: 'lb', label: 'HTTPS' },
        { id: 'office-lb', a: 'office', b: 'lb', label: 'HTTPS' },
        { id: 'bot-lb', a: 'bot', b: 'lb', label: 'HTTPS' },
        { id: 'lb-gateway', a: 'lb', b: 'gateway', label: 'HTTP' },
        { id: 'gateway-app', a: 'gateway', b: 'app', label: 'HTTP' },
      ],
    });
    t.phase(L('Configuration', 'Cấu hình'));
    t.local('gateway', {
      title: L('Limiter loaded', 'Đã nạp bộ giới hạn'),
      detail: { en: `Token bucket: burst ${burst}, refill ${rate} per minute, one bucket per client key.`, vi: `Token bucket: burst ${burst}, nạp lại ${rate} mỗi phút, mỗi khoá client một bucket.` },
      state: [
        {
          id: 'config',
          nodeId: 'gateway',
          title: L('Client key in nginx terms', 'Khoá client theo cách viết của nginx'),
          rows: [...KEY_CONFIG[mode].map((line, index) => ({ label: String(index + 1), value: line })), { label: 'bucket', value: L(`burst ${burst}, ${rate}/min`, `burst ${burst}, ${rate}/phút`) }],
        },
      ],
    });
    for (const group of GROUPS) {
      const result = minute.groups[group.id];
      t.phase(group.label);
      t.hop(group.node, 'lb', {
        duration: 15,
        title: same(`${result.sent} × POST /api/login`),
        detail: group.detail,
      });
      t.hop('lb', 'gateway', {
        duration: 1,
        title: same(`X-Forwarded-For: ${result.sampleXff}`),
        detail: L('The load balancer appends the peer it saw. The TCP peer of every request at nginx is now the load balancer.', 'Load balancer nối thêm peer mà nó thấy. Với nginx, peer TCP của mọi yêu cầu giờ đều là load balancer.'),
      });
      t.local('gateway', {
        status: result.limited === 0 ? 'success' : group.id === 'bot' ? 'info' : 'error',
        title: L(`${result.allowed} allowed · ${result.limited} × 429`, `${result.allowed} được cho qua · ${result.limited} × 429`),
        detail: {
          en: `Counted against ${result.keys.size} key(s).${result.limited > 0 ? ` The first 429 carried Retry-After: ${result.retryAfter}.` : ''}`,
          vi: `Được tính cho ${result.keys.size} khoá.${result.limited > 0 ? ` Lần 429 đầu tiên kèm Retry-After: ${result.retryAfter}.` : ''}`,
        },
        state: [{ id: `keys-${group.id}`, nodeId: 'gateway', title: L('Buckets used by this group', 'Các bucket mà nhóm này dùng'), columns: [L('key', 'khoá'), L('sent', 'đã gửi'), L('allowed', 'cho qua'), '429'], rows: keyRows(result) }],
      });
      if (result.allowed > 0) {
        t.hop('gateway', 'app', { duration: 1, title: same(`${result.allowed} × POST /api/login`), detail: L('Allowed attempts reach the password check.', 'Các lần thử được cho qua sẽ tới bước kiểm tra mật khẩu.') });
      }
    }
    const { customers, office, bot } = minute.groups;
    const facts = {
      'customers-allowed': customers.allowed,
      'customers-limited': customers.limited,
      'office-allowed': office.allowed,
      'office-limited': office.limited,
      'bot-allowed': bot.allowed,
      'bot-keys': bot.keys.size,
      buckets: minute.buckets,
    };
    const ok = customers.limited === 0 && office.limited === 0 && bot.allowed <= BOT_BUDGET && bot.keys.size === 1;
    return t.build(
      {
        ok,
        code: ok ? 'tuned' : 'not-yet',
        summary: {
          en: `Customers ${customers.allowed}/${customers.sent}, office ${office.allowed}/${office.sent}, bot ${bot.allowed}/${bot.sent} through, across ${bot.keys.size} bot key(s).`,
          vi: `Khách hàng ${customers.allowed}/${customers.sent}, văn phòng ${office.allowed}/${office.sent}, bot ${bot.allowed}/${bot.sent} lọt qua, trên ${bot.keys.size} khoá của bot.`,
        },
      },
      facts,
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const num = (id: string) => Number(facts[id] ?? 0);
    return [
      { id: 'customers', label: L('No customer gets 429', 'Không khách hàng nào nhận 429'), passed: num('customers-limited') === 0, detail: { en: `${num('customers-limited')} refused`, vi: `${num('customers-limited')} bị từ chối` } },
      { id: 'office', label: L('Everyone behind the office NAT logs in', 'Mọi người sau NAT văn phòng đều đăng nhập được'), passed: num('office-limited') === 0, detail: { en: `${num('office-limited')} refused`, vi: `${num('office-limited')} bị từ chối` } },
      { id: 'bot', label: { en: `The bot gets at most ${BOT_BUDGET} attempts through`, vi: `Bot lọt qua tối đa ${BOT_BUDGET} lần thử` }, passed: num('bot-allowed') <= BOT_BUDGET, detail: { en: `${num('bot-allowed')} of 120`, vi: `${num('bot-allowed')} trên 120` } },
      { id: 'spoof', label: L('A forged `X-Forwarded-For` does not create a new bucket', '`X-Forwarded-For` giả không tạo ra bucket mới'), passed: num('bot-keys') === 1, detail: { en: `${num('bot-keys')} bot key(s)`, vi: `${num('bot-keys')} khoá của bot` } },
    ];
  },
};
