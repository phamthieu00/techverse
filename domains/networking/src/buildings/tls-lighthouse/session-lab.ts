import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';
import { assess, MAX_LIFETIME_HOURS, type Miss, openTicket, RECORDED_HOURS, type SessionPolicy, type SessionReport, usesEarlyData, type Visit, VISITS } from './sessions';

export const LIMITS = { resumed: 0.75, early: 0.6, exposedHours: 24 } as const;
const ROTATIONS = [0, 1, 6, 12, 24];

export function labPolicy(config: LabConfig): SessionPolicy {
  const rotate = Number(config.rotate);
  const lifetime = typeof config.lifetime === 'number' && Number.isFinite(config.lifetime) ? Math.round(config.lifetime) : 1;
  return {
    ticketKeys: config.ticketKeys === 'shared' ? 'shared' : 'per-server',
    rotateHours: ROTATIONS.includes(rotate) ? rotate : 0,
    lifetimeHours: Math.min(MAX_LIFETIME_HOURS, Math.max(1, lifetime)),
    pskMode: config.pskMode === 'psk_ke' ? 'psk_ke' : 'psk_dhe_ke',
    earlyData: config.earlyData === 'safe' || config.earlyData === 'all' ? config.earlyData : 'off',
    group: config.group === 'X25519MLKEM768' ? 'X25519MLKEM768' : 'X25519',
  };
}

const NODES: TraceNode[] = [
  { id: 'visitor', kind: 'client', label: L('Returning visitor', 'Khách quay lại'), caption: '198.51.100.23', position: { x: 0, y: 140 } },
  { id: 'edge1', kind: 'server', label: L('edge-1', 'edge-1'), caption: '10.0.0.11', position: { x: 320, y: 20 } },
  { id: 'edge2', kind: 'server', label: L('edge-2', 'edge-2'), caption: '10.0.0.12', position: { x: 320, y: 260 } },
  { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L('records everything', 'ghi lại mọi thứ'), position: { x: 640, y: 140 } },
];
const LINKS = [
  { id: 'v-e1', a: 'visitor', b: 'edge1' },
  { id: 'v-e2', a: 'visitor', b: 'edge2' },
  { id: 'a-e1', a: 'attacker', b: 'edge1' },
  { id: 'a-e2', a: 'attacker', b: 'edge2' },
];

const MISS_TEXT: Record<Miss, LocalizedText> = {
  expired: L('the ticket has expired', 'ticket đã hết hạn'),
  'unknown-key': L('the ticket was sealed with the other server’s key', 'ticket được niêm phong bằng khoá của server kia'),
  'key-rotated': L('the key that sealed it has been rotated out', 'khoá niêm phong nó đã bị xoay vòng ra ngoài'),
};

/** The visitor the trace follows: back after eight hours, on the other server. */
const EXAMPLE: Visit = VISITS.find((visit) => visit.gap === 8) ?? { issued: 0, gap: 8, otherServer: true, method: 'GET' };
const RETURN: Visit = { ...EXAMPLE, otherServer: true, method: 'GET' };

const percent = (value: number) => `${Math.round(value * 100)}%`;

const visitsPanel = (report: SessionReport): StatePanel => ({
  id: 'visits',
  title: say('{n} returning visits', '{n} lượt quay lại', { n: VISITS.length }),
  columns: [L('result', 'kết quả'), L('visits', 'số lượt')],
  rows: [
    [L('resumed', 'nối lại được'), String(report.resumed)],
    [L('of these, first request in 0-RTT', 'trong đó yêu cầu đầu đi bằng 0-RTT'), String(report.early)],
    ...(Object.keys(MISS_TEXT) as Miss[]).map((miss) => [{ en: `full handshake: ${MISS_TEXT[miss].en}`, vi: `handshake đầy đủ: ${MISS_TEXT[miss].vi}` }, String(report.misses[miss])]),
  ],
});

