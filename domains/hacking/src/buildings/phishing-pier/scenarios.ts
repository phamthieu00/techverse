import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';
import { authenticationResults, dkimName, domainOf, judge, spfRecord, type Message, type Zone } from './mail';

/**
 * Three messages reach the bookkeeper of a small accounting firm, all three
 * claiming to come from the director of Paperboat. The receiving server runs
 * the same checks on each; the difference is what those checks can prove.
 */

export const RECEIVER = 'mx.ledgerly.example';
const RECIPIENT = 'books@ledgerly.example';
const DIRECTOR = 'director@paperboat.example';
const PAPERBOAT_MAIL = '192.0.2.10';
const FORGER = '203.0.113.66';
const LOOKALIKE_MAIL = '198.51.100.40';

/** What the three domains publish. The attacker is free to publish perfect records for a domain they own. */
export const PUBLIC_DNS: Zone = {
  txt: {
    'paperboat.example': ['v=spf1 mx ~all'],
    'mail2026._domainkey.paperboat.example': ['v=DKIM1; k=rsa; p=PAPERBOAT-KEY'],
    '_dmarc.paperboat.example': ['v=DMARC1; p=reject; rua=mailto:dmarc@paperboat.example'],
    'bulk-post.example': [`v=spf1 ip4:${FORGER} -all`],
    'paperb0at.example': ['v=spf1 mx -all'],
    's1._domainkey.paperb0at.example': ['v=DKIM1; k=rsa; p=LOOKALIKE-KEY'],
    '_dmarc.paperb0at.example': ['v=DMARC1; p=reject'],
  },
  mx: { 'paperboat.example': [PAPERBOAT_MAIL], 'paperb0at.example': [LOOKALIKE_MAIL] },
};

export type SenderKind = 'genuine' | 'forged' | 'lookalike';

export const MESSAGES: Record<SenderKind, Message> = {
  genuine: { from: DIRECTOR, mailFrom: DIRECTOR, ip: PAPERBOAT_MAIL, signature: { domain: 'paperboat.example', selector: 'mail2026', key: 'PAPERBOAT-KEY' } },
  forged: { from: DIRECTOR, mailFrom: 'bounce@bulk-post.example', ip: FORGER },
  lookalike: {
    from: 'director@paperb0at.example',
    mailFrom: 'director@paperb0at.example',
    ip: LOOKALIKE_MAIL,
    signature: { domain: 'paperb0at.example', selector: 's1', key: 'LOOKALIKE-KEY' },
  },
};

const SENDER: Record<SenderKind, { label: LocalizedText; title: LocalizedText }> = {
  genuine: { label: L('Paperboat mail server', 'Mail server của Paperboat'), title: L('The real director writes', 'Vị giám đốc thật gửi thư') },
  forged: { label: L('Unknown sender', 'Người gửi lạ'), title: L('Someone forges the director', 'Ai đó giả mạo giám đốc') },
  lookalike: { label: L('Lookalike mail server', 'Mail server của tên miền nhái'), title: L('A domain one character away', 'Một tên miền chỉ lệch một ký tự') },
};

const yesNo = (value: boolean): Label => (value ? L('yes', 'có') : L('no', 'không'));

