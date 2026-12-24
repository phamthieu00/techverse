import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { bytesBcryptIgnores, DAY, guessesPerAccount, guessesPerSecond, humanCount, humanDuration, isSalted, number, schemeLabel, secondsToRank, utf8Bytes, verifyMiB, verifyMs, type Scheme } from './forge';

/**
 * Lab: replace Paperboat's MD5 column. The learner picks the hash, its cost
 * and the sign-up rules. The run then plays three days: customers choosing
 * passwords under those rules, Monday at nine, and the day the table is
 * stolen and attacked for a month.
 */

export const ACCOUNTS = 40_000;
export const RIG_GPUS = 8;
export const ATTACK_DAYS = 30;
/** Shares are rounded to whole percents, so this means "none of the habits below". */
export const MAX_CRACKED_SHARE = 0.01;

export const PEAK_LOGINS = 90;
export const PEAK_SECONDS = 600;
export const CORES = 24;
export const MEMORY_MIB = 4_096;
export const MAX_WAIT_SECONDS = 1;

/** Guess number of the shop owner's password: predictable enough to be worth a rig of its own. */
export const OWNER_RANK = 1.2e11;

/** Leaked-password collections hold roughly a billion entries: everything up to about this guess number. */
export const BREACH_LIST_LOG10 = 9;
/** Where people end up after their first choice was refused: not on any list, but still a pattern. */
const SECOND_CHOICE_LOG10 = 10.5;
/** People told to add characters repeat or count on, so each one multiplies the work by about three, not ninety. */
const LOG10_PER_PADDED_CHARACTER = 0.5;

export interface Habit {
  id: string;
  share: number;
  example: string;
  length: number;
  /** log10 of the guess number at which a cracking tool reaches this kind of password. */
  log10: number;
  label: LocalizedText;
}

/** A simplified population. The shape follows published cracking studies; the exact shares are an assumption. */
export const HABITS: Habit[] = [
  { id: 'top', share: 0.08, example: '123456', length: 6, log10: 3, label: L('the most popular ones', 'những mật khẩu phổ biến nhất') },
  { id: 'name', share: 0.22, example: 'minhanh99', length: 9, log10: 6.5, label: L('a name and two digits', 'một cái tên và hai chữ số') },
  { id: 'pattern', share: 0.25, example: 'Summer2026!', length: 11, log10: 8.5, label: L('word, year, symbol', 'từ, năm, ký hiệu') },
  { id: 'short', share: 0.2, example: 'Tr4v3l!k', length: 8, log10: 11.5, label: L('short but “complex”', 'ngắn nhưng “phức tạp”') },
  { id: 'phrase', share: 0.15, example: 'lantern river velvet oak', length: 24, log10: 16, label: L('several unrelated words', 'vài từ không liên quan') },
  { id: 'manager', share: 0.1, example: 'vT8#qLz2!mXw9@Rb', length: 16, log10: 28, label: L('a password manager', 'trình quản lý mật khẩu') },
];

export interface Policy {
  minLength: number;
  blocklist: boolean;
}

/** The guess number of a habit once the sign-up form has had its say. */
export function habitUnderPolicy(habit: Habit, policy: Policy): number {
  const padded = habit.log10 + Math.max(0, policy.minLength - habit.length) * LOG10_PER_PADDED_CHARACTER;
  return policy.blocklist && padded <= BREACH_LIST_LOG10 ? SECOND_CHOICE_LOG10 : padded;
}

export function crackedShare(scheme: Scheme, policy: Policy): number {
  const budget = Math.log10(guessesPerAccount(scheme, ACCOUNTS, ATTACK_DAYS, RIG_GPUS));
  const share = HABITS.filter((habit) => habitUnderPolicy(habit, policy) <= budget).reduce((sum, habit) => sum + habit.share, 0);
  return Math.round(share * 100) / 100;
}

export interface Peak {
  coresNeeded: number;
  memoryNeeded: number;
  /** Seconds the last customer of the peak waits before their password is even looked at. */
  waitSeconds: number;
  outOfMemory: boolean;
  ok: boolean;
}