export function sessionTrace(report: SessionReport): Trace {
  const { policy } = report;
  const t = traceBuilder({ id: 'tls-session-lab', title: L('Tickets on two edge servers', 'Ticket trên hai edge server'), nodes: NODES, links: LINKS, lanes: NODES.map((node) => node.id) });

  t.phase(L('First visit', 'Lần đầu'));
  t.hop('visitor', 'edge1', { title: L('Full handshake', 'Handshake đầy đủ'), detail: say('Key exchange with {g}.', 'Trao đổi khoá bằng {g}.', { g: policy.group }) });
  t.hop('edge1', 'visitor', { title: L('NewSessionTicket', 'NewSessionTicket'), detail: say('Valid for {h} h, sealed with edge-1’s current ticket key.', 'Có hiệu lực {h} giờ, niêm phong bằng ticket key hiện tại của edge-1.', { h: policy.lifetimeHours }) });

  t.phase(say('Back after {h} hours, on the other server', 'Quay lại sau {h} giờ, ở server kia', { h: RETURN.gap }));
  const miss = openTicket(policy, RETURN);
  const early = usesEarlyData(policy, RETURN);
  t.hop('visitor', 'edge2', { title: early ? L('ClientHello, ticket and GET / in 0-RTT', 'ClientHello, ticket và GET / trong 0-RTT') : L('ClientHello with the ticket', 'ClientHello kèm ticket'), detail: L('The load balancer picked edge-2 this time.', 'Lần này bộ cân bằng tải chọn edge-2.') });
  t.local('edge2', {
    title: miss ? L('Ticket ignored, full handshake', 'Bỏ qua ticket, handshake đầy đủ') : L('Ticket accepted', 'Ticket được chấp nhận'),
    detail: miss ? say('Reason: {r}. The visitor sees no error, only a slower start.', 'Lý do: {r}. Khách không thấy lỗi nào, chỉ là khởi đầu chậm hơn.', { r: MISS_TEXT[miss] }) : early ? L('The page is on its way before the handshake has finished.', 'Trang web đã được gửi đi trước khi handshake kết thúc.') : L('No certificate this time, but the request still waits one round trip.', 'Lần này không cần chứng chỉ, nhưng yêu cầu vẫn phải chờ một lượt đi về.'),
    status: miss ? 'error' : 'success',
  });
  t.local('visitor', { title: L('All returning visitors', 'Toàn bộ khách quay lại'), detail: say('{r} resumed, {e} got an answer to their first request without waiting.', '{r} nối lại được, {e} được trả lời yêu cầu đầu tiên mà không phải chờ.', { r: percent(report.resumed / VISITS.length), e: percent(report.early / VISITS.length) }), state: [visitsPanel(report)] });

  t.phase(L('The attacker resends', 'Kẻ tấn công gửi lại'));
  t.hop('attacker', 'edge1', { title: L('Recorded 0-RTT flights, once more', 'Các lượt gửi 0-RTT đã ghi, thêm lần nữa'), detail: policy.earlyData === 'off' ? L('The servers do not accept early data. There is nothing to replay.', 'Các server không nhận early data. Không có gì để gửi lại.') : policy.earlyData === 'safe' ? L('GET requests run again, which changes nothing. A POST in early data is answered with 425 Too Early and runs only after a complete handshake, which the attacker cannot do.', 'Các yêu cầu GET chạy lại, và điều đó không làm thay đổi gì. POST trong early data được trả lời 425 Too Early và chỉ chạy sau một handshake hoàn chỉnh, điều kẻ tấn công không làm được.') : say('{n} orders are placed a second time.', '{n} đơn hàng bị đặt lần thứ hai.', { n: report.duplicated }), status: report.duplicated > 0 ? 'error' : 'dropped' });

  t.phase(L('The ticket key is stolen', 'Ticket key bị đánh cắp'));
  const secrecyOk = report.exposed === 'nothing' || (report.exposed === 'early-requests' && report.exposedHours <= LIMITS.exposedHours);
  t.hop('edge2', 'attacker', { title: L('Keys copied from memory', 'Khoá bị sao chép từ bộ nhớ'), detail: say('After {d} days of recording, the attacker gets the ticket keys that are in use. They open tickets from the last {h} hours.', 'Sau {d} ngày ghi lại, kẻ tấn công lấy được các ticket key đang dùng. Chúng mở được ticket của {h} giờ gần nhất.', { d: RECORDED_HOURS / 24, h: report.exposedHours }), status: 'error' });
  t.local('attacker', {
    title: L('What the recording gives away', 'Bản ghi để lộ điều gì'),
    detail: report.exposed === 'sessions' ? L('With `psk_ke` the ticket is the only secret in a resumed session. Every resumed session in that window can be read, requests and responses.', 'Với `psk_ke`, ticket là bí mật duy nhất của một phiên nối lại. Mọi phiên nối lại trong khoảng đó đều đọc được, cả yêu cầu lẫn phản hồi.') : report.exposed === 'early-requests' ? L('With `psk_dhe_ke` the sessions stay closed. Only the 0-RTT requests can be read, because their key came from the ticket alone.', 'Với `psk_dhe_ke`, các phiên vẫn đóng kín. Chỉ đọc được các yêu cầu 0-RTT, vì khoá của chúng chỉ sinh từ ticket.') : L('Nothing. Every session also used a key exchange whose private keys are gone.', 'Không gì cả. Mọi phiên đều dùng thêm một lần trao đổi khoá mà khoá riêng đã bị huỷ.'),
    status: secrecyOk ? 'success' : 'error',
    state: [{ id: 'exposure', nodeId: 'attacker', title: L('Exposure', 'Mức lộ'), columns: ['', L('value', 'giá trị')], rows: [[L('hours of tickets opened', 'số giờ ticket mở được'), String(report.exposedHours)], [L('readable', 'đọc được'), report.exposed === 'sessions' ? L('resumed sessions', 'các phiên nối lại') : report.exposed === 'early-requests' ? L('0-RTT requests', 'các yêu cầu 0-RTT') : L('nothing', 'không gì cả')], [L('if X25519 is broken one day', 'nếu một ngày X25519 bị phá'), report.quantumSafe ? L('still closed', 'vẫn đóng kín') : L('everything opens', 'mở được tất cả')]] }],
  });

  const resumedOk = report.resumed / VISITS.length >= LIMITS.resumed;
  const earlyOk = report.early / VISITS.length >= LIMITS.early;
  const ok = resumedOk && earlyOk && report.duplicated === 0 && secrecyOk && report.quantumSafe;
  return t.build(
    { ok, code: ok ? 'fast-and-sealed' : report.duplicated > 0 ? 'replayable' : !secrecyOk ? 'exposed' : !resumedOk ? 'cold-returns' : !earlyOk ? 'slow-returns' : 'harvestable', summary: say('{r} of returning visits resume, {e} use 0-RTT, {d} orders duplicated, {h} h of tickets exposed.', '{r} lượt quay lại nối được phiên, {e} dùng 0-RTT, {d} đơn bị nhân đôi, lộ {h} giờ ticket.', { r: percent(report.resumed / VISITS.length), e: percent(report.early / VISITS.length), d: report.duplicated, h: report.exposedHours }) },
    { resumedShare: report.resumed / VISITS.length, earlyShare: report.early / VISITS.length, duplicated: report.duplicated, exposed: report.exposed, exposedHours: report.exposedHours, quantumSafe: report.quantumSafe },
  );
}

