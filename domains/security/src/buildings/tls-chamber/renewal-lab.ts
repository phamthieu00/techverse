import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { amount, facts, say, screen } from '../../text';
import { acmeStage, DUPLICATE_LIMIT, IDENTIFIERS, LIFETIME_DAYS, playPolicy, REPAIR_DAYS, REVOCATION_HOURS, type RenewalPolicy } from './acme';

/**
 * Lab: one certificate with a wildcard on twelve servers, 45-day lifetimes.
 * Choose the proof, the renewal trigger, the schedule, the reload and the
 * monitoring so that it survives a normal cycle, a mass revocation and two
 * failures that nobody reports.
 */

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const count = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.round(value)) : fallback);

const read = (config: LabConfig): RenewalPolicy => ({
  proof: pick(config.proof, ['http-01', 'dns-01-zone', 'dns-01-delegated'] as const, 'http-01'),
  trigger: pick(config.trigger, ['fixed-60', 'every-run', 'third', 'ari'] as const, 'fixed-60'),
  everyHours: count(config.everyHours, 168),
  reload: pick(config.reload, ['none', 'hook'] as const, 'none'),
  watch: pick(config.watch, ['job-mail', 'file', 'served'] as const, 'job-mail'),
  alertDays: count(config.alertDays, 3),
});

const days = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(1));

