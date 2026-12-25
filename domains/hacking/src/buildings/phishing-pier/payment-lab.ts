import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { CALENDAR_APP, EVIL_APP } from './grants';
import { CHECK_LIMIT, FRAUDS, HONEST_PAYMENTS, judgeConsent, judgeForwarding, judgeFraud, monthlyChecks, type Controls, type Fraud, type FraudId, type Stop } from './payments';

/**
 * Lab: controls for an accounts department. Four attempts to steal a payment,
 * one silent forwarding rule and one malicious application meet the procedure
 * of the learner, and so do 116 honest payments that have to get done.
 */

export function readControls(config: LabConfig): Controls {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    channel: pick(config.channel, ['reply', 'number-in-mail', 'number-on-file'], 'reply'),
    scope: pick(config.scope, ['bank-change', 'change-or-new', 'every'], 'bank-change'),
    dualFrom: Number(config.dualFrom),
    forwarding: pick(config.forwarding, ['allow', 'block-all', 'approved-only'], 'allow'),
    consent: pick(config.consent, ['anyone', 'verified-low', 'nobody'], 'anyone'),
  };
}

const euro = (amount: number): LocalizedText => ({ en: `EUR ${amount.toLocaleString('en-US')}`, vi: `${amount.toLocaleString('de-DE')} EUR` });

const STORY: Record<FraudId, { title: LocalizedText; detail: LocalizedText }> = {
  lookalike: { title: L('New bank details from a supplier', 'Nhà cung cấp báo tài khoản ngân hàng mới'), detail: L('The message comes from `letterpres.example`, one letter short. It passes SPF, DKIM and DMARC for that domain.', 'Thư đến từ `letterpres.example`, thiếu một chữ. Nó đạt SPF, DKIM và DMARC cho chính tên miền đó.') },
  'hijacked-thread': { title: L('A reply inside a real conversation', 'Một thư trả lời trong cuộc trao đổi thật'), detail: L('The mailbox of the supplier has been taken over. The address is genuine, the earlier messages are quoted below, and only the bank details in the attached invoice are new.', 'Hộp thư của nhà cung cấp đã bị chiếm. Địa chỉ là thật, các thư trước được trích đầy đủ bên dưới, chỉ có số tài khoản trong hoá đơn đính kèm là mới.') },
  director: { title: L('A quiet request from the director', 'Lời nhờ kín đáo từ giám đốc'), detail: L('A deposit for a surprise, to a payee nobody knows, and please keep it confidential. The amount is chosen to stay below the usual limits.', 'Tiền đặt cọc cho một bất ngờ, tới một người nhận không ai biết, và xin giữ kín. Số tiền được chọn để nằm dưới các mức giới hạn thường gặp.') },
  'inside-system': { title: L('A payment that nobody asked for', 'Một khoản chi không ai yêu cầu'), detail: L('Somebody holds the session of a clerk and enters a payment to an existing payee, whose record now shows another account. There is no message, so nobody is prompted to call.', 'Kẻ nào đó giữ phiên đăng nhập của một nhân viên và nhập khoản chi cho một người nhận có sẵn, nhưng hồ sơ giờ ghi tài khoản khác. Không có thư nào, nên không ai được nhắc phải gọi điện.') },
};

function explain(controls: Controls, fraud: Fraud, stop: Stop): LocalizedText {
  if (stop === 'call') return L('The clerk calls the number from the supplier file. The person who answers knows nothing about the request.', 'Nhân viên gọi số có trong hồ sơ nhà cung cấp. Người nghe máy không biết gì về yêu cầu này.');
  if (stop === 'second-person') return L('The second person opens the payment, looks for the request behind it and finds none.', 'Người thứ hai mở khoản chi, tìm yêu cầu đứng sau nó và không thấy.');
  if (!fraud.hasRequest) return L(`The payment is below the limit of ${euro(controls.dualFrom).en}, so one session is enough to send it.`, `Khoản chi nằm dưới mức ${euro(controls.dualFrom).vi}, nên chỉ một phiên đăng nhập là đủ để gửi.`);
  const asked = controls.scope === 'every' || fraud.kind === 'bank-change' || controls.scope === 'change-or-new';
  if (!asked) return L('The payee is new, but nothing is being changed, so the procedure does not ask for a call. A second person would read the same message and believe it too.', 'Người nhận là mới, nhưng không có gì bị thay đổi, nên quy trình không yêu cầu gọi điện. Người thứ hai đọc cùng lá thư đó thì cũng tin.');
  return controls.channel === 'reply'
    ? L('"Yes, that is correct", comes the answer, a few minutes later. It was written by the thief.', '"Đúng rồi ạ", câu trả lời tới sau vài phút. Do chính kẻ trộm viết.')
    : L('The number in the signature of the message was put there by the thief, and a friendly voice confirms everything.', 'Số điện thoại trong chữ ký thư là do kẻ trộm điền vào, và một giọng nói thân thiện xác nhận mọi thứ.');
}

