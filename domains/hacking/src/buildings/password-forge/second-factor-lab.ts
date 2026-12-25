import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { alwaysAccepted, codesValidAtOnce, guessChance, percent, RFC_SECRET, totp, verify } from './totp';

/**
 * Lab: the rules around a second factor. Customers use codes from an app,
 * administrators may be asked for something stronger, and everyone loses a
 * phone sooner or later. The attacker takes whichever way is cheapest.
 */

type AdminFactor = 'totp' | 'push' | 'push-number' | 'passkey';
type Fallback = 'sms' | 'questions' | 'codes' | 'none';

interface Settings {
  window: number;
  remember: boolean;
  maxFailures: number;
  lockMinutes: number;
  admins: AdminFactor;
  fallback: Fallback;
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    window: Number(config.window),
    remember: config.remember === true,
    maxFailures: Math.max(1, Number(config.maxFailures)),
    lockMinutes: Math.max(1, Number(config.lockMinutes)),
    admins: pick(config.admins, ['totp', 'push', 'push-number', 'passkey'], 'totp'),
    fallback: pick(config.fallback, ['sms', 'questions', 'codes', 'none'], 'sms'),
  };
}

const TYPING_SECONDS = 10;
/** Clocks of 1,000 customer phones. */
const PHONES: { drift: number; count: number }[] = [
  { drift: 2, count: 930 },
  { drift: -15, count: 60 },
  { drift: 75, count: 10 },
];
const MONTH_MINUTES = 30 * 24 * 60;
export const CHANCE_LIMIT = 0.01;
export const PHONES_NEEDED = 980;
/** Mistyped codes in a row that an honest person manages on a bad day. */
const HONEST_TYPOS = 2;
export const LONGEST_LOCK = 120;

export interface FactorResult {
  phonesAccepted: number;
  guessesPerMonth: number;
  chance: number;
  replayWorks: boolean;
  honestLockedOut: boolean;
  adminByPush: boolean;
  adminByRelay: boolean;
  fallback: 'taken-over' | 'locked-out' | 'recovered';
}

export function judgeFactor(config: LabConfig): FactorResult {
  const settings = read(config);
  const guessesPerMonth = Math.floor((settings.maxFailures * MONTH_MINUTES) / settings.lockMinutes);
  const at = 1_234_567_890;
  const seen = totp(RFC_SECRET, at);
  return {
    phonesAccepted: PHONES.filter((phone) => alwaysAccepted(phone.drift, TYPING_SECONDS, settings.window)).reduce((sum, phone) => sum + phone.count, 0),
    guessesPerMonth,
    chance: guessChance(guessesPerMonth, settings.window),
    replayWorks: verify({ secret: RFC_SECRET, window: settings.window, ...(settings.remember ? { lastUsed: seen.counter } : {}) }, seen.code, at + 15).ok,
    honestLockedOut: settings.maxFailures <= HONEST_TYPOS || settings.lockMinutes > LONGEST_LOCK,
    adminByPush: settings.admins === 'push',
    adminByRelay: settings.admins !== 'passkey',
    fallback: settings.fallback === 'codes' ? 'recovered' : settings.fallback === 'none' ? 'locked-out' : 'taken-over',
  };
}

const ADMIN_LABEL: Record<AdminFactor, LocalizedText> = {
  totp: L('code from an app', 'mã từ ứng dụng'),
  push: L('push, tap Approve', 'push, bấm Đồng ý'),
  'push-number': L('push, type the number', 'push, gõ con số'),
  passkey: same('passkey'),
};

