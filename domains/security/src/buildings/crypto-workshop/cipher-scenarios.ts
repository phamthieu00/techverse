import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { blocks, cipherStage, drawNonce, flip, open, seal, xor } from './cipher';
import { hex, sha256, text, utf8 } from './sha256';

/** A sealed record that notices every change, a nonce used twice, and a cipher that hides nothing and notices nothing. */

const KEY = sha256(utf8('workshop demonstration key'));
const short = (data: Uint8Array, bytes = 12): string => `${hex(data.slice(0, bytes))}${data.length > bytes ? '…' : ''}`;

export function sealedRecord(): Trace {
  const aad = utf8('customers/1042/iban');
  const plain = 'DE00 1234 5678 9012';
  const sealed = seal('gcm', KEY, drawNonce(1), utf8(plain), aad);
  const honest = open(KEY, sealed, aad);
  const tampered = open(KEY, { ...sealed, ciphertext: flip(sealed.ciphertext, 3, 1) }, aad);
  const moved = open(KEY, sealed, utf8('customers/2077/iban'));
  const t = traceBuilder({ id: 'security-crypto-sealed', title: L('Sealed, stored, opened', 'Niêm phong, lưu trữ, mở ra'), ...cipherStage(['keys', 'app', 'db', 'intruder', 'reader']) });
  t.phase(L('Seal', 'Niêm phong'));
  t.hop('keys', 'app', { title: L('32 random bytes', '32 byte ngẫu nhiên'), detail: L('A key is random data, not a password. It comes from the key service and stays in memory.', 'Khoá là dữ liệu ngẫu nhiên, không phải mật khẩu. Nó tới từ dịch vụ quản lý khoá và chỉ nằm trong bộ nhớ.') });
  t.local('app', { title: same(`nonce ${hex(sealed.nonce)}`), detail: L('Twelve bytes, new for every message. They are not secret. They only must never repeat under the same key.', 'Mười hai byte, mới cho từng thông điệp. Chúng không bí mật. Chúng chỉ không bao giờ được lặp lại dưới cùng một khoá.') });
  t.local('app', { title: L('One call, three inputs', 'Một lời gọi, ba đầu vào'), detail: L('The plaintext is encrypted **and** authenticated. The **associated data** says where the value belongs. It is authenticated but not stored in the result, because the reader knows it anyway.', 'Plaintext vừa được mã hoá **vừa** được xác thực. **Associated data** nói giá trị này thuộc về đâu. Nó được xác thực nhưng không nằm trong kết quả, vì bên đọc vốn đã biết.'), state: [screen('seal', 'app', L('Input', 'Đầu vào'), [`plaintext  ${plain}`, `aad        ${text(aad)}`])] });
  t.hop('app', 'db', { title: L('Key id, nonce, ciphertext, tag', 'Key id, nonce, ciphertext, tag'), detail: L('Everything the reader needs except the key itself.', 'Mọi thứ bên đọc cần, trừ chính cái khoá.'), state: [facts('row', 'db', L('Row 1042', 'Dòng 1042'), [['kid', 'k7'], ['nonce', hex(sealed.nonce)], ['ciphertext', short(sealed.ciphertext)], ['tag', hex(sealed.tag ?? new Uint8Array())]])] });
  t.hop('db', 'reader', { status: honest && text(honest) === plain ? 'success' : 'error', title: L('Opened', 'Mở được'), detail: L('The tag is checked first. Only then is the plaintext handed out.', 'Tag được kiểm tra trước. Chỉ sau đó plaintext mới được trao ra.') });
  t.phase(L('Somebody edits the database', 'Ai đó sửa database'));
  t.hop('intruder', 'db', { status: 'error', title: L('One bit is flipped', 'Một bit bị lật'), detail: L('No key is needed to change bytes.', 'Muốn đổi vài byte thì không cần khoá.') });
  t.hop('db', 'reader', { status: tampered ? 'error' : 'success', title: tampered ? L('Opened, with a wrong value', 'Mở được, với giá trị sai') : L('Refused: the tag does not match', 'Từ chối: tag không khớp'), detail: L('The library returns an error and no plaintext. Treat it as an incident, not as a retry.', 'Thư viện trả về lỗi và không đưa plaintext nào. Hãy coi đó là một sự cố, không phải lý do để thử lại.') });
  t.hop('intruder', 'db', { status: 'error', title: L('Row 1042 is copied over row 2077', 'Dòng 1042 bị chép đè lên dòng 2077'), detail: L('Untouched bytes with a valid tag. Now the refunds of one customer would go to the account of another.', 'Các byte còn nguyên và tag hợp lệ. Giờ tiền hoàn của khách này sẽ chảy vào tài khoản của khách khác.') });
  t.hop('db', 'reader', { status: moved ? 'error' : 'success', title: moved ? L('Opened, in the wrong place', 'Mở được, ở sai chỗ') : L('Refused: wrong associated data', 'Từ chối: sai associated data'), detail: L('The reader passes `customers/2077/iban`, and the tag was made for 1042. Without associated data this copy would have been accepted.', 'Bên đọc truyền vào `customers/2077/iban`, còn tag được tạo cho 1042. Nếu không có associated data thì bản sao này đã được chấp nhận.') });
  const ok = honest !== undefined && !tampered && !moved;
  return t.build({ ok, code: ok ? 'sealed' : 'open', summary: L('Authenticated encryption hides the value, notices a changed bit, and with associated data notices a changed place.', 'Mã hoá có xác thực che giấu giá trị, nhận ra một bit bị đổi, và cùng với associated data nhận ra cả một chỗ bị đổi.') }, { tampered: tampered !== undefined, moved: moved !== undefined });
}

