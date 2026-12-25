import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { join, num, say } from '../../sim';
import { CHAINS, handshake, type Chain } from './quic';

/**
 * Rolling out HTTP/3 on a shop's edge, judged by five visitors: somebody new,
 * somebody returning with a session ticket, an office whose firewall drops UDP
 * 443, an attacker who replays captured early data, and a flood of Initial
 * packets with forged source addresses.
 *
 * Simplified on purpose: every visitor is 60 ms away, DNS takes 20 ms, clients
 * read HTTPS records when they exist, a client that tries QUIC starts TCP
 * 250 ms later as a backup (the attempt delay RFC 8305 recommends; browsers use
 * delays of their own), and a returning client holds an address validation
 * token from its last visit, so a forced Retry does not slow it down.
 */

export type Discovery = 'none' | 'alt-svc' | 'https' | 'both';
export type EarlyData = 'off' | 'safe' | 'all';
export type Retry = 'never' | 'under-load' | 'always';

export interface Rollout {
  discovery: Discovery;
  /** Whether HTTP/2 over TCP 443 stays available. */
  tcp: boolean;
  chain: Chain;
  earlyData: EarlyData;
  retry: Retry;
}

export const NET = { rtt: 60, dns: 20, attemptDelay: 250 } as const;
export const FLOOD = { perSecond: 20_000, handshakeTimeout: 10, table: 65_536, threshold: 100 } as const;
export const LIMITS = { freshMs: 150, returningMs: 70, officeMs: 500, halfOpen: 1000 } as const;

export interface Visit {
  protocol: 'h3' | 'h2' | 'none';
  /** Time to the first byte of the response, or null when the page never loads. */
  firstByte: number | null;
  roundTrips: number;
}

/** TCP, TLS 1.3 and the request: three round trips. */
const TCP_TRIPS = 3;
const readsDns = (discovery: Discovery) => discovery === 'https' || discovery === 'both';

export function freshVisit(rollout: Rollout): Visit {
  if (readsDns(rollout.discovery)) {
    const trips = handshake(rollout.chain, rollout.retry === 'always').roundTrips + 1;
    return { protocol: 'h3', firstByte: NET.dns + trips * NET.rtt, roundTrips: trips };
  }
  return rollout.tcp ? { protocol: 'h2', firstByte: NET.dns + TCP_TRIPS * NET.rtt, roundTrips: TCP_TRIPS } : { protocol: 'none', firstByte: null, roundTrips: 0 };
}

export function returningVisit(rollout: Rollout): Visit {
  if (rollout.discovery !== 'none') {
    // Resumption needs no certificate, so the length of the chain does not matter here.
    const trips = rollout.earlyData === 'off' ? 2 : 1;
    return { protocol: 'h3', firstByte: trips * NET.rtt, roundTrips: trips };
  }
  return rollout.tcp ? { protocol: 'h2', firstByte: TCP_TRIPS * NET.rtt, roundTrips: TCP_TRIPS } : { protocol: 'none', firstByte: null, roundTrips: 0 };
}

/** The office firewall drops UDP 443 without an answer. */
export function officeVisit(rollout: Rollout): Visit {
  if (!rollout.tcp) return { protocol: 'none', firstByte: null, roundTrips: 0 };
  const delay = readsDns(rollout.discovery) ? NET.attemptDelay : 0;
  return { protocol: 'h2', firstByte: NET.dns + delay + TCP_TRIPS * NET.rtt, roundTrips: TCP_TRIPS };
}

export const usesQuic = (rollout: Rollout) => rollout.discovery !== 'none';

/** One POST /orders from a returning customer, and one replay of the captured packets. */
export const ordersAfterReplay = (rollout: Rollout) => (usesQuic(rollout) && rollout.earlyData === 'all' ? 2 : 1);

/** The QUIC listener is open whether or not anyone is told about it, so the flood reaches it in any case. */
export function halfOpen(retry: Retry): number {
  if (retry === 'always') return 0;
  const unlimited = Math.min(FLOOD.table, FLOOD.perSecond * FLOOD.handshakeTimeout);
  return retry === 'under-load' ? Math.min(FLOOD.threshold, unlimited) : unlimited;
}

