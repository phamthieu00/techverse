import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { at, clockError, corrected, holderAt, HOUR, MINUTE, printed, syslogText, UTC, utcText, type Clock, type Lease } from './clocks';

/**
 * Challenge: an investigation names a colleague, because an address in one
 * log is matched with a session in another. The gateway prints local time
 * without saying so, and its clock is fast. Each correction that is left out
 * points at somebody else.
 */

const GATEWAY: Clock = { zone: 7 * HOUR, ahead: 22 * MINUTE };
export const ADDRESS = '10.8.0.14';
/** The customer list is exported, by the clock of the shop, which is right. */
export const EXPORT = at(2, 31, 7);
/** A monitoring login that both machines record. */
const PROBE = at(1, 0, 0);

/** Who really had the address, in true time. */
const SESSIONS: Lease[] = [
  // The evening before in UTC, and the middle of the night in Vietnam.
  { account: 'minh', from: at(-5, 5), to: at(-4, 40) },
  { account: 'lan', from: at(2, 2), to: at(2, 16) },
  { account: 'maint', from: at(2, 20), to: at(2, 52) },
];
const PRINTED: Lease[] = SESSIONS.map((session) => ({ ...session, from: printed(session.from, GATEWAY), to: printed(session.to, GATEWAY) }));

export type BlameFix = 'as-printed' | 'shop-is-local' | 'add-seven' | 'zone-only' | 'zone-and-clock';

/** The clocks an investigator assumes for the two machines. */
export function assumptions(fix?: string): { gateway: Clock; shop: Clock } {
  const measured = clockError(printed(PROBE, GATEWAY), GATEWAY.zone, PROBE);
  switch (fix) {
    case 'shop-is-local':
      return { gateway: { zone: GATEWAY.zone, ahead: measured }, shop: { zone: GATEWAY.zone, ahead: 0 } };
    case 'add-seven':
      return { gateway: { zone: -GATEWAY.zone, ahead: 0 }, shop: UTC };
    case 'zone-only':
      return { gateway: { zone: GATEWAY.zone, ahead: 0 }, shop: UTC };
    case 'zone-and-clock':
      return { gateway: { zone: GATEWAY.zone, ahead: measured }, shop: UTC };
    default:
      return { gateway: UTC, shop: UTC };
  }
}

const leasesUnder = (gateway: Clock): Lease[] => PRINTED.map((lease) => ({ ...lease, from: corrected(lease.from, gateway), to: corrected(lease.to, gateway) }));

/** Who held the address at the moment of the export, under these assumptions. */
export function blamed(fix?: string): string | undefined {
  const { gateway, shop } = assumptions(fix);
  return holderAt(leasesUnder(gateway), corrected(EXPORT, shop));
}

const ACTUAL = holderAt(SESSIONS, EXPORT);
/** The probe must come out at the same moment on both machines, or the clocks are not lined up. */
const probeDifference = (fix?: string): number => {
  const { gateway, shop } = assumptions(fix);
  return corrected(printed(PROBE, GATEWAY), gateway) - corrected(PROBE, shop);
};

