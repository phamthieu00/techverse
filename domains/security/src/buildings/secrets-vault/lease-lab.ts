import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { DAY, duration, HOUR, live, outageMargin, pathAllowed, renewals, vaultStage, type Leasing } from './leases';

/**
 * Lab: twelve pods on dynamic database credentials, for a week. Choose how
 * they log in, how long a credential lives, when it is renewed, what happens
 * at the end and what the policy allows.
 */

const WEEK = 7 * DAY;
const OUTAGE = 4 * HOUR;
const COPY_LIMIT = DAY;

type Login = 'stored-token' | 'secret-id' | 'kubernetes';
type PolicyId = 'exact' | 'creds' | 'all';

const POLICIES: Record<PolicyId, string[]> = {
  exact: ['database/creds/orders'],
  creds: ['database/creds/*'],
  all: ['database/*', 'secret/*'],
};
const OTHER_PATHS = ['database/creds/admin', 'database/creds/payroll', 'secret/data/payments'];

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const hours = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.round(value)) : fallback);

interface Plan extends Leasing {
  login: Login;
  policy: PolicyId;
}

function read(config: LabConfig): Plan {
  const max = hours(config.maxTtl, 720) * HOUR;
  const ttl = Math.min(max, hours(config.ttl, 1) * HOUR);
  return {
    login: pick(config.login, ['stored-token', 'secret-id', 'kubernetes'] as const, 'stored-token'),
    policy: pick(config.policy, ['exact', 'creds', 'all'] as const, 'all'),
    // The auth role is given the same two numbers as the database role, so neither clock surprises the other.
    tokenTtl: ttl,
    tokenMax: max,
    leaseTtl: ttl,
    leaseMax: max,
    renewAt: Number(pick(config.renewAt, ['0.33', '0.67', '0.9'] as const, '0.9')),
    atCap: pick(config.atCap, ['keep', 'restart', 'replace'] as const, 'keep'),
  };
}