export function mondayPeak(scheme: Scheme): Peak {
  const seconds = verifyMs(scheme) / 1000;
  const coresNeeded = PEAK_LOGINS * seconds;
  const running = Math.min(CORES, Math.max(1, Math.ceil(coresNeeded)));
  const memoryNeeded = running * verifyMiB(scheme);
  const capacity = CORES / seconds;
  const backlog = Math.max(0, PEAK_LOGINS - capacity) * PEAK_SECONDS;
  const waitSeconds = backlog / capacity;
  const outOfMemory = memoryNeeded > MEMORY_MIB;
  return { coresNeeded, memoryNeeded, waitSeconds, outOfMemory, ok: !outOfMemory && waitSeconds <= MAX_WAIT_SECONDS };
}

interface Candidate {
  id: string;
  password: string;
  /** Known to collections of leaked passwords. */
  leaked: boolean;
  weak: boolean;
}

export const SIGNUPS: Candidate[] = [
  { id: 'digits', password: '123456789012345', leaked: true, weak: true },
  { id: 'brand', password: 'Paperboat2026!', leaked: false, weak: true },
  { id: 'phrase', password: 'lantern river velvet oak', leaked: false, weak: false },
];

export function signUp(candidate: Candidate, policy: Policy): 'accepted' | 'too-short' | 'listed' {
  if ([...candidate.password].length < policy.minLength) return 'too-short';
  return policy.blocklist && candidate.leaked ? 'listed' : 'accepted';
}

/** 63 characters, which any site should accept. In UTF-8 it is a good deal longer than that. */
export const VIETNAMESE_PHRASE = 'đèn lồng bên dòng sông êm và chiếc thuyền giấy của bà ngoại tôi';

