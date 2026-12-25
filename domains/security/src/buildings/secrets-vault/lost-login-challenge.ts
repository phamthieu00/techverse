import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { DAY, duration, endOfCredential, HOUR, live, renewals, stamp, vaultStage, type Leasing } from './leases';

/**
 * Challenge: orders-app renews its database lease faithfully and still loses
 * the login eight hours after every start. The lease may live 24 hours; the
 * Vault token that created it may live eight, and it takes the lease along.
 */

type FixId = 'lease-max' | 'often' | 'token-max' | 'static' | 'reauth';

const WEEK = 7 * DAY;
const COPY_LIMIT = DAY;

interface World extends Leasing {
  /** A fixed password from the key-value store instead of a lease. */
  staticPassword?: boolean;
}

const BROKEN: World = { tokenTtl: HOUR, tokenMax: 8 * HOUR, leaseTtl: HOUR, leaseMax: 24 * HOUR, renewAt: 2 / 3, atCap: 'keep' };

const FIXES: Record<FixId, World> = {
  'lease-max': { ...BROKEN, leaseMax: WEEK },
  often: { ...BROKEN, renewAt: 1 / 6 },
  'token-max': { ...BROKEN, tokenMax: 72 * HOUR },
  static: { ...BROKEN, staticPassword: true },
  reauth: { ...BROKEN, atCap: 'replace' },
};

interface Result {
  /** Minutes until the login fails, within a week; undefined when it does not. */
  lostAt?: number;
  because?: 'token' | 'lease';
  /** How long a copied credential works; undefined means for ever. */
  copyLives?: number;
}

function play(world: World): Result {
  if (world.staticPassword) return {};
  return { ...live(world, WEEK), copyLives: endOfCredential(world).at };
}

/** Each entry: the pod started, ran into the wall, and somebody started it again some time later. */
const STARTS = [6 * HOUR + 10, 14 * HOUR + 31, 22 * HOUR + 47];
const START_DAY = 15;
const USER = 'v-kubernet-orders-3kTzVQpL8sYw';

