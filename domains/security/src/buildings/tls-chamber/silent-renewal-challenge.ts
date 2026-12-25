import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { ACCOUNT_URI, acmeStage, caaAllows, DOMAIN, type CaaRecord } from './acme';
import { at, DAY, HOUR, iso, opensslTime } from './pki';

/**
 * Challenge: the shop moved its DNS to another provider in November. The ACME
 * client still writes its TXT records at the former provider, whose API
 * accepts them happily, and the CA asks the new one. Every renewal since
 * 25 November has failed into a log that nobody reads.
 */

type FixId = 'force' | 'propagation' | 'caa' | 'by-hand' | 'repoint';
type Provider = 'old-dns' | 'new-dns';

const NOW = at(2026, 12, 21, 9, 0);
const ISSUED = at(2026, 9, 26, 3, 0);
const LIFETIME = 90 * DAY;
const DNS_MOVED = at(2026, 11, 12);
/** Certbot renews when less than a third of the lifetime is left. */
const DUE = ISSUED + LIFETIME - LIFETIME / 3;
const HORIZON = NOW + 180 * DAY;

interface World {
  /** Where the public delegation of the zone points. */
  publicDns: Provider;
  /** Where the client creates its TXT records. */
  hook: Provider;
  propagationSeconds: number;
  caa: CaaRecord[];
  /** Expiry of the certificate that is being served today. */
  notAfter: number;
  probe: boolean;
}

const BROKEN: World = { publicDns: 'new-dns', hook: 'old-dns', propagationSeconds: 30, caa: [], notAfter: ISSUED + LIFETIME, probe: false };

const FIXES: Record<FixId, World> = {
  force: BROKEN,
  propagation: { ...BROKEN, propagationSeconds: 600 },
  caa: { ...BROKEN, caa: [{ tag: 'issue', value: 'letsencrypt.org' }] },
  'by-hand': { ...BROKEN, notAfter: NOW + LIFETIME },
  repoint: { ...BROKEN, hook: 'new-dns', probe: true },
};

interface Attempt {
  caa: boolean;
  /** What the resolvers of the CA find. */
  txtVisible: boolean;
  ok: boolean;
}

function renewOnce(world: World): Attempt {
  const caa = caaAllows({ [DOMAIN]: world.caa }, { ca: 'letsencrypt.org', identifier: DOMAIN, challenge: 'dns-01', account: ACCOUNT_URI });
  // Waiting helps a record travel between the servers of one provider, not from one provider to another.
  const txtVisible = world.hook === world.publicDns && world.propagationSeconds > 0;
  return { caa, txtVisible, ok: caa && txtVisible };
}

/** When customers will see an expired certificate, if nothing else changes before the horizon. */
function nextExpiry(world: World): number | undefined {
  return renewOnce(world).ok || world.notAfter > HORIZON ? undefined : world.notAfter;
}

const PROVIDER_NAME: Record<Provider, string> = { 'old-dns': 'old-dns.example', 'new-dns': 'new-dns.example' };
const failedRuns = (): number => Math.floor((NOW - DUE) / (12 * HOUR));
const DETAIL = `DNS problem: NXDOMAIN looking up TXT for _acme-challenge.${DOMAIN} - check that a DNS record exists for this domain`;

