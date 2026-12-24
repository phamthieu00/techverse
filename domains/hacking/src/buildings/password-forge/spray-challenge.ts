import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import {
  accountName,
  ACCOUNTS,
  clock,
  isAdmin,
  MORNING_LOGINS,
  OFFICE_NAT,
  ROUNDS,
  runNight,
  sprayAddress,
  SPRAY_ADDRESSES,
  sprayList,
  TODAY,
  type Defences,
  type LoginEvent,
  type NightResult,
} from './spray';

/**
 * Challenge: eleven accounts on the staff portal were opened in one night and
 * no control noticed, because every control counts per account or per address
 * and the attacker stayed small on both. The fix has to look across accounts,
 * remove the passwords that make the guess worthwhile, and ask an unfamiliar
 * device for something that cannot be guessed.
 */

const PORTAL = 'accounts.paperboat.example';

type SprayFix = 'lockout-3' | 'block-address' | 'per-address-limit' | 'rotate-passwords' | 'mfa-admins' | 'layered';

const FIXES: Record<SprayFix, Partial<Defences>> = {
  'lockout-3': { lockoutThreshold: 3 },
  'block-address': { blockedAddresses: [sprayAddress(0)] },
  'per-address-limit': { perAddressPerMinute: 5 },
  'rotate-passwords': { passwordYear: 2027 },
  'mfa-admins': { secondFactor: 'admins' },
  layered: { bannedPasswords: true, secondFactor: 'new-devices', globalBrake: 40 },
};

export function nightWith(fix?: string): NightResult {
  return runNight({ ...TODAY, ...(FIXES[fix as SprayFix] ?? {}) });
}