export const renewalAutopilotLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(`Customers never see an expired or revoked certificate, silent failures are reported at least ${REPAIR_DAYS} days ahead without false alarms, and a stolen web server cannot rewrite the DNS of the shop.`, `Khách hàng không bao giờ thấy chứng chỉ hết hạn hay đã bị thu hồi, lỗi âm thầm được báo trước ít nhất ${REPAIR_DAYS} ngày mà không báo động giả, và một web server bị chiếm không sửa được DNS của shop.`),
  brief: L(
    `The shop uses one certificate for \`${IDENTIFIERS[0]}\` and \`${IDENTIFIERS[1]}\` on twelve web servers. The year is 2028 and certificates live **${LIFETIME_DAYS} days**. Each run plays four things. **An ordinary renewal.** **A mass revocation**: the CA finds a mistake of its own and must revoke within ${REVOCATION_HOURS} hours; it says so through ACME Renewal Information (ARI) and in no other machine-readable way. **Failure A**: a new base image no longer contains the timer, so the client simply stops running. **Failure B**: the client renews, but one server refuses to reload because of a typo elsewhere in its configuration. The team needs ${REPAIR_DAYS} days to react during holidays. The CA issues at most ${DUPLICATE_LIMIT} certificates a week for the same set of names.`,
    `Shop dùng một chứng chỉ cho \`${IDENTIFIERS[0]}\` và \`${IDENTIFIERS[1]}\` trên mười hai web server. Đang là năm 2028 và chứng chỉ sống **${LIFETIME_DAYS} ngày**. Mỗi lần chạy diễn lại bốn chuyện. **Một lần gia hạn bình thường.** **Một đợt thu hồi hàng loạt**: CA phát hiện sai sót của chính mình và phải thu hồi trong vòng ${REVOCATION_HOURS} giờ; nó thông báo qua ACME Renewal Information (ARI), ngoài ra không có cách nào khác cho máy đọc. **Hỏng hóc A**: base image mới không còn timer, nên client đơn giản là thôi chạy. **Hỏng hóc B**: client gia hạn được, nhưng một server từ chối nạp lại vì một lỗi gõ ở chỗ khác trong cấu hình. Đội cần ${REPAIR_DAYS} ngày để xử lý trong kỳ nghỉ. CA cấp tối đa ${DUPLICATE_LIMIT} chứng chỉ mỗi tuần cho cùng một tập tên.`,
  ),
  params: [
    { id: 'proof', kind: 'select', label: L('Proof of control', 'Cách chứng minh'), options: [{ value: 'http-01', label: L('HTTP-01 on port 80', 'HTTP-01 ở cổng 80') }, { value: 'dns-01-zone', label: L('DNS-01, API token for the whole zone', 'DNS-01, API token cho cả zone') }, { value: 'dns-01-delegated', label: L('DNS-01, _acme-challenge delegated to a zone of its own', 'DNS-01, _acme-challenge uỷ quyền sang một zone riêng') }], default: 'http-01' },
    { id: 'trigger', kind: 'select', label: L('Renew', 'Gia hạn khi'), options: [{ value: 'fixed-60', label: L('60 days after issuance', '60 ngày sau khi cấp') }, { value: 'every-run', label: L('at every run', 'mỗi lần chạy') }, { value: 'third', label: L('when a third of the lifetime is left', 'còn một phần ba thời hạn') }, { value: 'ari', label: L('when ARI says so', 'khi ARI báo') }], default: 'fixed-60' },
    { id: 'everyHours', kind: 'number', label: L('The client runs every', 'Client chạy mỗi'), min: 1, max: 168, step: 1, unit: 'h', default: 168 },
    { id: 'reload', kind: 'select', label: L('After a renewal', 'Sau khi gia hạn'), options: [{ value: 'none', label: L('files are replaced', 'tệp được thay') }, { value: 'hook', label: L('files are replaced and a deploy hook reloads nginx', 'tệp được thay và deploy hook nạp lại nginx') }], default: 'none' },
    { id: 'watch', kind: 'select', label: L('Monitoring looks at', 'Giám sát nhìn vào'), options: [{ value: 'job-mail', label: L('mail from the job when it fails', 'email từ job khi nó thất bại') }, { value: 'file', label: L('the expiry date of the file on each server', 'ngày hết hạn của tệp trên từng server') }, { value: 'served', label: L('the certificate each server presents, from outside', 'chứng chỉ mà từng server đưa ra, nhìn từ ngoài') }], default: 'job-mail' },
    { id: 'alertDays', kind: 'number', label: L('Alert when less than this is left', 'Cảnh báo khi còn ít hơn'), min: 1, max: 40, step: 1, unit: 'days', default: 3 },
  ],
  simulate(config): Trace {
    const policy = read(config);
    const r = playPolicy(policy);
    const t = traceBuilder({ id: 'security-acme-renewal-lab', title: L('45 days on autopilot', '45 ngày bay tự động'), ...acmeStage(['customer', 'client', 'ca', 'dns']) });
    t.phase(L('First issue', 'Cấp lần đầu'));
    t.hop('client', 'ca', { status: r.issued ? 'success' : 'error', title: r.issued ? L('Both names are proven', 'Cả hai tên đã được chứng minh') : L('The wildcard cannot be proven', 'Không chứng minh được wildcard'), detail: r.issued ? (r.zoneExposed ? L('It works. The token that writes the TXT record can also write every other record, and it lies on twelve servers.', 'Chạy được. Token ghi bản ghi TXT cũng ghi được mọi bản ghi khác, và nó nằm trên mười hai server.') : L('The servers can write to one small zone that contains nothing but challenge records.', 'Các server chỉ ghi được vào một zone nhỏ không chứa gì ngoài bản ghi challenge.')) : L('For `*.shop.example` the CA offers dns-01 and nothing else. Besides, its request to port 80 would land on any one of twelve servers.', 'Với `*.shop.example`, CA chỉ đưa ra dns-01. Hơn nữa, request của nó tới cổng 80 sẽ rơi vào bất kỳ server nào trong mười hai cái.') });
    if (!r.issued) {
      return t.build({ ok: false, code: 'not-issued', summary: L('There is no certificate, so there is nothing to renew yet.', 'Chưa có chứng chỉ, nên chưa có gì để gia hạn.') }, { issued: false, servedExpires: true, replacedAfterHours: -1, warning: 0, falseAlarm: false, zoneExposed: false });
    }

    t.phase(L('An ordinary cycle', 'Một chu kỳ bình thường'));
    if (r.rateLimited) {
      t.hop('client', 'ca', { status: 'error', title: same('429 rateLimited'), detail: say('A run every {h} hours is {n} orders a week for the same names. The client burns its allowance and then cannot renew when it must.', 'Chạy mỗi {h} giờ là {n} order một tuần cho cùng các tên. Client tiêu hết hạn mức rồi không gia hạn được đúng lúc cần.', { h: policy.everyHours, n: Math.floor(168 / policy.everyHours) }), state: [screen('limit', 'ca', L('Error', 'Lỗi'), [`too many certificates (${DUPLICATE_LIMIT}) already issued for this exact set of identifiers in the last 168h0m0s`])] });
    } else {
      t.hop('client', 'ca', { status: r.renewedWithLeft > 0 ? 'success' : 'error', title: r.renewedWithLeft > 0 ? say('Renewed with {d} days left', 'Gia hạn khi còn {d} ngày', { d: amount(r.renewedWithLeft) }) : L('Expired before the renewal', 'Hết hạn trước khi gia hạn'), detail: r.renewedWithLeft > 0 ? L('Worst case: the certificate became due just after a run, and waited for the next one.', 'Trường hợp xấu nhất: chứng chỉ tới hạn ngay sau một lần chạy, và phải chờ lần sau.') : L('The interval was chosen when certificates lived 90 days. It is a number in a config file, so nothing adjusted it.', 'Khoảng cách này được chọn từ thời chứng chỉ sống 90 ngày. Nó chỉ là một con số trong tệp cấu hình, nên không gì tự điều chỉnh nó.') });
    }
    t.hop('customer', 'client', { status: r.servedExpires ? 'error' : 'success', title: r.servedExpires ? same('NET::ERR_CERT_DATE_INVALID') : L('A valid certificate', 'Chứng chỉ hợp lệ'), detail: policy.reload === 'none' && r.renewedWithLeft > 0 && !r.rateLimited ? L('The new file is on disk. nginx read the old one when it started and has kept it in memory ever since.', 'Tệp mới đã ở trên đĩa. nginx đọc tệp cũ lúc khởi động và giữ nó trong bộ nhớ từ đó tới giờ.') : r.servedExpires ? L('The browser refuses the page.', 'Trình duyệt từ chối trang.') : L('The deploy hook ran `nginx -t` and a reload. No connection was dropped.', 'Deploy hook đã chạy `nginx -t` rồi nạp lại. Không kết nối nào bị rớt.') });

    t.phase(L('A mass revocation', 'Thu hồi hàng loạt'));
    const inTime = r.replacedAfterHours !== undefined && r.replacedAfterHours <= REVOCATION_HOURS;
    t.hop('ca', 'client', {
      status: inTime ? 'success' : 'error',
      title: policy.trigger === 'ari' ? L('suggestedWindow is now in the past', 'suggestedWindow giờ đã nằm trong quá khứ') : L('An announcement nobody reads', 'Một thông báo không ai đọc'),
      detail: policy.trigger === 'ari' ? say('The client asks at its next run, at most {h} hours later, and renews at once. ARI renewals are exempt from the rate limits.', 'Client hỏi ở lần chạy kế tiếp, muộn nhất sau {h} giờ, và gia hạn ngay. Gia hạn theo ARI được miễn giới hạn tần suất.', { h: policy.everyHours }) : L('By its own calculation the certificate is young and healthy. It will be revoked tomorrow.', 'Theo tính toán của client, chứng chỉ còn trẻ và khoẻ. Ngày mai nó sẽ bị thu hồi.'),
    });

    t.phase(L('Two silent failures', 'Hai hỏng hóc âm thầm'));
    const watchA = r.warnTimerGone;
    const watchB = r.warnReloadRefused;
    t.local('client', { status: watchA >= REPAIR_DAYS ? 'success' : 'error', title: L('A: the timer is gone', 'A: timer biến mất'), detail: policy.watch === 'job-mail' ? L('A job that does not run does not fail, and does not write mail.', 'Một job không chạy thì không thất bại, và cũng không gửi email.') : say('The remaining life falls below {d} days and the alert fires.', 'Thời hạn còn lại xuống dưới {d} ngày và cảnh báo nổ.', { d: policy.alertDays }) });
    t.hop('customer', 'client', { status: watchB >= REPAIR_DAYS ? 'success' : 'error', title: L('B: one server kept the old certificate', 'B: một server vẫn giữ chứng chỉ cũ'), detail: policy.watch === 'served' ? L('The probe connects to each of the twelve addresses and reads what a customer would get.', 'Bộ dò kết nối tới từng địa chỉ trong mười hai cái và đọc đúng thứ khách hàng nhận được.') : L('The file is new and the job was satisfied. Only a connection from outside shows the difference.', 'Tệp thì mới và job đã hài lòng. Chỉ một kết nối từ bên ngoài mới cho thấy khác biệt.') });
    const warning = Math.min(watchA, watchB);
    t.phase(undefined);
    const ok = !r.servedExpires && inTime && warning >= REPAIR_DAYS && !r.falseAlarm && !r.zoneExposed;
    t.local('client', {
      status: ok ? 'success' : 'error',
      title: L('Logbook', 'Nhật ký bay'),
      detail: r.falseAlarm ? say('The alert also fires in every healthy cycle, because normal renewals happen with {d} days left. After the second one it is muted.', 'Cảnh báo còn nổ ở mọi chu kỳ khoẻ mạnh, vì gia hạn bình thường diễn ra khi còn {d} ngày. Sau lần thứ hai nó bị tắt tiếng.', { d: amount(Math.max(0, r.renewedWithLeft)) }) : L('What the policy was worth in each case.', 'Chính sách này đáng giá bao nhiêu trong từng trường hợp.'),
      state: [facts('log', 'client', L('Result', 'Kết quả'), [[L('normal renewal, days left', 'gia hạn bình thường, còn (ngày)'), days(r.renewedWithLeft), true], [L('replaced after a revocation notice', 'thay xong sau thông báo thu hồi'), r.replacedAfterHours === undefined ? L('never', 'không bao giờ') : `${r.replacedAfterHours} h`, true], [L('warning before expiry (days)', 'báo trước khi hết hạn (ngày)'), String(warning), true], [L('false alarms', 'báo động giả'), r.falseAlarm ? L('every cycle', 'mỗi chu kỳ') : L('none', 'không có'), true]])],
    });
    return t.build(
      { ok, code: ok ? 'autopilot' : 'grounded', summary: ok ? L('Nobody has to think about this certificate, and somebody hears about it when that stops being true.', 'Không ai phải nghĩ tới chứng chỉ này, và sẽ có người được báo khi điều đó không còn đúng.') : L('In at least one of the four situations a customer or an attacker notices first.', 'Trong ít nhất một trong bốn tình huống, khách hàng hoặc kẻ tấn công là người nhận ra trước.') },
      { issued: true, servedExpires: r.servedExpires, replacedAfterHours: r.replacedAfterHours ?? -1, warning, falseAlarm: r.falseAlarm, zoneExposed: r.zoneExposed },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    const issued = f.issued === true;
    const replaced = Number(f.replacedAfterHours);
    return [
      { id: 'issued', label: L('A certificate for both names is issued', 'Cấp được chứng chỉ cho cả hai tên'), passed: issued },
      { id: 'never-expired', label: L('Customers never get an expired certificate', 'Khách hàng không bao giờ nhận chứng chỉ hết hạn'), passed: issued && f.servedExpires === false },
      { id: 'revocation', label: say('After a revocation notice the certificate is replaced within {h} hours', 'Sau thông báo thu hồi, chứng chỉ được thay trong vòng {h} giờ', { h: REVOCATION_HOURS }), passed: issued && replaced >= 0 && replaced <= REVOCATION_HOURS },
      { id: 'warning', label: say('Both silent failures are reported at least {d} days before expiry', 'Cả hai hỏng hóc âm thầm được báo ít nhất {d} ngày trước khi hết hạn', { d: REPAIR_DAYS }), passed: issued && Number(f.warning) >= REPAIR_DAYS },
      { id: 'false-alarm', label: L('No alert in a healthy cycle', 'Không có cảnh báo trong chu kỳ khoẻ mạnh'), passed: issued && f.falseAlarm === false },
      { id: 'zone', label: L('A stolen web server cannot change other DNS records', 'Web server bị chiếm không sửa được bản ghi DNS khác'), passed: issued && f.zoneExposed === false },
    ];
  },
};
