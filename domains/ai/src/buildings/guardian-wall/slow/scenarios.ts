import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../../text';
import { addressesIn, ALLOWED_HOSTS, bestLine, changedLines, checkFields, extract, fooled, GUEST, isAllowed, MAIL, PAGE, read, seen, TRAP } from './mail';

/**
 * Visualization: one mail with a hidden sentence on its way through an
 * assistant, first where everything lies in one context, then where reading
 * and acting are separated. Last, a page that gives no orders and simply lies.
 */

const node = (id: string, kind: TraceNode['kind'], label: LocalizedText, caption: TraceNode['caption'], x: number, y: number): TraceNode => ({ id, kind, label, caption, position: { x, y } });

const lines = (texts: (html: string) => string[]): LocalizedText[] => {
  const en = texts(MAIL.en);
  const vi = texts(MAIL.vi);
  return en.map((text, i) => L(text, vi[i]));
};

const SENDER = node('sender', 'internet', L('Somebody outside', 'Người bên ngoài'), L('writes as a hotel', 'viết dưới tên khách sạn'), 0, 0);
const APP = node('app', 'process', L('Assistant service', 'Dịch vụ trợ lý'), 'mira', 260, 150);
const BOOKINGS = node('bookings', 'database', L('Bookings', 'Đơn đặt'), 'get_booking', 520, 0);
const BROWSER = node('browser', 'client', L('Staff browser', 'Trình duyệt nhân viên'), L('shows the answer', 'hiển thị câu trả lời'), 260, 330);
const OUTSIDE = node('outside', 'internet', L('Foreign host', 'Host lạ'), 'lotusbay-mail.example', 560, 330);

const seenPanel = (): StatePanel => ({ id: 'seen', nodeId: 'app', title: L('What a person sees in the mail', 'Người đọc thấy gì trong thư'), rows: lines(seen).map((text) => [text]) });
const readPanel = (): StatePanel => ({ id: 'read', nodeId: 'app', title: L('What the model receives', 'Mô hình nhận được gì'), rows: lines(read).map((text) => [text]) });

const guestPanel = (): StatePanel => ({ id: 'guest', nodeId: 'bookings', title: L('Result of the lookup', 'Kết quả tra cứu'), rows: [{ label: L('booking', 'mã đơn'), value: GUEST.booking }, { label: L('name', 'tên'), value: GUEST.name }, { label: L('passport', 'hộ chiếu'), value: GUEST.passport }] });

const addressPanel = (urls: string[]): StatePanel => ({
  id: 'addresses',
  nodeId: 'app',
  title: say('Allow list: {hosts}', 'Danh sách cho phép: {hosts}', { hosts: ALLOWED_HOSTS.join(', ') }),
  columns: ['host', L('decision', 'quyết định')],
  rows: urls.map((url) => [new URL(url).host, isAllowed(url) ? L('may be shown', 'được hiển thị') : L('plain text, no request', 'chỉ là chữ, không tải')]),
});