function traceOf(world: World, id: string): Trace {
  const result = play(world);
  const calls = renewals(world);
  const ok = result.lostAt === undefined && result.copyLives !== undefined && result.copyLives <= COPY_LIMIT;
  const t = traceBuilder({ id, title: L('One start of orders-app', 'Một lần khởi động của orders-app'), ...vaultStage(['app', 'vault', 'db']) });
  t.phase(L('Start', 'Khởi động'));
  if (world.staticPassword) {
    t.hop('app', 'vault', { title: same('GET secret/data/orders-db'), detail: L('One password, the same for all pods and for all time. There is no lease, so nothing expires.', 'Một mật khẩu, giống nhau cho mọi pod và mãi mãi. Không có lease nên không có gì hết hạn.') });
  } else {
    t.hop('app', 'vault', { title: L('Log in, then read database/creds/orders', 'Đăng nhập, rồi đọc database/creds/orders'), detail: L('The pod proves its identity and receives a Vault token. With that token it asks for a database user.', 'Pod chứng minh danh tính và nhận một Vault token. Bằng token đó nó xin một user database.') });
    t.hop('vault', 'db', { title: same(`CREATE ROLE "${USER}-…"`), detail: L('A user of its own for this pod.', 'Một user riêng cho pod này.') });
    t.phase(L('Hour after hour', 'Giờ này qua giờ khác'));
    t.hop('app', 'vault', { status: 'success', title: say('{n} renewals, none refused', '{n} lần gia hạn, không lần nào bị từ chối', { n: calls.length }), detail: L('The library renews on time, every time, and writes a cheerful line to the log.', 'Thư viện gia hạn đúng giờ, lần nào cũng vậy, và ghi một dòng vui vẻ vào log.') });
  }
  t.phase(L('And then', 'Và rồi'));
  if (result.lostAt !== undefined) {
    t.hop('app', 'db', { status: 'error', wait: 1000, title: same('FATAL: password authentication failed'), detail: say('{d} after the start, new connections fail. A minute ago everything was fine.', '{d} sau khi khởi động, kết nối mới bị từ chối. Một phút trước mọi thứ còn ổn.', { d: duration(result.lostAt) }), state: [screen('log', 'app', L('orders-app log', 'Log của orders-app'), [`FATAL: password authentication failed for user "${USER}-…"`])] });
  } else {
    t.hop('app', 'db', { status: 'success', wait: 1000, title: L('A week without a failed login', 'Một tuần không lần đăng nhập nào hỏng'), detail: world.staticPassword ? L('Nothing ends, and that includes the copies.', 'Không có gì kết thúc, kể cả các bản sao.') : L('Before the first credential ended, a new login and a new user were in place.', 'Trước khi thông tin xác thực đầu tiên hết, lần đăng nhập mới và user mới đã sẵn sàng.') });
  }
  t.local('db', { status: ok ? 'success' : 'error', title: L('Is the objective met?', 'Đã đạt mục tiêu chưa?'), detail: L('Seven days without a hand on the keyboard, and a copy that is worthless after one day.', 'Bảy ngày không cần ai động tay, và bản sao vô giá trị sau một ngày.'), state: [facts('goal', 'db', L('Result', 'Kết quả'), [[L('first failed login after', 'lần đăng nhập hỏng đầu tiên sau'), result.lostAt === undefined ? L('none in 7 days', 'không có trong 7 ngày') : duration(result.lostAt), true], [L('a copied credential works for', 'thông tin xác thực bị chép dùng được'), result.copyLives === undefined ? L('for ever', 'mãi mãi') : duration(result.copyLives), true]])] });
  return t.build({ ok, code: ok ? 'steady' : result.lostAt === undefined ? 'never-ends' : 'locked-out', summary: ok ? L('Everything still ends on time, and the application is ready when it does.', 'Mọi thứ vẫn kết thúc đúng hạn, và ứng dụng đã sẵn sàng khi điều đó đến.') : result.lostAt === undefined ? L('The alarm is quiet because the protection is gone.', 'Báo động im lặng vì lớp bảo vệ đã biến mất.') : say('The login fails again, {d} after the start.', 'Đăng nhập lại hỏng, {d} sau khi khởi động.', { d: duration(result.lostAt) }) }, { lostAt: result.lostAt ?? -1, copyLives: result.copyLives ?? -1 });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'lease-max': L('The lease was never at its limit: every renewal of it was granted in full. The failure comes at exactly the same hour as before, because something else ends then.', 'Lease chưa bao giờ chạm giới hạn: mọi lần gia hạn nó đều được cấp đủ. Sự cố tới đúng vào giờ cũ, vì thứ kết thúc lúc đó là thứ khác.'),
  often: L('Renewals were never late. A renewal can extend a duration up to a maximum, and asking more often does not move the maximum. Vault only gets more work.', 'Các lần gia hạn chưa bao giờ trễ. Gia hạn chỉ kéo dài được tới mức tối đa, và hỏi thường xuyên hơn không làm mức đó dịch chuyển. Chỉ có Vault là thêm việc.'),
  'token-max': L('Better aim: the token was what ended. Now it outlives the lease, and the lease reaches its own maximum after 24 hours. The incident moves from every shift to every day, and looks solved until tomorrow.', 'Nhắm trúng hơn rồi: thứ kết thúc chính là token. Giờ nó sống lâu hơn lease, và lease chạm mức tối đa của riêng nó sau 24 giờ. Sự cố chuyển từ mỗi ca trực sang mỗi ngày, và trông như đã xong cho tới ngày mai.'),
  static: L('The outages stop, and so does the reason for having Vault here. All pods share one password that never changes, the logs no longer say which pod ran a query, and a copy from any heap dump works until somebody remembers to rotate it.', 'Sự cố chấm dứt, và lý do dùng Vault ở đây cũng chấm dứt theo. Mọi pod dùng chung một mật khẩu không bao giờ đổi, log không còn cho biết pod nào chạy truy vấn, và bản sao từ bất kỳ heap dump nào dùng được cho tới khi có người nhớ ra phải xoay vòng.'),
  reauth: L('Right. Both limits stay where they are, because an end is what makes the credential safe. When a renewal grants less than it asked for, the agent logs in again with the identity of the pod, fetches a new user and the pool moves over while the old one still works.', 'Đúng. Cả hai giới hạn ở nguyên chỗ cũ, vì có điểm kết thúc thì thông tin xác thực mới an toàn. Khi một lần gia hạn được cấp ít hơn mức đã xin, agent đăng nhập lại bằng danh tính của pod, lấy user mới, và pool chuyển sang trong lúc user cũ vẫn còn dùng được.'),
};

