import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';
import { DAY, guessesPerSecond, humanCount, humanDuration, isSalted, schemeLabel, secondsToRank, type Scheme } from './forge';

/**
 * One stolen table, six of its rows, one word list, three ways of storing the
 * same passwords. The hashes are real: the test recomputes them.
 */

export interface StolenUser {
  name: string;
  password: string;
  /** Position in the attacker's guess order, or null when no rule ever produces it. */
  rank: number | null;
  md5: string;
  sha256Salt: string;
  sha256: string;
  argonSalt: string;
  argon: string;
}

/** The list: 14 million leaked words, each tried with about 70 endings and substitutions. */
export const CANDIDATES = 1e9;
/** Customers in the whole stolen table. */
export const TABLE = 40_000;
export const ATTACK_DAYS = 30;

export const USERS: StolenUser[] = [
  {
    name: 'an',
    password: '123456',
    rank: 1,
    md5: 'e10adc3949ba59abbe56e057f20f883e',
    sha256Salt: '9f3c51d07ab24e68',
    sha256: '2b4cf23fc639f3ba03996bd6c20d3eacd9ef4bbafdf247404268bb2d7dcc3001',
    argonSalt: 'bdobn+f66gTUigC/y74O8g',
    argon: 'lUG7nICvd5+qdbR7MRSlh5cRcXuRbIAZvITnenoKMWY',
  },
  {
    name: 'binh',
    password: 'sunshine1',
    rank: 2_900,
    md5: 'd5c0607301ad5d5c1528962a83992ac8',
    sha256Salt: '27d8b1e4530fc69a',
    sha256: 'b217d0ae7d8702e30e83f3f0d9373c922dc13410db2b2373dd3ed8c3f798b1b3',
    argonSalt: 'bArsnzszF9cjjwmJtEc4Nw',
    argon: 'YwOiQOSuQKBryLVIgH4JdyuP16RUgJd+G10DrX/E3m0',
  },
  {
    name: 'chi',
    password: 'Winter2026!',
    rank: 41_000_000,
    md5: '7619c1c6c96b633cec8ce4a1a23e6a9b',
    sha256Salt: 'c04a7e9216bd835f',
    sha256: '23e7de04527ba09f78d1fa15eb1adc443ad09bbcb54f5e4a1294c2cd3048cf04',
    argonSalt: 'Ft7KP6OhekvHRFxKmQ8z1w',
    argon: 'QpA4jYPHZL53UDIO4JOnw8bHi1dtKq4nnoaRsTZGep8',
  },
  {
    name: 'dung',
    password: 'Winter2026!',
    rank: 41_000_000,
    md5: '7619c1c6c96b633cec8ce4a1a23e6a9b',
    sha256Salt: '5be19d3f78a0c264',
    sha256: '8a1ee765f33ced16242cb55e34d41f3681f8ee9bdc822abbed708b1c1e4464c7',
    argonSalt: 'c1VCToskY+LM1ItUvqo/5w',
    argon: '3157TNhLqPS3GEkINMFX1Be5IsjwtSGybVKOj9buXyA',
  },
  {
    name: 'emma',
    password: 'lantern-river-velvet-oak',
    rank: null,
    md5: '4764fb34b20d812476e244fb89557bb0',
    sha256Salt: 'e2760fb95c41d83a',
    sha256: 'ee8442fd2b37ab591d89af7af71f18c7f1a9c61cadf28556077f1d9b4d7b2a86',
    argonSalt: 'n58217ZDMjw2UjUPunNbyg',
    argon: 'wV8uQEffL+LqyMmwIvQBt6gAiyDtgUbl6ECe/ottZL8',
  },
  {
    name: 'felix',
    password: 'vT8#qLz2!mXw9@Rb',
    rank: null,
    md5: 'dc40e715dfe2490a777b38e238927eb3',
    sha256Salt: '1a8d4cf2e6970b35',
    sha256: 'fd4538746ecdaa72bc87b1c6e9ca5d6291b54fd00c2a184b560bad9159077d9c',
    argonSalt: 'I1AAyzNZ5QesnN6j6baIsA',
    argon: '9s1B0e3BxYZXkPCCwuQ/Bf4ez6e16WVqSGefxL+CuK0',
  },
];