function run(fix?: string): Trace {
  const { gateway, shop } = assumptions(fix);
  const name = blamed(fix);
  const moment = corrected(EXPORT, shop);
  const off = probeDifference(fix);
  const panel: StatePanel = {
    id: 'sessions',
    nodeId: 'gateway',
    title: { en: `Sessions with ${ADDRESS}, as you read them`, vi: `Các phiên có ${ADDRESS}, theo cách bạn đọc` },
    columns: [L('account', 'tài khoản'), L('from (UTC)', 'từ (UTC)'), L('to (UTC)', 'tới (UTC)')],
    rows: leasesUnder(gateway).map((lease) => [lease.account, utcText(lease.from), utcText(lease.to)]),
  };
  const t = traceBuilder({
    id: fix ? `hacking-blamed-${fix}` : 'hacking-blamed',
    title: fix ? L('The report, written again', 'Báo cáo, viết lại') : L('The report as it stands', 'Báo cáo hiện tại'),
    nodes: [
      { id: 'desk', kind: 'client', label: L('Investigator', 'Người điều tra'), position: { x: 0, y: 110 } },
      { id: 'shop', kind: 'server', label: L('Shop server', 'Máy chủ cửa hàng'), caption: '10.10.5.20', position: { x: 300, y: 0 } },
      { id: 'gateway', kind: 'nat', label: L('VPN gateway', 'Cổng VPN'), caption: '10.8.0.1', position: { x: 300, y: 220 } },
      { id: 'account', kind: 'user', label: L('Account named', 'Tài khoản bị nêu tên'), caption: name ?? L('nobody', 'không có ai'), position: { x: 600, y: 110 } },
    ],
    links: [
      { id: 'desk-shop', a: 'desk', b: 'shop' },
      { id: 'desk-gateway', a: 'desk', b: 'gateway' },
      { id: 'gateway-account', a: 'gateway', b: 'account' },
      { id: 'desk-account', a: 'desk', b: 'account' },
    ],
    lanes: ['desk', 'shop', 'gateway', 'account'],
  });
  t.phase(L('Which address?', 'Địa chỉ nào?'));
  t.hop('desk', 'shop', { title: L('When was the export, and from where?', 'Lượt xuất dữ liệu lúc nào, từ đâu?'), detail: { en: `From ${ADDRESS}, an address the VPN hands out. Read as UTC, the moment is ${utcText(moment)}.`, vi: `Từ ${ADDRESS}, một địa chỉ do VPN cấp phát. Đọc theo UTC thì đó là lúc ${utcText(moment)}.` } });
  t.phase(L('Whose address?', 'Địa chỉ của ai?'));
  t.hop('desk', 'gateway', { title: L('Who had this address at that moment?', 'Lúc đó ai đang có địa chỉ này?'), detail: L('Three accounts had it within one night. Only the time tells them apart.', 'Trong một đêm có ba tài khoản từng giữ nó. Chỉ có thời gian phân biệt được họ.'), state: [panel] });
  t.local('gateway', {
    status: off === 0 ? 'success' : 'error',
    title: off === 0 ? L('The monitoring login falls on the same second', 'Lần đăng nhập giám sát trùng tới từng giây') : { en: `The monitoring login is ${Math.abs(off) / MINUTE} minutes apart`, vi: `Lần đăng nhập giám sát lệch nhau ${Math.abs(off) / MINUTE} phút` },
    detail: off === 0 ? L('One event, recorded by both machines, comes out at one moment. The two logs are lined up.', 'Một sự kiện, hai máy cùng ghi, và cho ra cùng một thời điểm. Hai log đã khớp nhau.') : L('One event cannot happen twice. As long as the two machines disagree about this one, they cannot be compared about any other.', 'Một sự kiện không thể xảy ra hai lần. Chừng nào hai máy còn nói khác nhau về sự kiện này thì chưa thể so chúng về sự kiện nào khác.'),
  });
  if (name) t.hop('gateway', 'account', { status: name === ACTUAL && off === 0 ? 'success' : 'error', title: { en: `The report names ${name}`, vi: `Báo cáo nêu tên ${name}` }, detail: name === ACTUAL ? L('An account of the maintenance contractor. Its password was in the leak that started all this.', 'Một tài khoản của nhà thầu bảo trì. Mật khẩu của nó nằm trong vụ lộ dữ liệu đã khơi mào mọi chuyện.') : L('A person with a contract, a reputation and an alibi that nobody has asked for yet.', 'Một con người có hợp đồng, có danh dự, và có một bằng chứng ngoại phạm mà chưa ai hỏi tới.') });
  else t.hop('gateway', 'account', { status: 'dropped', title: L('Nobody had the address', 'Không ai giữ địa chỉ này'), detail: L('Yet the export did come from it. If the evidence excludes everybody, the calculation is wrong.', 'Vậy mà lượt xuất dữ liệu đúng là đi ra từ đó. Nếu bằng chứng loại trừ tất cả mọi người thì phép tính đã sai.') });
  const ok = name === ACTUAL && off === 0;
  t.phase(L('What follows', 'Hệ quả'));
  t.hop('desk', 'account', ok
    ? { status: 'success', title: L('Closed, and checked against a second source', 'Khoá lại, và đối chiếu với nguồn thứ hai'), detail: L('The gateway shows the public address of this session, and that address appears in the firewall log as well. The contractor confirms on the phone that nobody was working.', 'Cổng VPN cho thấy địa chỉ công khai của phiên này, và địa chỉ đó cũng có trong log tường lửa. Nhà thầu xác nhận qua điện thoại rằng lúc đó không có ai làm việc.') }
    : { status: 'error', title: L('The export runs again the next night', 'Đêm sau lượt xuất lại chạy'), detail: L('The account that did it is still open, and nobody is looking at it.', 'Tài khoản thật sự gây ra vẫn mở, và không ai để ý tới nó.') });
  return t.build({ ok, code: ok ? 'right-account' : name ? 'wrong-account' : 'nobody', summary: { en: `Named: ${name ?? 'nobody'} · clocks lined up ${off === 0 ? '✓' : '✗'}`, vi: `Bị nêu tên: ${name ?? 'không ai'} · đồng hồ đã khớp ${off === 0 ? '✓' : '✗'}` } }, { named: name ?? '', offBy: off });
}

