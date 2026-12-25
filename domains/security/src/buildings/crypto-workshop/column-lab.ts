import { L } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { amount, facts, say, yesNo } from '../../text';
import { cipherStage, drawNonce, flip, hkdf, open, seal, type Mode, type Sealed } from './cipher';
import { hex, sha256, text, utf8 } from './sha256';

/** Lab: encrypt one column of a customer table, then read it, copy it, change it, steal it and change the key. */

type NonceRule = 'fixed' | 'counter' | 'random';
type KeySource = 'passphrase' | 'hkdf' | 'argon2';

const PASSPHRASE = 'shipfast2024';
/** The kind of list every attacker has. */
const WORDLIST = ['password', 'letmein', 'qwerty123', 'shipfast', 'shipfast2023', 'shipfast2024'];
const ROOT = sha256(utf8('32 random bytes held by the key service'));
const NEXT_ROOT = sha256(utf8('the next 32 random bytes'));

export const WRITES_PER_DAY = 40_000_000;
/** The accepted limit for random 96-bit nonces under one GCM key. */
export const RANDOM_LIMIT = 2 ** 32;
const READS_PER_SECOND = 400;
const CORES = 4;
/** Assumed: one Argon2id derivation with 19 MiB on this server, against almost nothing for HKDF. */
const DERIVE_MS: Record<KeySource, number> = { passphrase: 0.01, hkdf: 0.01, argon2: 25 };

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

interface Settings {
  mode: Mode;
  nonce: NonceRule;
  aad: boolean;
  source: KeySource;
  keepsOldKeys: boolean;
  rotateDays: number;
}

const read = (config: LabConfig): Settings => ({
  mode: pick(config.mode, ['ecb', 'cbc', 'ctr', 'gcm'] as const, 'cbc'),
  nonce: pick(config.nonce, ['fixed', 'counter', 'random'] as const, 'fixed'),
  aad: config.aad === 'row',
  source: pick(config.source, ['passphrase', 'hkdf', 'argon2'] as const, 'passphrase'),
  keepsOldKeys: config.keyId === 'kid',
  rotateDays: Number(pick(config.rotate, ['30', '90', '365'] as const, '365')),
});

// Argon2id is not implemented here; a hash with another label takes its place in the simulation.
const keyFrom = (source: KeySource, root: Uint8Array, passphrase: string): Uint8Array => (source === 'hkdf' ? hkdf(root, 'shop', 'customers.tax_id') : sha256(utf8(source === 'argon2' ? `argon2 ${passphrase}` : passphrase)));

/** Writes number 1 and 2 come from two replicas; each of them counts for itself. */
function nonceFor(rule: NonceRule, write: number): Uint8Array {
  if (rule === 'fixed') return new Uint8Array(12);
  if (rule === 'counter') return new Uint8Array(12).fill(1, 11);
  return drawNonce(write);
}

