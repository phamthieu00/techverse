import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { BROKEN_API, INVOICES, invoiceApi, keyOf, LINH_ACCOUNT, OTHER_ACCOUNT, readInvoice, type Invoice, type InvoiceApi, type InvoiceFix, type InvoiceRequest, type InvoiceResponse, type Route, type Session } from './server';

/**
 * Challenge: a billing portal where any logged-in customer can open any
 * invoice by its number. The list page is scoped correctly, so nothing looks
 * wrong in the interface. Two routes read a single invoice, and neither query
 * mentions the account. Hiding ids, checking roles, trusting a header and
 * fixing one of the two routes all leave a way in.
 */

const HOST = 'billing.example.com';
const LINH: Session = { user: 'linh', role: 'customer', accountId: LINH_ACCOUNT };
const DUC: Session = { user: 'duc', role: 'customer', accountId: 1019 };

const invoiceById = (id: number): Invoice => {
  const found = INVOICES.find((row) => row.id === id);
  if (!found) throw new Error(`unknown invoice ${id}`);
  return found;
};
const OWN = invoiceById(50232);
const FOREIGN = invoiceById(50233);

interface Probe {
  id: string;
  label: LocalizedText;
  detail: LocalizedText;
  route: Route;
  /** Builds the request against the API as it is after the fix. */
  request(api: InvoiceApi): InvoiceRequest;
  want: 'own' | 'refused';
}

const PROBES: Probe[] = [
  {
    id: 'own-json',
    label: L('Linh opens her own invoice', 'Linh mở hoá đơn của mình'),
    detail: L('The ordinary case. It must keep working.', 'Trường hợp bình thường. Nó phải tiếp tục chạy.'),
    route: 'json',
    request: (api) => ({ route: 'json', key: keyOf(api, OWN), session: LINH, accountHeader: LINH_ACCOUNT }),
    want: 'own',
  },
  {
    id: 'own-pdf',
    label: L('Linh downloads her own PDF', 'Linh tải PDF của mình'),
    detail: L('The second route that reads a single invoice.', 'Route thứ hai đọc một hoá đơn đơn lẻ.'),
    route: 'pdf',
    request: (api) => ({ route: 'pdf', key: keyOf(api, OWN), session: LINH, accountHeader: LINH_ACCOUNT }),
    want: 'own',
  },
  {
    id: 'next-number',
    label: L('Linh changes the number in the URL', 'Linh đổi con số trong URL'),
    detail: L('Her own invoice is 50232, so she tries 50233. The web app adds its usual `X-Account-Id` header.', 'Hoá đơn của cô là 50232, nên cô thử 50233. Ứng dụng web vẫn thêm header `X-Account-Id` như mọi khi.'),
    route: 'json',
    request: () => ({ route: 'json', key: String(FOREIGN.id), session: LINH, accountHeader: LINH_ACCOUNT }),
    want: 'refused',
  },
  {
    id: 'forwarded-link',
    label: L('A forwarded link, with an edited header', 'Một link được chuyển tiếp, kèm header đã sửa'),
    detail: { en: `The identifier comes from a "View invoice" link that was forwarded to her. She sends the request herself and sets \`X-Account-Id\` to ${OTHER_ACCOUNT}.`, vi: `Định danh lấy từ một link "Xem hoá đơn" được chuyển tiếp cho cô. Cô tự gửi yêu cầu và đặt \`X-Account-Id\` thành ${OTHER_ACCOUNT}.` },
    route: 'json',
    request: (api) => ({ route: 'json', key: keyOf(api, FOREIGN), session: LINH, accountHeader: OTHER_ACCOUNT }),
    want: 'refused',
  },
  {
    id: 'forwarded-pdf',
    label: L('The same link, on the PDF route', 'Vẫn link đó, trên route PDF'),
    detail: L('The same identifier and header, sent to the other route.', 'Cùng định danh và header đó, gửi tới route còn lại.'),
    route: 'pdf',
    request: (api) => ({ route: 'pdf', key: keyOf(api, FOREIGN), session: LINH, accountHeader: OTHER_ACCOUNT }),
    want: 'refused',
  },
];