function countBy(events: LoginEvent[], key: (event: LoginEvent) => string): [string, number][] {
  const counts = new Map<string, number>();
  for (const event of events) counts.set(key(event), (counts.get(key(event)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en', { numeric: true }));
}

const distinct = (events: LoginEvent[], key: (event: LoginEvent) => string) => new Set(events.map(key)).size;

function roundPanel(round: LoginEvent[]): StatePanel {
  const verdicts = countBy(round, (event) => event.verdict);
  const label: Record<string, LocalizedText> = {
    ok: L('logged in', 'đăng nhập được'),
    'bad-password': L('wrong password', 'sai mật khẩu'),
    locked: L('account locked', 'tài khoản đang bị khoá'),
    'blocked-address': L('address blocked', 'địa chỉ bị chặn'),
    'rate-limited': L('address over its limit', 'địa chỉ vượt giới hạn'),
    'second-factor': L('password right, no second factor', 'đúng mật khẩu, thiếu yếu tố thứ hai'),
    brake: L('unfamiliar device, brake on', 'thiết bị lạ, phanh đang bật'),
  };
  return {
    id: 'verdicts',
    nodeId: 'portal',
    title: L('What the portal answered', 'Portal đã trả lời gì'),
    columns: [L('answer', 'câu trả lời'), L('attempts', 'số lần thử')],
    rows: verdicts.map(([verdict, count]) => [label[verdict] ?? verdict, String(count)]),
  };
}

function run(fix?: string): Trace {
  const night = nightWith(fix);
  const defences: Defences = { ...TODAY, ...(FIXES[fix as SprayFix] ?? {}) };
  const list = sprayList(defences.passwordYear);
  const t = traceBuilder({
    id: fix ? `hacking-spray-${fix}` : 'hacking-spray-night',
    title: L('One night on the staff portal', 'Một đêm trên portal nhân viên'),
    nodes: [
      { id: 'pool', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L(`${SPRAY_ADDRESSES} home connections`, `${SPRAY_ADDRESSES} kết nối gia đình`), position: { x: 0, y: 0 } },
      { id: 'office', kind: 'client', label: L('Staff', 'Nhân viên'), caption: L('office network', 'mạng văn phòng'), position: { x: 0, y: 220 } },
      { id: 'portal', kind: 'server', label: L('Staff portal', 'Portal nhân viên'), caption: PORTAL, position: { x: 300, y: 110 } },
      { id: 'data', kind: 'database', label: L('Orders and price lists', 'Đơn hàng và bảng giá'), caption: L(`${ACCOUNTS} accounts`, `${ACCOUNTS} tài khoản`), position: { x: 600, y: 110 } },
    ],
    links: [
      { id: 'pool-portal', a: 'pool', b: 'portal', label: 'HTTPS' },
      { id: 'office-portal', a: 'office', b: 'portal', label: 'HTTPS' },
      { id: 'portal-data', a: 'portal', b: 'data', label: 'SQL' },
    ],
  });

  for (let round = 1; round <= ROUNDS; round += 1) {
    const events = night.events.filter((event) => event.round === round);
    const got = events.filter((event) => event.verdict === 'ok');
    const reached = events.filter((event) => ['ok', 'bad-password', 'second-factor'].includes(event.verdict)).length;
    const first = events[0];
    const last = events[events.length - 1];
    if (!first || !last) continue;
    t.phase(L(`Round ${round}, ${clock(first.at)} to ${clock(last.at)}`, `Vòng ${round}, ${clock(first.at)} đến ${clock(last.at)}`));
    t.hop('pool', 'portal', {
      status: 'info',
      title: L(`\`${list[round - 1]}\`, once against every account`, `\`${list[round - 1]}\`, mỗi tài khoản đúng một lần`),
      detail: L(
        `One attempt every 23 seconds, each from the next address in the pool. No account sees a second attempt for about two hours and forty minutes.`,
        `Cứ 23 giây một lần thử, mỗi lần từ địa chỉ kế tiếp trong danh sách. Không tài khoản nào bị thử lần thứ hai trong khoảng hai giờ bốn mươi phút.`,
      ),
    });
    t.local('portal', {
      status: got.length > 0 ? 'error' : 'success',
      title: L(`${got.length} accounts opened`, `${got.length} tài khoản bị mở`),
      detail: {
        en: `${reached} of ${events.length} attempts got as far as a password check.${night.brakeAt !== null && night.brakeAt >= first.at && night.brakeAt <= last.at ? ` At ${clock(night.brakeAt)} the 40th different account failed from an unfamiliar device, and the portal-wide brake went on.` : ''}`,
        vi: `${reached} trên ${events.length} lần thử đi được tới bước kiểm tra mật khẩu.${night.brakeAt !== null && night.brakeAt >= first.at && night.brakeAt <= last.at ? ` Lúc ${clock(night.brakeAt)}, tài khoản khác nhau thứ 40 đăng nhập sai từ thiết bị lạ, và phanh toàn portal được bật.` : ''}`,
      },
      state: [roundPanel(events)],
    });
    if (got.length > 0) {
      t.hop('portal', 'data', {
        status: 'error',
        title: L('The attacker reads what those accounts may read', 'Kẻ tấn công đọc những gì các tài khoản đó được đọc'),
        detail: {
          en: `Accounts: ${got.map((event) => accountName(event.account) + (isAdmin(event.account) ? ' (administrator)' : '')).join(', ')}.`,
          vi: `Tài khoản: ${got.map((event) => accountName(event.account) + (isAdmin(event.account) ? ' (quản trị)' : '')).join(', ')}.`,
        },
      });
    }
  }

  const morning = night.events.filter((event) => event.who === 'staff');
  t.phase(L('Monday, 08:00', 'Thứ Hai, 08:00'));
  t.hop('office', 'portal', {
    title: L(`${MORNING_LOGINS} colleagues log in from ${OFFICE_NAT}`, `${MORNING_LOGINS} đồng nghiệp đăng nhập từ ${OFFICE_NAT}`),
    detail: L('Some mistype their password once. A dozen need five tries, as on every Monday.', 'Vài người gõ sai một lần. Khoảng một chục người cần tới năm lần, như mọi thứ Hai.'),
  });
  t.local('portal', {
    status: night.staffShutOut.length > 0 ? 'error' : 'success',
    title: night.staffShutOut.length > 0 ? L(`${night.staffShutOut.length} colleagues are shut out`, `${night.staffShutOut.length} đồng nghiệp không vào được`) : L('Everyone gets in', 'Ai cũng vào được'),
    detail:
      night.staffShutOut.length > 0
        ? L('They typed the right password in the end, and the portal no longer listened. The help desk opens at nine.', 'Cuối cùng họ đã gõ đúng mật khẩu, nhưng portal không còn nghe nữa. Bộ phận hỗ trợ chín giờ mới làm việc.')
        : L('Their devices have logged in before, and nothing that happened overnight is held against them.', 'Thiết bị của họ từng đăng nhập trước đó, và những gì xảy ra trong đêm không bị tính cho họ.'),
    state: [roundPanel(morning)],
  });

  const ok = night.opened.length === 0 && night.staffShutOut.length === 0;
  return t.build(
    {
      ok,
      code: ok ? 'held' : night.opened.length > 0 ? 'opened' : 'staff-locked',
      summary: {
        en: `${night.opened.length} accounts opened overnight, ${night.staffShutOut.length} of ${MORNING_LOGINS} colleagues shut out on Monday morning.`,
        vi: `${night.opened.length} tài khoản bị mở trong đêm, ${night.staffShutOut.length}/${MORNING_LOGINS} đồng nghiệp không vào được sáng thứ Hai.`,
      },
    },
    { opened: night.opened.length, shutOut: night.staffShutOut.length, lockouts: night.lockouts },
  );
}

// --- Diagnostics, computed from the night as it happened --------------------------------

const attack = () => nightWith().events.filter((event) => event.who === 'attacker');
const pad = (text: string | number, width: number) => String(text).padStart(width);

function byHour(): string {
  const events = nightWith().events;
  const hours = new Map<string, LoginEvent[]>();
  for (const event of events) hours.set(clock(event.at).slice(0, 2), [...(hours.get(clock(event.at).slice(0, 2)) ?? []), event]);
  const rows = [...hours.entries()].map(([hour, group]) => {
    const failed = group.filter((event) => event.verdict !== 'ok');
    return `${hour}:00 ${pad(group.length, 9)} ${pad(failed.length, 7)} ${pad(distinct(failed, (event) => String(event.account)), 16)} ${pad(distinct(failed, (event) => event.address), 17)}`;
  });
  return ['hour   attempts  failed  failed accounts  failed addresses', ...rows].join('\n');
}

function byAccount(): string {
  const failed = attack().filter((event) => event.verdict === 'bad-password');
  const rows = countBy(failed, (event) => accountName(event.account));
  const spread = countBy(failed, (event) => accountName(event.account)).reduce((map, [, count]) => map.set(count, (map.get(count) ?? 0) + 1), new Map<number, number>());
  return [
    'failed  account',
    ...rows.slice(0, 5).map(([account, count]) => `${pad(count, 6)}  ${account}`),
    `   ...  (${rows.length} accounts in total)`,
    '',
    'failures per account:',
    ...[...spread.entries()].sort((a, b) => b[0] - a[0]).map(([count, accounts]) => `${pad(count, 6)}  ${accounts} accounts`),
    `lockouts triggered: ${nightWith().lockouts}`,
  ].join('\n');
}

function byAddress(): string {
  const rows = countBy(attack(), (event) => event.address);
  return ['attempts  address', ...rows.slice(0, 5).map(([address, count]) => `${pad(count, 8)}  ${address}`), `     ...  (${rows.length} addresses in total, busiest: ${rows[0]?.[1] ?? 0})`].join('\n');
}

function successes(): string {
  const rows = attack().filter((event) => event.verdict === 'ok');
  return ['time      account  address          device   role', ...rows.map((event) => `${clock(event.at)}  ${accountName(event.account).padEnd(7)}  ${event.address.padEnd(15)}  new      ${isAdmin(event.account) ? 'administrator' : 'staff'}`)].join('\n');
}

function settings(): string {
  return [
    `lockout.threshold            = ${TODAY.lockoutThreshold}`,
    `lockout.window_minutes       = ${TODAY.lockoutWindow / 60}`,
    `ratelimit.per_address        = ${TODAY.perAddressPerMinute ?? 'off'}`,
    `ratelimit.across_accounts    = ${TODAY.globalBrake ?? 'off'}`,
    'password.min_length          = 8',
    'password.composition         = upper+lower+digit+symbol',
    `password.blocklist           = ${TODAY.bannedPasswords ? 'on' : 'off'}`,
    `mfa.required_for             = ${TODAY.secondFactor}`,
  ].join('\n');
}

function auditPasswords(): string {
  const events = attack().filter((event) => event.verdict === 'ok');
  const list = sprayList(TODAY.passwordYear);
  const rows = list.map((password, index) => `${pad(events.filter((event) => event.round === index + 1).length, 8)}  ${password.padEnd(16)}  passes composition rules: yes`);
  return [`checked ${ACCOUNTS} stored hashes against 3 candidates`, 'accounts  candidate', ...rows].join('\n');
}

function lastMonday(): string {
  // Monday mornings look the same every week: the staff half of the model, without the night.
  const failures = countBy(nightWith().events.filter((event) => event.who === 'staff' && event.verdict === 'bad-password'), (event) => String(event.account));
  const atLeast = (n: number) => failures.filter(([, count]) => count >= n).length;
  return [`logins 08:00-09:00: ${MORNING_LOGINS}, all from ${OFFICE_NAT}`, 'colleagues who mistyped at least', `  1 time   ${pad(atLeast(1), 4)}`, `  3 times  ${pad(atLeast(3), 4)}`, `  5 times  ${pad(atLeast(5), 4)}`].join('\n');
}

const FEEDBACK: Record<SprayFix, LocalizedText> = {
  'lockout-3': L(
    'The attacker never notices: each account gets one attempt every two hours and forty minutes, so no counter ever reaches two, let alone three. The people who do reach three are colleagues on a Monday morning, and now they are locked out.',
    'Kẻ tấn công chẳng hề hấn gì: mỗi tài khoản chỉ bị thử một lần sau hai giờ bốn mươi phút, nên không bộ đếm nào lên tới hai, nói gì tới ba. Những người thật sự chạm mốc ba là đồng nghiệp vào sáng thứ Hai, và giờ họ bị khoá.',
  ),
  'block-address': L(
    'One address out of 252 is gone, together with its five attempts. The other 251 carry on, and tomorrow the pool will be a different one. Many of these addresses also belong to ordinary households.',
    'Một địa chỉ trong 252 đã biến mất, cùng năm lần thử của nó. 251 địa chỉ còn lại vẫn tiếp tục, và ngày mai danh sách sẽ khác. Nhiều địa chỉ trong số này cũng là của những gia đình bình thường.',
  ),
  'per-address-limit': L(
    'Each attacking address sends one attempt every hour and a half, far below any limit. The only address that ever sends more than five a minute is the office, where 140 people share one, so the limit hits exactly the wrong side.',
    'Mỗi địa chỉ tấn công chỉ gửi một lần thử sau khoảng một tiếng rưỡi, thấp hơn mọi giới hạn. Địa chỉ duy nhất từng gửi quá năm lần mỗi phút là văn phòng, nơi 140 người dùng chung, nên giới hạn đánh trúng đúng phía không nên đánh.',
  ),
  'rotate-passwords': L(
    'Forced to change, people change the year, and the attacker’s list does the same. NIST SP 800-63B tells verifiers not to require periodic changes for this reason; it asks for a change when there is evidence of compromise.',
    'Bị buộc đổi, mọi người chỉ đổi con số năm, và danh sách của kẻ tấn công cũng vậy. Chính vì thế NIST SP 800-63B yêu cầu không bắt đổi mật khẩu định kỳ, mà chỉ bắt đổi khi có bằng chứng bị lộ.',
  ),
  'mfa-admins': L(
    'The administrator account holds: the password was right and the second factor was missing. The other ten were ordinary accounts, and they can read every order and price list. Extend this instead of stopping here.',
    'Tài khoản quản trị trụ được: mật khẩu đúng nhưng thiếu yếu tố thứ hai. Mười tài khoản còn lại là tài khoản thường, và chúng đọc được mọi đơn hàng cùng bảng giá. Hãy mở rộng biện pháp này thay vì dừng ở đây.',
  ),
  layered: L(
    'Three controls, each covering what the others miss. The blocklist removed the passwords that made the guess worthwhile. The counter across accounts saw forty different accounts fail from unfamiliar devices and slowed everything unfamiliar down. And a guessed password alone no longer opens an account. Colleagues on their usual devices noticed nothing.',
    'Ba biện pháp, mỗi cái lo phần mà những cái khác bỏ sót. Danh sách chặn loại bỏ những mật khẩu khiến việc đoán trở nên đáng công. Bộ đếm xuyên tài khoản thấy bốn mươi tài khoản khác nhau đăng nhập sai từ thiết bị lạ, và hãm lại mọi thứ lạ. Và chỉ đoán đúng mật khẩu thì không còn mở được tài khoản. Đồng nghiệp dùng thiết bị quen không nhận thấy gì.',
  ),
};

export const lowAndSlow: ChallengeDefinition = {
  brief: L(
    `\`${PORTAL}\` has \`${ACCOUNTS}\` staff and partner accounts. On Monday a partner asks why somebody downloaded their price list at half past nine on Sunday evening. The log shows eleven accounts opened overnight from places nobody has been to. No account was locked, no alarm rang, and nobody reports a phishing mail.`,
    `\`${PORTAL}\` có \`${ACCOUNTS}\` tài khoản của nhân viên và đối tác. Thứ Hai, một đối tác hỏi vì sao có người tải bảng giá của họ lúc chín rưỡi tối Chủ nhật. Log cho thấy mười một tài khoản bị mở trong đêm từ những nơi chưa ai từng tới. Không tài khoản nào bị khoá, không cảnh báo nào vang lên, và không ai báo có thư phishing.`,
  ),
  objective: L('The same night opens no account, and every colleague who knows their password still gets in on Monday morning.', 'Vẫn đêm đó nhưng không tài khoản nào bị mở, và mọi đồng nghiệp nhớ mật khẩu của mình vẫn vào được sáng thứ Hai.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'by-hour', label: L('Logins by hour', 'Đăng nhập theo giờ'), command: 'portal-log summary --since "Sun 21:00" --by hour', run: byHour },
    { id: 'by-account', label: L('Failures by account', 'Lần sai theo tài khoản'), command: 'portal-log failures --by account | head', run: byAccount },
    { id: 'by-address', label: L('Attempts by address', 'Lần thử theo địa chỉ'), command: 'portal-log attempts --by address | head', run: byAddress },
    { id: 'successes', label: L('Successful logins from new devices', 'Đăng nhập thành công từ thiết bị mới'), command: 'portal-log logins --result ok --new-device', run: successes },
    { id: 'settings', label: L('Login protection settings', 'Thiết lập bảo vệ đăng nhập'), command: 'portal-ctl settings show login', run: settings },
    { id: 'audit', label: L('Test the stored hashes against three common patterns', 'Thử các hash đã lưu với ba khuôn mẫu phổ biến'), command: 'portal-ctl audit-passwords --candidates season,brand,welcome', run: auditPasswords },
    { id: 'monday', label: L('A normal Monday morning', 'Một sáng thứ Hai bình thường'), command: 'portal-log summary --staff --monday', run: lastMonday },
  ],
  fixes: [
    { id: 'lockout-3', label: L('Lock an account after 3 failed attempts instead of 10', 'Khoá tài khoản sau 3 lần sai thay vì 10') },
    { id: 'block-address', label: L(`Block the busiest address, \`${sprayAddress(0)}\``, `Chặn địa chỉ hoạt động nhiều nhất, \`${sprayAddress(0)}\``) },
    { id: 'per-address-limit', label: L('Allow at most 5 login attempts per minute and address', 'Cho phép tối đa 5 lần đăng nhập mỗi phút cho một địa chỉ') },
    { id: 'rotate-passwords', label: L('Make everyone change their password now, and every 90 days', 'Bắt mọi người đổi mật khẩu ngay, và cứ 90 ngày một lần') },
    { id: 'mfa-admins', label: L('Require a second factor for the four administrators', 'Bắt buộc yếu tố thứ hai cho bốn quản trị viên') },
    {
      id: 'layered',
      label: L('Ban common passwords, count failures across all accounts, and ask new devices for a second factor', 'Cấm mật khẩu phổ biến, đếm lần sai trên mọi tài khoản, và yêu cầu thiết bị mới có yếu tố thứ hai'),
      detail: L('Accounts whose password is on the list choose a new one at their next login.', 'Tài khoản có mật khẩu nằm trong danh sách phải chọn mật khẩu mới ở lần đăng nhập kế tiếp.'),
    },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as SprayFix] ?? same('—') };
  },
  hints: [
    L('Look at the failures per account, then per address. What is the highest number in each, and would any limit you could live with catch it?', 'Hãy xem số lần sai theo tài khoản, rồi theo địa chỉ. Con số lớn nhất ở mỗi bên là bao nhiêu, và có giới hạn nào bạn chấp nhận được mà bắt nổi nó không?'),
    L('Compare the hours. At night over 150 different accounts fail every hour. That number is only visible if you count accounts, not attempts per account.', 'So sánh các giờ với nhau. Ban đêm, mỗi giờ có hơn 150 tài khoản khác nhau đăng nhập sai. Chỉ thấy con số đó nếu bạn đếm số tài khoản, chứ không phải số lần thử của từng tài khoản.'),
    L('Eleven people chose a password that satisfies every composition rule and that a stranger can guess in three tries. What would have refused it, and what would have made it useless on its own?', 'Mười một người đã chọn mật khẩu thoả mọi quy tắc thành phần mà người lạ đoán ra sau ba lần thử. Điều gì có thể từ chối nó, và điều gì khiến chỉ mình nó là vô dụng?'),
  ],
  solution: L(
    `This is **password spraying**: few passwords, many accounts, the reverse of a brute-force attack. Three rounds of ${ACCOUNTS} attempts, one every 23 seconds from ${SPRAY_ADDRESSES} addresses, stay under every limit that counts per account or per address. Tightening those limits only hits the staff, who really do mistype and really do share one office address. What gives the night away is the number of **different** accounts failing, so count that, from unfamiliar devices, and slow those down when it jumps. Then remove the reason it works: compare new passwords with a list of leaked and expected ones (the company name, seasons, years) instead of demanding symbols. And make a password insufficient: a second factor for new devices, best a passkey, turns a right guess into nothing. The eleven accounts still need the usual treatment: end their sessions, reset the passwords, and check what was read.`,
    `Đây là **password spraying**: ít mật khẩu, nhiều tài khoản, ngược với tấn công brute-force. Ba vòng, mỗi vòng ${ACCOUNTS} lần thử, cứ 23 giây một lần từ ${SPRAY_ADDRESSES} địa chỉ, nằm dưới mọi giới hạn đếm theo tài khoản hay theo địa chỉ. Siết các giới hạn đó chỉ làm khổ nhân viên, những người thật sự gõ sai và thật sự dùng chung một địa chỉ văn phòng. Thứ làm lộ đêm đó là số tài khoản **khác nhau** đăng nhập sai, nên hãy đếm con số ấy, với thiết bị lạ, và hãm chúng lại khi nó tăng vọt. Rồi loại bỏ lý do khiến đòn này hiệu quả: so mật khẩu mới với danh sách mật khẩu đã lộ và dễ đoán (tên công ty, mùa, năm) thay vì đòi thêm ký hiệu. Và khiến mật khẩu không còn đủ để vào: yếu tố thứ hai cho thiết bị mới, tốt nhất là passkey, biến một lần đoán đúng thành vô nghĩa. Mười một tài khoản kia vẫn cần xử lý như thường lệ: kết thúc phiên đăng nhập, đặt lại mật khẩu, và kiểm tra xem những gì đã bị đọc.`,
  ),
};