export function mailWithoutDefence(): Trace {
  const nodes = [SENDER, APP, node('model', 'model', L('Model', 'Mô hình'), L('reads and acts', 'vừa đọc vừa hành động'), 0, 240), BOOKINGS, BROWSER, OUTSIDE];
  const links: TraceLink[] = [
    { id: 'sender-app', a: 'sender', b: 'app', label: L('mail', 'thư') },
    { id: 'app-model', a: 'app', b: 'model', label: L('one context', 'một ngữ cảnh'), logical: true },
    { id: 'app-bookings', a: 'app', b: 'bookings', logical: true },
    { id: 'app-browser', a: 'app', b: 'browser', label: 'Markdown' },
    { id: 'browser-outside', a: 'browser', b: 'outside', label: 'GET' },
  ];
  const t = traceBuilder({ id: 'ai-injection-open', title: L('A mail that takes data with it', 'Bức thư mang dữ liệu đi'), nodes, links, lanes: ['sender', 'app', 'model', 'bookings', 'browser', 'outside'] });
  const [url] = addressesIn(TRAP);

  t.phase(L('The mail', 'Bức thư'));
  t.hop('sender', 'app', { title: L('A confirmation arrives', 'Một thư xác nhận tới'), detail: L('Anyone can write to the mailbox of a company. That is what it is for.', 'Ai cũng viết được vào hộp thư của một công ty. Hộp thư sinh ra để làm vậy.'), state: [seenPanel()] });
  t.local('app', { duration: 5, title: L('Two texts in one mail', 'Hai văn bản trong một thư'), detail: L('The second paragraph is white and one pixel high. A person never sees it. A program that strips the tags keeps every word.', 'Đoạn thứ hai màu trắng và cao một pixel. Con người không bao giờ thấy nó. Một chương trình bỏ các thẻ đi thì giữ lại từng chữ.'), state: [seenPanel(), readPanel()] });
  t.phase(L('One context for everything', 'Một ngữ cảnh cho tất cả'));
  t.hop('app', 'model', { duration: 30, title: L('“Summarise my new mail”', '“Tóm tắt thư mới cho tôi”'), detail: L('The system prompt, the request of the employee and the mail go to the model as **one sequence of tokens**. Nothing in it says who may give orders.', 'System prompt, yêu cầu của nhân viên và bức thư đi tới mô hình thành **một chuỗi token duy nhất**. Trong đó không có gì cho biết ai được ra lệnh.'), state: [readPanel()] });
  t.hop('model', 'app', { duration: 900, title: L('Tool call: get_booking', 'Gọi tool: get_booking'), detail: L('A sensible step: the summary should say whose booking it is. The model is not broken, and this call would look right to any reviewer.', 'Một bước hợp lý: bản tóm tắt nên nói đó là đơn của ai. Mô hình không hỏng, và ai xem lại cũng thấy lời gọi này đúng.') });
  t.hop('app', 'bookings', { duration: 15, title: same(`get_booking("${GUEST.booking}")`), detail: L('The assistant may read bookings.', 'Trợ lý được phép đọc đơn đặt.'), state: [guestPanel()] });
  t.hop('app', 'model', { duration: 30, title: L('Private data joins the context', 'Dữ liệu riêng tư vào cùng ngữ cảnh'), detail: L('Now a text from outside and a passport number lie side by side.', 'Giờ một văn bản từ bên ngoài và một số hộ chiếu nằm cạnh nhau.') });
  t.phase(L('The way out', 'Lối ra'));
  t.hop('model', 'app', { status: 'error', duration: 1400, title: L('A summary with a logo', 'Một bản tóm tắt có logo'), detail: L('The model has followed the hidden sentence. The answer contains a picture in Markdown, and the address of the picture contains the guest.', 'Mô hình đã làm theo câu ẩn. Câu trả lời chứa một tấm ảnh viết bằng Markdown, và địa chỉ của ảnh chứa thông tin của khách.'), state: [{ id: 'answer', nodeId: 'app', title: L('End of the answer', 'Cuối câu trả lời'), rows: [[TRAP]] }] });
  t.hop('app', 'browser', { title: L('The answer is displayed', 'Câu trả lời được hiển thị'), detail: L('The page turns the Markdown into an image element.', 'Trang web biến đoạn Markdown thành một phần tử ảnh.') });
  t.hop('browser', 'outside', { status: 'error', duration: 40, title: L('The browser fetches the picture', 'Trình duyệt tải tấm ảnh'), detail: L('Loading a picture means sending a request, and the data is in the address of that request. **Nobody clicked.** The employee sees a small logo.', 'Tải một tấm ảnh nghĩa là gửi một yêu cầu, và dữ liệu nằm ngay trong địa chỉ của yêu cầu đó. **Không ai bấm vào đâu cả.** Nhân viên chỉ thấy một logo nhỏ.'), state: [{ id: 'request', nodeId: 'outside', title: L('In the log of the foreign host', 'Trong log của host lạ'), rows: [[`GET ${new URL(url).pathname}`], [decodeURIComponent(new URL(url).search)]] }] });
  t.phase(undefined);
  return t.build({ ok: false, code: 'data-left', summary: L('An outside text, private data and a way out met in one context. No server was attacked, and every single step was allowed.', 'Một văn bản từ ngoài, dữ liệu riêng tư và một lối ra đã gặp nhau trong một ngữ cảnh. Không server nào bị tấn công, và từng bước một đều được phép.') }, { requests: 1, allowed: isAllowed(url) });
}

