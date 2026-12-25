import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { codesValidAtOnce, evenChanceAfter, guessChance, percent } from './totp';

/**
 * Challenge: an account with a second factor was opened with a correct code,
 * and nobody was phished. The limit of five wrong codes counts per sign-in
 * session, and a new session costs the attacker nothing.
 */

const VICTIM = 'linh@paperboat.example';
const ADDRESSES = 412;
/** What the botnet manages while staying polite enough not to be noticed. */
const GUESSES_PER_SECOND = 10;
const NIGHT_SECONDS = 8 * 3600;
/** A chance per night and account that the owner of the shop is willing to accept. */
export const ACCEPTABLE = 0.001;

export type CodeFix = 'three-per-session' | 'eight-digits' | 'zero-window' | 'block-addresses' | 'new-password' | 'per-account';

export interface CodeCheck {
  countPer: 'session' | 'account';
  maxFailures: number;
  window: number;
  digits: 6 | 8;
  blockedAddresses: number;
  passwordsChanged: string[];
}

export function checkAfter(fix?: string): CodeCheck {
  const now: CodeCheck = { countPer: 'session', maxFailures: 5, window: 1, digits: 6, blockedAddresses: 0, passwordsChanged: [] };
  switch (fix) {
    case 'three-per-session':
      return { ...now, maxFailures: 3 };
    case 'eight-digits':
      return { ...now, digits: 8 };
    case 'zero-window':
      return { ...now, window: 0 };
    case 'block-addresses':
      return { ...now, blockedAddresses: ADDRESSES };
    case 'new-password':
      return { ...now, passwordsChanged: [VICTIM] };
    case 'per-account':
      return { ...now, countPer: 'account', maxFailures: 10 };
    default:
      return now;
  }
}

export interface NightResult {
  /** Guesses the attacker gets against one account in one night. */
  guesses: number;
  chance: number;
  /** Phones already enrolled show six digits and need a little tolerance. */
  customersGetIn: boolean;
}

export function judgeNight(check: CodeCheck): NightResult {
  // A counter that starts again with every session limits nothing but the number of guesses per session.
  const guesses = check.countPer === 'session' ? GUESSES_PER_SECOND * NIGHT_SECONDS : check.maxFailures;
  return { guesses, chance: guessChance(guesses, check.window, check.digits), customersGetIn: check.digits === 6 && check.window >= 1 };
}

const thousands = (value: number, locale: 'en-US' | 'de-DE') => value.toLocaleString(locale);