export const sessionLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Make returning visits fast on both servers without letting anyone place an order twice or read old traffic.',
    'Làm cho lượt quay lại nhanh trên cả hai server mà không ai đặt được đơn hai lần hay đọc được lưu lượng cũ.',
  ),
  brief: L(
    'shop.example runs on two edge servers behind a layer 4 load balancer that sends half of the returning visitors to the other server. The lab replays 20 returning visits, from minutes to days after the first one; two of them send an order in their first request. Then an attacker resends recorded 0-RTT data and, after 30 days of recording, steals the ticket keys from memory. A rotation keeps two keys: the current one, and the previous one for decryption only. The model counts round trips and secrets, not CPU time, and has no replay cache: 0-RTT replays are always possible.',
    'shop.example chạy trên hai edge server sau một bộ cân bằng tải tầng 4, và một nửa số khách quay lại được gửi tới server kia. Phòng lab chạy lại 20 lượt quay lại, từ vài phút tới vài ngày sau lần đầu; hai trong số đó gửi đơn hàng ngay ở yêu cầu đầu tiên. Sau đó kẻ tấn công gửi lại dữ liệu 0-RTT đã ghi, và sau 30 ngày ghi lại thì đánh cắp ticket key từ bộ nhớ. Mỗi lần xoay vòng giữ hai khoá: khoá hiện tại, và khoá trước đó chỉ để giải mã. Mô hình đếm lượt đi về và bí mật, không tính thời gian CPU, và không có replay cache: luôn có thể gửi lại 0-RTT.',
  ),
  params: [
    { id: 'ticketKeys', kind: 'select', label: L('Ticket keys', 'Ticket key'), help: L('In nginx, `ssl_session_ticket_key` with the same file on every server makes them shared.', 'Trong nginx, `ssl_session_ticket_key` với cùng một file trên mọi server khiến chúng dùng chung khoá.'), options: [{ value: 'per-server', label: L('Each server makes its own', 'Mỗi server tự tạo') }, { value: 'shared', label: L('Shared by both servers', 'Dùng chung cho cả hai server') }], default: 'per-server' },
    { id: 'rotate', kind: 'select', label: L('Change the ticket key', 'Thay ticket key'), options: [{ value: '0', label: L('Never', 'Không bao giờ') }, { value: '1', label: L('Every hour', 'Mỗi giờ') }, { value: '6', label: L('Every 6 hours', 'Mỗi 6 giờ') }, { value: '12', label: L('Every 12 hours', 'Mỗi 12 giờ') }, { value: '24', label: L('Every 24 hours', 'Mỗi 24 giờ') }], default: '0' },
    { id: 'lifetime', kind: 'number', label: L('Ticket lifetime', 'Thời hạn ticket'), help: L('The standard allows at most 7 days (168 hours).', 'Chuẩn cho phép tối đa 7 ngày (168 giờ).'), min: 1, max: MAX_LIFETIME_HOURS, step: 1, unit: 'h', default: 1 },
    { id: 'pskMode', kind: 'select', label: L('Resumption mode', 'Chế độ nối lại phiên'), options: [{ value: 'psk_dhe_ke', label: L('`psk_dhe_ke`: ticket plus a new key exchange', '`psk_dhe_ke`: ticket cộng với trao đổi khoá mới') }, { value: 'psk_ke', label: L('`psk_ke`: the ticket alone, less CPU', '`psk_ke`: chỉ dùng ticket, ít CPU hơn') }], default: 'psk_ke' },
    { id: 'earlyData', kind: 'select', label: L('0-RTT early data', 'Early data 0-RTT'), options: [{ value: 'off', label: L('Off', 'Tắt') }, { value: 'safe', label: L('GET only, 425 for everything else', 'Chỉ GET, còn lại trả 425') }, { value: 'all', label: L('All requests', 'Mọi yêu cầu') }], default: 'off' },
    { id: 'group', kind: 'select', label: L('Key exchange group', 'Group trao đổi khoá'), options: [{ value: 'X25519', label: L('X25519', 'X25519') }, { value: 'X25519MLKEM768', label: L('X25519MLKEM768 (hybrid)', 'X25519MLKEM768 (lai)') }], default: 'X25519' },
  ],
  simulate: (config) => sessionTrace(assess(labPolicy(config))),
  evaluate(trace) {
    const facts = trace.facts ?? {};
    const resumed = Number(facts.resumedShare);
    const early = Number(facts.earlyShare);
    const hours = Number(facts.exposedHours);
    return [
      { id: 'resumed', label: say('At least {p} of returning visits resume', 'Ít nhất {p} lượt quay lại nối được phiên', { p: percent(LIMITS.resumed) }), passed: resumed >= LIMITS.resumed, detail: say('{p} resumed. A ticket is useless when it has expired, when the other server gets it, or when its key was rotated out.', '{p} nối được phiên. Ticket vô dụng khi đã hết hạn, khi rơi vào server kia, hoặc khi khoá của nó đã bị xoay vòng ra ngoài.', { p: percent(resumed) }) },
      { id: 'early', label: say('At least {p} get their first answer without waiting a round trip', 'Ít nhất {p} được trả lời yêu cầu đầu mà không chờ một lượt đi về', { p: percent(LIMITS.early) }), passed: early >= LIMITS.early, detail: say('{p} used 0-RTT. Resumption alone does not remove the round trip.', '{p} dùng 0-RTT. Chỉ nối lại phiên thì chưa bỏ được lượt đi về.', { p: percent(early) }) },
      { id: 'no-replay', label: L('A replay places no order', 'Gửi lại không đặt thêm đơn nào'), passed: Number(facts.duplicated) === 0, detail: say('{n} orders were placed twice.', '{n} đơn hàng bị đặt hai lần.', { n: Number(facts.duplicated) }) },
      { id: 'secrecy', label: say('A stolen ticket key opens no session, and at most {h} hours of 0-RTT requests', 'Ticket key bị đánh cắp không mở được phiên nào, và tối đa {h} giờ yêu cầu 0-RTT', { h: LIMITS.exposedHours }), passed: facts.exposed === 'nothing' || (facts.exposed === 'early-requests' && hours <= LIMITS.exposedHours), detail: say('The stolen keys open tickets from {h} hours. What that reveals depends on the resumption mode and on 0-RTT.', 'Các khoá bị đánh cắp mở được ticket của {h} giờ. Điều đó để lộ gì còn tuỳ chế độ nối lại và 0-RTT.', { h: hours }) },
      { id: 'harvest', label: L('Traffic recorded today stays closed even if X25519 is broken later', 'Lưu lượng bị ghi hôm nay vẫn đóng kín kể cả khi sau này X25519 bị phá'), passed: facts.quantumSafe === true, detail: L('Only a key exchange with a post-quantum part protects a recording that somebody keeps for years.', 'Chỉ trao đổi khoá có thành phần hậu lượng tử mới bảo vệ được bản ghi mà ai đó cất giữ nhiều năm.') },
    ];
  },
};