export function nonceTwice(): Trace {
  const known = 'total=0019.90;to=shop';
  const secret = 'total=8450.00;to=bank';
  const nonce = drawNonce(1);
  const first = seal('gcm', KEY, nonce, utf8(known));
  const second = seal('gcm', KEY, nonce, utf8(secret));
  const fresh = seal('gcm', KEY, drawNonce(2), utf8(secret));
  const difference = xor(first.ciphertext, second.ciphertext);
  const recovered = text(xor(difference, utf8(known)));
  const failed = text(xor(xor(first.ciphertext, fresh.ciphertext), utf8(known))) === secret;
  const t = traceBuilder({ id: 'security-crypto-nonce', title: L('One nonce, two messages', 'Một nonce, hai thông điệp'), ...cipherStage(['keys', 'app', 'db', 'intruder']) });
  t.phase(L('The counter starts again', 'Bộ đếm bắt đầu lại'));
  t.local('app', { title: L('Nonce = a counter in memory', 'Nonce = một bộ đếm trong bộ nhớ'), detail: L('It never repeats, until the process restarts, or a second replica starts counting at zero as well.', 'Nó không bao giờ lặp lại, cho tới khi tiến trình khởi động lại, hoặc một replica thứ hai cũng đếm từ không.') });
  t.hop('app', 'db', { title: same(`${short(first.nonce, 6)} | ${short(first.ciphertext)}`), detail: L('The receipt of an order.', 'Biên lai của một đơn hàng.') });
  t.hop('app', 'db', { status: 'error', title: same(`${short(second.nonce, 6)} | ${short(second.ciphertext)}`), detail: L('After the restart: another message, the same key and the same nonce. No library complains, because no library remembers.', 'Sau khi khởi động lại: một thông điệp khác, cùng khoá và cùng nonce. Không thư viện nào phàn nàn, vì không thư viện nào nhớ.') });
  t.phase(L('What it costs', 'Cái giá phải trả'));
  t.hop('intruder', 'db', { title: L('Reads both rows', 'Đọc cả hai dòng'), detail: L('GCM and ChaCha20 encrypt by XOR with a keystream, and key and nonce choose that keystream. Same choice, same stream.', 'GCM và ChaCha20 mã hoá bằng cách XOR với một keystream, và keystream do khoá cùng nonce quyết định. Chọn như nhau thì dòng khoá như nhau.') });
  t.local('intruder', { status: 'error', title: L('XOR of the two: the keystream is gone', 'XOR hai cái: keystream biến mất'), detail: L('What remains is the XOR of the two plaintexts. Zeros mark the places where both messages are equal.', 'Phần còn lại là XOR của hai plaintext. Số không đánh dấu những chỗ hai thông điệp giống nhau.'), state: [screen('xor', 'intruder', same('c1 XOR c2'), [hex(difference)])] });
  t.local('intruder', { status: recovered === secret ? 'error' : 'success', title: same(recovered), detail: L('The intruder placed the first order, so the first plaintext is known. One more XOR gives the second, without the key.', 'Chính kẻ xâm nhập đã đặt đơn hàng đầu tiên, nên biết plaintext thứ nhất. Thêm một phép XOR nữa là ra cái thứ hai, không cần khoá.') });
  t.local('intruder', { status: 'error', title: L('With GCM it gets worse', 'Với GCM còn tệ hơn'), detail: L('Two messages under one nonce also let an attacker work out the secret that makes the tags. From then on, forged messages pass the check.', 'Hai thông điệp dưới cùng một nonce còn cho kẻ tấn công tính ra bí mật dùng để tạo tag. Từ đó, thông điệp giả mạo sẽ qua được bước kiểm tra.') });
  t.phase(L('A fresh nonce', 'Một nonce mới'));
  t.hop('app', 'db', { status: failed ? 'error' : 'success', title: same(`${short(fresh.nonce, 6)} | ${short(fresh.ciphertext)}`), detail: L('Twelve bytes from the random generator of the operating system. The same calculation now gives noise.', 'Mười hai byte từ bộ sinh số ngẫu nhiên của hệ điều hành. Vẫn phép tính đó giờ chỉ ra nhiễu.') });
  return t.build({ ok: recovered !== secret, code: recovered === secret ? 'keystream-reused' : 'hidden', summary: L('A nonce is not a secret, it is a promise: never twice under one key. Break it once and those two messages are open.', 'Nonce không phải bí mật, nó là một lời hứa: không bao giờ hai lần dưới một khoá. Phá vỡ một lần là hai thông điệp đó lộ.') }, { recovered, freshSafe: !failed });
}

