import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabDefinition, type Trace } from '@techverse/lab-engine';
import {
  CA_QUOTA,
  CRL_PUBLISH,
  CRL_VALIDITY,
  DETECTION,
  EXPOSURE_BUDGET,
  exposure,
  FLEET,
  HOUR,
  OCSP_REFRESH,
  OCSP_VALIDITY,
  OUTAGE,
  outage,
  renewBefore,
  revocationBreaks,
  signingsPerHour,
  span,
  type Issuance,
  type Policy,
  type Revocation,
} from './pki';

/**
 * Lab: a certificate policy for 600 workloads that talk mTLS. The learner
 * picks what signs the leaves, how long they live, when cert-manager renews
 * them and how revocation is checked. The same week is replayed each run: a
 * steady state, one 10-hour outage of the issuing CA, and one stolen key.
 */

const LIFETIMES: { value: string; hours: number; label: LocalizedText }[] = [
  { value: '1h', hours: 1, label: L('1h', '1h') },
  { value: '24h', hours: 24, label: L('24h (1 day)', '24h (1 ngày)') },
  { value: '168h', hours: 168, label: L('168h (7 days)', '168h (7 ngày)') },
  { value: '720h', hours: 720, label: L('720h (30 days)', '720h (30 ngày)') },
  { value: '2160h', hours: 2160, label: L('2160h (90 days, the cert-manager default)', '2160h (90 ngày, mặc định của cert-manager)') },
];

const REVOCATIONS: Record<Revocation, LocalizedText> = {
  none: L('None: rely on expiry', 'Không: dựa vào thời hạn'),
  crl: L('CRL, published every 12h, valid 24h', 'CRL, phát hành mỗi 12h, hiệu lực 24h'),
  'ocsp-soft': L('OCSP, soft-fail (accept if the responder does not answer)', 'OCSP, soft-fail (chấp nhận nếu responder không trả lời)'),
  'ocsp-hard': L('OCSP, hard-fail (reject without a fresh response)', 'OCSP, hard-fail (từ chối nếu không có response còn hạn)'),
};

export function policyFrom(config: Record<string, unknown>): Policy {
  const issuance: Issuance = config.issuance === 'intermediate' ? 'intermediate' : 'root';
  const lifetime = (LIFETIMES.find((option) => option.value === config.lifetime) ?? LIFETIMES[LIFETIMES.length - 1] ?? { hours: 2160 }).hours * HOUR;
  const renewPercent = Math.min(90, Math.max(10, Math.round(Number(config.renewPercent) || 33)));
  const revocation: Revocation = (['none', 'crl', 'ocsp-soft', 'ocsp-hard'] as const).find((value) => value === config.revocation) ?? 'crl';
  return { issuance, lifetime, renewPercent, revocation };
}