export function delivery(kind: SenderKind): Trace {
  const message = MESSAGES[kind];
  const verdict = judge(PUBLIC_DNS, message);
  const envelope = domainOf(message.mailFrom);
  const from = domainOf(message.from);
  const t = traceBuilder({
    id: `hacking-spoofed-sender-${kind}`,
    title: SENDER[kind].title,
    nodes: [
      { id: 'sender', kind: 'server', label: SENDER[kind].label, caption: message.ip, position: { x: 0, y: 120 } },
      { id: 'mx', kind: 'service', label: L('Receiving server', 'Server nhận thư'), caption: RECEIVER, position: { x: 280, y: 120 } },
      { id: 'dns', kind: 'dns', label: L('Public DNS', 'DNS công khai'), caption: 'SPF · DKIM · DMARC', position: { x: 280, y: -60 } },
      { id: 'inbox', kind: 'user', label: L('Bookkeeper', 'Nhân viên kế toán'), caption: RECIPIENT, position: { x: 560, y: 120 } },
    ],
    links: [
      { id: 'sender-mx', a: 'sender', b: 'mx', label: 'SMTP' },
      { id: 'mx-dns', a: 'mx', b: 'dns', label: 'TXT', logical: true },
      { id: 'mx-inbox', a: 'mx', b: 'inbox', label: L('delivery', 'chuyển thư') },
    ],
    lanes: ['sender', 'mx', 'dns', 'inbox'],
  });

  t.phase(L('Two senders in one message', 'Hai người gửi trong một lá thư'));
  t.hop('sender', 'mx', {
    title: same(`MAIL FROM:<${message.mailFrom}>`),
    detail: L(
      'This is the envelope sender. It is used for bounces, and the reader never sees it. Whoever connects may type anything here.',
      'Đây là người gửi trên phong bì. Nó dùng để trả thư về khi không gửi được, và người đọc không bao giờ thấy nó. Bên kết nối muốn ghi gì vào đây cũng được.',
    ),
    packet: { id: 'mail-from', tone: 'data', summary: `MAIL FROM:<${message.mailFrom}>`, layers: [{ name: 'IPv4', fields: [{ name: 'Source', value: message.ip, note: L('The one thing here that the sender cannot simply make up.', 'Thứ duy nhất ở đây mà người gửi không thể tự bịa ra.') }] }, { name: 'SMTP', fields: [{ name: 'Command', value: `MAIL FROM:<${message.mailFrom}>` }] }] },
  });
  t.hop('sender', 'mx', {
    title: same(`From: "Director" <${message.from}>`),
    detail: L(
      'This is the header the mail client shows, and it is also just text. DMARC exists to connect this visible address to something that was checked.',
      'Đây là header mà ứng dụng mail hiển thị, và nó cũng chỉ là chữ. DMARC ra đời để gắn địa chỉ nhìn thấy này với một thứ đã được kiểm tra.',
    ),
    packet: {
      id: 'data',
      tone: 'data',
      summary: `From: "Director" <${message.from}>`,
      layers: [
        {
          name: 'Message',
          fields: [
            { name: 'From', value: `"Director" <${message.from}>`, ...(kind === 'lookalike' ? { note: L('A zero where the letter o should be.', 'Số 0 nằm ở chỗ đáng lẽ là chữ o.') } : {}) },
            { name: 'Subject', value: kind === 'genuine' ? 'December figures' : 'Invoice due today', ...(kind === 'genuine' ? {} : { note: L('A deadline within hours leaves no time to check.', 'Hạn chót chỉ còn vài giờ khiến người nhận không kịp kiểm tra.') }) },
            ...(message.signature ? [{ name: 'DKIM-Signature', value: `v=1; a=rsa-sha256; d=${message.signature.domain}; s=${message.signature.selector}; …` }] : []),
          ],
        },
      ],
    },
  });

  t.phase(same('SPF'));
  t.hop('mx', 'dns', { title: same(`TXT ${envelope}`), detail: L('Which addresses may send mail with this envelope domain?', 'Những địa chỉ nào được gửi thư với tên miền phong bì này?') });
  t.hop('dns', 'mx', { title: same(spfRecord(PUBLIC_DNS, envelope)[0] ?? 'no SPF record'), detail: L('The answer comes from whoever owns the envelope domain.', 'Câu trả lời đến từ người sở hữu tên miền phong bì.') });
  t.local('mx', {
    status: verdict.spfAligned ? 'success' : 'info',
    title: same(`SPF ${verdict.spf.result}`),
    detail: verdict.spfAligned
      ? L(`${message.ip} is allowed to send for ${envelope}, and that is the same domain the reader sees.`, `${message.ip} được phép gửi cho ${envelope}, và đó cũng là tên miền người đọc nhìn thấy.`)
      : L(
          `${message.ip} is allowed to send for ${envelope}. True, and useless here: the reader sees ${from}, a different domain. SPF passed, but it is not aligned.`,
          `${message.ip} được phép gửi cho ${envelope}. Đúng, nhưng vô ích ở đây: người đọc nhìn thấy ${from}, một tên miền khác. SPF đạt nhưng không khớp miền.`,
        ),
  });

  t.phase(same('DKIM'));
  if (message.signature) {
    const name = dkimName(message.signature);
    t.hop('mx', 'dns', { title: same(`TXT ${name}`), detail: L('The signature names a domain and a selector. The public key lives at that name.', 'Chữ ký ghi một tên miền và một selector. Khoá công khai nằm ở đúng tên đó.') });
    t.hop('dns', 'mx', { title: same('v=DKIM1; k=rsa; p=…'), detail: L('The public key of the signing domain.', 'Khoá công khai của tên miền đã ký.') });
  }
  t.local('mx', {
    status: verdict.dkimAligned ? 'success' : 'info',
    title: same(`DKIM ${verdict.dkim}`),
    detail: message.signature
      ? L(`The signature verifies: ${message.signature.domain} vouches for this message, and it was not changed on the way.`, `Chữ ký hợp lệ: ${message.signature.domain} đứng ra bảo đảm cho lá thư này, và nó không bị sửa trên đường đi.`)
      : L(`There is no signature. The forger does not hold the private key of ${from}, so they cannot make one.`, `Không có chữ ký nào. Kẻ giả mạo không có khoá riêng của ${from} nên không thể tạo ra nó.`),
  });

  t.phase(same('DMARC'));
  t.hop('mx', 'dns', { title: same(`TXT ${verdict.record?.at ?? `_dmarc.${from}`}`), detail: L('What does the domain the reader sees want done with mail that fails?', 'Tên miền mà người đọc nhìn thấy muốn xử lý thư không đạt ra sao?') });
  t.hop('dns', 'mx', { title: same((PUBLIC_DNS.txt[`_dmarc.${from}`] ?? [])[0] ?? 'NXDOMAIN'), detail: L('This record belongs to the From: domain, so here a forger has no say.', 'Bản ghi này thuộc về tên miền trong From:, nên kẻ giả mạo không can thiệp được.') });
  const panel: StatePanel = {
    id: 'dmarc',
    nodeId: 'mx',
    title: L('DMARC needs one aligned pass', 'DMARC cần ít nhất một kết quả đạt và khớp miền'),
    columns: [L('check', 'kiểm tra'), L('result', 'kết quả'), L('domain checked', 'tên miền được kiểm tra'), L(`matches ${from}`, `khớp với ${from}`)],
    rows: [
      ['SPF', verdict.spf.result, envelope, yesNo(verdict.spfAligned)],
      ['DKIM', verdict.dkim, message.signature?.domain ?? '—', yesNo(verdict.dkimAligned)],
      ['DMARC', verdict.dmarc, from, `p=${verdict.record?.policy ?? 'none'}`],
    ],
  };
  const headers: StatePanel = { id: 'headers', nodeId: 'mx', title: L('Header added by the receiver', 'Header do bên nhận thêm vào'), rows: authenticationResults(RECEIVER, message, verdict).map((text) => [text]) };
  t.local('mx', {
    status: verdict.dmarc === 'pass' ? 'success' : 'error',
    title: same(`DMARC ${verdict.dmarc}`),
    detail:
      verdict.dmarc === 'pass'
        ? L(`Something that passed is aligned with ${from}. The message really does come from that domain.`, `Có một kết quả đạt và khớp với ${from}. Lá thư đúng là đến từ tên miền đó.`)
        : L(`Nothing that passed belongs to ${from}. The domain owner asked for such mail to be rejected.`, `Không kết quả đạt nào thuộc về ${from}. Chủ tên miền yêu cầu từ chối những thư như vậy.`),
    state: [panel, headers],
  });

  t.phase(L('What the reader gets', 'Người đọc nhận được gì'));
  if (verdict.disposition === 'rejected') {
    t.hop('mx', 'sender', { status: 'dropped', title: same('550 5.7.1 rejected per DMARC policy'), detail: L('The forged message is refused during the SMTP conversation. The bookkeeper never has to make a decision.', 'Thư giả bị từ chối ngay trong phiên SMTP. Nhân viên kế toán không bao giờ phải đưa ra quyết định nào.') });
    return t.build({ ok: true, code: 'rejected', summary: L('Forged and refused: DMARC protects a domain against being impersonated exactly.', 'Giả mạo và bị từ chối: DMARC bảo vệ một tên miền khỏi bị mạo danh y nguyên.') }, { spf: verdict.spf.result, dkim: verdict.dkim, dmarc: verdict.dmarc });
  }
  t.hop('mx', 'inbox', { title: L('Delivered to the inbox', 'Đưa vào hộp thư đến'), detail: L('Every check passed.', 'Mọi kiểm tra đều đạt.') });
  if (kind === 'genuine') {
    t.local('inbox', { status: 'success', title: same(message.from), detail: L('The name, the domain and the checks all agree.', 'Tên người gửi, tên miền và các kết quả kiểm tra đều thống nhất.') });
    return t.build({ ok: true, code: 'delivered', summary: L('Genuine mail with an aligned SPF and DKIM pass is delivered.', 'Thư thật, SPF và DKIM đều đạt và khớp miền, được chuyển tới nơi.') }, { spf: verdict.spf.result, dkim: verdict.dkim, dmarc: verdict.dmarc });
  }
  t.local('inbox', {
    status: 'error',
    title: same(message.from),
    detail: L(
      'The checks are right: this message does come from paperb0at.example. They cannot say that the domain belongs to someone else. What helps now is a habit and a rule: a payment request or a change of bank details is confirmed by calling a number already on file.',
      'Các kiểm tra đều đúng: lá thư này thật sự đến từ paperb0at.example. Chúng không thể nói rằng tên miền ấy thuộc về người khác. Lúc này thứ giúp được là một thói quen và một quy định: yêu cầu thanh toán hay đổi tài khoản ngân hàng phải được xác nhận bằng cách gọi vào số điện thoại đã lưu từ trước.',
    ),
    state: [
      {
        id: 'compare',
        nodeId: 'inbox',
        title: L('Side by side', 'Đặt cạnh nhau'),
        rows: [
          { label: L('expected', 'mong đợi'), value: domainOf(DIRECTOR) },
          { label: L('received', 'nhận được'), value: from, changed: true },
        ],
      },
    ],
  });
  return t.build(
    { ok: false, code: 'lookalike-delivered', summary: L('All three checks pass, and it is still a scam. They prove which domain sent a message, not whether you should trust that domain.', 'Cả ba kiểm tra đều đạt mà vẫn là lừa đảo. Chúng chứng minh tên miền nào đã gửi thư, chứ không chứng minh tên miền đó đáng tin.') },
    { spf: verdict.spf.result, dkim: verdict.dkim, dmarc: verdict.dmarc },
  );
}