const short = (text: string, keep: number) => (text.length > keep ? `${text.slice(0, keep)}…` : text);

/** The value in the `password` column, shortened to fit a panel. */
export function storedValue(user: StolenUser, scheme: Scheme): string {
  if (scheme.kind === 'md5') return user.md5;
  if (scheme.kind === 'sha256') return `${user.sha256Salt}$${short(user.sha256, 14)}`;
  return `$argon2id$v=19$m=19456,t=2,p=1$${short(user.argonSalt, 6)}$${short(user.argon, 6)}`;
}

/** Names that share a stored value, which only an unsalted table gives away. */
export function visibleTwins(scheme: Scheme): string[] {
  const seen = new Map<string, string[]>();
  for (const user of USERS) seen.set(storedValue(user, scheme), [...(seen.get(storedValue(user, scheme)) ?? []), user.name]);
  return [...seen.values()].find((names) => names.length > 1) ?? [];
}

export interface CrackRow {
  user: StolenUser;
  /** Seconds to reach this password while attacking the whole table; null when the list ends first. */
  seconds: number | null;
  cracked: boolean;
}

export function crackTable(scheme: Scheme): CrackRow[] {
  return USERS.map((user) => {
    const seconds = user.rank === null ? null : secondsToRank(scheme, user.rank, TABLE);
    return { user, seconds, cracked: seconds !== null && seconds <= ATTACK_DAYS * DAY };
  });
}

function resultPanel(rows: CrackRow[], shown: number): StatePanel {
  return {
    id: 'results',
    nodeId: 'rig',
    title: L('What the attacker has so far', 'Kẻ tấn công đã có gì'),
    columns: [L('account', 'tài khoản'), L('password', 'mật khẩu'), L('time to reach it', 'thời gian để tới')],
    rows: rows.slice(0, shown).map(({ user, seconds, cracked }): Label[] => [
      user.name,
      cracked ? user.password : L('not found in 30 days', 'không tìm ra trong 30 ngày'),
      seconds === null ? L('never: not on the list', 'không bao giờ: không có trong danh sách') : humanDuration(seconds),
    ]),
  };
}