export const columnLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Equal values look different, a changed or moved value is refused, a stolen copy of the table stays closed, and old rows stay readable at full speed after the key changes.', 'Giá trị giống nhau trông khác nhau, giá trị bị sửa hay bị chuyển chỗ thì bị từ chối, bản sao bảng bị đánh cắp vẫn đóng kín, và dòng cũ vẫn đọc được ở tốc độ đầy đủ sau khi đổi khoá.'),
  brief: L(
    `The \`tax_id\` column of the customer table has to be encrypted by the application. Two replicas of \`orders-app\` write **${(WRITES_PER_DAY / 1e6).toString()} million values a day**, and ${READS_PER_SECOND} are read every second on ${CORES} cores. Today a colleague's draft uses AES-CBC with an IV of zeros and a key made from the passphrase in the configuration. Each run writes a few rows, then somebody with access to the database compares them, flips a bit, copies one row over another and takes a dump home. Finally the key is rotated. (The cipher here is a toy with the same shape as the real one.)`,
    `Cột \`tax_id\` của bảng khách hàng phải được ứng dụng mã hoá. Hai replica của \`orders-app\` ghi **${(WRITES_PER_DAY / 1e6).toString()} triệu giá trị mỗi ngày**, và mỗi giây có ${READS_PER_SECOND} lần đọc trên ${CORES} nhân CPU. Bản nháp hiện tại của một đồng nghiệp dùng AES-CBC với IV toàn số không và khoá làm từ passphrase trong cấu hình. Mỗi lần chạy ghi vài dòng, rồi có người vào được database so sánh chúng, lật một bit, chép dòng này đè lên dòng kia và mang một bản dump về nhà. Cuối cùng khoá được xoay vòng. (Bộ mã ở đây là đồ chơi, có cùng hình dạng với bộ mã thật.)`,
  ),
  params: [
    { id: 'mode', kind: 'select', label: L('Mode', 'Chế độ'), options: [{ value: 'ecb', label: L('ECB', 'ECB') }, { value: 'cbc', label: L('CBC, no authentication', 'CBC, không xác thực') }, { value: 'ctr', label: L('CTR, no authentication', 'CTR, không xác thực') }, { value: 'gcm', label: L('GCM', 'GCM') }], default: 'cbc' },
    { id: 'nonce', kind: 'select', label: L('Nonce or IV', 'Nonce hoặc IV'), options: [{ value: 'fixed', label: L('twelve zeros', 'mười hai số không') }, { value: 'counter', label: L('a counter in each process', 'một bộ đếm trong mỗi tiến trình') }, { value: 'random', label: L('96 random bits per value', '96 bit ngẫu nhiên cho mỗi giá trị') }], default: 'fixed' },
    { id: 'aad', kind: 'select', label: L('Associated data', 'Associated data'), options: [{ value: 'none', label: L('none', 'không có') }, { value: 'row', label: L('table, row id and column', 'bảng, id của dòng và cột') }], default: 'none' },
    { id: 'source', kind: 'select', label: L('Where the key comes from', 'Khoá đến từ đâu'), options: [{ value: 'passphrase', label: L('SHA-256 of the passphrase', 'SHA-256 của passphrase') }, { value: 'hkdf', label: L('HKDF from a random key in the key service', 'HKDF từ một khoá ngẫu nhiên trong dịch vụ quản lý khoá') }, { value: 'argon2', label: L('Argon2id of the passphrase, a new salt for every value', 'Argon2id của passphrase, mỗi giá trị một salt mới') }], default: 'passphrase' },
    { id: 'keyId', kind: 'select', label: L('On rotation', 'Khi xoay vòng'), options: [{ value: 'replace', label: L('the new key replaces the old one', 'khoá mới thay khoá cũ') }, { value: 'kid', label: L('each value carries a key id, old keys stay for reading', 'mỗi giá trị mang key id, khoá cũ giữ lại để đọc') }], default: 'replace' },
    { id: 'rotate', kind: 'select', label: L('New key every', 'Đổi khoá mỗi'), options: [{ value: '30', label: L('30 days', '30 ngày') }, { value: '90', label: L('90 days', '90 ngày') }, { value: '365', label: L('365 days', '365 ngày') }], default: '365' },
  ],
  simulate(config): Trace {
    const s = read(config);
    const key = keyFrom(s.source, ROOT, PASSPHRASE);
    const place = (row: number): Uint8Array => (s.aad ? utf8(`customers/${row}/tax_id`) : new Uint8Array());
    const write = (row: number, value: string, count: number): Sealed => seal(s.mode, key, nonceFor(s.nonce, count), utf8(value), place(row));
    const mine = write(1, 'VAT-0301442918', 1);
    const twin = write(2, 'VAT-0301442918', 2);
    const other = write(3, 'VAT-7777000012', 3);

    const equal = hex(mine.ciphertext) === hex(twin.ciphertext);
    const changed = open(key, { ...mine, ciphertext: flip(mine.ciphertext, 4, 1) }, place(1));
    const moved = open(key, other, place(1));
    const guess = s.source === 'passphrase' ? WORDLIST.find((word) => { const plain = open(keyFrom(s.source, ROOT, word), mine, place(1)); return plain !== undefined && text(plain).startsWith('VAT-'); }) : undefined;
    const nextKey = keyFrom(s.source, NEXT_ROOT, 'another passphrase');
    const old = open(s.keepsOldKeys ? key : nextKey, mine, place(1));
    const oldReadable = old !== undefined && text(old) === 'VAT-0301442918';
    const perKey = WRITES_PER_DAY * s.rotateDays;
    const overLimit = s.nonce === 'random' && (s.mode === 'gcm' || s.mode === 'ctr') && perKey > RANDOM_LIMIT;
    const cores = (READS_PER_SECOND * DERIVE_MS[s.source]) / 1000;
    const fast = cores < CORES;

    const t = traceBuilder({ id: 'security-column-lab', title: L('One column, six events', 'Một cột, sáu sự kiện'), ...cipherStage(['keys', 'app', 'db', 'intruder', 'reader']) });
    t.phase(L('Write', 'Ghi'));
    t.hop('keys', 'app', { status: fast ? 'success' : 'error', title: say('Key derivation: {c} of {m} cores', 'Dẫn xuất khoá: {c} trên {m} nhân', { c: amount(cores, 2), m: CORES }), detail: s.source === 'argon2' ? L('Argon2id is slow on purpose, to protect weak secrets. With a new salt for every value, each read pays that price.', 'Argon2id cố tình chậm, để bảo vệ những bí mật yếu. Mỗi giá trị một salt mới thì mỗi lần đọc đều trả cái giá đó.') : L('One fast calculation, and the key can stay in memory.', 'Một phép tính nhanh, và khoá có thể nằm lại trong bộ nhớ.') });
    t.hop('app', 'db', { status: equal ? 'error' : 'success', title: equal ? L('Two customers, the same ciphertext', 'Hai khách hàng, cùng một ciphertext') : L('Equal values look different', 'Giá trị giống nhau trông khác nhau'), detail: equal ? (s.mode === 'ecb' ? L('ECB has no nonce at all. Equal blocks stay equal.', 'ECB không hề có nonce. Khối giống nhau thì vẫn giống nhau.') : s.nonce === 'counter' ? L('Both replicas began to count at the same number.', 'Cả hai replica bắt đầu đếm từ cùng một số.') : L('Same key, same nonce, same value.', 'Cùng khoá, cùng nonce, cùng giá trị.')) : L('Each value has a nonce of its own.', 'Mỗi giá trị có nonce riêng.'), state: [facts('rows', 'db', L('The same tax id, twice', 'Cùng một mã số thuế, hai lần'), [[L('row 1', 'dòng 1'), hex(mine.ciphertext.slice(0, 10)), equal], [L('row 2', 'dòng 2'), hex(twin.ciphertext.slice(0, 10)), equal]])] });
    t.phase(L('Somebody has the database', 'Có kẻ nắm được database'));
    t.hop('intruder', 'db', { title: L('Flips a bit in row 1, then copies row 3 over it', 'Lật một bit ở dòng 1, rồi chép dòng 3 đè lên'), detail: L('Neither needs a key.', 'Cả hai việc đều không cần khoá.') });
    t.hop('db', 'reader', { status: changed ? 'error' : 'success', title: changed ? L('The changed value is accepted', 'Giá trị bị sửa được chấp nhận') : L('The changed value is refused', 'Giá trị bị sửa bị từ chối'), detail: changed ? L('Decryption returned something, and the application has no way to know that it is wrong.', 'Việc giải mã trả về một thứ gì đó, và ứng dụng không có cách nào biết nó sai.') : L('The tag covers every bit.', 'Tag bao phủ từng bit.') });
    t.hop('db', 'reader', { status: moved ? 'error' : 'success', title: moved ? L('The copied value is accepted', 'Giá trị chép sang được chấp nhận') : L('The copied value is refused', 'Giá trị chép sang bị từ chối'), detail: moved ? L('It is a genuine value, only in the wrong row. The cipher was never told which row it belongs to.', 'Nó là giá trị thật, chỉ nằm sai dòng. Chưa ai nói cho bộ mã biết nó thuộc dòng nào.') : L('The tag was made for row 3, and the reader asked for row 1.', 'Tag được tạo cho dòng 3, còn bên đọc hỏi dòng 1.') });
    t.local('intruder', { status: guess ? 'error' : 'success', title: guess ? say('The dump opens with {w}', 'Bản dump mở ra với {w}', { w: guess }) : L('The dump stays closed', 'Bản dump vẫn đóng kín'), detail: guess ? L('A passphrase has the strength of a passphrase. SHA-256 tries billions a second on rented hardware.', 'Passphrase chỉ mạnh bằng một passphrase. Phần cứng đi thuê thử được hàng tỷ SHA-256 mỗi giây.') : s.source === 'argon2' ? L('Each guess is expensive, so this one holds for a while.', 'Mỗi lần đoán đều đắt, nên cái này còn trụ được một thời gian.') : L('There is no list of 32 random bytes.', 'Không có danh sách nào cho 32 byte ngẫu nhiên.') });
    t.phase(L('The key changes', 'Khoá thay đổi'));
    t.hop('db', 'reader', { status: oldReadable ? 'success' : 'error', title: oldReadable ? L('Last year is still readable', 'Dữ liệu năm ngoái vẫn đọc được') : L('Last year cannot be read any more', 'Dữ liệu năm ngoái không còn đọc được'), detail: s.keepsOldKeys ? L('The id beside the value names its key. New values use the new one.', 'Id đứng cạnh giá trị nêu tên khoá của nó. Giá trị mới dùng khoá mới.') : L('The old key is gone and the rows are not. Losing a key is deleting the data.', 'Khoá cũ đã mất còn các dòng thì chưa. Mất khoá chính là xoá dữ liệu.') });
    t.local('app', { status: overLimit ? 'error' : 'success', title: say('{n} million values per key', '{n} triệu giá trị mỗi khoá', { n: amount(perKey / 1e6, 0) }), detail: overLimit ? say('Random 96-bit nonces are good for about {m} million values. Beyond that, the chance that two are equal is no longer negligible.', 'Nonce ngẫu nhiên 96 bit chỉ dùng tốt cho khoảng {m} triệu giá trị. Quá mức đó, khả năng có hai nonce trùng nhau không còn bỏ qua được.', { m: amount(RANDOM_LIMIT / 1e6, 0) }) : L('Within what this kind of nonce allows.', 'Vẫn trong mức mà loại nonce này cho phép.'), state: [facts('limit', 'app', L('Per key', 'Trên mỗi khoá'), [[L('values', 'giá trị'), amount(perKey, 0), overLimit], [L('random nonce', 'nonce ngẫu nhiên'), yesNo(s.nonce === 'random')]])] });
    const ok = !equal && !changed && !moved && !guess && oldReadable && !overLimit && fast;
    return t.build({ ok, code: ok ? 'column-safe' : 'column-weak', summary: ok ? L('The mode, the nonce, the place, the key and its id: five small decisions, and each covers one of these events.', 'Chế độ, nonce, vị trí, khoá và id của khoá: năm quyết định nhỏ, mỗi cái che cho một trong các sự kiện này.') : L('At least one event went badly.', 'Ít nhất một sự kiện kết thúc không tốt.') }, { equal, changed: changed !== undefined, moved: moved !== undefined, guessed: guess !== undefined, oldReadable, overLimit, fast });
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    return [
      { id: 'equal', label: L('Two equal values cannot be recognised as equal', 'Không nhận ra được hai giá trị giống nhau'), passed: f.equal === false },
      { id: 'changed', label: L('A flipped bit is noticed', 'Một bit bị lật được phát hiện'), passed: f.changed === false },
      { id: 'moved', label: L('A value copied from another row is refused', 'Giá trị chép từ dòng khác bị từ chối'), passed: f.moved === false },
      { id: 'dump', label: L('A list of common passphrases does not open the dump', 'Danh sách passphrase phổ biến không mở được bản dump'), passed: f.guessed === false },
      { id: 'old', label: L('Rows from before the rotation are still readable', 'Các dòng có từ trước lần xoay vòng vẫn đọc được'), passed: f.oldReadable === true },
      { id: 'limit', label: L('No key is used for more values than its nonces allow', 'Không khoá nào được dùng cho nhiều giá trị hơn mức nonce cho phép'), passed: f.overLimit === false },
      { id: 'load', label: L('400 reads a second fit on four cores', '400 lần đọc mỗi giây vừa với bốn nhân CPU'), passed: f.fast === true },
    ];
  },
};
