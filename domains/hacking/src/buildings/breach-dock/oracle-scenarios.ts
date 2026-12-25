import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace } from '@techverse/lab-engine';
import { askForCharacter, FIRST_CODE, LAST_CODE, requestsFor, SHOP, visitorTextIsParsed, type Handling } from './oracle';

/**
 * A page that only ever says "found" or "not found", and still gives away a
 * voucher code. The questions are described in words; the point is what the
 * page answers, and why a bound value ends the conversation.
 */

const VISITOR = '203.0.113.90';
const VOUCHER = 'R7KQ-2MXD-90';
const DELAY_SECONDS = 2;
type Channel = 'difference' | 'delay' | 'parameter';

const TITLE: Record<Channel, LocalizedText> = {
  difference: L('A page that says yes or no', 'Trang web chỉ nói có hoặc không'),
  delay: L('A page that always looks the same', 'Trang web lúc nào cũng giống nhau'),
  parameter: L('The same questions to a bound value', 'Vẫn những câu hỏi đó, với giá trị được bind'),
};

const range = (low: number, high: number): string => (low === high ? `"${String.fromCharCode(low)}"` : `"${String.fromCharCode(low)}" … "${String.fromCharCode(high)}" (${high - low + 1})`);

export function guessing(channel: Channel): Trace {
  const handling: Handling = channel === 'parameter' ? 'parameter' : 'concat';
  const parsed = visitorTextIsParsed(handling, 'number');
  const { questions, found } = askForCharacter(VOUCHER);
  const t = traceBuilder({
    id: `hacking-yes-no-leak-${channel}`,
    title: TITLE[channel],
    nodes: [
      { id: 'visitor', kind: 'user', label: L('Visitor', 'Khách truy cập'), caption: VISITOR, position: { x: 0, y: 100 } },
      { id: 'app', kind: 'service', label: L('Order status page', 'Trang trạng thái đơn hàng'), caption: SHOP, position: { x: 300, y: 100 } },
      { id: 'db', kind: 'database', label: L('Database', 'Cơ sở dữ liệu'), caption: L('orders, vouchers', 'đơn hàng, voucher'), position: { x: 600, y: 100 } },
    ],
    links: [
      { id: 'visitor-app', a: 'visitor', b: 'app', label: 'HTTPS' },
      { id: 'app-db', a: 'app', b: 'db', label: 'SQL' },
    ],
    lanes: ['visitor', 'app', 'db'],
  });
  const code: StatePanel = {
    id: 'code',
    nodeId: 'app',
    title: L('How the page builds its query', 'Trang này ghép câu truy vấn ra sao'),
    rows: [[parsed ? 'query("SELECT 1 FROM orders WHERE id = " + id)' : 'query("SELECT 1 FROM orders WHERE id = $1", [id])']],
  };
  t.phase(L('What the page is for', 'Trang này dùng để làm gì'));
  t.hop('visitor', 'app', { title: same('GET /order-status?id=1042'), detail: channel === 'delay' ? L('The page answers "Thank you, we will e-mail you the status" in every case. It never shows data and never shows an error.', 'Trong mọi trường hợp trang đều trả lời "Cảm ơn, chúng tôi sẽ gửi trạng thái qua e-mail". Nó không bao giờ hiện dữ liệu hay lỗi.') : L('The page answers "found" or "not found". It never shows a row of the database and never shows an error.', 'Trang trả lời "tìm thấy" hoặc "không tìm thấy". Nó không bao giờ hiện dòng dữ liệu nào và không bao giờ hiện lỗi.'), state: [code] });

  t.phase(L('Questions', 'Những câu hỏi'));
  if (!parsed) {
    for (const wanted of ['yes', 'no'] as const) {
      t.hop('visitor', 'app', { title: wanted === 'yes' ? L('1042, with a condition that is true', '1042, kèm một điều kiện đúng') : L('1042, with a condition that is false', '1042, kèm một điều kiện sai'), detail: L('The visitor compares the two answers. If they differ, the page can be questioned.', 'Khách so hai câu trả lời. Nếu chúng khác nhau thì trang này có thể bị tra hỏi.') });
      t.hop('app', 'db', { title: L('Query text and value, separately', 'Câu truy vấn và giá trị, tách riêng'), detail: L('The statement was parsed before the value arrived. Whatever the value contains, it can no longer become part of the statement.', 'Câu lệnh đã được phân tích cú pháp trước khi giá trị tới. Giá trị chứa gì đi nữa cũng không thể trở thành một phần của câu lệnh.') });
      t.hop('db', 'app', { status: 'success', title: same('22P02 invalid input syntax for type integer'), detail: L('The column is a number, and this text is not one. The database refuses it and logs the attempt. No condition was evaluated.', 'Cột này là số, còn đoạn văn bản này thì không. Cơ sở dữ liệu từ chối và ghi log lần thử đó. Không điều kiện nào được tính cả.') });
      t.hop('app', 'visitor', { title: L('"Not found"', '"Không tìm thấy"'), detail: L('The same answer for both, in the same time.', 'Cả hai lần đều một câu trả lời, trong cùng thời gian.') });
    }
    return t.build({ ok: true, code: 'no-oracle', summary: L('Two opposite questions, one answer: nothing can be learned here.', 'Hai câu hỏi trái ngược, một câu trả lời: không học được gì ở đây.') }, { charactersLeaked: 0, requests: 2 });
  }

  t.local('app', { status: 'error', title: L('The text becomes part of the query', 'Văn bản trở thành một phần của câu truy vấn'), detail: L('The visitor adds a condition of their own behind the number. The database evaluates it together with the rest, and it may look at any table this user can read. The page now answers questions that nobody meant to allow.', 'Khách thêm một điều kiện của riêng mình vào sau con số. Cơ sở dữ liệu tính nó cùng phần còn lại, và nó được phép nhìn vào mọi bảng mà user này đọc được. Giờ trang web trả lời những câu hỏi mà không ai định cho phép.') });
  let seconds = 0;
  questions.forEach((question, index) => {
    const elapsed = channel === 'delay' && question.answer ? DELAY_SECONDS : 0;
    seconds += elapsed;
    t.hop('visitor', 'app', {
      status: 'error',
      duration: 20 + elapsed * 1000,
      title: { en: `Question ${index + 1}: does the voucher start after "${question.pivot}"?`, vi: `Câu hỏi ${index + 1}: voucher có bắt đầu sau "${question.pivot}" không?` },
      detail:
        channel === 'delay'
          ? L(`The visitor asked the database to wait ${DELAY_SECONDS} seconds if the answer is yes. The page came back ${question.answer ? `after ${DELAY_SECONDS} seconds: yes` : 'at once: no'}.`, `Khách nhờ cơ sở dữ liệu chờ ${DELAY_SECONDS} giây nếu câu trả lời là có. Trang trả về ${question.answer ? `sau ${DELAY_SECONDS} giây: có` : 'ngay lập tức: không'}.`)
          : L(`The page says "${question.answer ? 'found' : 'not found'}", which means ${question.answer ? 'yes' : 'no'}. Half of the remaining characters are gone.`, `Trang nói "${question.answer ? 'tìm thấy' : 'không tìm thấy'}", nghĩa là ${question.answer ? 'có' : 'không'}. Một nửa số ký tự còn lại bị loại.`),
      state: [{ id: 'range', nodeId: 'visitor', title: L('What the first character can still be', 'Ký tự đầu tiên còn có thể là gì'), rows: [{ label: L('before', 'trước'), value: index === 0 ? range(FIRST_CODE, LAST_CODE) : range(questions[index - 1]!.low, questions[index - 1]!.high) }, { label: L('after', 'sau'), value: range(question.low, question.high), changed: true }] }],
    });
  });
  const total = requestsFor(VOUCHER.length);
  t.local('visitor', { status: 'error', title: { en: `First character: "${found}"`, vi: `Ký tự đầu tiên: "${found}"` }, detail: L(`${questions.length} answers for one character. The whole voucher of ${VOUCHER.length} characters takes at most ${total} requests, which a small program sends while its owner has a coffee.`, `${questions.length} câu trả lời cho một ký tự. Cả voucher ${VOUCHER.length} ký tự cần tối đa ${total} request, một chương trình nhỏ gửi xong trong lúc chủ nó uống tách cà phê.`) });
  return t.build(
    { ok: false, code: channel === 'delay' ? 'leaked-by-time' : 'leaked-by-difference', summary: channel === 'delay' ? L('Nothing on the page changed. The clock gave the answers.', 'Trên trang không có gì thay đổi. Chính đồng hồ đã trả lời.') : L('No row was ever shown. The difference between two pages was enough.', 'Chưa từng có dòng dữ liệu nào hiện ra. Chỉ cần sự khác biệt giữa hai trang là đủ.') },
    { charactersLeaked: 1, requests: questions.length, secondsWaited: seconds, found },
  );
}