function crackingRun(id: string, scheme: Scheme): Trace {
  const rows = crackTable(scheme);
  const rate = humanCount(guessesPerSecond(scheme));
  const fullPass = humanDuration(secondsToRank(scheme, CANDIDATES, TABLE));
  const twins = visibleTwins(scheme);
  const name = schemeLabel(scheme);

  const t = traceBuilder({
    id: `hacking-cracking-${id}`,
    title: L(`The stolen table, stored as ${name}`, `Bảng bị đánh cắp, lưu bằng ${name}`),
    nodes: [
      { id: 'db', kind: 'database', label: L('Shop database', 'Cơ sở dữ liệu của shop'), caption: L('40,000 customers', '40.000 khách hàng'), position: { x: 0, y: 110 } },
      { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L('has the table, offline', 'có bảng, làm ngoại tuyến'), position: { x: 280, y: 110 } },
      { id: 'list', kind: 'storage', label: L('Word list', 'Từ điển'), caption: L('1 billion candidates', '1 tỷ ứng viên'), position: { x: 560, y: 0 } },
      { id: 'rig', kind: 'process', label: L('Cracking rig', 'Máy bẻ khoá'), caption: L('one GPU', 'một GPU'), position: { x: 560, y: 220 } },
    ],
    links: [
      { id: 'db-attacker', a: 'db', b: 'attacker', label: L('leaked backup', 'bản sao lưu bị lộ') },
      { id: 'attacker-rig', a: 'attacker', b: 'rig', label: L('hashes', 'hash') },
      { id: 'list-rig', a: 'list', b: 'rig', label: L('guesses', 'phỏng đoán') },
    ],
    lanes: ['db', 'attacker', 'rig', 'list'],
  });

  t.phase(L('The table leaks', 'Bảng bị lộ'));
  t.hop('db', 'attacker', {
    status: 'info',
    title: L('A copy of the customers table', 'Một bản sao của bảng khách hàng'),
    detail: L(
      'From here on nothing the shop runs can help: no lockout, no rate limit, no log. The attacker works on their own hardware for as long as they like. The only defence left is what is written in this column.',
      'Từ đây trở đi không thứ gì shop đang chạy còn giúp được: không khoá tài khoản, không giới hạn tần suất, không log. Kẻ tấn công làm trên phần cứng của mình, bao lâu tuỳ thích. Hàng phòng thủ duy nhất còn lại là thứ được ghi trong cột này.',
    ),
    state: [
      {
        id: 'stolen',
        nodeId: 'attacker',
        title: L('Six of the 40,000 rows', 'Sáu trong số 40.000 dòng'),
        columns: [L('account', 'tài khoản'), L('stored value', 'giá trị được lưu')],
        rows: USERS.map((user) => [user.name, storedValue(user, scheme)]),
      },
    ],
  });
  t.local('attacker', {
    status: twins.length > 0 ? 'error' : 'success',
    title: twins.length > 0 ? L(`${twins.join(' and ')} have the same password`, `${twins.join(' và ')} dùng chung một mật khẩu`) : L('Every row looks different', 'Dòng nào cũng khác nhau'),
    detail:
      twins.length > 0
        ? L(
            'Equal passwords give equal hashes when there is no salt. The attacker sees it before making a single guess, and every guess they do make is compared with all 40,000 rows at once.',
            'Không có salt thì mật khẩu giống nhau cho hash giống nhau. Kẻ tấn công thấy điều đó trước khi đoán lần nào, và mỗi lần đoán được đem so với cả 40.000 dòng cùng lúc.',
          )
        : L(
            'chi and dung chose the same password, but each row was hashed with its own random salt, so nothing shows. The salt is not secret: it sits in the row. Its job is to make every guess count for one account only.',
            'chi và dung chọn cùng một mật khẩu, nhưng mỗi dòng được hash với salt ngẫu nhiên của riêng nó nên không lộ ra điều gì. Salt không phải bí mật: nó nằm ngay trong dòng. Việc của nó là khiến mỗi lần đoán chỉ dùng được cho một tài khoản.',
          ),
  });

  t.phase(L('Guessing', 'Đoán'));
  t.hop('attacker', 'rig', {
    status: 'info',
    title: same(`$ hashcat -m ${scheme.kind === 'md5' ? '0' : scheme.kind === 'sha256' ? '1410' : '34000'} table.txt words.txt -r rules`),
    detail: {
      en: `The mode number names the hash type. One high-end GPU makes about ${rate.en} guesses a second against this one.`,
      vi: `Con số của mode cho biết loại hash. Với loại này, một GPU cao cấp thử được khoảng ${rate.vi} phỏng đoán mỗi giây.`,
    },
  });
  t.hop('list', 'rig', {
    status: 'info',
    title: L('Leaked words first, then variations', 'Từ đã lộ trước, rồi tới các biến thể'),
    detail: {
      en: `The list is ordered by how often people really use each password, so the popular ones come first. Rules then add years, capitals and exclamation marks. Trying all 1 billion candidates against ${isSalted(scheme) ? 'every one of the 40,000 salts' : 'the whole table'} takes ${fullPass.en}.`,
      vi: `Danh sách được xếp theo mức độ phổ biến trong thực tế, nên mật khẩu hay gặp đứng trước. Sau đó các quy tắc thêm năm, chữ hoa và dấu chấm than. Thử hết 1 tỷ ứng viên với ${isSalted(scheme) ? 'từng salt trong 40.000 salt' : 'cả bảng'} mất ${fullPass.vi}.`,
    },
  });
  const steps: { upTo: number; title: ReturnType<typeof L>; detail: ReturnType<typeof L> }[] = [
    {
      upTo: 2,
      title: L('The two at the top of the list', 'Hai mật khẩu ở đầu danh sách'),
      detail: L(
        'Both are among the first few thousand guesses. A slow hash makes them take longer, but no practical cost saves a password this common. Only refusing it at sign-up does.',
        'Cả hai nằm trong vài nghìn lần đoán đầu tiên. Hash chậm khiến chúng cầm cự lâu hơn, nhưng không chi phí thực tế nào cứu được mật khẩu phổ biến đến vậy. Chỉ có việc từ chối nó ngay lúc đăng ký mới cứu được.',
      ),
    },
    {
      upTo: 4,
      title: L('A season, a year and an exclamation mark', 'Một mùa, một năm và một dấu chấm than'),
      detail: L(
        'It has a capital, digits and a symbol, so every old complexity rule accepts it. It is also about the 41 millionth guess, because the rules produce exactly this pattern. Here the choice of hash decides the outcome.',
        'Nó có chữ hoa, chữ số và ký hiệu nên mọi quy tắc phức tạp kiểu cũ đều chấp nhận. Nó cũng là lần đoán thứ khoảng 41 triệu, vì các quy tắc biến đổi sinh ra đúng khuôn mẫu này. Ở đây, việc chọn hash quyết định kết cục.',
      ),
    },
    {
      upTo: 6,
      title: L('A passphrase and a password manager', 'Một cụm mật khẩu và một trình quản lý mật khẩu'),
      detail: L(
        'Neither appears in the list or in anything the rules make from it. Going further means trying random combinations, and at 16 random characters or four unrelated words there are too many of them for any rig.',
        'Cả hai không có trong danh sách, cũng không có trong thứ gì các quy tắc sinh ra từ nó. Đi tiếp nghĩa là thử tổ hợp ngẫu nhiên, và với 16 ký tự ngẫu nhiên hay bốn từ không liên quan thì số tổ hợp quá lớn cho bất kỳ dàn máy nào.',
      ),
    },
  ];
  for (const step of steps) {
    const group = rows.slice(step.upTo - 2, step.upTo);
    const lost = group.filter((row) => row.cracked).length;
    t.local('rig', { status: lost > 0 ? 'error' : 'success', title: step.title, detail: step.detail, state: [resultPanel(rows, step.upTo)] });
  }

  const cracked = rows.filter((row) => row.cracked);
  const weakest = rows.find((row) => row.user.name === 'chi');
  const pattern = weakest?.seconds != null ? humanDuration(weakest.seconds) : { en: 'never', vi: 'không bao giờ' };
  return t.build(
    {
      ok: scheme.kind === 'argon2id',
      code: scheme.kind,
      summary: {
        en: `${cracked.length} of 6 found within 30 days. “Winter2026!” took ${pattern.en}, and the full list against all 40,000 accounts takes ${fullPass.en}.`,
        vi: `Tìm ra ${cracked.length}/6 trong vòng 30 ngày. “Winter2026!” mất ${pattern.vi}, còn thử cả danh sách với toàn bộ 40.000 tài khoản mất ${fullPass.vi}.`,
      },
    },
    { cracked: cracked.length, twins: twins.length },
  );
}

export const plainMd5 = () => crackingRun('md5', { kind: 'md5' });
export const saltedSha256 = () => crackingRun('sha256', { kind: 'sha256' });
export const argon2id = () => crackingRun('argon2id', { kind: 'argon2id', memoryMiB: 19, passes: 2 });