export const tuneSecondFactorLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Make the second factor hold against every attack of the month, and let the honest users in.', 'Làm sao để yếu tố thứ hai đứng vững trước mọi đòn tấn công trong tháng, mà người dùng chính đáng vẫn vào được.'),
  brief: L(
    `The attacker already has a list of correct passwords, so only the second factor is left. This month they guess codes around the clock, reuse one they have seen, send push notifications at three in the morning, run a page in the middle, and claim to have lost a phone. At the same time ${PHONES.reduce((sum, phone) => sum + phone.count, 0).toLocaleString('en-US')} customers sign in, some with a clock that is wrong, some with clumsy fingers, and one who really has lost the phone.`,
    `Kẻ tấn công đã có sẵn danh sách mật khẩu đúng, nên chỉ còn lại yếu tố thứ hai. Tháng này chúng đoán mã suốt ngày đêm, dùng lại một mã nhìn trộm được, gửi thông báo push lúc ba giờ sáng, dựng một trang đứng giữa, và khai là bị mất điện thoại. Cùng lúc đó có ${PHONES.reduce((sum, phone) => sum + phone.count, 0).toLocaleString('de-DE')} khách hàng đăng nhập, người thì đồng hồ sai, người thì gõ nhầm, và có một người mất điện thoại thật.`,
  ),
  params: [
    { id: 'window', kind: 'number', label: L('Time steps accepted on either side', 'Số bước thời gian chấp nhận ở mỗi bên'), help: L('One step is 30 seconds.', 'Mỗi bước là 30 giây.'), min: 0, max: 10, step: 1, default: 0 },
    { id: 'remember', kind: 'toggle', label: L('Remember the last step used and refuse it', 'Nhớ bước đã dùng gần nhất và từ chối dùng lại'), default: false },
    { id: 'maxFailures', kind: 'number', label: L('Wrong codes per account before a pause', 'Số mã sai mỗi tài khoản trước khi tạm khoá'), min: 1, max: 100, step: 1, default: 100 },
    { id: 'lockMinutes', kind: 'number', label: L('Length of the pause', 'Thời gian tạm khoá'), min: 5, max: 1440, step: 5, unit: 'min', default: 5 },
    {
      id: 'admins',
      kind: 'select',
      label: L('Administrators confirm with', 'Quản trị viên xác nhận bằng'),
      options: (['totp', 'push', 'push-number', 'passkey'] as const).map((value) => ({ value, label: ADMIN_LABEL[value] })),
      default: 'push',
    },
    {
      id: 'fallback',
      kind: 'select',
      label: L('Whoever has lost the phone', 'Ai bị mất điện thoại thì'),
      options: [
        { value: 'sms', label: L('gets a code by text message', 'nhận mã qua tin nhắn SMS') },
        { value: 'questions', label: L('calls the help desk and answers three questions', 'gọi bộ phận hỗ trợ và trả lời ba câu hỏi') },
        { value: 'codes', label: L('uses a printed one-time recovery code, and is notified', 'dùng mã khôi phục một lần đã in ra, và được thông báo') },
        { value: 'none', label: L('cannot sign in any more', 'không đăng nhập được nữa') },
      ],
      default: 'sms',
    },
  ],
  simulate(config) {
    const settings = read(config);
    const result = judgeFactor(config);
    const t = traceBuilder({
      id: 'hacking-tune-second-factor',
      title: L('One month in front of the sign-in page', 'Một tháng trước trang đăng nhập'),
      nodes: [
        { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L('knows the passwords', 'đã biết mật khẩu'), position: { x: 0, y: 0 } },
        { id: 'customer', kind: 'client', label: L('Customers', 'Khách hàng'), position: { x: 0, y: 240 } },
        { id: 'server', kind: 'service', label: L('Sign-in server', 'Máy chủ đăng nhập'), caption: 'login.paperboat.example', position: { x: 330, y: 120 } },
        { id: 'admin', kind: 'client', label: L('Administrator', 'Quản trị viên'), caption: ADMIN_LABEL[settings.admins], position: { x: 660, y: 0 } },
        { id: 'desk', kind: 'service', label: L('Account recovery', 'Khôi phục tài khoản'), position: { x: 660, y: 240 } },
      ],
      links: [
        { id: 'attacker-server', a: 'attacker', b: 'server', label: 'HTTPS' },
        { id: 'customer-server', a: 'customer', b: 'server', label: 'HTTPS' },
        { id: 'server-admin', a: 'server', b: 'admin', label: L('confirm', 'xác nhận') },
        { id: 'server-desk', a: 'server', b: 'desk' },
      ],
      lanes: ['attacker', 'customer', 'server', 'admin', 'desk'],
    });
    t.phase(L('Ordinary sign-ins', 'Đăng nhập bình thường'));
    t.hop('customer', 'server', {
      status: result.phonesAccepted >= PHONES_NEEDED ? 'success' : 'error',
      title: { en: `${result.phonesAccepted} of 1,000 phones get in at any moment`, vi: `${result.phonesAccepted}/1.000 điện thoại vào được ở mọi thời điểm` },
      detail: settings.window === 0 ? L('Without tolerance, a code that is typed just before the step ends is already wrong on arrival, even if the clock is right.', 'Không có khoảng dung sai thì mã gõ ngay trước khi hết bước sẽ thành sai khi tới nơi, dù đồng hồ đúng.') : L('Clock error and typing time together have to fit into the window.', 'Độ lệch đồng hồ cộng với thời gian gõ phải nằm gọn trong cửa sổ.'),
      state: [{ id: 'phones', nodeId: 'server', title: L('Clocks of the phones', 'Đồng hồ của các điện thoại'), columns: [L('off by', 'lệch'), L('phones', 'số máy'), L('accepted', 'chấp nhận')], rows: PHONES.map((phone) => [`${phone.drift} s`, String(phone.count), alwaysAccepted(phone.drift, TYPING_SECONDS, settings.window) ? L('always', 'luôn luôn') : L('not always', 'không phải lúc nào cũng được')]) }],
    });
    t.hop('customer', 'server', { status: result.honestLockedOut ? 'error' : 'success', title: L('Two typing mistakes, then the right code', 'Gõ nhầm hai lần, rồi gõ đúng'), detail: settings.maxFailures <= HONEST_TYPOS ? L('Locked before the third attempt.', 'Bị khoá trước cả lần thử thứ ba.') : settings.lockMinutes > LONGEST_LOCK ? L(`The attacker can trigger the pause at will, with nothing but the password. The owner of the account then waits ${settings.lockMinutes} minutes each time.`, `Kẻ tấn công kích hoạt việc tạm khoá lúc nào cũng được, chỉ cần có mật khẩu. Mỗi lần như vậy chủ tài khoản phải chờ ${settings.lockMinutes} phút.`) : L('No problem.', 'Không vấn đề gì.') });

    t.phase(L('Guessing', 'Đoán mã'));
    t.hop('attacker', 'server', {
      status: result.chance <= CHANCE_LIMIT ? 'success' : 'error',
      title: { en: `${result.guessesPerMonth} guesses a month: ${percent(result.chance)}`, vi: `${result.guessesPerMonth} lần đoán mỗi tháng: ${percent(result.chance)}` },
      detail: L(`${codesValidAtOnce(settings.window)} of 1,000,000 codes are valid at any moment. The limit allows ${settings.maxFailures} wrong ones every ${settings.lockMinutes} minutes. The result is the chance to open one given account within a month.`, `Lúc nào cũng có ${codesValidAtOnce(settings.window)} trên 1.000.000 mã hợp lệ. Giới hạn cho phép ${settings.maxFailures} mã sai mỗi ${settings.lockMinutes} phút. Kết quả là xác suất mở được một tài khoản cụ thể trong vòng một tháng.`),
    });
    t.hop('attacker', 'server', { status: result.replayWorks ? 'error' : 'success', title: L('A code seen over a shoulder, 15 seconds old', 'Một mã nhìn trộm qua vai, đã 15 giây tuổi'), detail: result.replayWorks ? L('Still inside the time window, so it counts a second time.', 'Vẫn nằm trong cửa sổ thời gian, nên được tính thêm lần nữa.') : L('The server remembers that this step has been used.', 'Máy chủ nhớ rằng bước này đã được dùng.') });

    t.phase(L('The administrator', 'Quản trị viên'));
    t.hop('server', 'admin', { status: result.adminByPush ? 'error' : 'success', title: L('Sign-in attempts at three in the morning', 'Những lần thử đăng nhập lúc ba giờ sáng'), detail: result.adminByPush ? L('After the thirtieth notification a tired thumb presses Approve.', 'Sau thông báo thứ ba mươi, một ngón tay mệt mỏi bấm Đồng ý.') : settings.admins === 'push-number' ? L('The app asks for the number on the sign-in page, and the administrator has no such page in front of them.', 'Ứng dụng hỏi con số trên trang đăng nhập, mà trước mặt quản trị viên không có trang nào như thế.') : L('There is no Approve button to press.', 'Không có nút Đồng ý nào để mà bấm.') });
    t.hop('attacker', 'server', { status: result.adminByRelay ? 'error' : 'success', title: L('A page in the middle asks the administrator to sign in', 'Một trang đứng giữa mời quản trị viên đăng nhập'), detail: result.adminByRelay ? L('Password and confirmation are passed on within seconds. Whether it is a code, a tap or a number makes no difference, because the page shows what the real page shows.', 'Mật khẩu và lời xác nhận được chuyển tiếp trong vài giây. Là mã, là cú bấm hay là con số đều như nhau, vì trang này hiện đúng những gì trang thật hiện.') : L('The browser compares the address and offers no passkey.', 'Trình duyệt so địa chỉ và không đưa ra passkey nào.') });

    t.phase(L('"I have lost my phone"', '"Tôi bị mất điện thoại"'));
    t.hop('server', 'desk', {
      status: result.fallback === 'recovered' ? 'success' : 'error',
      title: result.fallback === 'recovered' ? L('Only the owner gets back in', 'Chỉ chủ tài khoản vào lại được') : result.fallback === 'locked-out' ? L('The owner is locked out for good', 'Chủ tài khoản bị khoá vĩnh viễn') : L('The attacker takes this way', 'Kẻ tấn công đi lối này'),
      detail: {
        sms: L('The attacker persuades the mobile operator to move the number to another SIM card. The code arrives on their phone.', 'Kẻ tấn công thuyết phục nhà mạng chuyển số sang một SIM khác. Mã về thẳng điện thoại của chúng.'),
        questions: L('Date of birth, last order, postcode: all of it was in an earlier leak, and the voice on the phone is friendly.', 'Ngày sinh, đơn hàng gần nhất, mã bưu chính: tất cả đều có trong một vụ lộ dữ liệu trước đó, và giọng nói qua điện thoại rất thân thiện.'),
        codes: L('The attacker has no code. The customer finds the sheet, uses one, receives a message about it and sets up the new phone.', 'Kẻ tấn công không có mã. Khách hàng tìm thấy tờ giấy, dùng một mã, nhận được thông báo về việc đó rồi cài đặt điện thoại mới.'),
        none: L('Nobody gets in, the customer included. Within a week somebody will switch the second factor off for them by hand.', 'Không ai vào được, kể cả khách hàng. Trong vòng một tuần, thế nào cũng có người tắt hộ họ yếu tố thứ hai bằng tay.'),
      }[settings.fallback],
    });

    const ok = result.phonesAccepted >= PHONES_NEEDED && !result.honestLockedOut && result.chance <= CHANCE_LIMIT && !result.replayWorks && !result.adminByPush && !result.adminByRelay && result.fallback === 'recovered';
    return t.build({ ok, code: ok ? 'holds' : 'gives-way', summary: L(`Chance to guess an account in a month: ${percent(result.chance)}. Phones that always get in: ${result.phonesAccepted} of 1,000.`, `Xác suất đoán trúng một tài khoản trong tháng: ${percent(result.chance)}. Điện thoại luôn vào được: ${result.phonesAccepted}/1.000.`) }, { ...result });
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'phones', label: L(`At least ${PHONES_NEEDED} of 1,000 phones get in at any moment`, `Ít nhất ${PHONES_NEEDED}/1.000 điện thoại vào được ở mọi thời điểm`), passed: Number(facts.phonesAccepted) >= PHONES_NEEDED, detail: same(String(facts.phonesAccepted)) },
      { id: 'guessing', label: L('Guessing opens an account in a month with a chance of at most 1%', 'Đoán mò mở được một tài khoản trong tháng với xác suất tối đa 1%'), passed: Number(facts.chance) <= CHANCE_LIMIT, detail: same(percent(Number(facts.chance))) },
      { id: 'honest', label: L(`Two typing mistakes are forgiven, and no pause is longer than ${LONGEST_LOCK} minutes`, `Tha thứ cho hai lần gõ nhầm, và không lần tạm khoá nào quá ${LONGEST_LOCK} phút`), passed: facts.honestLockedOut === false },
      { id: 'replay', label: L('A code that was seen cannot be used again', 'Mã đã bị nhìn thấy không dùng lại được'), passed: facts.replayWorks === false },
      { id: 'admins', label: L('Neither notifications at night nor a page in the middle open an administrator account', 'Thông báo giữa đêm hay trang đứng giữa đều không mở được tài khoản quản trị'), passed: facts.adminByPush === false && facts.adminByRelay === false },
      { id: 'recovery', label: L('After losing a phone, the owner gets in and the attacker does not', 'Khi mất điện thoại, chủ tài khoản vào được còn kẻ tấn công thì không'), passed: facts.fallback === 'recovered' },
    ];
  },
};