export const rotationPolicyLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Choose a certificate policy that keeps the root key offline, stays within the CA's quota of ${CA_QUOTA} signings an hour, survives a 10-hour CA outage without a single expired certificate or failed handshake, and limits a stolen key to at most ${EXPOSURE_BUDGET / HOUR} hours of use.`,
    `Chọn một chính sách chứng chỉ giữ khoá root offline, nằm trong hạn mức ${CA_QUOTA} lần ký mỗi giờ của CA, vượt qua 10 giờ CA ngừng hoạt động mà không có chứng chỉ nào hết hạn hay lần bắt tay nào thất bại, và giới hạn một khoá bị đánh cắp trong tối đa ${EXPOSURE_BUDGET / HOUR} giờ sử dụng.`,
  ),
  brief: L(
    `${FLEET} workloads call each other over mTLS with certificates from cert-manager. Each \`Certificate\` has a \`duration\` and a \`renewBeforePercentage\`: renewal starts when that share of the lifetime is left, and a failed issuance is retried after 1h, 2h, 4h and so on, up to 32h. The week replayed on each run has one bad night: Vault, which holds the issuing CA and also serves the CRL and the OCSP responder, is sealed from 22:00 to 08:00. And one bad morning: a workload's private key leaks; it takes ${DETECTION / HOUR} hours to notice and revoke it. Assume the key leaked just after its certificate was issued.`,
    `${FLEET} workload gọi nhau qua mTLS bằng chứng chỉ từ cert-manager. Mỗi \`Certificate\` có một \`duration\` và một \`renewBeforePercentage\`: việc gia hạn bắt đầu khi còn lại đúng tỉ lệ đó của thời hạn, và một lần cấp thất bại sẽ được thử lại sau 1h, 2h, 4h và cứ thế, tối đa 32h. Tuần được phát lại ở mỗi lần chạy có một đêm tồi tệ: Vault, nơi giữ CA cấp phát và cũng phục vụ CRL lẫn OCSP responder, bị seal từ 22:00 tới 08:00. Và một buổi sáng tồi tệ: private key của một workload bị lộ; phải mất ${DETECTION / HOUR} giờ mới phát hiện và thu hồi nó. Giả định khoá bị lộ ngay sau khi chứng chỉ được cấp.`,
  ),
  params: [
    {
      id: 'issuance',
      kind: 'select',
      label: L('What signs workload certificates', 'Ai ký chứng chỉ của workload'),
      options: [
        { value: 'root', label: L('The root CA, its key in Vault', 'Root CA, khoá nằm trong Vault') },
        { value: 'intermediate', label: L('An intermediate in Vault; the root key offline in an HSM', 'Một chứng chỉ trung gian trong Vault; khoá root offline trong HSM') },
      ],
      default: 'root',
    },
    { id: 'lifetime', kind: 'select', label: L('Certificate lifetime (`duration`)', 'Thời hạn chứng chỉ (`duration`)'), options: LIFETIMES.map(({ value, label }) => ({ value, label })), default: '2160h' },
    { id: 'renewPercent', kind: 'number', label: L('Renew when this share of the lifetime is left', 'Gia hạn khi còn lại tỉ lệ này của thời hạn'), help: L('`renewBeforePercentage`. cert-manager renews at one third by default.', '`renewBeforePercentage`. Mặc định cert-manager gia hạn khi còn một phần ba.'), min: 10, max: 90, step: 1, unit: '%', default: 33 },
    {
      id: 'revocation',
      kind: 'select',
      label: L('Revocation checking at the verifying service', 'Kiểm tra thu hồi tại dịch vụ xác minh'),
      options: (Object.keys(REVOCATIONS) as Revocation[]).map((value) => ({ value, label: REVOCATIONS[value] })),
      default: 'crl',
    },
  ],
  simulate(config) {
    const policy = policyFrom(config);
    const before = renewBefore(policy);
    const load = signingsPerHour(policy);
    const lapse = outage(policy);
    const breaks = revocationBreaks(policy);
    const exposed = exposure(policy);
    const t = traceBuilder({
      id: 'security-tls-rotation-policy',
      title: L('One week of certificates', 'Một tuần của các chứng chỉ'),
      nodes: [
        { id: 'root', kind: 'storage', label: L('Root CA R1', 'Root CA R1'), caption: policy.issuance === 'root' ? L('key in Vault', 'khoá trong Vault') : L('offline HSM', 'HSM offline'), position: { x: 0, y: 0 } },
        { id: 'ca', kind: 'service', label: L('Vault PKI', 'Vault PKI'), caption: L('issuing CA · CRL · OCSP', 'CA cấp phát · CRL · OCSP'), position: { x: 220, y: 0 } },
        { id: 'cm', kind: 'process', label: L('cert-manager', 'cert-manager'), caption: 'Certificate controller', position: { x: 440, y: 0 } },
        { id: 'fleet', kind: 'server', label: L('Workloads', 'Các workload'), caption: L(`${FLEET} pods`, `${FLEET} pod`), position: { x: 440, y: 180 } },
        { id: 'payments', kind: 'server', label: L('payments-api', 'payments-api'), caption: L('verifies client certs', 'xác minh chứng chỉ client'), position: { x: 220, y: 180 } },
        { id: 'attacker', kind: 'user', label: L('Attacker', 'Kẻ tấn công'), caption: L('stolen key', 'khoá bị đánh cắp'), position: { x: 0, y: 180 } },
      ],
      links: [
        { id: 'root-ca', a: 'root', b: 'ca', label: L('signs', 'ký') },
        { id: 'ca-cm', a: 'ca', b: 'cm', label: 'CSR' },
        { id: 'cm-fleet', a: 'cm', b: 'fleet', label: 'Secret' },
        { id: 'fleet-payments', a: 'fleet', b: 'payments', label: 'mTLS' },
        { id: 'ca-payments', a: 'ca', b: 'payments', label: 'CRL / OCSP', logical: true },
        { id: 'attacker-payments', a: 'attacker', b: 'payments', label: 'mTLS' },
      ],
    });

    t.phase(L('Policy', 'Chính sách'));
    t.local('cm', {
      title: L('Certificate template', 'Mẫu Certificate'),
      detail: { en: `Every workload renews when ${span(before)} of its ${span(policy.lifetime)} is left.`, vi: `Mỗi workload gia hạn khi còn ${span(before)} trong tổng ${span(policy.lifetime)}.` },
      state: [
        {
          id: 'certificate',
          nodeId: 'cm',
          title: L('cert-manager Certificate', 'Certificate của cert-manager'),
          rows: ['apiVersion: cert-manager.io/v1', 'kind: Certificate', 'spec:', `  duration: ${policy.lifetime / HOUR}h`, `  renewBeforePercentage: ${policy.renewPercent}`, '  privateKey: { algorithm: ECDSA, size: 256, rotationPolicy: Always }', '  usages: [client auth, server auth]', '  issuerRef: { kind: ClusterIssuer, name: internal-ca }'].map((line, index) => ({ label: String(index + 1), value: line })),
        },
      ],
    });

    t.phase(L('Hierarchy', 'Hệ thống phân cấp'));
    if (policy.issuance === 'intermediate') {
      t.hop('root', 'ca', {
        status: 'success',
        title: L('Root signs the issuing intermediate', 'Root ký chứng chỉ trung gian cấp phát'),
        detail: L('Once, in a key ceremony: the HSM is brought online, signs a CSR for `pathlen:0`, and goes back in the safe. If Vault is ever compromised, you revoke one intermediate and issue another; the root in every trust store stays.', 'Chỉ một lần, trong một buổi key ceremony: HSM được đưa online, ký một CSR với `pathlen:0`, rồi cất lại vào két. Nếu Vault có bị xâm nhập, bạn thu hồi một chứng chỉ trung gian và cấp cái khác; root trong mọi trust store vẫn giữ nguyên.'),
      });
    } else {
      t.local('ca', {
        status: 'error',
        title: L('The root key is online', 'Khoá root đang online'),
        detail: L('Vault signs every leaf with the root key itself. Anyone who gets that key can mint certificates for any service, and the only remedy is to replace the root in every trust store in the company.', 'Vault ký mọi chứng chỉ lá bằng chính khoá root. Ai lấy được khoá đó đều có thể tạo chứng chỉ cho bất kỳ dịch vụ nào, và cách khắc phục duy nhất là thay root trong mọi trust store của cả công ty.'),
      });
    }

    t.phase(L('Steady state', 'Trạng thái ổn định'));
    t.hop('cm', 'ca', {
      status: load <= CA_QUOTA ? 'delivered' : 'error',
      title: same(`${load} CSR/h`),
      detail: {
        en: `${FLEET} workloads, each renewing every ${span(policy.lifetime - before)}. The CA's quota is ${CA_QUOTA} an hour${load > CA_QUOTA ? ', so renewals queue up and fail with rate-limit errors' : ''}.`,
        vi: `${FLEET} workload, mỗi cái gia hạn sau mỗi ${span(policy.lifetime - before)}. Hạn mức của CA là ${CA_QUOTA} mỗi giờ${load > CA_QUOTA ? ', nên các yêu cầu gia hạn dồn lại và thất bại vì lỗi rate limit' : ''}.`,
      },
    });
    t.hop('ca', 'cm', { title: L('Signed certificates', 'Chứng chỉ đã ký'), detail: L('Each one with a fresh key: `rotationPolicy: Always`.', 'Mỗi chứng chỉ đi kèm một khoá mới: `rotationPolicy: Always`.') });
    t.hop('cm', 'fleet', { title: L('Secrets updated', 'Secret được cập nhật'), detail: L('Workloads that watch their certificate files reload them without a restart.', 'Workload theo dõi file chứng chỉ của mình sẽ nạp lại mà không cần khởi động lại.') });

    t.phase(L('The issuing CA is down, 22:00–08:00', 'CA cấp phát ngừng hoạt động, 22:00–08:00'));
    t.local('ca', { status: 'error', title: L('Vault is sealed', 'Vault đang bị seal'), detail: { en: `For ${span(OUTAGE)}, every CSR, CRL fetch and OCSP request fails.`, vi: `Trong ${span(OUTAGE)}, mọi CSR, lượt tải CRL và yêu cầu OCSP đều thất bại.` } });
    const worst = lapse.worst;
    t.local('cm', {
      status: lapse.expired === 0 ? 'success' : 'error',
      title: lapse.expired === 0 ? L('every renewal got through in time', 'mọi lần gia hạn đều kịp lúc') : L(`${lapse.expired} certificates expired`, `${lapse.expired} chứng chỉ đã hết hạn`),
      detail: worst
        ? {
            en: `The unluckiest workload started renewing ${span(worst.first)} into the outage with ${span(before)} left, and got a certificate ${span(worst.success - worst.first)} later.${lapse.expired > 0 ? ` The longest gap without a valid certificate was ${span(lapse.worstGap)}.` : ''}`,
            vi: `Workload kém may nhất bắt đầu gia hạn sau ${span(worst.first)} kể từ lúc sự cố bắt đầu, khi còn ${span(before)}, và nhận được chứng chỉ sau ${span(worst.success - worst.first)}.${lapse.expired > 0 ? ` Khoảng trống dài nhất không có chứng chỉ hợp lệ là ${span(lapse.worstGap)}.` : ''}`,
          }
        : L('No workload needed to renew during the outage.', 'Không workload nào cần gia hạn trong lúc sự cố.'),
      state: worst
        ? [
            {
              id: 'backoff',
              nodeId: 'cm',
              title: L('Renewal attempts of the unluckiest workload', 'Các lần thử gia hạn của workload kém may nhất'),
              columns: [L('attempt', 'lần thử'), L('time into outage', 'thời gian từ đầu sự cố'), L('result', 'kết quả')],
              rows: worst.attempts.map((time, index) => [String(index + 1), span(time) || '0m', time < OUTAGE ? L('failed: Vault is sealed', 'thất bại: Vault đang bị seal') : time > worst.notAfter ? L('issued, after expiry', 'đã cấp, sau khi hết hạn') : L('issued', 'đã cấp')]),
            },
          ]
        : [],
    });
    t.local('payments', {
      status: breaks === null ? 'success' : 'error',
      title: breaks === null ? L('handshakes keep working', 'bắt tay vẫn hoạt động') : L(`handshakes fail from +${span(breaks)}`, `bắt tay thất bại từ +${span(breaks)}`),
      detail:
        policy.revocation === 'ocsp-hard'
          ? { en: `Cached OCSP responses are valid for ${span(OCSP_VALIDITY)} and refreshed every ${span(OCSP_REFRESH)}. ${span(breaks ?? 0)} into the outage the newest one expires, and hard-fail rejects every client certificate in the fleet.`, vi: `Response OCSP đã cache có hiệu lực ${span(OCSP_VALIDITY)} và được làm mới mỗi ${span(OCSP_REFRESH)}. Sau ${span(breaks ?? 0)} sự cố, response mới nhất hết hạn, và hard-fail từ chối mọi chứng chỉ client trong hệ thống.` }
          : policy.revocation === 'crl'
            ? { en: `The last CRL was published at most ${span(CRL_PUBLISH)} ago and is valid for ${span(CRL_VALIDITY)}, which outlasts the outage.`, vi: `CRL cuối cùng được phát hành cách đây tối đa ${span(CRL_PUBLISH)} và có hiệu lực ${span(CRL_VALIDITY)}, đủ dài hơn sự cố.` }
            : L('Nothing the verifier needs comes from the CA during a handshake.', 'Bên kiểm tra không cần gì từ CA trong lúc bắt tay.'),
    });

    t.phase(L('A stolen key', 'Một khoá bị đánh cắp'));
    t.hop('attacker', 'payments', {
      status: exposed <= EXPOSURE_BUDGET ? 'delivered' : 'error',
      title: L(`accepted for ${span(exposed)}`, `được chấp nhận trong ${span(exposed)}`),
      detail:
        policy.revocation === 'ocsp-soft'
          ? L('The attacker sits on the network path and drops the OCSP request. Soft-fail treats silence as "good", so the stolen certificate works until it expires.', 'Kẻ tấn công nằm trên đường mạng và chặn yêu cầu OCSP. Soft-fail coi im lặng là "good", nên chứng chỉ bị đánh cắp dùng được tới khi hết hạn.')
          : policy.revocation === 'none'
            ? L('Nothing revokes it. The certificate works until it expires.', 'Không có gì thu hồi nó. Chứng chỉ dùng được tới khi hết hạn.')
            : exposed < policy.lifetime
              ? { en: `Revoked after ${span(DETECTION)}; verifiers stop accepting it once their cached ${policy.revocation === 'crl' ? 'CRL' : 'OCSP response'} expires.`, vi: `Bị thu hồi sau ${span(DETECTION)}; bên kiểm tra thôi chấp nhận nó khi ${policy.revocation === 'crl' ? 'CRL' : 'response OCSP'} đã cache hết hạn.` }
              : L('The certificate expires before revocation would have reached the verifiers.', 'Chứng chỉ hết hạn trước khi việc thu hồi kịp tới các bên kiểm tra.'),
    });

    const facts = {
      'root-offline': policy.issuance === 'intermediate',
      'signings-per-hour': load,
      expired: lapse.expired,
      'worst-gap-minutes': lapse.worstGap,
      'revocation-breaks-minutes': breaks ?? -1,
      'exposure-minutes': exposed,
    };
    const ok = facts['root-offline'] && load <= CA_QUOTA && lapse.expired === 0 && breaks === null && exposed <= EXPOSURE_BUDGET;
    return t.build(
      {
        ok,
        code: ok ? 'tuned' : 'not-yet',
        summary: {
          en: `${load} CSR/h, ${lapse.expired} expired in the outage, handshakes ${breaks === null ? 'unaffected' : `failing after ${span(breaks)}`}, stolen key usable for ${span(exposed)}.`,
          vi: `${load} CSR/h, ${lapse.expired} chứng chỉ hết hạn trong sự cố, bắt tay ${breaks === null ? 'không bị ảnh hưởng' : `thất bại sau ${span(breaks)}`}, khoá bị đánh cắp dùng được ${span(exposed)}.`,
        },
      },
      facts,
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const num = (id: string) => Number(facts[id] ?? 0);
    return [
      { id: 'root', label: L('The root key never signs online', 'Khoá root không bao giờ ký khi online'), passed: facts['root-offline'] === true },
      { id: 'quota', label: { en: `At most ${CA_QUOTA} signings an hour`, vi: `Tối đa ${CA_QUOTA} lần ký mỗi giờ` }, passed: num('signings-per-hour') <= CA_QUOTA, detail: { en: `${num('signings-per-hour')} CSR/h`, vi: `${num('signings-per-hour')} CSR/h` } },
      { id: 'outage', label: L('No certificate expires during the CA outage', 'Không chứng chỉ nào hết hạn trong lúc CA ngừng hoạt động'), passed: num('expired') === 0, detail: { en: `${num('expired')} expired`, vi: `${num('expired')} hết hạn` } },
      { id: 'availability', label: L('Revocation checks do not break handshakes during the outage', 'Kiểm tra thu hồi không làm hỏng bắt tay trong lúc sự cố'), passed: num('revocation-breaks-minutes') < 0 },
      { id: 'exposure', label: { en: `A stolen key works for at most ${EXPOSURE_BUDGET / HOUR}h`, vi: `Khoá bị đánh cắp dùng được tối đa ${EXPOSURE_BUDGET / HOUR}h` }, passed: num('exposure-minutes') <= EXPOSURE_BUDGET, detail: { en: span(num('exposure-minutes')), vi: span(num('exposure-minutes')) } },
    ];
  },
};