// --- Trace -------------------------------------------------------------------------------------------------

const PROTOCOL: Record<Visit['protocol'], string> = { h3: 'HTTP/3', h2: 'HTTP/2', none: '-' };

const msText = (visit: Visit): LocalizedText => (visit.firstByte === null ? L('never', 'không bao giờ') : L(`${visit.firstByte} ms`, `${visit.firstByte} ms`));

function configLines(rollout: Rollout): string[] {
  const dns = readsDns(rollout.discovery) ? ['shop.example.  300  IN  HTTPS  1 . alpn="h3,h2"'] : ['; no HTTPS record'];
  const altSvc = rollout.discovery === 'alt-svc' || rollout.discovery === 'both' ? 'alt-svc: h3=":443"; ma=86400' : '# no alt-svc header';
  return [...dns, altSvc, `listen udp/443 quic${rollout.tcp ? '  +  tcp/443 h2' : ''}`, `certificate chain: ${rollout.chain.bytes} bytes`, `early data: ${rollout.earlyData}`, `retry: ${rollout.retry}${rollout.retry === 'under-load' ? ` (from ${FLOOD.threshold} half-open)` : ''}`];
}

function answer(t: TraceBuilder, visit: Visit, good: boolean, detail: LocalizedText) {
  t.hop('edge', 'visitor', {
    title: say('First byte after {ms}, {p}', 'Byte đầu tiên sau {ms}, {p}', { ms: msText(visit), p: PROTOCOL[visit.protocol] }),
    detail,
    status: good ? 'success' : 'error',
    duration: NET.rtt / 2,
  });
}