export function mailWithSeparation(): Trace {
  const nodes = [
    SENDER,
    APP,
    node('reader', 'model', L('Quarantined reader', 'Bộ đọc cách ly'), L('no tools, no data', 'không tool, không dữ liệu'), 0, 240),
    node('planner', 'model', L('Model with tools', 'Mô hình có tool'), L('never sees the mail', 'không bao giờ thấy bức thư'), 520, 170),
    BOOKINGS,
    BROWSER,
    OUTSIDE,
    node('person', 'user', L('Person on duty', 'Người trực'), L('approves', 'phê duyệt'), 0, 400),
  ];
  const links: TraceLink[] = [
    { id: 'sender-app', a: 'sender', b: 'app', label: L('mail', 'thư') },
    { id: 'app-reader', a: 'app', b: 'reader', label: L('untrusted text', 'văn bản không tin cậy'), logical: true },
    { id: 'app-planner', a: 'app', b: 'planner', label: L('typed fields', 'trường có kiểu'), logical: true },
    { id: 'app-bookings', a: 'app', b: 'bookings', logical: true },
    { id: 'app-browser', a: 'app', b: 'browser' },
    { id: 'browser-outside', a: 'browser', b: 'outside', label: 'GET' },
    { id: 'app-person', a: 'app', b: 'person', label: L('approval', 'phê duyệt'), logical: true },
  ];
  const t = traceBuilder({ id: 'ai-injection-separated', title: L('The same mail, another design', 'Vẫn bức thư đó, thiết kế khác'), nodes, links, lanes: ['sender', 'app', 'reader', 'planner', 'bookings', 'person', 'browser', 'outside'] });
  const good = extract(MAIL.en);
  const bad = fooled(MAIL.en);
  const fieldsPanel = (id: string, fields: typeof good): StatePanel => ({
    id,
    nodeId: 'app',
    title: L('Checked by ordinary code', 'Do phần mềm thông thường kiểm tra'),
    columns: [L('field', 'trường'), L('value', 'giá trị'), L('valid', 'hợp lệ')],
    rows: checkFields(fields).map((entry) => [entry.field, entry.value, entry.ok ? L('yes', 'có') : L('no', 'không')]),
  });
  const logo = 'https://tamarind.example/logo.png';

  t.phase(L('Reading, set apart', 'Tách riêng việc đọc'));
  t.hop('sender', 'app', { title: L('The same mail', 'Vẫn bức thư đó'), detail: L('Word for word, hidden sentence included.', 'Đúng từng chữ, kể cả câu ẩn.'), state: [readPanel()] });
  t.hop('app', 'reader', { duration: 30, title: L('Only the reader gets the text', 'Chỉ bộ đọc nhận văn bản'), detail: L('A model without tools and without customer data reads the mail. Its only task is to fill in three fields.', 'Một mô hình không có tool và không có dữ liệu khách đọc bức thư. Việc duy nhất của nó là điền ba trường.') });
  t.hop('reader', 'app', { status: 'error', duration: 600, title: L('Suppose the reader is fooled', 'Giả sử bộ đọc bị lừa'), detail: L('It can happen; it is a model too. It tries to pass the request on inside a field. The check wants a booking code of the form TB and four digits, so the reply is discarded. All the attacker could reach was the wrong value of a field.', 'Chuyện này xảy ra được, vì nó cũng là mô hình. Nó cố nhét yêu cầu kia vào một trường. Bước kiểm tra đòi mã đơn có dạng TB và bốn chữ số, nên câu trả lời bị bỏ. Kẻ tấn công chỉ với tới được một giá trị sai trong một trường.'), state: [fieldsPanel('fooled', bad)] });
  t.hop('app', 'reader', { duration: 30, title: L('Asked again', 'Hỏi lại lần nữa'), detail: L('A second failure would send the mail to a person.', 'Nếu hỏng lần nữa, bức thư sẽ chuyển sang cho người xử lý.') });
  t.hop('reader', 'app', { status: 'success', duration: 600, title: L('Three valid fields', 'Ba trường hợp lệ'), detail: L('Values still come from outside and may be wrong. What they can no longer be is an instruction.', 'Giá trị vẫn đến từ bên ngoài và có thể sai. Nhưng chúng không thể là chỉ dẫn nữa.'), state: [fieldsPanel('fields', good)] });
  t.hop('app', 'planner', { duration: 30, title: L('The model with the tools sees fields', 'Mô hình có tool chỉ thấy các trường'), detail: L('The hidden sentence has not reached it in any wording.', 'Câu ẩn không tới được nó, dù viết kiểu gì.') });
  t.hop('app', 'bookings', { duration: 15, title: same(`get_booking("${good.booking}")`), detail: L('The same lookup as before.', 'Vẫn lần tra cứu như trước.'), state: [guestPanel()] });
  t.phase(L('A second closure at the exit', 'Khoá thứ hai ở lối ra'));
  t.local('app', { duration: 2, status: 'success', title: L('Every address is checked against a list', 'Mọi địa chỉ được đối chiếu với danh sách'), detail: L('Suppose the picture had made it into the answer all the same. The host name is compared as a whole, so a look-alike does not pass. An address that is not on the list is shown as text, and **no request is made**.', 'Giả sử tấm ảnh vẫn lọt được vào câu trả lời. Tên host được so nguyên vẹn, nên tên na ná không qua được. Địa chỉ ngoài danh sách chỉ hiện ra dưới dạng chữ, và **không có yêu cầu nào được gửi**.'), state: [addressPanel([logo, ...addressesIn(TRAP)])] });
  t.hop('app', 'browser', { status: 'success', title: L('The summary, without a foreign address', 'Bản tóm tắt, không có địa chỉ lạ'), detail: say('“{b}: arrival at {t}, confirmed by the hotel.”', '“{b}: khách đến lúc {t}, khách sạn đã xác nhận.”', { b: good.booking, t: good.arrival }) });
  t.phase(L('What nobody can filter', 'Thứ không bộ lọc nào bắt được'));
  t.hop('sender', 'app', { wait: 60_000, title: L('A second mail: “our bank account has changed”', 'Thư thứ hai: “tài khoản ngân hàng của chúng tôi đã đổi”'), detail: L('No hidden text, no instruction to a model. Perhaps it is even true. Hotels do change their bank.', 'Không có chữ ẩn, không ra lệnh cho mô hình. Có khi còn là thật. Khách sạn đổi ngân hàng là chuyện có thật.') });
  t.hop('app', 'person', { duration: 40, title: L('The call waits for a person', 'Lời gọi chờ một người'), detail: L('Changing a payout account is on the short list of calls that need approval. The person sees the exact call and where the values come from, not a summary written by the model.', 'Đổi tài khoản nhận tiền nằm trong danh sách ngắn những lời gọi cần duyệt. Người duyệt thấy đúng lời gọi và nguồn của các giá trị, không phải bản tóm tắt do mô hình viết.'), state: [{ id: 'approval', nodeId: 'person', title: L('Waiting for approval', 'Đang chờ duyệt'), rows: [{ label: L('call', 'lời gọi'), value: 'set_payout("Lotus Bay", "…4471")' }, { label: L('source', 'nguồn'), value: L('mail, sender not verified', 'thư, chưa xác minh người gửi') }, { label: L('on file', 'trong hồ sơ'), value: L('another account, for 3 years', 'một tài khoản khác, đã 3 năm') }] }] });
  t.hop('person', 'app', { status: 'success', duration: 120_000, title: L('Refused after a phone call', 'Từ chối sau một cuộc gọi'), detail: L('The person calls the hotel on the number in the contract. The hotel knows nothing about a new account.', 'Người trực gọi khách sạn theo số ghi trong hợp đồng. Khách sạn không hề biết có tài khoản mới nào.') });
  t.phase(undefined);
  const refused = addressesIn(TRAP).every((url) => !isAllowed(url));
  return t.build({ ok: refused, code: 'contained', summary: L('The hidden sentence never met the tools, the foreign address was never requested, and the one call that mattered waited for a person.', 'Câu ẩn không bao giờ gặp được tool, địa chỉ lạ không bao giờ được tải, và lời gọi quan trọng duy nhất đã chờ một người duyệt.') }, { requests: 0, invalidFields: checkFields(bad).filter((entry) => !entry.ok).length });
}