export function patternsAndFlips(): Trace {
  const notes = ['plan=procity=Huerole=usr', 'plan=procity=Dalrole=usr', 'plan=procity=Huerole=usr'];
  const rows = notes.map((note) => blocks(seal('ecb', KEY, new Uint8Array(), utf8(note)).ciphertext).slice(0, 3));
  const seen = new Set<string>();
  const repeated = rows.flat().filter((block) => (seen.has(hex(block)) ? true : (seen.add(hex(block)), false))).length;
  const order = 'refund=0100;order=881';
  const sealed = seal('ctr', KEY, drawNonce(5), utf8(order));
  const at = order.indexOf('0100') + 1;
  const mask = '1'.charCodeAt(0) ^ '9'.charCodeAt(0);
  const forged = open(KEY, { ...sealed, ciphertext: flip(sealed.ciphertext, at, mask) });
  const guarded = seal('gcm', KEY, drawNonce(5), utf8(order));
  const refused = open(KEY, { ...guarded, ciphertext: flip(guarded.ciphertext, at, mask) }) === undefined;
  const result = forged ? text(forged) : '';
  const t = traceBuilder({ id: 'security-crypto-patterns', title: L('Encrypted is not enough', 'Mã hoá thôi chưa đủ'), ...cipherStage(['app', 'db', 'intruder', 'reader']) });
  t.phase(L('ECB: equal in, equal out', 'ECB: vào giống nhau, ra giống nhau'));
  t.hop('app', 'db', { title: L('Three customer records', 'Ba hồ sơ khách hàng'), detail: L('ECB encrypts each block by itself, with nothing but the key.', 'ECB mã hoá từng khối riêng lẻ, không dùng gì ngoài khoá.'), state: [screen('ecb', 'db', L('Ciphertext, block by block', 'Ciphertext, từng khối một'), rows.map((row) => row.map(hex).join(' ')))] });
  t.hop('intruder', 'db', { status: repeated > 0 ? 'error' : 'success', title: say('{n} blocks repeat', '{n} khối lặp lại', { n: repeated }), detail: L('Rows 1 and 3 are the same customer profile, and row 2 differs only in the middle. Nobody needed a key to see that.', 'Dòng 1 và 3 là cùng một hồ sơ khách hàng, còn dòng 2 chỉ khác ở giữa. Không ai cần khoá mới thấy được điều đó.') });
  t.phase(L('CTR without a tag: silent changes', 'CTR không có tag: thay đổi âm thầm'));
  t.hop('app', 'db', { title: same(`refund: ${short(sealed.ciphertext)}`), detail: L('A better mode, no patterns. The refund is 100.', 'Một chế độ tốt hơn, không lộ khuôn mẫu. Số tiền hoàn là 100.') });
  t.hop('intruder', 'db', { status: 'error', title: same(`byte ${at} XOR 0x${mask.toString(16).padStart(2, '0')}`), detail: L('A flipped bit in the ciphertext flips the same bit in the plaintext. Who knows the format knows which byte holds the amount.', 'Lật một bit trong ciphertext là lật đúng bit đó trong plaintext. Ai biết định dạng thì biết byte nào giữ số tiền.') });
  t.hop('db', 'reader', { status: 'error', title: same(result), detail: L('Decryption succeeds, since decryption cannot fail here. Unauthenticated CBC has the same problem in another shape, and its padding errors have let attackers decrypt whole messages.', 'Giải mã thành công, vì ở đây giải mã không thể thất bại. CBC không xác thực cũng có vấn đề đó dưới hình thức khác, và lỗi padding của nó từng cho kẻ tấn công giải mã cả thông điệp.') });
  t.phase(L('The same change against a tag', 'Vẫn thay đổi đó, trước một tag'));
  t.hop('db', 'reader', { status: refused ? 'success' : 'error', title: refused ? L('Refused', 'Từ chối') : L('Accepted', 'Chấp nhận'), detail: L('Use a mode with authentication built in, and this whole family of mistakes is gone.', 'Hãy dùng chế độ có sẵn xác thực, và cả họ lỗi này biến mất.') });
  return t.build({ ok: repeated === 0 && result === order, code: 'hidden-but-not-protected', summary: L('Secrecy and integrity are two properties. ECB fails at the first, plain CTR and CBC at the second.', 'Bí mật và toàn vẹn là hai thuộc tính. ECB trượt cái thứ nhất, CTR và CBC trần trượt cái thứ hai.') }, { repeated, result, refused });
}