export function rolloutTrace(rollout: Rollout): Trace {
  const t = traceBuilder({
    id: 'h3-rollout',
    title: L('HTTP/3 rollout, five visitors', 'Triển khai HTTP/3, năm vị khách'),
    nodes: [
      { id: 'visitor', kind: 'client', label: L('Visitors', 'Khách truy cập'), caption: `RTT ${NET.rtt} ms`, position: { x: 0, y: 100 } },
      { id: 'dns', kind: 'dns', label: L('Resolver', 'Resolver'), caption: 'shop.example', position: { x: 240, y: 0 } },
      { id: 'firewall', kind: 'firewall', label: L('Office firewall', 'Tường lửa văn phòng'), caption: L('drops UDP 443', 'bỏ UDP 443'), position: { x: 240, y: 200 } },
      { id: 'edge', kind: 'server', label: L('Shop edge', 'Máy chủ biên của shop'), caption: '198.51.100.80', position: { x: 500, y: 100 } },
      { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L('replays and forges', 'phát lại và giả mạo'), position: { x: 500, y: 240 } },
    ],
    links: [
      { id: 'visitor-dns', a: 'visitor', b: 'dns' },
      { id: 'visitor-edge', a: 'visitor', b: 'edge' },
      { id: 'visitor-firewall', a: 'visitor', b: 'firewall' },
      { id: 'firewall-edge', a: 'firewall', b: 'edge' },
      { id: 'attacker-edge', a: 'attacker', b: 'edge' },
    ],
    lanes: ['visitor', 'dns', 'firewall', 'edge', 'attacker'],
  });
  const fresh = freshVisit(rollout);
  const returning = returningVisit(rollout);
  const office = officeVisit(rollout);
  const orders = ordersAfterReplay(rollout);
  const pending = halfOpen(rollout.retry);
  const shake = handshake(rollout.chain, rollout.retry === 'always');
  const freshOk = fresh.protocol === 'h3' && fresh.firstByte !== null && fresh.firstByte <= LIMITS.freshMs;
  const returningOk = returning.firstByte !== null && returning.firstByte <= LIMITS.returningMs;
  const officeOk = office.firstByte !== null && office.firstByte <= LIMITS.officeMs;
  const floodOk = pending <= LIMITS.halfOpen;

  t.phase(L('A new visitor', 'Khách mới'));
  t.hop('visitor', 'dns', {
    title: L('A, AAAA and HTTPS queries', 'Truy vấn A, AAAA và HTTPS'),
    detail: readsDns(rollout.discovery) ? L('The HTTPS record says `alpn="h3,h2"`: the browser knows about HTTP/3 before it has sent anything to the shop.', 'Bản ghi HTTPS nói `alpn="h3,h2"`: trình duyệt biết có HTTP/3 trước khi gửi bất cứ thứ gì tới shop.') : L('There is no HTTPS record, so the browser knows only an address and uses what always works: TCP.', 'Không có bản ghi HTTPS, nên trình duyệt chỉ biết một địa chỉ và dùng cách luôn chạy được: TCP.'),
    duration: NET.dns,
    state: [{ id: 'config', nodeId: 'edge', title: L('This rollout', 'Cấu hình triển khai này'), rows: configLines(rollout).map((line) => [line]) }],
  });
  if (fresh.protocol === 'h3') {
    t.hop('visitor', 'edge', {
      title: L('QUIC Initial', 'QUIC Initial'),
      detail: join(
        rollout.retry === 'always' && L('The server answers with a Retry first: one round trip to prove the address.', 'Server trả lời bằng Retry trước: một vòng khứ hồi để chứng minh địa chỉ.'),
        shake.blocked
          ? say('The server’s flight needs {n} datagrams and it may send {a} before the address is validated: one more round trip.', 'Loạt trả lời của server cần {n} datagram mà chỉ được gửi {a} trước khi địa chỉ được xác thực: thêm một vòng khứ hồi.', { n: shake.needed, a: shake.allowed })
          : say('The server’s flight is {n} datagrams.', 'Loạt trả lời của server gồm {n} datagram.', { n: shake.needed }),
      ),
      duration: NET.rtt / 2,
      wait: Math.max(0, (fresh.roundTrips - 1) * NET.rtt),
    });
  } else {
    t.hop('visitor', 'edge', { title: rollout.tcp ? L('TCP, TLS, request', 'TCP, TLS, yêu cầu') : L('SYN to TCP 443', 'SYN tới TCP 443'), detail: rollout.tcp ? L('Three round trips before the first byte. This visit only learns about HTTP/3 if the answer carries `Alt-Svc`.', 'Ba vòng khứ hồi trước byte đầu tiên. Lần này khách chỉ biết tới HTTP/3 nếu câu trả lời mang `Alt-Svc`.') : L('Nobody listens there any more, and the browser has not been told about UDP.', 'Không còn ai lắng nghe ở đó, và trình duyệt chưa được báo về UDP.'), status: rollout.tcp ? 'delivered' : 'error', duration: NET.rtt / 2, wait: rollout.tcp ? 2 * NET.rtt : 0 });
  }
  answer(t, fresh, freshOk, say('{n} round trips after DNS.', '{n} vòng khứ hồi sau DNS.', { n: fresh.roundTrips }));

  t.phase(L('The same visitor, a day later', 'Vẫn khách đó, một ngày sau'));
  t.hop('visitor', 'edge', {
    title: returning.protocol === 'h3' && rollout.earlyData !== 'off' ? L('Initial and 0-RTT together', 'Initial và 0-RTT cùng lúc') : L('New connection with a ticket', 'Kết nối mới có ticket'),
    detail: returning.protocol !== 'h3' ? L('Nothing told the browser about HTTP/3, so it is TCP again.', 'Không có gì báo cho trình duyệt về HTTP/3, nên lại là TCP.') : rollout.earlyData === 'off' ? L('Resumption saves the certificate, but the request still waits for the handshake.', 'Việc nối lại phiên bỏ được phần chứng chỉ, nhưng yêu cầu vẫn phải chờ bắt tay.') : L('`GET /` travels with the first packets, encrypted with a key from the last visit.', '`GET /` đi cùng những gói đầu tiên, mã hoá bằng khoá có từ lần ghé trước.'),
    duration: NET.rtt / 2,
    wait: 1000 + Math.max(0, (returning.roundTrips - 1) * NET.rtt),
  });
  answer(t, returning, returningOk, say('{n} round trip(s) in total.', 'Tổng cộng {n} vòng khứ hồi.', { n: returning.roundTrips }));

  t.phase(L('An office that blocks UDP 443', 'Văn phòng chặn UDP 443'));
  if (readsDns(rollout.discovery)) t.hop('visitor', 'firewall', { title: L('QUIC Initial', 'QUIC Initial'), detail: L('Dropped without an answer. The browser cannot tell a blocked port from a slow server, so it waits a moment and then starts TCP beside it.', 'Bị bỏ mà không có trả lời. Trình duyệt không phân biệt được cổng bị chặn với server chậm, nên nó chờ một chút rồi mở TCP song song.'), status: 'dropped', duration: 10, wait: 1000 });
  if (office.firstByte === null) t.local('visitor', { title: L('The page does not load', 'Trang không tải được'), detail: L('There is no HTTP/2 to fall back to. For these users the shop is down.', 'Không có HTTP/2 để lùi về. Với những người dùng này, shop coi như sập.'), status: 'error', wait: readsDns(rollout.discovery) ? NET.attemptDelay : 1000 });
  else {
    t.hop('visitor', 'firewall', { title: L('TCP 443', 'TCP 443'), detail: L('Allowed.', 'Được cho qua.'), duration: NET.rtt / 4, wait: readsDns(rollout.discovery) ? NET.attemptDelay : 1000 });
    t.hop('firewall', 'edge', { title: say('First byte after {ms}, HTTP/2', 'Byte đầu tiên sau {ms}, HTTP/2', { ms: msText(office) }), detail: L('Slower than HTTP/3, but it works, and the browser remembers that QUIC failed on this network.', 'Chậm hơn HTTP/3, nhưng chạy được, và trình duyệt nhớ rằng QUIC đã thất bại trên mạng này.'), status: officeOk ? 'success' : 'error', duration: NET.rtt / 4 });
  }

  t.phase(L('Replay and flood', 'Phát lại và làm ngập'));
  t.hop('attacker', 'edge', {
    title: L('A copied packet: POST /orders', 'Một gói sao chép: POST /orders'),
    detail:
      orders > 1
        ? L('The packet was captured on the way and is sent a second time. Early data carries no proof of freshness, so the edge accepts it and passes the order on again.', 'Gói bị sao chép trên đường và được gửi lần thứ hai. Early data không mang bằng chứng nào là mới, nên máy chủ biên chấp nhận và chuyển đơn hàng đi lần nữa.')
        : rollout.earlyData === 'safe' && usesQuic(rollout)
          ? L('The edge answers a `POST` in early data with `425 Too Early`. The customer’s browser repeats it after the handshake; the attacker cannot, because he has no keys.', 'Máy chủ biên trả lời `POST` trong early data bằng `425 Too Early`. Trình duyệt của khách gửi lại sau khi bắt tay; kẻ tấn công thì không, vì hắn không có khoá.')
          : L('Without early data a copied packet belongs to a finished handshake and decrypts to nothing.', 'Không có early data, gói sao chép thuộc về một cuộc bắt tay đã xong và không giải mã ra được gì.'),
    status: orders > 1 ? 'error' : 'dropped',
    duration: NET.rtt / 2,
    wait: 1000,
    state: [{ id: 'orders', nodeId: 'edge', title: L('Orders written', 'Đơn hàng đã ghi'), rows: [{ label: L('the customer placed', 'khách đã đặt'), value: '1' }, { label: L('the shop recorded', 'shop đã ghi'), value: String(orders), changed: orders > 1 }] }],
  });
  t.hop('attacker', 'edge', {
    title: say('{n} forged Initials per second', '{n} gói Initial giả mỗi giây', { n: num(FLOOD.perSecond.toLocaleString('en-US')) }),
    detail:
      rollout.retry === 'always'
        ? L('Each one gets a small Retry packet and leaves no state behind. A forged address never returns the token.', 'Mỗi gói nhận lại một gói Retry nhỏ và không để lại trạng thái nào. Địa chỉ giả thì không bao giờ gửi trả token.')
        : rollout.retry === 'under-load'
          ? say('After {n} unfinished handshakes the edge starts to demand a token. Until then nobody pays for it.', 'Sau {n} cuộc bắt tay dang dở, máy chủ biên bắt đầu đòi token. Trước đó không ai phải trả giá cho việc này.', { n: FLOOD.threshold })
          : say('Every one allocates a connection and a TLS handshake, and is kept for {s} s. The table fills up and real visitors are turned away.', 'Mỗi gói chiếm một kết nối và một lần bắt tay TLS, và được giữ {s} s. Bảng đầy lên và khách thật bị từ chối.', { s: FLOOD.handshakeTimeout }),
    status: floodOk ? 'dropped' : 'error',
    duration: NET.rtt / 2,
    wait: 1000,
    state: [{ id: 'half-open', nodeId: 'edge', title: L('Half-open connections', 'Kết nối dang dở'), rows: [{ label: L('now', 'hiện tại'), value: num(pending.toLocaleString('en-US')), changed: true }, { label: L('table size', 'kích thước bảng'), value: num(FLOOD.table.toLocaleString('en-US')) }] }],
  });
  const ok = freshOk && returningOk && officeOk && orders === 1 && floodOk;
  return t.build(
    {
      ok,
      code: ok ? 'rolled-out' : 'not-ready',
      summary: say('New visitor {a}, returning {b}, office {c}, {o} order(s) recorded, {h} half-open connections.', 'Khách mới {a}, khách quay lại {b}, văn phòng {c}, ghi {o} đơn hàng, {h} kết nối dang dở.', { a: msText(fresh), b: msText(returning), c: msText(office), o: orders, h: num(pending.toLocaleString('en-US')) }),
    },
    { freshProtocol: fresh.protocol, freshMs: fresh.firstByte ?? -1, returningMs: returning.firstByte ?? -1, officeMs: office.firstByte ?? -1, orders, halfOpen: pending },
  );
}