function run(fix?: string): Trace {
  const check = checkAfter(fix);
  const night = judgeNight(check);
  const target = check.passwordsChanged.includes(VICTIM) ? 'minh@paperboat.example' : VICTIM;
  const t = traceBuilder({
    id: fix ? `hacking-right-code-${fix}` : 'hacking-right-code',
    title: L('Eight hours in front of the code field', 'Tám giờ trước ô nhập mã'),
    nodes: [
      { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L(`${ADDRESSES} addresses`, `${ADDRESSES} địa chỉ`), position: { x: 0, y: 0 } },
      { id: 'customer', kind: 'client', label: L('Customer', 'Khách hàng'), caption: target, position: { x: 0, y: 220 } },
      { id: 'server', kind: 'service', label: L('Sign-in server', 'Máy chủ đăng nhập'), caption: 'login.paperboat.example', position: { x: 360, y: 110 } },
    ],
    links: [
      { id: 'attacker-server', a: 'attacker', b: 'server', label: 'HTTPS' },
      { id: 'customer-server', a: 'customer', b: 'server', label: 'HTTPS' },
    ],
    lanes: ['attacker', 'customer', 'server'],
  });
  t.phase(L('Sunday, 22:00', 'Chủ nhật, 22:00'));
  if (check.blockedAddresses > 0) t.hop('attacker', 'server', { status: 'dropped', title: { en: `${check.blockedAddresses} addresses blocked`, vi: `${check.blockedAddresses} địa chỉ bị chặn` }, detail: L('The next few hundred are rented within the hour.', 'Trong vòng một giờ, vài trăm địa chỉ khác đã được thuê.') });
  t.hop('attacker', 'server', { title: L('The right password', 'Đúng mật khẩu'), detail: L(`Taken from the leak of another site. ${check.passwordsChanged.length > 0 ? 'It no longer works for Linh, but it does for the next name on the list.' : 'Only the second factor is left.'}`, `Lấy từ vụ lộ dữ liệu của một trang khác. ${check.passwordsChanged.length > 0 ? 'Với Linh thì nó hết dùng được, nhưng với cái tên kế tiếp trong danh sách thì vẫn đúng.' : 'Chỉ còn lại yếu tố thứ hai.'}`) });
  t.hop('attacker', 'server', { title: { en: `${check.maxFailures} wrong codes`, vi: `${check.maxFailures} mã sai` }, detail: L('Any six digits. One of them will be right some day.', 'Sáu chữ số bất kỳ. Rồi sẽ có lúc trúng.') });
  t.local('server', check.countPer === 'session'
    ? { status: 'error', title: L('Session ended, counter back to zero', 'Kết thúc phiên, bộ đếm về 0'), detail: L('"Too many attempts, please sign in again." So the attacker signs in again.', '"Thử quá nhiều lần, vui lòng đăng nhập lại." Thế là kẻ tấn công đăng nhập lại.') }
    : { status: 'success', title: L('The account pauses the code check', 'Tài khoản tạm dừng việc kiểm tra mã'), detail: L('The counter belongs to the account. A new session, another address or another browser changes nothing. The owner gets a message, because somebody knows the password.', 'Bộ đếm thuộc về tài khoản. Phiên mới, địa chỉ khác hay trình duyệt khác đều không thay đổi được gì. Chủ tài khoản nhận được thông báo, vì có kẻ đang biết mật khẩu.') });
  t.phase(L('Monday, 06:00', 'Thứ Hai, 06:00'));
  t.local('server', {
    status: night.chance <= ACCEPTABLE ? 'success' : 'error',
    title: { en: `${thousands(night.guesses, 'en-US')} guesses, chance ${percent(night.chance)}`, vi: `${thousands(night.guesses, 'de-DE')} lần đoán, xác suất ${percent(night.chance)}` },
    detail: L(`With ${codesValidAtOnce(check.window)} valid codes at any moment. For one account and one night.`, `Với ${codesValidAtOnce(check.window)} mã hợp lệ ở mọi thời điểm. Tính cho một tài khoản và một đêm.`),
  });
  t.hop('customer', 'server', { status: night.customersGetIn ? 'success' : 'error', title: L('Customers sign in with their codes', 'Khách hàng đăng nhập bằng mã của mình'), detail: night.customersGetIn ? L('Same app, same six digits, as before.', 'Vẫn ứng dụng đó, vẫn sáu chữ số như trước.') : check.digits === 8 ? L('Their apps go on showing six digits. Every single customer would have to set up the second factor again.', 'Ứng dụng của họ vẫn chỉ hiện sáu chữ số. Từng khách hàng một sẽ phải cài đặt lại yếu tố thứ hai.') : L('Whoever types a code shortly before the step ends is refused, and so is everyone with a slightly wrong clock.', 'Ai gõ mã ngay trước khi hết bước sẽ bị từ chối, và ai có đồng hồ lệch một chút cũng vậy.') });

  const ok = night.chance <= ACCEPTABLE && night.customersGetIn;
  return t.build({ ok, code: ok ? 'limited' : night.chance > ACCEPTABLE ? 'guessable' : 'customers-locked-out', summary: { en: `Chance per account and night: ${percent(night.chance)} · customers get in ${night.customersGetIn ? '✓' : '✗'}`, vi: `Xác suất mỗi tài khoản mỗi đêm: ${percent(night.chance)} · khách hàng vào được ${night.customersGetIn ? '✓' : '✗'}` } }, { ...night });
}

// --- Diagnostics, computed from the check as it stands ------------------------

const now = checkAfter();
const hit = evenChanceAfter(now.window);
const clock = (guess: number): string => {
  const seconds = Math.floor(guess / GUESSES_PER_SECOND);
  const hour = (22 + Math.floor(seconds / 3600)) % 24;
  return `${String(hour).padStart(2, '0')}:${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}`;
};

function signIn(): string {
  return [`account    ${VICTIM}`, `time       Mon ${clock(hit)}`, 'password   correct, first try', 'code       correct', 'address    203.0.113.61 (never seen before)', 'referrer   https://login.paperboat.example/code', '', 'recovery used: no    factor changed: no    push sent: none'].join('\n');
}

function failures(): string {
  const sessions = Math.ceil(hit / now.maxFailures);
  return [`wrong codes for ${VICTIM}, Sun 22:00 to Mon ${clock(hit)}`, `  total                   ${hit}`, `  sessions                ${sessions}`, `  most in one session     ${now.maxFailures}`, `  addresses               ${ADDRESSES}`, `  most from one address   ${Math.ceil(hit / ADDRESSES)}`].join('\n');
}