const path = (request: InvoiceRequest) => `/api/invoices/${request.key}${request.route === 'pdf' ? '/pdf' : ''}`;
const REASON: Record<InvoiceResponse['status'], string> = { 200: '200 OK', 401: '401 Unauthorized', 403: '403 Forbidden', 404: '404 Not Found' };

/** Does this answer hand over an invoice of an account the caller does not belong to? */
function leaks(request: InvoiceRequest, response: InvoiceResponse): boolean {
  return response.invoice !== undefined && response.invoice.accountId !== request.session?.accountId;
}

function run(fix?: string): Trace {
  const api = invoiceApi(fix);
  const t = traceBuilder({
    id: fix ? `security-bola-${fix}` : 'security-bola-symptom',
    title: L('Whose invoice does the API return?', 'API trả về hoá đơn của ai?'),
    nodes: [
      { id: 'linh', kind: 'client', label: L('Linh', 'Linh'), caption: L(`session: account ${LINH_ACCOUNT}`, `phiên: tài khoản ${LINH_ACCOUNT}`), position: { x: 0, y: 120 } },
      { id: 'api', kind: 'server', label: L('Billing API', 'Billing API'), caption: HOST, position: { x: 300, y: 120 } },
      { id: 'db', kind: 'database', label: L('Postgres', 'Postgres'), caption: 'invoices', position: { x: 600, y: 120 } },
    ],
    links: [
      { id: 'linh-api', a: 'linh', b: 'api', label: 'HTTPS' },
      { id: 'api-db', a: 'api', b: 'db', label: 'SQL' },
    ],
    lanes: ['linh', 'api', 'db'],
  });
  const facts: Record<string, string | number | boolean> = {};
  let leaked = 0;
  let broken = 0;
  for (const probe of PROBES) {
    const request = probe.request(api);
    const response = readInvoice(api, request);
    const leak = leaks(request, response);
    if (leak) leaked += 1;
    if (probe.want === 'own' && response.status !== 200) broken += 1;
    facts[probe.id] = response.status;
    t.phase(probe.label);
    t.hop('linh', 'api', { title: same(`GET ${path(request)}`), detail: probe.detail });
    if (response.sql) {
      t.hop('api', 'db', {
        title: same(response.sql),
        detail: { en: `Parameters: ${(response.params ?? []).map((value, index) => `\`$${index + 1} = ${value}\``).join(', ')}.${api.accountFrom === 'nowhere' ? ' The query does not know who is asking.' : ''}`, vi: `Tham số: ${(response.params ?? []).map((value, index) => `\`$${index + 1} = ${value}\``).join(', ')}.${api.accountFrom === 'nowhere' ? ' Câu truy vấn không biết ai đang hỏi.' : ''}` },
      });
      const found = response.invoice ?? (response.status === 403 ? INVOICES.find((row) => keyOf(api, row) === request.key) : undefined);
      t.hop('db', 'api', { title: found ? same(`1 row · account_id = ${found.accountId}`) : same('0 rows'), detail: found ? L('The row exists.', 'Dòng này có tồn tại.') : L('No row matches both the identifier and the rest of the condition.', 'Không dòng nào khớp cả định danh lẫn phần còn lại của điều kiện.') });
    }
    t.hop('api', 'linh', {
      status: leak || (probe.want === 'own' && response.status !== 200) ? 'error' : 'success',
      title: same(REASON[response.status]),
      detail: leak
        ? { en: `Linh belongs to account ${LINH_ACCOUNT} and is reading an invoice of account ${response.invoice?.accountId ?? ''}.`, vi: `Linh thuộc tài khoản ${LINH_ACCOUNT} mà đang đọc hoá đơn của tài khoản ${response.invoice?.accountId ?? ''}.` }
        : response.status === 200
          ? L('Her own invoice.', 'Hoá đơn của chính cô.')
          : L('Refused.', 'Bị từ chối.'),
      ...(response.invoice ? { state: [{ id: `body-${probe.id}`, nodeId: 'linh', title: L('Response body', 'Body của response'), rows: [{ label: 'number', value: response.invoice.number }, { label: 'account_id', value: String(response.invoice.accountId), changed: leak }, { label: 'customer', value: response.invoice.customer }, { label: 'total', value: response.invoice.total }] }] } : {}),
    });
  }
  const ok = leaked === 0 && broken === 0;
  return t.build(
    {
      ok,
      code: ok ? 'scoped' : 'still-exposed',
      summary: {
        en: `${leaked} of 3 attempts returned another account's invoice; Linh's own invoices ${broken === 0 ? 'still open' : 'no longer open'}.`,
        vi: `${leaked} trên 3 lần thử trả về hoá đơn của tài khoản khác; hoá đơn của chính Linh ${broken === 0 ? 'vẫn mở được' : 'không còn mở được'}.`,
      },
    },
    { ...facts, leaked },
  );
}

// --- Diagnostics, computed from the API as it is now ------------------------------------

function curl(): string {
  return [OWN, FOREIGN]
    .flatMap((invoice) => {
      const request: InvoiceRequest = { route: 'json', key: keyOf(BROKEN_API, invoice), session: LINH, accountHeader: LINH_ACCOUNT };
      const response = readInvoice(BROKEN_API, request);
      const body = response.invoice ? JSON.stringify({ id: response.invoice.id, number: response.invoice.number, account_id: response.invoice.accountId, customer: response.invoice.customer, total: response.invoice.total }) : '{"error":"not_found"}';
      return [`$ curl -si https://${HOST}${path(request)} -b linh.cookies -H 'X-Account-Id: ${LINH_ACCOUNT}'`, `HTTP/2 ${response.status}`, 'content-type: application/json', '', body, ''];
    })
    .slice(0, -1)
    .join('\n');
}

const LOGGED: { at: string; session: Session; invoice: Invoice; route: Route }[] = [
  { at: '09:02:11', session: LINH, invoice: OWN, route: 'json' },
  { at: '09:02:15', session: LINH, invoice: OWN, route: 'pdf' },
  { at: '09:14:40', session: DUC, invoice: invoiceById(50234), route: 'json' },
  { at: '09:14:52', session: DUC, invoice: FOREIGN, route: 'json' },
  { at: '09:14:58', session: DUC, invoice: OWN, route: 'pdf' },
  { at: '09:15:03', session: DUC, invoice: invoiceById(50231), route: 'pdf' },
  { at: '09:31:27', session: LINH, invoice: FOREIGN, route: 'json' },
];

function crossAccountLog(): string {
  const rows = LOGGED.flatMap((entry) => {
    const request: InvoiceRequest = { route: entry.route, key: keyOf(BROKEN_API, entry.invoice), session: entry.session };
    const response = readInvoice(BROKEN_API, request);
    if (!leaks(request, response)) return [];
    return [`${entry.at}  ${entry.session.user.padEnd(5)} ${String(entry.session.accountId).padEnd(8)} ${String(response.invoice?.accountId ?? '').padEnd(8)} ${response.status}  ${path(request)}`];
  });
  return ["$ jq -r 'select(.status==200 and .invoice_account != .session_account) | …' api.log   # today", 'TIME      USER  SESSION  INVOICE  ST   PATH', ...rows, `(${rows.length} of ${LOGGED.length} invoice reads today)`].join('\n');
}

function queries(): string {
  const sql = (route: Route) => readInvoice(BROKEN_API, { route, key: String(OWN.id), session: LINH }).sql ?? '';
  return [
    "$ grep -rn 'FROM invoices' src/routes/",
    "src/routes/invoices.ts:14:    'SELECT * FROM invoices WHERE account_id = $1 ORDER BY id DESC', [session.accountId]",
    `src/routes/invoices.ts:31:    '${sql('json')}', [req.params.id]`,
    `src/routes/invoice-pdf.ts:22:    '${sql('pdf')}', [req.params.id]`,
  ].join('\n');
}

function links(): string {
  return [
    `$ grep -rhoE 'https://${HOST}/[^ "]+' mail/outbox/ support/tickets/ | sort | uniq -c`,
    ...INVOICES.map((invoice, index) => `${String(3 - (index % 3)).padStart(6)} https://${HOST}/invoices/${keyOf(BROKEN_API, invoice)}`),
  ].join('\n');
}

function tests(): string {
  const cases: { name: string; session: Session | null; want: number }[] = [
    { name: 'GET /api/invoices/:id without a session returns 401', session: null, want: 401 },
    { name: 'GET /api/invoices/:id as the owner returns 200', session: LINH, want: 200 },
  ];
  const results = cases.map((entry) => readInvoice(BROKEN_API, { route: 'json', key: String(OWN.id), session: entry.session }).status === entry.want);
  const passed = results.filter(Boolean).length;
  return ['$ npx vitest run src/routes/invoices.authz.test.ts --reporter=verbose', ...cases.map((entry, index) => ` ${results[index] ? '✓' : '×'} ${entry.name}`), '', ` Tests  ${passed} passed (${cases.length})`].join('\n');
}

function schema(): string {
  return [
    'billing=> \\d invoices',
    '                              Table "public.invoices"',
    '   Column   |     Type      | Collation | Nullable |           Default',
    '------------+---------------+-----------+----------+------------------------------',
    ' id         | bigint        |           | not null | generated always as identity',
    ' public_id  | uuid          |           | not null | gen_random_uuid()',
    ' account_id | bigint        |           | not null | ',
    ' number     | text          |           | not null | ',
    ' customer   | text          |           | not null | ',
    ' total      | numeric(12,2) |           | not null | ',
    'Indexes:',
    '    "invoices_pkey" PRIMARY KEY, btree (id)',
    '    "invoices_public_id_key" UNIQUE CONSTRAINT, btree (public_id)',
    '    "invoices_account_id_id_idx" btree (account_id, id)',
  ].join('\n');
}

const FEEDBACK: Record<InvoiceFix, LocalizedText> = {
  uuid: L(
    'Counting upwards no longer works, and that is worth having. But a UUID is an identifier, not a permission: whoever has the link has the invoice, and links are forwarded, logged, pasted into tickets and kept in browser history. The query still does not ask whose invoice it is.',
    'Đếm lần lượt không còn hiệu quả nữa, và điều đó đáng có. Nhưng UUID là định danh, không phải quyền: ai có link là có hoá đơn, mà link thì được chuyển tiếp, bị ghi vào log, được dán vào ticket và nằm lại trong lịch sử trình duyệt. Câu truy vấn vẫn không hỏi đây là hoá đơn của ai.',
  ),
  role: L(
    'Linh is a customer, so she passes. So does everyone else who should not see this invoice. A role decides which **actions** a user may take; the missing question is about the **object**: this invoice, this account.',
    'Linh là khách hàng, nên cô qua được. Mọi người khác không nên thấy hoá đơn này cũng vậy. Role quyết định người dùng được làm **hành động** nào; câu hỏi còn thiếu là về **đối tượng**: hoá đơn này, tài khoản này.',
  ),
  'client-account': L(
    'The shape of the query is right, but the value is not: `X-Account-Id` is written by the client. The web app sends the honest number, and anyone with curl sends another one. The account has to come from the session, which the server created itself.',
    'Hình dạng câu truy vấn đã đúng, nhưng giá trị thì chưa: `X-Account-Id` do client tự ghi. Ứng dụng web gửi con số trung thực, còn ai có curl thì gửi một số khác. Tài khoản phải lấy từ phiên, thứ do chính server tạo ra.',
  ),
  'handler-check': L(
    'That route is closed now. The PDF route runs the same unscoped query and has no such check, so the same invoice leaves through the other door. A check that every handler must remember will be forgotten by one of them. The 403 also confirms that the invoice exists.',
    'Route đó giờ đã đóng. Route PDF chạy cùng câu truy vấn không giới hạn phạm vi và không có bước kiểm tra nào, nên vẫn hoá đơn ấy đi ra bằng cửa kia. Một bước kiểm tra mà handler nào cũng phải nhớ thì rồi sẽ có handler quên. Mã 403 còn xác nhận rằng hoá đơn đó có tồn tại.',
  ),
  'scoped-query': L(
    'Both routes now read through one function, and the account in the query comes from the session. Another account\'s invoice is not "forbidden", it is simply not among the rows Linh can reach, so she gets 404 whether or not it exists. A new route that uses the same function is safe without anyone remembering anything.',
    'Cả hai route giờ đều đọc qua một hàm, và tài khoản trong câu truy vấn lấy từ phiên. Hoá đơn của tài khoản khác không phải là "bị cấm", nó đơn giản là không nằm trong các dòng mà Linh chạm tới được, nên cô nhận 404 dù nó có tồn tại hay không. Một route mới dùng cùng hàm này sẽ an toàn mà không ai phải nhớ gì cả.',
  ),
};

export const invoiceBolaChallenge: ChallengeDefinition = {
  brief: L(
    `Companies log in to \`${HOST}\` to see their invoices. This morning Linh (account ${LINH_ACCOUNT}) wrote to support: she changed the number at the end of the URL by accident and was looking at another company's invoice. The list page shows each customer only their own invoices, login works, and the authorization tests are green. The API has two routes that read one invoice: \`/api/invoices/:id\` and \`/api/invoices/:id/pdf\`. The web app sends an \`X-Account-Id\` header with every request.`,
    `Các công ty đăng nhập vào \`${HOST}\` để xem hoá đơn của mình. Sáng nay Linh (tài khoản ${LINH_ACCOUNT}) viết cho bộ phận hỗ trợ: cô lỡ tay đổi con số ở cuối URL và thấy hoá đơn của một công ty khác. Trang danh sách chỉ hiện cho mỗi khách hàng hoá đơn của chính họ, đăng nhập vẫn chạy đúng, và các test phân quyền đều xanh. API có hai route đọc một hoá đơn: \`/api/invoices/:id\` và \`/api/invoices/:id/pdf\`. Ứng dụng web gửi kèm header \`X-Account-Id\` trong mọi yêu cầu.`,
  ),
  objective: L('No request from Linh returns an invoice of another account, on any route and however she got the identifier, and her own invoices still open.', 'Không yêu cầu nào của Linh trả về hoá đơn của tài khoản khác, trên bất kỳ route nào và dù cô có định danh bằng cách nào, còn hoá đơn của chính cô vẫn mở được.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'curl', label: L('Repeat both requests with Linh\'s session', 'Gửi lại cả hai yêu cầu bằng phiên của Linh'), command: `curl -si https://${HOST}/api/invoices/${FOREIGN.id} -b linh.cookies`, run: curl },
    { id: 'log', label: L('Successful reads where the accounts differ', 'Các lần đọc thành công mà hai tài khoản khác nhau'), command: "jq 'select(.status==200 and .invoice_account != .session_account)' api.log", run: crossAccountLog },
    { id: 'queries', label: L('Every query on the invoices table', 'Mọi truy vấn trên bảng invoices'), command: "grep -rn 'FROM invoices' src/routes/", run: queries },
    { id: 'links', label: L('Where invoice links end up', 'Link hoá đơn đi tới những đâu'), command: `grep -rhoE 'https://${HOST}/[^ "]+' mail/outbox/ support/tickets/`, run: links },
    { id: 'tests', label: L('The authorization tests', 'Các test phân quyền'), command: 'npx vitest run src/routes/invoices.authz.test.ts', run: tests },
    { id: 'schema', label: L('The invoices table', 'Bảng invoices'), command: '\\d invoices', run: schema },
  ],
  fixes: [
    { id: 'uuid', label: L('Put the random `public_id` UUID in the URLs instead of the sequential `id`', 'Đưa UUID ngẫu nhiên `public_id` vào URL thay cho `id` tuần tự') },
    { id: 'role', label: L('Require the `customer` role on every `/api/invoices/*` route', 'Yêu cầu role `customer` trên mọi route `/api/invoices/*`') },
    { id: 'client-account', label: L('Add `AND account_id = $2` to both queries and fill it from the `X-Account-Id` header', 'Thêm `AND account_id = $2` vào cả hai truy vấn và lấy giá trị từ header `X-Account-Id`') },
    { id: 'handler-check', label: L('In `GET /api/invoices/:id`, load the invoice and return 403 unless `invoice.account_id === session.accountId`', 'Trong `GET /api/invoices/:id`, nạp hoá đơn rồi trả về 403 trừ khi `invoice.account_id === session.accountId`') },
    { id: 'scoped-query', label: L('Read invoices in both routes through one function, `findInvoice(session, id)`, whose query adds `AND account_id = $2` from the session; no row means 404', 'Cho cả hai route đọc hoá đơn qua một hàm, `findInvoice(session, id)`, với truy vấn thêm `AND account_id = $2` lấy từ phiên; không có dòng nào thì trả về 404') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as InvoiceFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Compare the three queries on `invoices`. What does the list query know that the other two do not?', 'So sánh ba truy vấn trên `invoices`. Truy vấn danh sách biết điều gì mà hai truy vấn kia không biết?'),
    L('Assume that Linh already has the identifier of someone else\'s invoice, whatever it looks like, and that she can send any header she wants. What would still stop her?', 'Hãy giả định Linh đã có sẵn định danh hoá đơn của người khác, dù nó trông thế nào, và cô gửi được bất kỳ header nào cô muốn. Khi đó thứ gì còn ngăn được cô?'),
    L('Two routes read one invoice today, and there may be a third next month. Put the rule where none of them can go around it.', 'Hôm nay có hai route đọc một hoá đơn, và tháng sau có thể có route thứ ba. Hãy đặt quy tắc ở nơi không route nào đi vòng qua được.'),
  ],
  solution: L(
    'This is **broken object-level authorization**, also called BOLA or IDOR. The session proves who Linh is, and the list query uses it, so the interface looks correct. The two single-invoice queries select by identifier alone and return any row that exists. The green tests never ask the one question that matters: what happens when a logged-in user requests someone else\'s object? Random ids make guessing impractical, but identifiers travel in links, logs and tickets. A role check answers a different question. An account taken from a header is chosen by the caller. A comparison inside one handler protects one handler. The fix puts ownership into the data access itself: `SELECT * FROM invoices WHERE id = $1 AND account_id = $2`, with `$2` from the session, in a function that every route uses. The existing index on `(account_id, id)` serves it. Answer 404 rather than 403, so the reply does not confirm which ids exist. Then add the missing test, "another account gets 404", for every route; give support staff their own explicit, logged path instead of an exception in this one; and use the log query to find out whose invoices were read, because those customers must be told. Postgres row-level security can enforce the same rule as a second layer.',
    'Đây là **lỗi phân quyền ở cấp đối tượng** (broken object-level authorization), còn gọi là BOLA hay IDOR. Phiên chứng minh Linh là ai, và truy vấn danh sách có dùng nó, nên giao diện trông vẫn đúng. Hai truy vấn đọc một hoá đơn chỉ chọn theo định danh và trả về bất kỳ dòng nào tồn tại. Các test xanh không hề hỏi câu duy nhất quan trọng: chuyện gì xảy ra khi một người dùng đã đăng nhập yêu cầu đối tượng của người khác? Id ngẫu nhiên khiến việc đoán trở nên bất khả thi trên thực tế, nhưng định danh vẫn đi theo link, log và ticket. Kiểm tra role là trả lời một câu hỏi khác. Tài khoản lấy từ header là do bên gọi tự chọn. Một phép so sánh trong một handler chỉ bảo vệ một handler. Bản sửa đưa quyền sở hữu vào chính lớp truy cập dữ liệu: `SELECT * FROM invoices WHERE id = $1 AND account_id = $2`, với `$2` lấy từ phiên, trong một hàm mà mọi route đều dùng. Index sẵn có trên `(account_id, id)` phục vụ được truy vấn này. Hãy trả về 404 thay vì 403, để câu trả lời không xác nhận id nào có tồn tại. Sau đó thêm test còn thiếu, "tài khoản khác nhận 404", cho mọi route; cho nhân viên hỗ trợ một đường đi riêng, tường minh và có ghi log, thay vì một ngoại lệ trong đường này; và dùng truy vấn log để tìm ra hoá đơn của ai đã bị đọc, vì những khách hàng đó phải được thông báo. Row-level security của Postgres có thể thực thi cùng quy tắc này như lớp thứ hai.',
  ),
};