// --- Diagnostics, computed from the machines as they stand -----------------------

const exportLine = () => `${utcText(EXPORT)} orders-app: GET /admin/customers/export 200 bytes=48211904 client=${ADDRESS}`;
const leaseLines = () => PRINTED.flatMap((lease) => [`${syslogText(lease.from)} vpn-gw: user=${lease.account} assigned ${ADDRESS}`, `${syslogText(lease.to)} vpn-gw: user=${lease.account} released ${ADDRESS}`]).join('\n');
const settings = () => ['clock:', `  zone: UTC+${GATEWAY.zone / HOUR}`, '  time_server: 10.10.1.5   # last answer: 74 days ago', 'log:', '  format: classic          # month, day, time', '  target: 10.10.6.40'].join('\n');
const probeLines = () => [`shop     ${utcText(PROBE)} sshd: Accepted publickey for monitor from 10.8.0.1`, `vpn-gw   ${syslogText(printed(PROBE, GATEWAY))} vpn-gw: check shop:22 ok user=monitor`].join('\n');
const shopClock = () => ['Time zone: Etc/UTC (UTC, +0000)', 'System clock synchronized: yes', 'NTP service: active'].join('\n');

const FEEDBACK: Record<BlameFix, LocalizedText> = {
  'as-printed': L('This is how the report came about. It compares Vietnamese time with UTC as if they were the same clock. Two lines that both say half past two can be seven hours apart.', 'Báo cáo ra đời đúng theo cách này. Nó so giờ Việt Nam với UTC như thể cùng một chiếc đồng hồ. Hai dòng cùng ghi hai giờ rưỡi có thể cách nhau tới bảy tiếng.'),
  'shop-is-local': L('Shifting both machines by the same seven hours leaves them just as far apart as before, so the same person is named, now with a calculation attached. The shop says itself that it writes UTC: its lines end in Z.', 'Dời cả hai máy cùng bảy tiếng thì khoảng cách giữa chúng vẫn y như cũ, nên vẫn người đó bị nêu tên, giờ lại còn kèm phép tính. Chính cửa hàng cho biết nó ghi theo UTC: dòng của nó kết thúc bằng chữ Z.'),
  'add-seven': L('The right number in the wrong direction. Vietnam is ahead of UTC, so its clocks show the larger number, and seven hours have to be subtracted. The test is simple: afterwards somebody must have had the address.', 'Đúng con số, sai chiều. Việt Nam đi trước UTC nên đồng hồ ở đây chỉ số lớn hơn, và phải trừ đi bảy tiếng. Cách thử rất đơn giản: tính xong thì phải có ai đó đang giữ địa chỉ.'),
  'zone-only': L('Much closer, and the most dangerous result of all, because it looks finished. The monitoring login still differs by 22 minutes between the two machines. In that time the address changed hands.', 'Gần đúng hơn nhiều, và cũng là kết quả nguy hiểm nhất, vì trông như đã xong. Lần đăng nhập giám sát trên hai máy vẫn lệch nhau 22 phút. Trong khoảng đó địa chỉ đã đổi chủ.'),
  'zone-and-clock': L('Both corrections, and a proof that they are right: the event that both machines saw falls on the same second. Only then does the address lead to an account. Write the corrections into the report, together with the original lines.', 'Đủ cả hai phép hiệu chỉnh, kèm bằng chứng là chúng đúng: sự kiện mà hai máy cùng thấy rơi vào đúng một giây. Tới lúc đó địa chỉ mới dẫn được tới một tài khoản. Hãy ghi các phép hiệu chỉnh vào báo cáo, cùng với những dòng log gốc.'),
};