// --- Lab ------------------------------------------------------------------------------------------------------

const pick = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => values.find((entry) => entry === value) ?? fallback;

export function labRollout(config: LabConfig): Rollout {
  return {
    discovery: pick(['none', 'alt-svc', 'https', 'both'], config.discovery, 'alt-svc'),
    tcp: config.tcp !== false,
    chain: config.chain === 'short' ? CHAINS.short : CHAINS.long,
    earlyData: pick(['off', 'safe', 'all'], config.earlyData, 'off'),
    retry: pick(['never', 'under-load', 'always'], config.retry, 'never'),
  };
}

const measured = (value: number): LocalizedText => (value < 0 ? L('no page at all', 'không có trang nào') : L(`${value} ms`, `${value} ms`));

export const rolloutLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'New visitors use HTTP/3 at once and see the first byte within 150 ms, returning ones within 70 ms, an office without UDP still gets the page, and neither a replay nor a flood does any harm.',
    'Khách mới dùng HTTP/3 ngay và thấy byte đầu tiên trong 150 ms, khách quay lại trong 70 ms, văn phòng không có UDP vẫn mở được trang, và cả việc phát lại lẫn làm ngập đều không gây hại.',
  ),
  brief: L(
    'The shop’s edge has just learned HTTP/3. Its first configuration announces it only in a response header, keeps the old certificate chain and leaves the rest at its defaults. Decide how clients find out about HTTP/3, whether HTTP/2 stays, which certificate chain is served, what may travel in 0-RTT, and when the server asks for proof of the address. Each run sends five visitors, all 60 ms away. The newest or strictest option is not always the right one: watch what every setting costs, and whom.',
    'Máy chủ biên của shop vừa có HTTP/3. Cấu hình đầu tiên chỉ báo điều đó trong một header của phản hồi, giữ chuỗi chứng chỉ cũ và để mặc định phần còn lại. Hãy quyết định client biết tới HTTP/3 bằng cách nào, có giữ HTTP/2 không, dùng chuỗi chứng chỉ nào, thứ gì được đi trong 0-RTT, và khi nào server đòi chứng minh địa chỉ. Mỗi lần chạy có năm vị khách, đều cách 60 ms. Lựa chọn mới nhất hay chặt nhất không phải lúc nào cũng đúng: hãy xem mỗi thiết lập tốn gì, và ai phải trả.',
  ),
  params: [
    {
      id: 'discovery',
      kind: 'select',
      label: L('How clients learn about HTTP/3', 'Client biết tới HTTP/3 bằng cách nào'),
      options: [
        { value: 'none', label: L('Not announced', 'Không thông báo') },
        { value: 'alt-svc', label: L('`Alt-Svc` response header', 'Header phản hồi `Alt-Svc`') },
        { value: 'https', label: L('HTTPS record in DNS', 'Bản ghi HTTPS trong DNS') },
        { value: 'both', label: L('Both', 'Cả hai') },
      ],
      default: 'alt-svc',
    },
    { id: 'tcp', kind: 'toggle', label: L('Keep HTTP/2 on TCP 443', 'Giữ HTTP/2 trên TCP 443'), default: true },
    {
      id: 'chain',
      kind: 'select',
      label: L('Certificate chain', 'Chuỗi chứng chỉ'),
      options: [
        { value: 'long', label: L('RSA with a cross-signed root, 4,600 bytes', 'RSA kèm root ký chéo, 4.600 byte') },
        { value: 'short', label: L('ECDSA, leaf and intermediate, 2,000 bytes', 'ECDSA, leaf và intermediate, 2.000 byte') },
      ],
      default: 'long',
    },
    {
      id: 'earlyData',
      kind: 'select',
      label: L('0-RTT early data', 'Early data 0-RTT'),
      options: [
        { value: 'off', label: L('Off', 'Tắt') },
        { value: 'safe', label: L('Accept GET, answer everything else with 425', 'Nhận GET, còn lại trả 425') },
        { value: 'all', label: L('Accept every request', 'Nhận mọi yêu cầu') },
      ],
      default: 'off',
    },
    {
      id: 'retry',
      kind: 'select',
      label: L('Address validation with Retry', 'Xác thực địa chỉ bằng Retry'),
      options: [
        { value: 'never', label: L('Never', 'Không bao giờ') },
        { value: 'under-load', label: L('From 100 half-open connections', 'Từ 100 kết nối dang dở') },
        { value: 'always', label: L('For every new client', 'Với mọi client mới') },
      ],
      default: 'never',
    },
  ],
  simulate: (config) => rolloutTrace(labRollout(config)),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const fresh = Number(facts.freshMs);
    const returning = Number(facts.returningMs);
    const office = Number(facts.officeMs);
    const pending = Number(facts.halfOpen);
    return [
      { id: 'fresh', label: L('A first visit uses HTTP/3, first byte within 150 ms', 'Lần ghé đầu dùng HTTP/3, byte đầu tiên trong 150 ms'), passed: facts.freshProtocol === 'h3' && fresh >= 0 && fresh <= LIMITS.freshMs, detail: say('{ms} over {p}. A header can only announce HTTP/3 for the next visit, and every extra round trip of the handshake costs 60 ms.', '{ms} qua {p}. Header chỉ báo được HTTP/3 cho lần ghé sau, và mỗi vòng khứ hồi thêm vào cuộc bắt tay tốn 60 ms.', { ms: measured(fresh), p: PROTOCOL[pick(['h3', 'h2', 'none'], facts.freshProtocol, 'none')] }) },
      { id: 'returning', label: L('A returning visitor gets the first byte within 70 ms', 'Khách quay lại nhận byte đầu tiên trong 70 ms'), passed: returning >= 0 && returning <= LIMITS.returningMs, detail: say('{ms}. One round trip is the minimum, and only early data reaches it.', '{ms}. Một vòng khứ hồi là mức tối thiểu, và chỉ early data đạt được.', { ms: measured(returning) }) },
      { id: 'office', label: L('The office that blocks UDP gets the page within 500 ms', 'Văn phòng chặn UDP mở được trang trong 500 ms'), passed: office >= 0 && office <= LIMITS.officeMs, detail: say('{ms}.', '{ms}.', { ms: measured(office) }) },
      { id: 'replay', label: L('A replayed packet creates no second order', 'Gói phát lại không tạo đơn hàng thứ hai'), passed: Number(facts.orders) === 1, detail: say('Orders recorded: {n}.', 'Số đơn hàng đã ghi: {n}.', { n: Number(facts.orders) }) },
      { id: 'flood', label: L('Forged Initials leave fewer than 1,000 half-open connections', 'Initial giả mạo để lại chưa tới 1.000 kết nối dang dở'), passed: pending <= LIMITS.halfOpen, detail: say('{n} half-open connections.', '{n} kết nối dang dở.', { n: num(pending.toLocaleString('en-US')) }) },
    ];
  },
};