export const sealedVaultLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('For a whole week the shop never loses its database login or an order, Vault may be away for four hours, and a copied credential is worthless after a day.', 'Suốt một tuần shop không mất lần đăng nhập database nào hay đơn hàng nào, Vault được phép vắng mặt bốn giờ, và một thông tin xác thực bị sao chép trở nên vô giá trị sau một ngày.'),
  brief: L(
    'Twelve pods of `orders-app` get their Postgres user from Vault. Vault Agent runs beside each of them, renews the credential and writes a new one to a file when the old one ends. Each run plays one week and three events. **Tuesday night** the Vault nodes are rebooted and stay sealed until three key holders are awake, four hours later; it begins at the worst moment, just before a renewal. **Wednesday** somebody finds a heap dump of a pod and copies the database password out of it; as long as the pod keeps renewing, the copy keeps working too. **Thursday** an attacker runs code inside a pod and asks Vault for everything it will give. The token of the pod and the database lease use the same two durations.',
    'Mười hai pod `orders-app` lấy user Postgres từ Vault. Bên cạnh mỗi pod có Vault Agent, nó gia hạn thông tin xác thực và ghi cái mới ra tệp khi cái cũ hết. Mỗi lần chạy diễn lại một tuần với ba sự kiện. **Đêm thứ Ba** các node Vault bị khởi động lại và nằm trong trạng thái niêm phong cho tới khi ba người giữ khoá thức dậy, bốn giờ sau; việc này bắt đầu đúng lúc tệ nhất, ngay trước một lần gia hạn. **Thứ Tư** có người tìm thấy heap dump của một pod và chép mật khẩu database từ đó; chừng nào pod còn gia hạn thì bản sao còn dùng được. **Thứ Năm** kẻ tấn công chạy được mã trong một pod và hỏi Vault mọi thứ nó chịu đưa. Token của pod và lease database dùng chung hai mốc thời gian.',
  ),
  params: [
    { id: 'login', kind: 'select', label: L('The pod proves itself with', 'Pod chứng minh mình bằng'), options: [{ value: 'stored-token', label: L('a Vault token in a Kubernetes Secret', 'một Vault token trong Kubernetes Secret') }, { value: 'secret-id', label: L('an AppRole SecretID in an environment variable', 'SecretID của AppRole trong biến môi trường') }, { value: 'kubernetes', label: L('its service-account token (Kubernetes auth)', 'token service account của nó (Kubernetes auth)') }], default: 'stored-token' },
    { id: 'ttl', kind: 'number', label: L('default_ttl', 'default_ttl'), help: L('How long one renewal lasts.', 'Một lần gia hạn kéo dài bao lâu.'), min: 1, max: 72, step: 1, unit: 'h', default: 1 },
    { id: 'maxTtl', kind: 'number', label: L('max_ttl', 'max_ttl'), help: L('No renewal goes past this age.', 'Không lần gia hạn nào vượt quá tuổi này.'), min: 1, max: 768, step: 1, unit: 'h', default: 720 },
    { id: 'renewAt', kind: 'select', label: L('Renew after', 'Gia hạn sau khi hết'), options: [{ value: '0.33', label: L('a third of the TTL', 'một phần ba TTL') }, { value: '0.67', label: L('two thirds of the TTL', 'hai phần ba TTL') }, { value: '0.9', label: L('90 % of the TTL', '90 % TTL') }], default: '0.9' },
    { id: 'atCap', kind: 'select', label: L('When max_ttl is reached, orders-app', 'Khi chạm max_ttl, orders-app'), options: [{ value: 'keep', label: L('keeps the credential it read at start-up', 'giữ thông tin xác thực đã đọc lúc khởi động') }, { value: 'restart', label: L('is killed and started again by the agent', 'bị agent tắt đi rồi bật lại') }, { value: 'replace', label: L('re-reads the file and moves its connection pool over', 'đọc lại tệp và chuyển connection pool sang') }], default: 'keep' },
    { id: 'policy', kind: 'select', label: L('The policy allows', 'Policy cho phép'), options: [{ value: 'all', label: same('database/*, secret/*') }, { value: 'creds', label: same('database/creds/*') }, { value: 'exact', label: same('database/creds/orders') }], default: 'all' },
  ],
  simulate(config): Trace {
    const plan = read(config);
    const life = live(plan, WEEK);
    const margin = outageMargin(plan);
    const calls = renewals(plan);
    const leaked = OTHER_PATHS.filter((path) => pathAllowed(POLICIES[plan.policy], path));
    const stored = plan.login !== 'kubernetes';
    // The copy stays alive as long as the pod renews, so only the maximum ends it.
    const copyLives = plan.leaseMax;

    const t = traceBuilder({ id: 'security-vault-week-lab', title: L('One week on leases', 'Một tuần sống bằng lease'), ...vaultStage(['app', 'vault', 'db']) });
    t.phase(L('Monday: log in', 'Thứ Hai: đăng nhập'));
    t.hop('app', 'vault', { status: stored ? 'error' : 'success', title: stored ? L('A secret opens the vault of secrets', 'Một secret mở kho chứa secret') : L('An identity opens Vault', 'Một danh tính mở Vault'), detail: plan.login === 'stored-token' ? L('The token lies in etcd, in its backups and in the hands of everyone who may read Secrets in this namespace.', 'Token nằm trong etcd, trong các bản sao lưu của nó và trong tay mọi người được đọc Secret ở namespace này.') : plan.login === 'secret-id' ? L('The SecretID is a password with another name. Whoever reads the environment of the process can log in from anywhere.', 'SecretID là một mật khẩu mang tên khác. Ai đọc được môi trường của tiến trình cũng đăng nhập được từ bất cứ đâu.') : L('Kubernetes put a short-lived token into the pod, and Vault asks Kubernetes whether it is genuine. Nothing was stored by hand.', 'Kubernetes đặt một token ngắn hạn vào pod, và Vault hỏi lại Kubernetes xem nó có thật không. Không có gì phải cất bằng tay.') });
    t.hop('vault', 'db', { title: same(`CREATE ROLE … VALID UNTIL now + ${duration(plan.leaseTtl)}`), detail: say('The user lives for {t} at a time and never longer than {m}.', 'User sống mỗi lần {t} và không bao giờ quá {m}.', { t: duration(plan.leaseTtl), m: duration(plan.leaseMax) }) });
    const last = calls.at(-1);
    t.hop('app', 'vault', { title: say('{n} renewals of the first credential', '{n} lần gia hạn thông tin xác thực đầu tiên', { n: calls.length }), detail: last ? say('The last one, at the age of {a}, was granted {g} instead of {t}. Vault has reached the maximum.', 'Lần cuối, ở tuổi {a}, chỉ được cấp {g} thay vì {t}. Vault đã chạm mức tối đa.', { a: duration(last.at), g: duration(last.leaseGranted), t: duration(plan.leaseTtl) }) : L('The TTL equals the maximum, so there is nothing to extend.', 'TTL bằng đúng mức tối đa nên không có gì để gia hạn.') });

    t.phase(L('Tuesday night: Vault is sealed', 'Đêm thứ Ba: Vault bị niêm phong'));
    const survives = margin >= OUTAGE;
    t.hop('app', 'vault', { status: survives ? 'info' : 'error', title: same('503 Vault is sealed'), detail: say('In the worst case {m} are left when Vault goes away. It returns after {o}.', 'Trong trường hợp xấu nhất, lúc Vault biến mất chỉ còn {m}. Nó trở lại sau {o}.', { m: duration(margin), o: duration(OUTAGE) }) });
    t.hop('app', 'db', { status: survives ? 'success' : 'error', title: survives ? L('Orders go on', 'Đơn hàng vẫn chạy') : same('FATAL: password authentication failed'), detail: survives ? L('Nobody outside the platform team ever hears about this night.', 'Không ai ngoài đội nền tảng nghe nói về đêm nay.') : say('All twelve pods lose the database {d} before Vault is back.', 'Cả mười hai pod mất database {d} trước khi Vault trở lại.', { d: duration(OUTAGE - margin) }) });

    t.phase(L('Wednesday: a copy of the password', 'Thứ Tư: một bản sao mật khẩu'));
    t.local('db', { status: copyLives <= COPY_LIMIT ? 'success' : 'error', title: say('The copy works for up to {d}', 'Bản sao dùng được tới {d}', { d: duration(copyLives) }), detail: L('Every renewal by the pod also extends the life of the copy. Only `max_ttl` ends it without anybody noticing the theft.', 'Mỗi lần pod gia hạn cũng là kéo dài đời của bản sao. Chỉ `max_ttl` mới chấm dứt nó mà không cần ai phát hiện vụ trộm.') });

    t.phase(L('Thursday: code runs in a pod', 'Thứ Năm: mã lạ chạy trong pod'));
    t.hop('app', 'vault', { status: leaked.length === 0 ? 'success' : 'error', title: leaked.length === 0 ? same('403 permission denied') : say('{n} more secrets', 'thêm {n} secret', { n: leaked.length }), detail: L('The attacker holds what the pod holds, and a policy is the only thing that limits it.', 'Kẻ tấn công cầm mọi thứ pod cầm, và policy là thứ duy nhất giới hạn điều đó.'), state: [facts('paths', 'vault', L('Asked for', 'Đã hỏi'), OTHER_PATHS.map((path) => [path, leaked.includes(path) ? L('handed over', 'đã giao') : L('denied', 'bị từ chối'), leaked.includes(path)]))] });

    t.phase(L('Sunday: the week in numbers', 'Chủ nhật: tuần này qua các con số'));
    const steady = life.lostAt === undefined && life.restarts === 0;
    t.hop('app', 'db', { status: steady ? 'success' : 'error', title: life.lostAt !== undefined ? say('Locked out after {d}', 'Bị khoá ngoài cửa sau {d}', { d: duration(life.lostAt) }) : life.restarts > 0 ? say('{n} restarts under load', '{n} lần khởi động lại khi đang có tải', { n: life.restarts }) : L('Seven days without a failed login', 'Bảy ngày không một lần đăng nhập hỏng'), detail: life.lostAt !== undefined ? L('The agent did its job and wrote a new credential to the file. The application read that file once, a long time ago.', 'Agent đã làm xong việc và ghi thông tin xác thực mới ra tệp. Còn ứng dụng thì chỉ đọc tệp đó một lần, từ rất lâu rồi.') : life.restarts > 0 ? L('Each pod dies at its own `max_ttl`, with checkouts in flight. The login survives and the orders do not.', 'Mỗi pod chết vào đúng `max_ttl` của nó, khi còn khách đang thanh toán dở. Đăng nhập thì sống sót, đơn hàng thì không.') : L('New connections use the new user, old ones finish their work and are closed.', 'Kết nối mới dùng user mới, kết nối cũ làm nốt việc rồi được đóng.'), state: [facts('week', 'app', L('One pod, one week', 'Một pod, một tuần'), [[L('credentials used', 'số thông tin xác thực đã dùng'), String(life.credentials)], [L('left when Vault went away', 'còn lại lúc Vault biến mất'), duration(margin), true], [L('life of a copy', 'đời của một bản sao'), duration(copyLives), true]])] });
    const ok = steady && survives && copyLives <= COPY_LIMIT && leaked.length === 0 && !stored;
    return t.build(
      { ok, code: ok ? 'steady' : 'fragile', summary: ok ? L('Credentials come and go every day, and nobody notices.', 'Thông tin xác thực đến rồi đi mỗi ngày mà không ai để ý.') : L('At least one of the events of the week hits a customer or helps a thief.', 'Ít nhất một sự kiện trong tuần làm khách hàng bị ảnh hưởng hoặc giúp kẻ trộm.') },
      { stored, lostAt: life.lostAt ?? -1, restarts: life.restarts, margin, copyLives, leaked: leaked.length },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    return [
      { id: 'first-secret', label: L('No stored secret is needed to open Vault', 'Không cần secret lưu sẵn nào để mở Vault'), passed: f.stored === false },
      { id: 'login', label: L('No pod is locked out of Postgres during the week', 'Không pod nào bị khoá khỏi Postgres trong tuần'), passed: f.lostAt === -1 },
      { id: 'orders', label: L('No order is cut off by a restart', 'Không đơn hàng nào bị cắt ngang vì khởi động lại'), passed: f.restarts === 0 && f.lostAt === -1 },
      { id: 'outage', label: L('Four hours without Vault pass unnoticed', 'Bốn giờ không có Vault trôi qua mà không ai biết'), passed: Number(f.margin) >= OUTAGE },
      { id: 'copy', label: L('A copied credential dies within 24 hours', 'Thông tin xác thực bị sao chép chết trong vòng 24 giờ'), passed: Number(f.copyLives) <= COPY_LIMIT },
      { id: 'policy', label: L('A stolen pod gets no other secret', 'Pod bị chiếm không lấy được secret nào khác'), passed: f.leaked === 0 },
    ];
  },
};