function traceOf(world: World, id: string): Trace {
  const attempt = renewOnce(world);
  const expiry = nextExpiry(world);
  const t = traceBuilder({ id, title: L('One run of the renewal timer', 'Một lần chạy của timer gia hạn'), ...acmeStage(['customer', 'client', 'old-dns', 'ca', 'dns']) });
  t.phase(L('The timer fires', 'Timer chạy'));
  t.hop('client', 'ca', { title: say('newOrder for {d}', 'newOrder cho {d}', { d: DOMAIN }), detail: L('The certificate is due, so the client orders a new one, as it has twice a day for weeks.', 'Chứng chỉ đã tới hạn nên client đặt cái mới, như nó vẫn làm hai lần mỗi ngày suốt nhiều tuần.') });
  t.hop('client', world.hook === 'old-dns' ? 'old-dns' : 'dns', { title: say('Create TXT at {p}', 'Tạo TXT tại {p}', { p: PROVIDER_NAME[world.hook] }), detail: L('The API answers `200 OK`. The record exists there.', 'API trả về `200 OK`. Bản ghi có tồn tại ở đó.'), packet: { id: 'txt', summary: `POST /zones/${DOMAIN}/records → 200`, tone: 'http', layers: [{ name: 'HTTP', fields: [{ name: 'type', value: 'TXT' }, { name: 'name', value: `_acme-challenge.${DOMAIN}` }, { name: 'status', value: '200 OK' }] }] } });
  t.local('client', { wait: world.propagationSeconds * 1000, title: say('Wait {s} seconds', 'Chờ {s} giây', { s: world.propagationSeconds }), detail: L('Time for the record to reach all name servers of the provider.', 'Thời gian để bản ghi tới mọi name server của nhà cung cấp.') });
  t.phase(L('The CA looks', 'CA kiểm tra'));
  t.hop('ca', 'dns', { status: attempt.txtVisible ? 'success' : 'error', title: say('TXT at {p}?', 'TXT tại {p}?', { p: PROVIDER_NAME[world.publicDns] }), detail: attempt.txtVisible ? L('The CA follows the public delegation and finds the value.', 'CA đi theo uỷ quyền công khai và tìm thấy giá trị.') : L('The CA follows the public delegation from the registry, like every resolver in the world, and gets NXDOMAIN.', 'CA đi theo uỷ quyền công khai từ registry, như mọi resolver trên thế giới, và nhận NXDOMAIN.') });
  t.hop('ca', 'client', { status: attempt.ok ? 'success' : 'error', title: attempt.ok ? L('A new certificate', 'Một chứng chỉ mới') : same('urn:ietf:params:acme:error:dns'), detail: attempt.ok ? L('Valid for 90 days, and renewed again before the end.', 'Có hiệu lực 90 ngày, và sẽ được gia hạn tiếp trước khi hết.') : L('The run ends with exit status 1. The next one is in twelve hours.', 'Lần chạy kết thúc với mã thoát 1. Lần kế tiếp sau mười hai giờ.'), ...(attempt.ok ? {} : { state: [screen('error', 'client', L('Log', 'Log'), [`Detail: ${DETAIL}`])] }) });
  t.phase(L('The next six months', 'Sáu tháng tới'));
  t.hop('customer', 'client', {
    status: expiry === undefined ? 'success' : 'error',
    title: expiry === undefined ? L('Always a valid certificate', 'Luôn là chứng chỉ hợp lệ') : same('certificate has expired'),
    detail: expiry === undefined ? L('Renewals work, and a probe from outside reports when the certificate has less than 21 days left.', 'Việc gia hạn chạy được, và một bộ dò từ bên ngoài sẽ báo khi chứng chỉ còn dưới 21 ngày.') : say('The served certificate ends on {d}, and no renewal succeeds before that.', 'Chứng chỉ đang phục vụ hết hạn ngày {d}, và không lần gia hạn nào thành công trước đó.', { d: iso(expiry).slice(0, 10) }),
    state: [facts('outlook', 'client', L('Outlook', 'Triển vọng'), [[L('served until', 'phục vụ tới'), iso(attempt.ok ? NOW + LIFETIME : world.notAfter), true], [L('renewals work', 'gia hạn chạy được'), String(attempt.ok), true], [L('somebody is told when they fail', 'có người được báo khi hỏng'), String(world.probe), true]])],
  });
  const ok = expiry === undefined && world.probe;
  return t.build({ ok, code: ok ? 'renewing' : 'will-expire', summary: ok ? L('The proof is written where the world looks, and a probe watches the result.', 'Bằng chứng được ghi đúng nơi cả thế giới tìm tới, và một bộ dò canh kết quả.') : say('The site goes dark on {d}.', 'Trang web sẽ ngừng hoạt động vào ngày {d}.', { d: iso(world.notAfter).slice(0, 10) }) }, { renews: attempt.ok, daysLeft: Math.round((world.notAfter - NOW) / DAY), probe: world.probe });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  force: L('`--force-renewal` skips the question of whether a renewal is due. It was due; the proof is what fails, and it fails again. Repeating it also uses up the allowance of five failed validations per name and hour.', '`--force-renewal` chỉ bỏ qua câu hỏi đã tới hạn chưa. Nó tới hạn rồi; cái hỏng là khâu chứng minh, và nó lại hỏng. Lặp lại còn ngốn hạn mức năm lần xác thực thất bại cho mỗi tên trong một giờ.'),
  propagation: L('Waiting helps when a record needs time to reach the other name servers of the **same** provider. Here nothing is under way: one company has the record, another company is asked.', 'Chờ chỉ có ích khi bản ghi cần thời gian để tới các name server khác của **cùng** nhà cung cấp. Ở đây chẳng có gì đang trên đường: một công ty giữ bản ghi, còn công ty khác bị hỏi.'),
  caa: L('Without a CAA record every CA may issue, so there was nothing to unblock. A CAA refusal would also have said so: the error type would be `caa`, not `dns`. The record is a good idea for another day.', 'Khi không có bản ghi CAA thì mọi CA đều được cấp, nên chẳng có gì để gỡ. Nếu bị CAA từ chối thì lỗi cũng đã nói rõ: loại lỗi sẽ là `caa`, không phải `dns`. Thêm bản ghi này là ý hay, nhưng để hôm khác.'),
  'by-hand': L('Christmas is saved, and the same outage is booked for March. The automation is still broken and still silent. By hand is a fair way to buy time when hours are left, but you have almost four days.', 'Giáng sinh được cứu, và đúng sự cố này được đặt lịch cho tháng ba. Automation vẫn hỏng và vẫn im lặng. Làm tay là cách mua thời gian hợp lý khi chỉ còn vài giờ, nhưng bạn còn gần bốn ngày.'),
  repoint: L('Right. The TXT record now appears where the public delegation leads, `--dry-run` proves it without using the limits of production, and the probe looks at what customers see instead of trusting the job to complain about itself.', 'Đúng. Bản ghi TXT giờ xuất hiện đúng nơi uỷ quyền công khai dẫn tới, `--dry-run` chứng minh điều đó mà không tốn hạn mức của môi trường thật, và bộ dò nhìn vào thứ khách hàng thấy thay vì tin rằng job sẽ tự than phiền về mình.'),
};