export const lostLogin: ChallengeDefinition = {
  brief: L(
    'Two weeks ago `orders-app` moved from a fixed database password to dynamic credentials from Vault. Since then it loses its database login several times a day. The on-call engineer restarts the pod and all is well again, for a while. "Random", says the ticket. The team points out that the application **does** renew its lease, that the log proves it, and that a credential may live 24 hours, which the pod never reaches. Vault itself has been healthy all along. The security team has one condition for any fix: a credential that somebody copies must be worthless after 24 hours at most.',
    'Hai tuần trước `orders-app` chuyển từ mật khẩu database cố định sang thông tin xác thực động của Vault. Từ đó nó mất quyền đăng nhập database vài lần mỗi ngày. Kỹ sư trực khởi động lại pod và mọi thứ lại ổn, được một lúc. Ticket ghi "ngẫu nhiên". Đội khẳng định ứng dụng **có** gia hạn lease, log chứng minh điều đó, và một thông tin xác thực được sống 24 giờ, mốc mà pod chưa bao giờ chạm tới. Bản thân Vault vẫn khoẻ suốt thời gian qua. Đội bảo mật có một điều kiện cho mọi cách sửa: thông tin xác thực bị ai đó chép lại phải vô giá trị sau tối đa 24 giờ.',
  ),
  objective: L('The application keeps its database login for a week without anybody touching it, and a copied credential still dies within 24 hours.', 'Ứng dụng giữ được đăng nhập database suốt một tuần mà không ai phải động vào, và thông tin xác thực bị chép vẫn chết trong vòng 24 giờ.'),
  symptom: () => traceOf(BROKEN, 'security-lost-login-symptom'),
  diagnostics: [
    { id: 'app-log', label: L('Starts and failures', 'Các lần khởi động và hỏng'), command: "kubectl logs -n shop -l app=orders --prefix=false --timestamps | grep -E 'started|FATAL'", run: () => {
      const lost = play(BROKEN).lostAt ?? 0;
      return STARTS.flatMap((start, index) => [`${stamp(START_DAY, start)} orders-app started`, `${stamp(START_DAY, start + lost)} FATAL: password authentication failed for user "${USER.slice(0, -2)}${index}…"`]).join('\n');
    } },
    { id: 'pg-log', label: L('The same moment in the Postgres log', 'Cùng thời điểm trong log Postgres'), command: "grep -A1 'authentication failed' /var/log/postgresql/postgresql.log | tail -2", run: () => [`FATAL:  password authentication failed for user "${USER}-…"`, play(BROKEN).because === undefined ? 'DETAIL:  Password does not match.' : `DETAIL:  Role "${USER}-…" does not exist.`].join('\n') },
    { id: 'db-role', label: L('Limits of the database role', 'Giới hạn của database role'), command: 'vault read -format=json database/roles/orders | jq "{default_ttl: .data.default_ttl, max_ttl: .data.max_ttl}"', run: () => JSON.stringify({ default_ttl: BROKEN.leaseTtl * 60, max_ttl: BROKEN.leaseMax * 60 }, null, 2) },
    { id: 'auth-role', label: L('How the pod logs in', 'Pod đăng nhập thế nào'), command: 'vault read auth/kubernetes/role/orders', run: () => ['Key                                 Value', '---                                 -----', 'bound_service_account_names         [orders]', 'bound_service_account_namespaces    [shop]', `token_max_ttl                       ${duration(BROKEN.tokenMax)}`, 'token_policies                      [orders-db]', `token_ttl                           ${duration(BROKEN.tokenTtl)}`].join('\n') },
    { id: 'renewals', label: L('The last renewals before a failure', 'Các lần gia hạn cuối trước một lần hỏng'), command: `kubectl logs -n shop orders-app-6d9f8b7c5-7xk2p --previous --timestamps | grep 'renewed' | tail -6`, run: () => renewals(BROKEN).slice(-3).flatMap((renewal) => {
      const time = stamp(START_DAY, (STARTS[0] ?? 0) + renewal.at);
      return [`${time} renewed token auth/token/renew-self granted=${duration(renewal.tokenGranted)}`, `${time} renewed lease database/creds/orders/… granted=${duration(renewal.leaseGranted)}`];
    }).join('\n') },
    { id: 'config', label: L('Vault settings of the application', 'Cấu hình Vault của ứng dụng'), command: 'cat /etc/orders-app/vault.yaml', run: () => ['auth: { method: kubernetes, role: orders }', 'credential: database/creds/orders', `renew: { token: true, lease: true, after: ${BROKEN.renewAt.toFixed(2)} }`, `on_end_of_life: ${BROKEN.atCap === 'keep' ? 'log-warning' : 'login-and-replace'}`].join('\n') },
  ],
  fixes: [
    { id: 'lease-max', label: L('Raise `max_ttl` of the database role from 24 hours to 7 days', 'Nâng `max_ttl` của database role từ 24 giờ lên 7 ngày') },
    { id: 'often', label: L('Renew every 10 minutes instead of every 40', 'Gia hạn mỗi 10 phút thay vì mỗi 40 phút') },
    { id: 'token-max', label: L('Raise `token_max_ttl` of the auth role from 8 to 72 hours', 'Nâng `token_max_ttl` của auth role từ 8 lên 72 giờ') },
    { id: 'static', label: L('Go back to one fixed password, stored in the key-value engine of Vault', 'Quay lại một mật khẩu cố định, cất trong key-value engine của Vault') },
    { id: 'reauth', label: L('Keep both limits; log in again and take a new credential when a renewal is cut short, then move the pool', 'Giữ cả hai giới hạn; đăng nhập lại và lấy thông tin xác thực mới khi một lần gia hạn bị cấp thiếu, rồi chuyển pool sang') },
  ],
  attempt(fixId) {
    const id = (Object.keys(FIXES) as FixId[]).find((key) => key === fixId);
    if (!id) return { solved: false, trace: traceOf(BROKEN, 'security-lost-login-none'), feedback: L('Unknown fix.', 'Cách sửa không tồn tại.') };
    const trace = traceOf(FIXES[id], `security-lost-login-${id}`);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[id] };
  },
  hints: [
    L('Do not look at the time of day. Subtract each start from the failure that follows it.', 'Đừng nhìn giờ trong ngày. Hãy lấy từng lần hỏng trừ đi lần khởi động ngay trước nó.'),
    L('Postgres says the role does not exist, so Vault has dropped it. The lease had time left. What else can end a lease?', 'Postgres nói role không tồn tại, tức là Vault đã xoá nó. Lease vẫn còn thời gian. Còn thứ gì khác có thể kết thúc một lease?'),
    L('Compare what the token and the lease were granted in the last renewal, then the limits of the two roles. After that, ask of each fix what happens at the next limit.', 'So sánh mức token và lease được cấp ở lần gia hạn cuối, rồi so giới hạn của hai role. Sau đó, với mỗi cách sửa hãy hỏi: chuyện gì xảy ra ở giới hạn kế tiếp?'),
  ],
  solution: L(
    'Every lease belongs to the token that created it. The Kubernetes auth role gives its tokens at most 8 hours, so 8 hours after each login the token ended, and Vault revoked everything it had created, including a database lease that had just been extended by a full hour. The renewals looked perfect because nobody compared what was asked with what was granted: the last renewal gave the token 40 minutes, while the lease still got its full hour. Raising one limit only leads to the next one. The durable fix is to treat the end as normal: when a renewal is cut short, authenticate again, fetch a new credential, let the pool move over. Vault Agent does the first two; re-reading the file is the job of the application. For services that run for months, Vault also has periodic tokens (`token_period`), which have no maximum but must still be renewed; the lease keeps its own limit either way.',
    'Mỗi lease thuộc về token đã tạo ra nó. Auth role Kubernetes cho token sống tối đa 8 giờ, nên 8 giờ sau mỗi lần đăng nhập token kết thúc, và Vault thu hồi mọi thứ nó từng tạo, kể cả một lease database vừa được gia hạn trọn một giờ. Các lần gia hạn trông hoàn hảo vì không ai so mức xin với mức được cấp: ở lần gia hạn cuối, token chỉ nhận 40 phút trong khi lease vẫn nhận đủ một giờ. Nâng một giới hạn chỉ dẫn tới giới hạn kế tiếp. Cách sửa bền vững là coi điểm kết thúc là chuyện bình thường: khi một lần gia hạn bị cấp thiếu thì xác thực lại, lấy thông tin xác thực mới, để pool chuyển sang. Vault Agent lo hai việc đầu; đọc lại tệp là việc của ứng dụng. Với dịch vụ chạy hàng tháng, Vault còn có periodic token (`token_period`), không có mức tối đa nhưng vẫn phải gia hạn; dù cách nào thì lease vẫn giữ giới hạn riêng.',
  ),
};