function readConfig(config: LabConfig): { scheme: Scheme; policy: Policy } {
  const int = (id: string, fallback: number) => Math.round(Number(config[id] ?? fallback) || fallback);
  const policy = { minLength: int('minLength', 8), blocklist: config.blocklist === true };
  switch (config.algorithm) {
    case 'sha256':
      return { scheme: { kind: 'sha256' }, policy };
    case 'bcrypt':
      return { scheme: { kind: 'bcrypt', cost: int('cost', 10) }, policy };
    case 'argon2id':
      return { scheme: { kind: 'argon2id', memoryMiB: int('memory', 19), passes: int('passes', 2) }, policy };
    default:
      return { scheme: { kind: 'md5' }, policy };
  }
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

export const tuneTheHashLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Choose how Paperboat stores passwords so that a month with ${RIG_GPUS} GPUs opens at most ${percent(MAX_CRACKED_SHARE)} of a stolen table, while Monday at nine still runs without a queue.`,
    `Chọn cách Paperboat lưu mật khẩu sao cho ${RIG_GPUS} GPU chạy suốt một tháng cũng chỉ mở được tối đa ${percent(MAX_CRACKED_SHARE)} bảng bị đánh cắp, mà chín giờ sáng thứ Hai vẫn không phải xếp hàng.`,
  ),
  brief: L(
    `The shop has \`${number(ACCOUNTS, 'en')}\` customers and stores plain MD5. Customers log in with a password and nothing else. The login servers have ${CORES} cores, and ${MEMORY_MIB / 1024} GiB set aside for hashing; on Monday mornings ${PEAK_LOGINS} people log in every second for ten minutes. Pick the hash and its cost, then the sign-up rules. Settings for the algorithms you did not choose are ignored. Guess rates and server times are rounded assumptions, explained in the lesson next door.`,
    `Shop có \`${number(ACCOUNTS, 'vi')}\` khách hàng và đang lưu MD5 trần. Khách đăng nhập chỉ bằng mật khẩu, không có gì khác. Các máy chủ đăng nhập có ${CORES} nhân, cùng ${MEMORY_MIB / 1024} GiB dành riêng cho việc hash; sáng thứ Hai, mỗi giây có ${PEAK_LOGINS} người đăng nhập, liên tục mười phút. Hãy chọn hash và chi phí của nó, rồi tới quy tắc đăng ký. Thiết lập của những thuật toán bạn không chọn sẽ được bỏ qua. Tốc độ đoán và thời gian trên máy chủ là các giả định đã làm tròn, giải thích trong bài lý thuyết.`,
  ),
  params: [
    {
      id: 'algorithm',
      kind: 'select',
      label: L('Algorithm', 'Thuật toán'),
      options: [
        { value: 'md5', label: L('MD5, no salt (today)', 'MD5, không salt (hiện tại)') },
        { value: 'sha256', label: L('SHA-256 with a salt per account', 'SHA-256, mỗi tài khoản một salt') },
        { value: 'bcrypt', label: same('bcrypt') },
        { value: 'argon2id', label: same('Argon2id') },
      ],
      default: 'md5',
    },
    { id: 'cost', kind: 'number', label: L('bcrypt cost', 'Cost của bcrypt'), help: L('Each step doubles the work, for you and for the attacker.', 'Mỗi nấc làm khối lượng công việc tăng gấp đôi, cho cả bạn lẫn kẻ tấn công.'), min: 5, max: 15, step: 1, default: 10 },
    { id: 'memory', kind: 'number', label: L('Argon2id memory', 'Bộ nhớ của Argon2id'), help: L('Held for the whole check, once per login in progress.', 'Bị giữ suốt lần kiểm tra, cho mỗi lượt đăng nhập đang xử lý.'), min: 7, max: 256, step: 1, unit: 'MiB', default: 19 },
    { id: 'passes', kind: 'number', label: L('Argon2id passes', 'Số lượt của Argon2id'), min: 1, max: 5, step: 1, default: 2 },
    { id: 'minLength', kind: 'number', label: L('Minimum password length', 'Độ dài mật khẩu tối thiểu'), help: L('Counted in characters, not bytes.', 'Tính theo ký tự, không phải byte.'), min: 6, max: 30, step: 1, default: 8 },
    { id: 'blocklist', kind: 'toggle', label: L('Refuse passwords found in known leaks', 'Từ chối mật khẩu đã có trong các vụ lộ dữ liệu'), default: false },
  ],
  simulate(config) {
    const { scheme, policy } = readConfig(config);
    const name = schemeLabel(scheme);
    const peak = mondayPeak(scheme);
    const share = crackedShare(scheme, policy);
    const budget = guessesPerAccount(scheme, ACCOUNTS, ATTACK_DAYS, RIG_GPUS);
    const ownerSeconds = secondsToRank(scheme, OWNER_RANK, 1, RIG_GPUS);
    const ownerSafe = ownerSeconds > ATTACK_DAYS * DAY;
    const verify = humanDuration(verifyMs(scheme) / 1000);

    const t = traceBuilder({
      id: 'hacking-tune-the-hash',
      title: L('Sign-up, Monday morning and the leak', 'Đăng ký, sáng thứ Hai và vụ rò rỉ'),
      nodes: [
        { id: 'customers', kind: 'client', label: L('Customers', 'Khách hàng'), caption: L('40,000 accounts', '40.000 tài khoản'), position: { x: 0, y: 110 } },
        { id: 'login', kind: 'server', label: L('Login servers', 'Máy chủ đăng nhập'), caption: L('24 cores, 4 GiB', '24 nhân, 4 GiB'), position: { x: 260, y: 110 } },
        { id: 'db', kind: 'database', label: L('Customer table', 'Bảng khách hàng'), caption: name, position: { x: 520, y: 110 } },
        { id: 'rig', kind: 'process', label: L('Cracking rig', 'Dàn máy bẻ khoá'), caption: L('8 GPUs, 30 days', '8 GPU, 30 ngày'), position: { x: 780, y: 110 } },
      ],
      links: [
        { id: 'customers-login', a: 'customers', b: 'login', label: 'HTTPS' },
        { id: 'login-db', a: 'login', b: 'db', label: 'SQL' },
        { id: 'db-rig', a: 'db', b: 'rig', label: L('stolen copy', 'bản bị đánh cắp') },
      ],
    });

    t.phase(L('Sign-up', 'Đăng ký'));
    const facts: Record<string, string | number | boolean> = {};
    for (const candidate of SIGNUPS) {
      const verdict = signUp(candidate, policy);
      facts[`signup-${candidate.id}`] = verdict;
      const good = (verdict === 'accepted') !== candidate.weak;
      const length = [...candidate.password].length;
      t.hop('customers', 'login', {
        status: good ? 'success' : 'error',
        title: L(`\`${candidate.password}\`: ${verdict === 'accepted' ? 'accepted' : 'refused'}`, `\`${candidate.password}\`: ${verdict === 'accepted' ? 'được nhận' : 'bị từ chối'}`),
        detail:
          verdict === 'too-short'
            ? L(`${length} characters, and the form asks for ${policy.minLength}.`, `${length} ký tự, trong khi form yêu cầu ${policy.minLength}.`)
            : verdict === 'listed'
              ? L('Long enough, but it is in every collection of leaked passwords. The form says so and asks for another.', 'Đủ dài, nhưng có mặt trong mọi bộ sưu tập mật khẩu bị lộ. Form nói rõ điều đó và yêu cầu chọn cái khác.')
              : candidate.weak
                ? L(
                    candidate.leaked ? 'Fifteen characters, and still one of the first things any attacker tries.' : 'The shop name, the year and a symbol: 14 characters, a pattern an attacker tries early. For a password that is the only factor, NIST asks for at least 15.',
                    candidate.leaked ? 'Mười lăm ký tự, mà vẫn là một trong những thứ đầu tiên kẻ tấn công thử.' : 'Tên shop, năm và một ký hiệu: 14 ký tự, đúng khuôn mẫu mà kẻ tấn công thử từ sớm. Khi mật khẩu là yếu tố duy nhất, NIST yêu cầu ít nhất 15.',
                  )
                : L('Four unrelated words: easy to remember, and far down any guessing order.', 'Bốn từ không liên quan: dễ nhớ, và nằm rất xa trong mọi thứ tự đoán.'),
      });
    }
    if (scheme.kind === 'bcrypt') {
      const lost = bytesBcryptIgnores(VIETNAMESE_PHRASE);
      t.local('login', {
        title: L('bcrypt stops reading after 72 bytes', 'bcrypt chỉ đọc 72 byte đầu'),
        detail: {
          en: `“${VIETNAMESE_PHRASE}” has ${[...VIETNAMESE_PHRASE].length} characters but ${utf8Bytes(VIETNAMESE_PHRASE)} bytes in UTF-8, so the last ${lost} bytes would be ignored. Refuse input over 72 bytes with a clear message rather than cutting it silently. Argon2id has no such limit.`,
          vi: `“${VIETNAMESE_PHRASE}” có ${[...VIETNAMESE_PHRASE].length} ký tự nhưng dài ${utf8Bytes(VIETNAMESE_PHRASE)} byte trong UTF-8, nên ${lost} byte cuối sẽ bị bỏ qua. Hãy từ chối đầu vào dài hơn 72 byte kèm thông báo rõ ràng, thay vì lặng lẽ cắt bớt. Argon2id không có giới hạn này.`,
        },
      });
    }

    t.phase(L('Monday, 09:00', 'Thứ Hai, 09:00'));
    t.hop('customers', 'login', {
      title: L(`${PEAK_LOGINS} logins a second for ten minutes`, `${PEAK_LOGINS} lượt đăng nhập mỗi giây trong mười phút`),
      detail: L('Every login runs the hash once, with the stored salt and cost.', 'Mỗi lượt đăng nhập chạy hash một lần, với salt và chi phí đã lưu.'),
    });
    t.local('login', {
      status: peak.ok ? 'success' : 'error',
      title: peak.outOfMemory ? L('Out of memory', 'Hết bộ nhớ') : peak.ok ? L(`One check takes ${verify.en}`, `Một lần kiểm tra mất ${verify.vi}`) : L('A queue that keeps growing', 'Hàng đợi cứ dài thêm'),
      detail: peak.outOfMemory
        ? {
            en: `The checks running at once hold ${number(Math.round(peak.memoryNeeded), 'en')} MiB, and ${number(MEMORY_MIB, 'en')} MiB are available. The kernel kills the login service. An attacker could cause this with nothing but failed logins.`,
            vi: `Các lần kiểm tra chạy đồng thời giữ ${number(Math.round(peak.memoryNeeded), 'vi')} MiB, trong khi chỉ có ${number(MEMORY_MIB, 'vi')} MiB. Kernel sẽ giết dịch vụ đăng nhập. Kẻ tấn công có thể gây ra điều này chỉ bằng các lần đăng nhập sai.`,
          }
        : peak.ok
          ? verifyMs(scheme) < 1
            ? L('The servers barely notice, and neither will the attacker: a check that costs you nothing costs them nothing either.', 'Máy chủ hầu như không thấy gì, và kẻ tấn công cũng vậy: một lần kiểm tra không tốn gì của bạn thì cũng chẳng tốn gì của chúng.')
            : L('The servers keep up. The customer does not notice a delay this short, but the attacker pays it for every single guess.', 'Máy chủ theo kịp. Khách hàng không nhận ra độ trễ ngắn như vậy, còn kẻ tấn công phải trả nó cho từng lần đoán.')
          : {
              en: `One check takes ${verify.en}, so the peak needs ${number(Math.ceil(peak.coresNeeded), 'en')} cores and there are ${CORES}. The last customer waits ${humanDuration(peak.waitSeconds).en}.`,
              vi: `Một lần kiểm tra mất ${verify.vi}, nên giờ cao điểm cần ${number(Math.ceil(peak.coresNeeded), 'vi')} nhân mà chỉ có ${CORES}. Khách cuối cùng phải chờ ${humanDuration(peak.waitSeconds).vi}.`,
            },
      state: [
        {
          id: 'peak',
          nodeId: 'login',
          title: L('Cost of the peak', 'Chi phí của giờ cao điểm'),
          columns: ['', L('needed', 'cần'), L('available', 'có')],
          rows: [
            [L('cores', 'nhân CPU'), number(Math.max(1, Math.ceil(peak.coresNeeded)), 'en'), String(CORES)],
            [L('memory for hashing', 'bộ nhớ để hash'), `${Math.round(peak.memoryNeeded)} MiB`, `${MEMORY_MIB} MiB`],
          ],
        },
      ],
    });

    t.phase(L('The table is stolen', 'Bảng bị đánh cắp'));
    const rate = humanCount(guessesPerSecond(scheme) * RIG_GPUS);
    const perAccount = humanCount(budget);
    t.hop('db', 'rig', {
      status: 'info',
      title: L(`${rate.en} guesses a second`, `${rate.vi} phỏng đoán mỗi giây`),
      detail: {
        en: `That is what ${RIG_GPUS} GPUs manage against ${name}. ${isSalted(scheme) ? `Divided among ${number(ACCOUNTS, 'en')} salts, each account gets ${perAccount.en} guesses in ${ATTACK_DAYS} days.` : `With no salt, every guess is compared with all accounts at once: ${perAccount.en} each in ${ATTACK_DAYS} days.`}`,
        vi: `Đó là sức của ${RIG_GPUS} GPU trước ${name}. ${isSalted(scheme) ? `Chia cho ${number(ACCOUNTS, 'vi')} salt, mỗi tài khoản nhận ${perAccount.vi} phỏng đoán trong ${ATTACK_DAYS} ngày.` : `Không có salt, mỗi lần đoán được so với mọi tài khoản cùng lúc: ${perAccount.vi} lần cho mỗi tài khoản trong ${ATTACK_DAYS} ngày.`}`,
      },
    });
    t.local('rig', {
      status: share <= MAX_CRACKED_SHARE ? 'success' : 'error',
      title: L(`${percent(share)} of the customers cracked`, `${percent(share)} khách hàng bị bẻ khoá`),
      detail: L(
        'The table shows how people choose passwords, and the guess at which a cracking tool reaches each kind once your sign-up rules have been applied.',
        'Bảng cho thấy mọi người chọn mật khẩu ra sao, và lần đoán thứ mấy thì công cụ bẻ khoá tới được từng kiểu sau khi áp quy tắc đăng ký của bạn.',
      ),
      state: [
        {
          id: 'habits',
          nodeId: 'rig',
          title: L('Passwords by habit', 'Mật khẩu theo thói quen'),
          columns: [L('habit', 'thói quen'), L('share', 'tỷ lệ'), L('reached at guess', 'tới được ở lần đoán'), L('in 30 days', 'trong 30 ngày')],
          rows: HABITS.map((habit): Label[] => {
            const log10 = habitUnderPolicy(habit, policy);
            const rank = humanCount(10 ** log10);
            return [habit.label, percent(habit.share), rank, 10 ** log10 <= budget ? L('cracked', 'bị bẻ') : L('holds', 'trụ được')];
          }),
        },
      ],
    });
    const ownerTime = humanDuration(ownerSeconds);
    t.local('rig', {
      status: ownerSafe ? 'success' : 'error',
      title: L(`The owner’s account alone: ${ownerTime.en}`, `Riêng tài khoản chủ shop: ${ownerTime.vi}`),
      detail: L(
        'Now the whole rig works on a single row, the one worth most. The owner’s password is about the 120 billionth guess, so only the cost of one guess stands in the way.',
        'Giờ cả dàn máy chỉ tập trung vào một dòng, dòng đáng giá nhất. Mật khẩu của chủ shop nằm ở khoảng lần đoán thứ 120 tỷ, nên thứ duy nhất cản đường là chi phí của mỗi lần đoán.',
      ),
    });

    facts.cracked = share;
    facts.peak = peak.ok;
    facts['peak-wait'] = Math.round(peak.waitSeconds);
    facts['out-of-memory'] = peak.outOfMemory;
    facts['verify-ms'] = Math.round(verifyMs(scheme));
    facts['owner-days'] = Math.round((ownerSeconds / DAY) * 10) / 10;
    facts['owner-safe'] = ownerSafe;
    const ok = share <= MAX_CRACKED_SHARE && ownerSafe && peak.ok && SIGNUPS.every((candidate) => (facts[`signup-${candidate.id}`] === 'accepted') !== candidate.weak);
    return t.build(
      {
        ok,
        code: ok ? 'tuned' : 'not-yet',
        summary: {
          en: `${name}: ${percent(share)} of the table cracked in ${ATTACK_DAYS} days, the owner’s account after ${ownerTime.en}, one login check ${verify.en}.`,
          vi: `${name}: ${percent(share)} bảng bị bẻ trong ${ATTACK_DAYS} ngày, tài khoản chủ shop sau ${ownerTime.vi}, mỗi lần kiểm tra đăng nhập mất ${verify.vi}.`,
        },
      },
      facts,
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const refused = ['digits', 'brand'].filter((id) => facts[`signup-${id}`] !== 'accepted').length;
    return [
      { id: 'cracked', label: L(`At most ${percent(MAX_CRACKED_SHARE)} of the stolen table is cracked in ${ATTACK_DAYS} days`, `Tối đa ${percent(MAX_CRACKED_SHARE)} bảng bị đánh cắp bị bẻ trong ${ATTACK_DAYS} ngày`), passed: Number(facts.cracked) <= MAX_CRACKED_SHARE, detail: same(percent(Number(facts.cracked))) },
      { id: 'owner', label: L(`The owner’s account survives ${ATTACK_DAYS} days of the whole rig`, `Tài khoản chủ shop trụ được ${ATTACK_DAYS} ngày trước cả dàn máy`), passed: facts['owner-safe'] === true, detail: L(`${facts['owner-days']} days`, `${facts['owner-days']} ngày`) },
      {
        id: 'peak',
        label: L('Monday morning runs without a queue', 'Sáng thứ Hai không phải xếp hàng'),
        passed: facts.peak === true,
        detail: facts['out-of-memory'] === true ? L('out of memory', 'hết bộ nhớ') : L(`${facts['verify-ms']} ms per login, longest wait ${facts['peak-wait']} s`, `${facts['verify-ms']} ms mỗi lượt, chờ lâu nhất ${facts['peak-wait']} giây`),
      },
      { id: 'weak-refused', label: L('Both weak sign-ups are refused', 'Cả hai mật khẩu yếu bị từ chối khi đăng ký'), passed: refused === 2, detail: L(`${refused} of 2 refused`, `từ chối ${refused}/2`) },
      { id: 'phrase-accepted', label: L('The four-word passphrase is accepted', 'Cụm mật khẩu bốn từ được chấp nhận'), passed: facts['signup-phrase'] === 'accepted' },
    ];
  },
};