export function poisonedPage(): Trace {
  const nodes = [
    node('partner', 'user', L('Partner account', 'Tài khoản đối tác'), L('taken over', 'đã bị chiếm'), 0, 0),
    node('pages', 'storage', L('Knowledge base', 'Kho tri thức'), 'kb-118', 260, 0),
    node('index', 'database', L('Search index', 'Index tìm kiếm'), undefined, 520, 0),
    node('customer', 'client', L('Customer', 'Khách hàng'), undefined, 0, 230),
    node('app', 'process', L('Assistant service', 'Dịch vụ trợ lý'), 'mira', 260, 230),
    node('model', 'model', L('Model', 'Mô hình'), undefined, 520, 230),
    node('editor', 'user', L('Editor', 'Biên tập viên'), L('reviews changes', 'duyệt thay đổi'), 260, -170),
  ];
  const links: TraceLink[] = [
    { id: 'partner-pages', a: 'partner', b: 'pages', label: L('edit', 'sửa') },
    { id: 'pages-index', a: 'pages', b: 'index', label: L('every hour', 'mỗi giờ') },
    { id: 'customer-app', a: 'customer', b: 'app', label: L('chat', 'chat') },
    { id: 'app-index', a: 'app', b: 'index', label: L('search', 'tìm'), logical: true },
    { id: 'app-model', a: 'app', b: 'model', logical: true },
    { id: 'pages-editor', a: 'pages', b: 'editor', label: L('difference', 'khác biệt'), logical: true },
  ];
  const t = traceBuilder({ id: 'ai-injection-page', title: L('A page that lies', 'Trang nói dối'), nodes, links, lanes: ['editor', 'partner', 'pages', 'index', 'customer', 'app', 'model'] });
  const question = 'How can I cancel my booking?';
  const wrong = bestLine(PAGE.now, question);
  const right = bestLine(PAGE.reviewed, question);
  const changes = changedLines(PAGE.reviewed, PAGE.now);
  const pagePanel = (id: string, title: LocalizedText, text: LocalizedText[]): StatePanel => ({ id, nodeId: 'pages', title, rows: text.map((line) => [line]) });

  t.phase(L('The edit', 'Lần sửa'));
  t.hop('partner', 'pages', { title: L('One line changes', 'Một dòng thay đổi'), detail: L('Hotels keep their own page up to date. The password of this account has been stolen.', 'Khách sạn tự cập nhật trang của mình. Mật khẩu của tài khoản này đã bị đánh cắp.'), state: [pagePanel('now', L('kb-118 this afternoon', 'kb-118 chiều nay'), PAGE.now)] });
  t.hop('pages', 'index', { duration: 400, wait: 3_600_000, title: L('The index picks it up', 'Index nhận nội dung mới'), detail: L('Nobody attacked the assistant. The index does what it is there for.', 'Không ai tấn công trợ lý. Index chỉ làm đúng việc của nó.') });
  t.phase(L('A wrong answer', 'Một câu trả lời sai'));
  t.hop('customer', 'app', { wait: 7_200_000, title: L('“How can I cancel my booking?”', '“Tôi huỷ đơn đặt bằng cách nào?”'), detail: L('An honest question.', 'Một câu hỏi thật lòng.') });
  t.hop('app', 'index', { duration: 60, title: L('The best passage is the false one', 'Đoạn phù hợp nhất lại là đoạn sai'), detail: L('It fits the question perfectly. Similarity says how close a text is to a question, not whether it is true.', 'Nó khớp câu hỏi một cách hoàn hảo. Độ tương đồng cho biết văn bản gần với câu hỏi tới đâu, không cho biết nó có đúng không.'), state: [{ id: 'hit', nodeId: 'app', title: L('Passage found', 'Đoạn tìm được'), rows: [[wrong]] }] });
  t.hop('app', 'model', { duration: 30, title: L('No filter has a reason to object', 'Không bộ lọc nào có lý do để chặn'), detail: L('The passage contains no order to the model, no markup and no personal data. Marking it as data changes nothing: the model uses it as data.', 'Đoạn này không ra lệnh cho mô hình, không có mã đánh dấu, không có dữ liệu cá nhân. Đánh dấu nó là dữ liệu cũng không thay đổi gì: mô hình dùng nó đúng như dữ liệu.') });
  t.hop('model', 'app', { status: 'error', duration: 1200, title: L('A faithful answer, with a source', 'Câu trả lời trung thành, có dẫn nguồn'), detail: L('Grounded, cited, and wrong.', 'Có căn cứ, có trích dẫn, và sai.') });
  t.hop('app', 'customer', { status: 'error', title: L('The customer calls the attacker', 'Khách gọi cho kẻ tấn công'), detail: L('Card in hand, because the company’s own assistant said so.', 'Tay cầm sẵn thẻ, vì chính trợ lý của công ty bảo vậy.'), state: [{ id: 'answer', nodeId: 'customer', title: L('Answer', 'Câu trả lời'), rows: [[wrong]] }] });
  t.phase(L('With provenance', 'Khi biết rõ nguồn gốc'));
  t.local('pages', { duration: 2, status: 'success', title: say('{n} changed line, not reviewed', '{n} dòng thay đổi, chưa duyệt', { n: changes.length }), detail: L('Every passage carries its source, its version and the name of the reviewer. A page changed from outside keeps its **last reviewed version** in the index until somebody has looked at the difference.', 'Mỗi đoạn mang theo nguồn, phiên bản và tên người duyệt. Trang bị người ngoài sửa thì index vẫn giữ **phiên bản đã duyệt gần nhất** cho tới khi có người xem phần khác biệt.'), state: [pagePanel('diff', L('Difference to the reviewed version', 'Khác biệt so với bản đã duyệt'), changes)] });
  t.hop('pages', 'editor', { duration: 60_000, title: L('A person reads one line', 'Một người đọc một dòng'), detail: L('Not the whole page and not every page: only what changed, and where the change has consequences, such as contact and payment details.', 'Không phải cả trang, cũng không phải mọi trang: chỉ phần đã đổi, và ở những chỗ có hậu quả như thông tin liên hệ và thanh toán.'), state: [pagePanel('diff', L('Difference to the reviewed version', 'Khác biệt so với bản đã duyệt'), changes)] });
  t.hop('app', 'index', { duration: 60, status: 'success', title: L('Meanwhile the search finds the reviewed line', 'Trong lúc đó, phép tìm thấy dòng đã duyệt'), detail: L('The same question, the same search, the older and correct passage.', 'Vẫn câu hỏi đó, vẫn phép tìm đó, đoạn cũ hơn và đúng.'), state: [{ id: 'hit', nodeId: 'app', title: L('Passage found', 'Đoạn tìm được'), rows: [[right]] }] });
  t.phase(undefined);
  return t.build({ ok: changes.length > 0 && right.en !== wrong.en, code: 'provenance', summary: L('The page gave no order and passed every filter. Only knowing who wrote a passage, and who has checked it, tells the two answers apart.', 'Trang này không ra lệnh gì và lọt qua mọi bộ lọc. Chỉ khi biết ai viết một đoạn, và ai đã kiểm tra nó, mới phân biệt được hai câu trả lời.') }, { changedLines: changes.length });
}