const settings = () => ['totp:', `  digits: ${now.digits}`, '  period: 30', `  window: ${now.window}        # steps on either side`, '  reuse:  refused', 'limits:', `  max_failures: ${now.maxFailures}`, `  counted_per:  ${now.countPer}`, '  on_limit:     end session'].join('\n');

function odds(): string {
  const rows = [now.maxFailures, 100, 10_000, 100_000, hit].map((guesses) => `${String(guesses).padStart(9)}  ${percent(guessChance(guesses, now.window)).padStart(7)}`);
  return [`${codesValidAtOnce(now.window)} codes valid at any moment, ${now.digits} digits`, '  guesses   chance', ...rows].join('\n');
}

const interview = () => ['Mails opened since Friday: 4, links clicked: 0', 'Pages visited with a sign-in form: 0', 'Phone with the customer all the time: yes', 'Password also used at: a forum that lost its user table in October'].join('\n');

const FEEDBACK: Record<CodeFix, LocalizedText> = {
  'three-per-session': L('Now the attacker opens a new session after three guesses instead of five. The number of guesses per night stays practically the same, because nothing counts across sessions.', 'Giờ kẻ tấn công mở phiên mới sau ba lần đoán thay vì năm. Số lần đoán mỗi đêm hầu như không đổi, vì không có gì được đếm xuyên qua các phiên.'),
  'eight-digits': L('A hundred times fewer hits, which sounds good and is still above the target, because the number of guesses is unlimited. And the apps already set up go on showing six digits, so every customer is locked out until they start over.', 'Số lần trúng giảm một trăm lần, nghe thì hay nhưng vẫn trên mức chấp nhận, vì số lần đoán không bị giới hạn. Hơn nữa, các ứng dụng đã cài vẫn chỉ hiện sáu chữ số, nên mọi khách hàng đều bị khoá tới khi cài lại từ đầu.'),
  'zero-window': L('One valid code instead of three cuts the chance to about a third. That is still far too much for one night, and the price is paid by honest people whose code arrives a second late.', 'Một mã hợp lệ thay vì ba thì xác suất giảm còn khoảng một phần ba. Chừng đó vẫn quá cao cho một đêm, còn cái giá thì do những người chính đáng có mã tới trễ một giây phải trả.'),
  'block-addresses': L(`There were ${ADDRESSES} addresses, each with a few hundred attempts. Tomorrow there will be ${ADDRESSES} others. Count what the attacker cannot exchange, and that is the account they want to open.`, `Đã có ${ADDRESSES} địa chỉ, mỗi địa chỉ vài trăm lần thử. Ngày mai sẽ là ${ADDRESSES} địa chỉ khác. Hãy đếm theo thứ mà kẻ tấn công không đổi được, tức là chính tài khoản chúng muốn mở.`),
  'new-password': L('Right for Linh, and it has to be done today. But the list has more names whose password is known, and their second factor can be guessed just the same.', 'Đúng với Linh, và phải làm ngay hôm nay. Nhưng trong danh sách còn nhiều cái tên khác đã bị lộ mật khẩu, và yếu tố thứ hai của họ vẫn đoán được y như vậy.'),
  'per-account': L('Ten wrong codes, then a pause that belongs to the account, whatever the session or the address. The chance drops to three in a hundred thousand. Tell the owner as well: a wrong code after a right password means that the password is known.', 'Mười mã sai, rồi tạm khoá theo tài khoản, bất kể phiên hay địa chỉ nào. Xác suất tụt xuống còn ba phần trăm nghìn. Hãy báo cho chủ tài khoản nữa: mã sai đi sau mật khẩu đúng nghĩa là mật khẩu đã lộ.'),
};