export const blamedByTheClock: ChallengeDefinition = {
  brief: L(
    'Tuesday morning, a draft report is on the table: the customer list was exported at 02:31, and according to the VPN log the address behind it belonged to `minh` at 02:31. Minh says he was asleep by then. HR wants an answer by noon.',
    'Sáng thứ Ba, trên bàn có một bản thảo báo cáo: danh sách khách hàng bị xuất lúc 02:31, và theo log VPN thì vào 02:31 địa chỉ đó thuộc về `minh`. Minh nói lúc đó anh đã ngủ. Phòng nhân sự muốn có câu trả lời trước buổi trưa.',
  ),
  objective: L('Name the account that really held the address at the moment of the export, with a calculation that somebody else can check.', 'Nêu đúng tài khoản thật sự giữ địa chỉ vào lúc xuất dữ liệu, bằng một phép tính mà người khác kiểm tra được.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'export', label: L('The export in the shop log', 'Lượt xuất trong log cửa hàng'), command: 'grep customers/export /var/log/orders-app.log', run: exportLine },
    { id: 'leases', label: L('The address in the VPN log', 'Địa chỉ đó trong log VPN'), command: `logs vpn-gw --grep ${ADDRESS}`, run: leaseLines },
    { id: 'gateway', label: L('Settings of the gateway', 'Cấu hình của cổng VPN'), command: 'vpn-gw show config clock log', run: settings },
    { id: 'shop', label: L('Clock of the shop server', 'Đồng hồ của máy chủ cửa hàng'), command: 'timedatectl | grep -E "zone|sync|NTP"', run: shopClock },
    { id: 'probe', label: L('An event that both machines recorded', 'Một sự kiện cả hai máy cùng ghi'), command: 'logs shop,vpn-gw --grep monitor --first', run: probeLines },
  ],
  fixes: [
    { id: 'as-printed', label: L('Keep the report: both logs say 02:31', 'Giữ nguyên báo cáo: cả hai log đều ghi 02:31') },
    { id: 'shop-is-local', label: L('Convert both logs from Vietnamese time to UTC', 'Đổi cả hai log từ giờ Việt Nam sang UTC') },
    { id: 'add-seven', label: L('Add seven hours to the gateway lines', 'Cộng bảy tiếng vào các dòng của cổng VPN') },
    { id: 'zone-only', label: L('Subtract seven hours from the gateway lines', 'Trừ bảy tiếng ở các dòng của cổng VPN') },
    { id: 'zone-and-clock', label: L('Subtract seven hours and the error of the gateway’s clock, measured with the monitoring login', 'Trừ bảy tiếng và cả độ sai của đồng hồ cổng VPN, đo bằng lần đăng nhập giám sát') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as BlameFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Look at how the lines print the time. One log says in which zone it writes, the other does not.', 'Hãy nhìn vào phần ghi giờ của từng dòng. Một log cho biết nó ghi theo múi giờ nào, log kia thì không.'),
    L('When did the gateway last hear from its time server? Do you know how wrong its clock is now?', 'Lần cuối cổng VPN nghe được máy chủ thời gian là khi nào? Bạn có biết giờ đồng hồ của nó sai bao nhiêu không?'),
    L('The monitoring login is one event with two times. After your corrections there must be only one.', 'Lần đăng nhập giám sát là một sự kiện có hai mốc giờ. Sau khi hiệu chỉnh thì chỉ được còn một.'),
  ],
  solution: L(
    `The two logs were never on the same clock. The shop writes **UTC**. The gateway writes **UTC+7** without mentioning it, and because its time server has been unreachable for weeks, its clock is also **${GATEWAY.ahead / MINUTE} minutes fast**. Read as printed, the export meets the session of \`minh\`. With the zone corrected it meets \`lan\`, and only with both corrections \`${ACTUAL ?? ''}\`. An address from a pool is not a person: it belongs to somebody only together with a time. Before you name anybody, line the sources up on an event that both have recorded, keep the original lines, and look for a second, independent source. Afterwards repair the cause: a working time server, UTC everywhere, and timestamps with a zone.`,
    `Hai log chưa bao giờ chạy theo cùng một đồng hồ. Cửa hàng ghi theo **UTC**. Cổng VPN ghi theo **UTC+7** mà không nói ra, và vì mấy tuần nay không liên lạc được với máy chủ thời gian nên đồng hồ của nó còn **nhanh ${GATEWAY.ahead / MINUTE} phút**. Đọc đúng như in ra thì lượt xuất rơi vào phiên của \`minh\`. Sửa múi giờ thì rơi vào \`lan\`, và chỉ khi đủ cả hai phép hiệu chỉnh mới ra \`${ACTUAL ?? ''}\`. Một địa chỉ lấy từ pool không phải là một con người: nó chỉ thuộc về ai đó khi đi kèm một thời điểm. Trước khi nêu tên bất kỳ ai, hãy khớp các nguồn theo một sự kiện mà cả hai cùng ghi, giữ lại dòng gốc, và tìm thêm một nguồn độc lập thứ hai. Sau đó sửa tận gốc: máy chủ thời gian hoạt động được, UTC ở mọi nơi, và mốc giờ có ghi múi giờ.`,
  ),
};