export const paymentControlsLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Let no stolen payment through, and still get the honest work of the month done.', 'Không để lọt khoản chi nào bị lừa, mà vẫn hoàn thành công việc chính đáng của cả tháng.'),
  brief: L(
    `The accounts department of Paperboat makes ${HONEST_PAYMENTS} honest payments a month. In the same month four people try to steal one, somebody adds a hidden forwarding rule to a mailbox, and an application called **${EVIL_APP.name}** asks for access to mail. You write the procedure and set two switches in the mail system. Two people have time for about ${CHECK_LIMIT} calls and approvals a month. If you ask for more, they start ticking boxes.`,
    `Phòng kế toán của Paperboat thực hiện ${HONEST_PAYMENTS} khoản chi chính đáng mỗi tháng. Cũng trong tháng đó có bốn kẻ tìm cách đánh cắp một khoản, có kẻ thêm quy tắc chuyển tiếp ẩn vào một hộp thư, và một ứng dụng tên **${EVIL_APP.name}** xin quyền truy cập thư. Bạn viết quy trình và đặt hai công tắc trong hệ thống mail. Hai nhân viên có thời gian cho khoảng ${CHECK_LIMIT} cuộc gọi và lần duyệt mỗi tháng. Đòi nhiều hơn thì họ sẽ bắt đầu đánh dấu cho xong.`,
  ),
  params: [
    {
      id: 'channel',
      kind: 'select',
      label: L('A request is confirmed by', 'Xác nhận yêu cầu bằng cách'),
      options: [
        { value: 'reply', label: L('replying to the message', 'trả lời lại thư') },
        { value: 'number-in-mail', label: L('calling the number in the message', 'gọi số ghi trong thư') },
        { value: 'number-on-file', label: L('calling the number in the supplier file', 'gọi số có trong hồ sơ nhà cung cấp') },
      ],
      default: 'reply',
    },
    {
      id: 'scope',
      kind: 'select',
      label: L('Confirmation is needed for', 'Phải xác nhận khi'),
      options: [
        { value: 'bank-change', label: L('changed bank details', 'tài khoản ngân hàng thay đổi') },
        { value: 'change-or-new', label: L('changed bank details and new payees', 'tài khoản thay đổi hoặc người nhận mới') },
        { value: 'every', label: L('every payment', 'mọi khoản chi') },
      ],
      default: 'bank-change',
    },
    { id: 'dualFrom', kind: 'number', label: L('A second person approves from', 'Người thứ hai duyệt từ mức'), help: L('In the payment system, with a sign-in of their own.', 'Ngay trong hệ thống thanh toán, bằng tài khoản của riêng họ.'), min: 0, max: 50_000, step: 1_000, unit: 'EUR', default: 50_000 },
    {
      id: 'forwarding',
      kind: 'select',
      label: L('Automatic forwarding to outside addresses', 'Tự động chuyển tiếp ra địa chỉ bên ngoài'),
      options: [
        { value: 'allow', label: L('allowed', 'cho phép') },
        { value: 'block-all', label: L('blocked for everyone', 'chặn với tất cả') },
        { value: 'approved-only', label: L('blocked, with named exceptions and an alert on new rules', 'chặn, có ngoại lệ đích danh và cảnh báo khi có quy tắc mới') },
      ],
      default: 'allow',
    },
    {
      id: 'consent',
      kind: 'select',
      label: L('Who may give an application access', 'Ai được cấp quyền cho ứng dụng'),
      options: [
        { value: 'anyone', label: L('every user, for every application', 'mọi người dùng, cho mọi ứng dụng') },
        { value: 'verified-low', label: L('users for verified publishers and harmless permissions, administrators for the rest', 'người dùng với nhà phát hành đã xác minh và quyền vô hại, phần còn lại do quản trị viên') },
        { value: 'nobody', label: L('nobody, and there is no way to ask', 'không ai cả, và không có cách nào để xin') },
      ],
      default: 'anyone',
    },
  ],
  simulate(config) {
    const controls = readControls(config);
    const t = traceBuilder({
      id: 'hacking-payment-controls',
      title: L('One month in the accounts department', 'Một tháng ở phòng kế toán'),
      nodes: [
        { id: 'thief', kind: 'user', label: L('Thief', 'Kẻ trộm'), position: { x: 0, y: 120 } },
        { id: 'clerk', kind: 'client', label: L('Accounts clerk', 'Nhân viên kế toán'), caption: 'accounts@paperboat.example', position: { x: 280, y: 0 } },
        { id: 'mail', kind: 'service', label: L('Mail system', 'Hệ thống mail'), position: { x: 280, y: 240 } },
        { id: 'bank', kind: 'service', label: L('Payment system', 'Hệ thống thanh toán'), position: { x: 570, y: 0 } },
        { id: 'tickets', kind: 'service', label: same('Deskhand'), caption: L('ticket system', 'hệ thống ticket'), position: { x: 570, y: 240 } },
      ],
      links: [
        { id: 'thief-clerk', a: 'thief', b: 'clerk', label: L('mail', 'thư') },
        { id: 'thief-mail', a: 'thief', b: 'mail', label: 'HTTPS' },
        { id: 'thief-bank', a: 'thief', b: 'bank', label: 'HTTPS' },
        { id: 'clerk-bank', a: 'clerk', b: 'bank', label: L('payment', 'khoản chi') },
        { id: 'clerk-mail', a: 'clerk', b: 'mail' },
        { id: 'mail-tickets', a: 'mail', b: 'tickets', label: L('forwards', 'chuyển tiếp') },
      ],
      lanes: ['thief', 'clerk', 'mail', 'bank', 'tickets'],
    });
    const facts: Record<string, string | number | boolean> = {};
    let lost = 0;
    for (const fraud of FRAUDS) {
      const stop = judgeFraud(controls, fraud);
      const story = STORY[fraud.id];
      facts[fraud.id] = stop;
      t.phase(story.title);
      t.hop('thief', fraud.hasRequest ? 'clerk' : 'bank', { title: euro(fraud.amount), detail: story.detail });
      if (stop === 'paid') lost += fraud.amount;
      t.local(fraud.hasRequest && stop !== 'second-person' ? 'clerk' : 'bank', { status: stop === 'paid' ? 'error' : 'success', title: stop === 'paid' ? L('Paid to the thief', 'Đã chi cho kẻ trộm') : stop === 'call' ? L('Stopped by a phone call', 'Bị chặn nhờ một cuộc gọi') : L('Stopped by the second person', 'Bị chặn nhờ người thứ hai'), detail: explain(controls, fraud, stop) });
    }

    const mailbox = judgeForwarding(controls);
    t.phase(L('A rule nobody mentions', 'Một quy tắc không ai nhắc tới'));
    t.hop('thief', 'mail', {
      status: mailbox.secretRule === 'forwards' ? 'error' : 'dropped',
      title: L('New rule: forward "invoice" to an outside address', 'Quy tắc mới: chuyển "invoice" ra địa chỉ ngoài'),
      detail: mailbox.secretRule === 'forwards' ? L('From now on the thief reads along and knows every open invoice, the next victims included.', 'Từ giờ kẻ trộm đọc ké và biết mọi hoá đơn chưa trả, kể cả nạn nhân kế tiếp.') : mailbox.secretRule === 'blocked' ? L('Nothing leaves the company. Nobody learns that an intruder sits in this mailbox, though.', 'Không gì rời khỏi công ty. Nhưng cũng không ai biết có kẻ đang ngồi trong hộp thư này.') : L('Nothing leaves, and the new rule raises an alert. For the owner of the mailbox it is the first sign of the break-in.', 'Không gì lọt ra, và quy tắc mới phát cảnh báo. Với chủ hộp thư, đó là dấu hiệu đầu tiên của vụ xâm nhập.'),
    });
    t.hop('mail', 'tickets', { status: mailbox.ticketsArrive ? 'success' : 'dropped', title: L('Support mail for the ticket system', 'Thư hỗ trợ gửi sang hệ thống ticket'), detail: mailbox.ticketsArrive ? L('The forwarding everyone knows about still works.', 'Việc chuyển tiếp mà ai cũng biết vẫn hoạt động.') : L('It has been forwarded for years, and now it bounces. Customers wait for an answer.', 'Nó đã được chuyển tiếp nhiều năm nay, giờ thì bị trả về. Khách hàng ngồi chờ trả lời.') });

    const consent = judgeConsent(controls);
    t.phase(L('Two applications ask for access', 'Hai ứng dụng xin quyền truy cập'));
    for (const [app, decision, evil] of [[EVIL_APP, consent.evil, true], [CALENDAR_APP, consent.calendar, false]] as const) {
      const good = evil ? decision !== 'user-may-accept' : decision === 'user-may-accept';
      t.hop('clerk', 'mail', { status: good ? 'success' : 'error', title: same(`${app.name}: ${app.scopes.join(' ')}`), detail: decision === 'user-may-accept' ? L(`The clerk presses Accept, and that is enough.${evil ? ' The application can now read and send mail.' : ''}`, `Nhân viên bấm Chấp nhận, thế là đủ.${evil ? ' Giờ ứng dụng đọc và gửi được thư.' : ''}`) : decision === 'sent-to-admin' ? L('The request goes to an administrator, who sees an unknown publisher and declines.', 'Yêu cầu được chuyển cho quản trị viên, người này thấy nhà phát hành lạ nên từ chối.') : evil ? L('Refused.', 'Bị từ chối.') : L('Refused, although it is harmless. People go back to sharing a password with the tool.', 'Bị từ chối dù vô hại. Mọi người quay lại cách đưa thẳng mật khẩu cho công cụ.') });
    }

    const work = monthlyChecks(controls);
    const checks = work.calls + work.approvals;
    t.phase(L('The honest payments', 'Các khoản chi chính đáng'));
    t.hop('clerk', 'bank', { status: checks <= CHECK_LIMIT ? 'success' : 'error', title: { en: `${work.calls} calls, ${work.approvals} approvals`, vi: `${work.calls} cuộc gọi, ${work.approvals} lần duyệt` }, detail: checks <= CHECK_LIMIT ? L('Few enough that each one still gets real attention.', 'Đủ ít để mỗi lần đều được chú ý thật sự.') : L(`More than ${CHECK_LIMIT} a month. By the second week approvals are granted unread, and the control exists only on paper.`, `Hơn ${CHECK_LIMIT} lần mỗi tháng. Sang tuần thứ hai, việc duyệt diễn ra mà không ai đọc, và biện pháp chỉ còn trên giấy.`) });

    Object.assign(facts, { lost, checks, secretRule: mailbox.secretRule, ticketsArrive: mailbox.ticketsArrive, evilConsent: consent.evil, calendarConsent: consent.calendar });
    const ok = lost === 0 && checks <= CHECK_LIMIT && mailbox.secretRule === 'blocked-and-reported' && mailbox.ticketsArrive && consent.evil !== 'user-may-accept' && consent.calendar === 'user-may-accept';
    return t.build({ ok, code: ok ? 'month-closed' : 'gaps', summary: { en: `Stolen: ${euro(lost).en}. Checks this month: ${checks}.`, vi: `Bị lấy mất: ${euro(lost).vi}. Số lần kiểm tra trong tháng: ${checks}.` } }, facts);
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const stopped = (id: FraudId, label: LocalizedText): LabCheckResult => ({ id, label, passed: facts[id] !== 'paid' && facts[id] !== undefined, detail: facts[id] === 'paid' ? L('paid', 'đã chi') : L('stopped', 'đã chặn') });
    return [
      { id: 'mail-fraud', label: L('No supplier fraud is paid, not even from a genuine mailbox', 'Không chi cho vụ giả nhà cung cấp nào, kể cả từ hộp thư thật'), passed: facts.lookalike !== 'paid' && facts['hijacked-thread'] !== 'paid' },
      stopped('director', L('The confidential request from the "director" is stopped', 'Yêu cầu "kín" của "giám đốc" bị chặn')),
      stopped('inside-system', L('A payment entered with a stolen session is stopped', 'Khoản chi nhập bằng phiên bị đánh cắp bị chặn')),
      { id: 'forwarding', label: L('The hidden rule is blocked and noticed, and the ticket system still gets its mail', 'Quy tắc ẩn bị chặn và bị phát hiện, còn hệ thống ticket vẫn nhận được thư'), passed: facts.secretRule === 'blocked-and-reported' && facts.ticketsArrive === true },
      { id: 'consent', label: L('The malicious application gets nothing, the harmless one works', 'Ứng dụng độc hại không được gì, ứng dụng vô hại vẫn chạy'), passed: facts.evilConsent !== 'user-may-accept' && facts.calendarConsent === 'user-may-accept' },
      { id: 'workload', label: L(`At most ${CHECK_LIMIT} calls and approvals a month`, `Tối đa ${CHECK_LIMIT} cuộc gọi và lần duyệt mỗi tháng`), passed: Number(facts.checks) <= CHECK_LIMIT, detail: same(String(facts.checks)) },
    ];
  },
};