export const silentRenewal: ChallengeDefinition = {
  brief: L(
    'Monday, 21 December. A customer with a corporate proxy writes that the certificate of the shop "expires this week". That cannot be: certificates have renewed by themselves for three years, with Certbot and DNS-01 on a systemd timer. No alert has fired and no mail has arrived. The team is proud of its autumn: a new checkout, a move to a faster DNS provider, a new load balancer. The contract with the former DNS provider runs until the end of the year. From Wednesday on, most of the team is on holiday.',
    'Thứ Hai, ngày 21 tháng 12. Một khách hàng dùng proxy của công ty viết rằng chứng chỉ của shop "hết hạn trong tuần này". Không thể nào: chứng chỉ đã tự gia hạn suốt ba năm, bằng Certbot và DNS-01 chạy trên systemd timer. Không cảnh báo nào nổ và không email nào tới. Đội rất tự hào về mùa thu vừa rồi: trang thanh toán mới, chuyển sang nhà cung cấp DNS nhanh hơn, load balancer mới. Hợp đồng với nhà cung cấp DNS cũ còn tới hết năm. Từ thứ Tư, phần lớn đội đi nghỉ.',
  ),
  objective: L('The certificate renews by itself again, for the coming months and not just this week, and next time somebody hears about a failure early.', 'Chứng chỉ lại tự gia hạn được, cho những tháng tới chứ không chỉ tuần này, và lần sau sẽ có người biết sớm khi nó hỏng.'),
  symptom: () => traceOf(BROKEN, 'security-silent-renewal-symptom'),
  diagnostics: [
    { id: 'served', label: L('What customers are served', 'Khách hàng nhận được gì'), command: `openssl s_client -connect ${DOMAIN}:443 -servername ${DOMAIN} </dev/null 2>/dev/null | openssl x509 -noout -dates`, run: () => `notBefore=${opensslTime(ISSUED)}\nnotAfter=${opensslTime(BROKEN.notAfter)}` },
    { id: 'journal', label: L('The journal of the renewal service', 'Journal của dịch vụ gia hạn'), command: 'journalctl -u certbot.service --since 2026-11-20 -o cat | sort | uniq -c', run: () => {
      const attempt = renewOnce(BROKEN);
      const runs = failedRuns();
      return attempt.ok ? `${runs} Congratulations, all renewals succeeded` : [`     ${runs}   Detail: ${DETAIL}`, `     ${runs}   Type:   dns`, `     ${runs} 1 renew failure(s), 0 parse failure(s)`, `     ${runs} certbot.service: Main process exited, code=exited, status=1/FAILURE`].join('\n');
    } },
    { id: 'delegation', label: L('Which name servers does the world use?', 'Cả thế giới dùng name server nào?'), command: `dig +noall +answer NS ${DOMAIN}`, run: () => [1, 2].map((n) => `${DOMAIN}.   86400  IN  NS  ns${n}.${PROVIDER_NAME[BROKEN.publicDns]}.`).join('\n') },
    { id: 'txt', label: L('While a dry run waits: who has the TXT record?', 'Khi một lần dry run đang chờ: ai có bản ghi TXT?'), command: `for p in old-dns new-dns; do echo "@ns1.$p.example"; dig +noall +comments +answer TXT _acme-challenge.${DOMAIN} @ns1.$p.example | grep -E 'status|TXT'; done`, run: () => (['old-dns', 'new-dns'] as const).map((provider) => [`@ns1.${PROVIDER_NAME[provider]}`, ...(BROKEN.hook === provider ? [';; ->>HEADER<<- opcode: QUERY, status: NOERROR, id: 4711', `_acme-challenge.${DOMAIN}. 60 IN TXT "gfj9Xq…Rg85nM"`] : [';; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN, id: 4712'])].join('\n')).join('\n') },
    { id: 'config', label: L('The renewal configuration', 'Cấu hình gia hạn'), command: `cat /etc/letsencrypt/renewal/${DOMAIN}.conf | sed -n '/renewalparams/,$p'`, run: () => ['[renewalparams]', `account = 8f0c2e…`, `authenticator = dns-rest`, `dns_rest_endpoint = https://api.${PROVIDER_NAME[BROKEN.hook]}/v2`, `dns_rest_propagation_seconds = ${BROKEN.propagationSeconds}`, 'server = https://acme-v02.api.letsencrypt.org/directory', 'key_type = ecdsa'].join('\n') },
    { id: 'timer', label: L('Timer and alerts', 'Timer và cảnh báo'), command: 'systemctl list-timers certbot.timer --no-pager; grep -rl certbot /etc/prometheus/rules/ || echo "no rule mentions certbot"', run: () => [`NEXT                     LEFT  LAST                     PASSED  UNIT           ACTIVATES`, `${iso(NOW + 6 * HOUR).replace('T', ' ').replace('Z', ' UTC')}  6h    ${iso(NOW - 6 * HOUR).replace('T', ' ').replace('Z', ' UTC')}  6h ago  certbot.timer  certbot.service`, ...(BROKEN.probe ? ['/etc/prometheus/rules/tls.yml'] : ['no rule mentions certbot'])].join('\n') },
  ],
  fixes: [
    { id: 'force', label: L('Run `certbot renew --force-renewal`', 'Chạy `certbot renew --force-renewal`') },
    { id: 'propagation', label: L('Raise the propagation wait from 30 to 600 seconds', 'Tăng thời gian chờ lan truyền từ 30 lên 600 giây') },
    { id: 'caa', label: L('Add a CAA record that names letsencrypt.org', 'Thêm bản ghi CAA nêu tên letsencrypt.org') },
    { id: 'by-hand', label: L('Issue a certificate by hand today, with a TXT record typed into the new DNS console', 'Hôm nay cấp chứng chỉ bằng tay, gõ bản ghi TXT vào trang quản trị DNS mới') },
    { id: 'repoint', label: L('Point the client at the API of the new provider, test with `--dry-run`, and add an outside probe that alerts below 21 days', 'Trỏ client sang API của nhà cung cấp mới, thử bằng `--dry-run`, và thêm bộ dò bên ngoài cảnh báo khi còn dưới 21 ngày') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-silent-renewal-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-silent-renewal-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('The timer runs. Count how often it has run in vain, and work out when that began.', 'Timer vẫn chạy. Hãy đếm nó đã chạy công cốc bao nhiêu lần, và tính xem chuyện đó bắt đầu khi nào.'),
    say('The DNS moved on {d}, about two weeks before the first renewal was due. The API call that creates the TXT record succeeds. Where does the CA look for it?', 'DNS được chuyển ngày {d}, khoảng hai tuần trước khi lần gia hạn đầu tiên tới hạn. Lời gọi API tạo bản ghi TXT vẫn thành công. CA tìm nó ở đâu?', { d: iso(DNS_MOVED).slice(0, 10) }),
    L('A certificate issued by hand ends the emergency. Ask of each option: what happens at the end of March?', 'Một chứng chỉ cấp bằng tay chấm dứt tình trạng khẩn cấp. Với mỗi lựa chọn hãy hỏi: chuyện gì xảy ra vào cuối tháng ba?'),
  ],
  solution: say(
    'The delegation of the zone moved to a new provider on {moved}. The ACME client kept writing its TXT record through the API of the former provider, which accepted it because the contract still runs, while the CA followed the public delegation to the new one and found nothing. The certificate was still valid for weeks, so nothing looked wrong: {n} failed runs went into a journal nobody reads, and the CA has sent no expiry mail since June 2025. Three lessons. Put the ACME client on the checklist of every DNS move. Delegate `_acme-challenge` with a CNAME to a small zone of its own, and moving the main zone means copying one record. And monitor the certificate that is **served**, from outside: that one check catches a broken proof, a missing timer and a forgotten reload alike.',
    'Uỷ quyền của zone được chuyển sang nhà cung cấp mới ngày {moved}. ACME client vẫn ghi bản ghi TXT qua API của nhà cung cấp cũ, bên này chấp nhận vì hợp đồng còn hiệu lực, trong khi CA đi theo uỷ quyền công khai tới bên mới và không thấy gì. Chứng chỉ còn hiệu lực thêm nhiều tuần nên không có gì trông bất thường: {n} lần chạy hỏng nằm trong một journal không ai đọc, và CA đã thôi gửi email báo hết hạn từ tháng 6/2025. Ba bài học. Đưa ACME client vào danh sách kiểm tra của mọi lần chuyển DNS. Uỷ quyền `_acme-challenge` bằng CNAME sang một zone nhỏ riêng, khi đó chuyển zone chính chỉ là chép một bản ghi. Và giám sát chứng chỉ đang được **phục vụ**, từ bên ngoài: chỉ một phép kiểm tra đó bắt được cả khâu chứng minh bị hỏng, timer biến mất lẫn bước nạp lại bị quên.',
    { moved: iso(DNS_MOVED).slice(0, 10), n: failedRuns() },
  ),
};