export const rightCodeWrongPerson: ChallengeDefinition = {
  brief: L(
    `Early on Monday morning somebody signed in as \`${VICTIM}\`, with the correct password and a correct code from the app. Linh was asleep, the phone was on the bedside table, and no suspicious message has turned up. The team is puzzled, because "after five wrong codes it is over".`,
    `Rạng sáng thứ Hai, có người đăng nhập dưới tên \`${VICTIM}\`, với đúng mật khẩu và đúng mã từ ứng dụng. Lúc đó Linh đang ngủ, điện thoại nằm trên bàn đầu giường, và không tìm thấy tin nhắn đáng ngờ nào. Cả nhóm không hiểu nổi, vì "sai năm mã là hết cơ hội".`,
  ),
  objective: L('Guessing opens an account with a chance of at most 0.1% per night, for every account, and customers go on using the app they have.', 'Việc đoán mò chỉ mở được một tài khoản với xác suất tối đa 0,1% mỗi đêm, với mọi tài khoản, và khách hàng vẫn dùng tiếp ứng dụng đang có.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'signin', label: L('The successful sign-in', 'Lần đăng nhập thành công'), command: `idp signins --user ${VICTIM} --last 1 --verbose`, run: signIn },
    { id: 'failures', label: L('Wrong codes during the night', 'Các mã sai trong đêm'), command: `idp failures --user ${VICTIM} --factor totp --summary`, run: failures },
    { id: 'settings', label: L('Settings of the code check', 'Cấu hình kiểm tra mã'), command: 'cat /etc/paperboat-login/second-factor.yaml', run: settings },
    { id: 'odds', label: L('What a number of guesses is worth', 'Chừng ấy lần đoán đáng giá bao nhiêu'), command: 'totp-odds --from-config', run: odds },
    { id: 'interview', label: L('What Linh remembers', 'Linh nhớ được gì'), command: 'ticket show 5120 --notes', run: interview },
  ],
  fixes: [
    { id: 'three-per-session', label: L('Allow three wrong codes per session instead of five', 'Cho phép ba mã sai mỗi phiên thay vì năm') },
    { id: 'eight-digits', label: L('Switch from six to eight digits', 'Chuyển từ sáu sang tám chữ số') },
    { id: 'zero-window', label: L('Accept only the code of the current 30 seconds', 'Chỉ chấp nhận mã của đúng 30 giây hiện tại') },
    { id: 'block-addresses', label: L(`Block the ${ADDRESSES} addresses of last night`, `Chặn ${ADDRESSES} địa chỉ của đêm qua`) },
    { id: 'new-password', label: L('Make Linh choose a new password and end all her sessions', 'Buộc Linh đổi mật khẩu mới và kết thúc mọi phiên của cô') },
    { id: 'per-account', label: L('Count wrong codes per account across all sessions, pause after ten, and notify the owner', 'Đếm mã sai theo tài khoản xuyên suốt mọi phiên, tạm khoá sau mười lần, và báo cho chủ tài khoản') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as CodeFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Nobody gave the code away. In what other way can somebody come to know six digits?', 'Không ai để lộ mã. Vậy còn cách nào khác để có được sáu chữ số?'),
    L('Look at the total of wrong codes and at the most in one session. Both numbers are true at the same time.', 'Hãy nhìn tổng số mã sai và số mã sai nhiều nhất trong một phiên. Cả hai con số đều đúng cùng một lúc.'),
    L('What does the counter belong to, and how much does it cost the attacker to get a new one?', 'Bộ đếm thuộc về cái gì, và kẻ tấn công tốn bao nhiêu để có một bộ đếm mới?'),
  ],
  solution: L(
    `The code was **guessed**. With one step of tolerance on either side, three of a million codes are valid at any moment, so after about ${thousands(hit, 'en-US')} guesses the chance is one half. Ten guesses a second get there in a single night. The limit of five was real but belonged to the **session**, and the attacker, who knew the password, opened a new session as often as they liked. RFC 4226 asks for exactly this: the limit must hold across sign-in sessions. NIST SP 800-63B sets an upper bound of 100 consecutive failures per account for an authenticator. Count per account, slow down early, notify the owner, and count across all accounts as well, because somebody who has many passwords spreads the guesses.`,
    `Mã đã bị **đoán trúng**. Với dung sai một bước ở mỗi bên, lúc nào cũng có ba trên một triệu mã hợp lệ, nên sau khoảng ${thousands(hit, 'de-DE')} lần đoán thì xác suất trúng là một nửa. Mười lần đoán mỗi giây thì chỉ một đêm là đủ. Giới hạn năm lần có thật, nhưng nó thuộc về **phiên**, mà kẻ tấn công đã biết mật khẩu thì mở phiên mới bao nhiêu lần tuỳ thích. RFC 4226 yêu cầu đúng điều này: giới hạn phải có hiệu lực xuyên suốt các phiên đăng nhập. NIST SP 800-63B đặt trần 100 lần sai liên tiếp trên mỗi tài khoản cho một phương tiện xác thực. Hãy đếm theo tài khoản, làm chậm lại từ sớm, báo cho chủ tài khoản, và đếm cả trên toàn bộ các tài khoản, vì kẻ có nhiều mật khẩu sẽ rải đều các lần đoán.`,
  ),
};
