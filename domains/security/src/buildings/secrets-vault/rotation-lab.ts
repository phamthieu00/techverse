import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { CLONE_USER, DEFAULT_PLAN, HORIZON, LEAK_BUDGET, OLD_USER, PODS, runRotation, type Delivery, type RotationPlan, type RotationRun, type RotationStrategy } from './secrets';

/**
 * Lab: the password of the `orders` service's Postgres user was printed in a
 * CI log. It has to stop working within an hour, and the twelve pods that use
 * it must not see a single failed login on the way. The learner picks the
 * rotation strategy, how pods receive the credential, whether to restart them,
 * and how long the old credential stays valid.
 */

const SECRET_PATH = 'prod/orders/db';

const STRATEGY_SQL: Record<RotationStrategy, Label[]> = {
  'single-user': [`ALTER ROLE ${OLD_USER} PASSWORD 'EXAMPLE-v2-xxxxxxxx';`, L('-- one role, one password: the old one stops working now', '-- một role, một mật khẩu: mật khẩu cũ hết hiệu lực ngay')],
  'alternating-users': [
    `ALTER ROLE ${CLONE_USER} LOGIN PASSWORD 'EXAMPLE-v2-xxxxxxxx';`,
    L(`-- ${CLONE_USER} has the same grants as ${OLD_USER}`, `-- ${CLONE_USER} có cùng quyền với ${OLD_USER}`),
    L(`-- ${OLD_USER} keeps its old password until the grace period ends`, `-- ${OLD_USER} giữ mật khẩu cũ tới khi hết thời gian ân hạn`),
  ],
};

const DELIVERY_SPEC: Record<Delivery, Label[]> = {
  env: ['env:', '- name: DB_PASSWORD', '  valueFrom: { secretKeyRef: { name: orders-db, key: password } }', L('# read once, when the container starts', '# chỉ đọc một lần, khi container khởi động')],
  subpath: ['volumeMounts:', '- { name: db, mountPath: /etc/orders/db.json, subPath: db.json }', L('# a subPath mount is a copy: it never receives updates', '# mount subPath là một bản sao: không bao giờ nhận cập nhật')],
  volume: ['volumeMounts:', '- { name: db, mountPath: /etc/orders/secrets, readOnly: true }', L('# the kubelet swaps the files atomically; the app re-reads them per connection', '# kubelet tráo các file một cách nguyên tử; ứng dụng đọc lại chúng ở mỗi kết nối')],
};

function clampPlan(config: Record<string, unknown>): RotationPlan {
  const strategy = (['single-user', 'alternating-users'].includes(String(config.strategy)) ? config.strategy : DEFAULT_PLAN.strategy) as RotationStrategy;
  const delivery = (['env', 'subpath', 'volume'].includes(String(config.delivery)) ? config.delivery : DEFAULT_PLAN.delivery) as Delivery;
  const grace = Math.max(0, Math.min(240, Math.round(Number(config.grace) || 0)));
  return { strategy, delivery, restart: config.restart === true, grace };
}

function podRows(run: RotationRun): Label[][] {
  const minute = (at: number) => L(`+${at} min`, `+${at} phút`);
  return run.pods.map((pod) => [pod.name.slice(-11), pod.switchedAt === null ? L('never', 'không bao giờ') : minute(pod.switchedAt), String(pod.attempts), String(pod.failures), pod.firstFailure === null ? '—' : minute(pod.firstFailure)]);
}

function failureLines(run: RotationRun, plan: RotationPlan): string[] {
  const failing = run.pods.filter((pod) => pod.firstFailure !== null).slice(0, 3);
  const message = plan.strategy === 'single-user' ? `FATAL:  password authentication failed for user "${OLD_USER}"` : `FATAL:  role "${OLD_USER}" is not permitted to log in`;
  return failing.map((pod, index) => `+${pod.firstFailure} min [${21400 + index * 37}] ${OLD_USER}@orders ${message}`);
}

export const dualCredentialLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Rotate the leaked password so that it stops working within ${LEAK_BUDGET} minutes, all ${PODS} pods move to the new credential, and no pod sees a single failed login.`,
    `Xoay vòng mật khẩu bị lộ sao cho nó hết hiệu lực trong vòng ${LEAK_BUDGET} phút, cả ${PODS} pod chuyển sang thông tin xác thực mới, và không pod nào gặp dù chỉ một lần đăng nhập thất bại.`,
  ),
  brief: L(
    `A CI job printed \`DB_PASSWORD\` for the \`orders\` service in its log, and the log is readable by the whole engineering org. The rotation job writes a new credential to the secrets manager at \`${SECRET_PATH}\` and to the Kubernetes Secret \`orders-db\` at minute 0. Postgres checks the password only when a connection logs in, so open connections survive; every pod opens a new one every four minutes. Choose the rotation strategy, how pods read the credential, whether to restart them, and how long the old credential may keep working. Each run replays the same ${HORIZON} minutes.`,
    `Một CI job đã in \`DB_PASSWORD\` của dịch vụ \`orders\` ra log, và log này cả phòng kỹ thuật đều đọc được. Job xoay vòng ghi thông tin xác thực mới vào secrets manager tại \`${SECRET_PATH}\` và vào Kubernetes Secret \`orders-db\` ở phút 0. Postgres chỉ kiểm tra mật khẩu khi một kết nối đăng nhập, nên các kết nối đang mở vẫn sống; mỗi pod mở một kết nối mới sau mỗi bốn phút. Hãy chọn chiến lược xoay vòng, cách pod đọc thông tin xác thực, có khởi động lại pod hay không, và thông tin xác thực cũ được tiếp tục dùng trong bao lâu. Mỗi lần chạy phát lại cùng ${HORIZON} phút.`,
  ),
  params: [
    {
      id: 'strategy',
      kind: 'select',
      label: L('Rotation strategy', 'Chiến lược xoay vòng'),
      help: L('Postgres gives a role exactly one password, so two valid credentials need two roles.', 'Postgres cho mỗi role đúng một mật khẩu, nên muốn có hai thông tin xác thực cùng hợp lệ thì cần hai role.'),
      options: [
        { value: 'single-user', label: L(`Single user: change the password of ${OLD_USER}`, `Một user: đổi mật khẩu của ${OLD_USER}`) },
        { value: 'alternating-users', label: L(`Alternating users: switch to ${CLONE_USER}, retire ${OLD_USER} later`, `Luân phiên user: chuyển sang ${CLONE_USER}, ngừng ${OLD_USER} sau`) },
      ],
      default: DEFAULT_PLAN.strategy,
    },
    {
      id: 'delivery',
      kind: 'select',
      label: L('How pods receive the credential', 'Cách pod nhận thông tin xác thực'),
      help: L('Only one of these changes inside a running container.', 'Chỉ một trong số này thay đổi được bên trong container đang chạy.'),
      options: [
        { value: 'env', label: L('Environment variable from secretKeyRef', 'Biến môi trường từ secretKeyRef') },
        { value: 'subpath', label: L('One file mounted with subPath', 'Một file mount bằng subPath') },
        { value: 'volume', label: L('Whole Secret volume, re-read per connection', 'Cả volume Secret, đọc lại mỗi lần kết nối') },
      ],
      default: DEFAULT_PLAN.delivery,
    },
    { id: 'restart', kind: 'toggle', label: L('Run `kubectl rollout restart` at minute 5', 'Chạy `kubectl rollout restart` ở phút 5'), help: L('Three pods at a time, three minutes per batch.', 'Mỗi lần ba pod, ba phút mỗi đợt.'), default: DEFAULT_PLAN.restart },
    { id: 'grace', kind: 'number', label: L('Old credential stays valid for', 'Thông tin xác thực cũ còn hiệu lực trong'), help: L('Alternating users only. Then the job runs `ALTER ROLE … NOLOGIN` and terminates its sessions.', 'Chỉ áp dụng cho luân phiên user. Sau đó job chạy `ALTER ROLE … NOLOGIN` và ngắt các session của nó.'), min: 0, max: 240, step: 5, unit: 'min', default: DEFAULT_PLAN.grace },
  ],
  simulate(config) {
    const plan = clampPlan(config);
    const run = runRotation(plan);
    const t = traceBuilder({
      id: 'security-dual-credential-rotation',
      title: L('Rotating a leaked database password', 'Xoay vòng một mật khẩu database bị lộ'),
      nodes: [
        { id: 'job', kind: 'process', label: L('Rotation job', 'Job xoay vòng'), caption: 'rotate-orders-db', position: { x: 0, y: 0 } },
        { id: 'sm', kind: 'storage', label: L('Secrets manager', 'Secrets manager'), caption: `AWS Secrets Manager · ${SECRET_PATH}`, position: { x: 260, y: 0 } },
        { id: 'k8s', kind: 'service', label: L('Kubernetes Secret', 'Kubernetes Secret'), caption: 'orders/orders-db', position: { x: 520, y: 0 } },
        { id: 'pods', kind: 'server', label: L('orders pods', 'Các pod orders'), caption: L(`${PODS} replicas`, `${PODS} replica`), position: { x: 520, y: 200 } },
        { id: 'db', kind: 'database', label: L('Postgres', 'Postgres'), caption: 'orders-db:5432', position: { x: 0, y: 200 } },
      ],
      links: [
        { id: 'job-db', a: 'job', b: 'db', label: 'SQL' },
        { id: 'job-sm', a: 'job', b: 'sm', label: 'PutSecretValue' },
        { id: 'sm-k8s', a: 'sm', b: 'k8s', label: L('sync', 'đồng bộ') },
        { id: 'k8s-pods', a: 'k8s', b: 'pods', label: 'kubelet' },
        { id: 'pods-db', a: 'pods', b: 'db', label: 'TCP 5432' },
      ],
    });

    t.phase(L('Minute 0: create the new credential', 'Phút 0: tạo thông tin xác thực mới'));
    t.hop('job', 'db', {
      title: same(plan.strategy === 'single-user' ? `ALTER ROLE ${OLD_USER} PASSWORD …` : `ALTER ROLE ${CLONE_USER} LOGIN PASSWORD …`),
      detail:
        plan.strategy === 'single-user'
          ? L(`The only role the pods use gets a new password. From this moment, every pod still holding the old one fails at its next login.`, `Role duy nhất mà các pod dùng nhận mật khẩu mới. Từ lúc này, pod nào còn giữ mật khẩu cũ sẽ thất bại ở lần đăng nhập kế tiếp.`)
          : L(`A second role with the same grants gets a fresh password. \`${OLD_USER}\` is untouched, so for now **both** credentials log in.`, `Một role thứ hai có cùng quyền nhận mật khẩu mới. \`${OLD_USER}\` không bị động tới, nên lúc này **cả hai** thông tin xác thực đều đăng nhập được.`),
      state: [{ id: 'sql', nodeId: 'db', title: L('What the job ran', 'Những gì job đã chạy'), rows: STRATEGY_SQL[plan.strategy].map((line, index) => ({ label: String(index + 1), value: line })) }],
    });
    t.hop('job', 'sm', {
      title: same(`PutSecretValue ${SECRET_PATH} → AWSCURRENT`),
      detail: { en: `The new version, with username \`${run.newUser}\`, becomes current. The previous version is kept as \`AWSPREVIOUS\` so a failed cutover can roll back.`, vi: `Phiên bản mới, với username \`${run.newUser}\`, trở thành phiên bản hiện hành. Phiên bản trước được giữ dưới nhãn \`AWSPREVIOUS\` để có thể quay lại nếu chuyển đổi thất bại.` },
    });
    t.hop('sm', 'k8s', { title: L('Secret orders/orders-db updated', 'Đã cập nhật Secret orders/orders-db'), detail: L('The Kubernetes Secret now holds the new value. Nothing has told the pods yet.', 'Kubernetes Secret giờ chứa giá trị mới. Chưa có gì báo cho các pod cả.') });

    t.phase(L('Delivery to the pods', 'Đưa tới các pod'));
    t.hop('k8s', 'pods', {
      status: run.converged === PODS ? 'success' : run.converged === 0 ? 'error' : 'info',
      title: { en: `${run.converged} of ${PODS} pods switch`, vi: `${run.converged} trên ${PODS} pod chuyển sang` },
      detail:
        plan.delivery === 'volume'
          ? L('The kubelet notices the change on its next sync and swaps the files through a symlink, within a minute or two. The app reads them when it opens a connection.', 'Kubelet phát hiện thay đổi ở lần đồng bộ kế tiếp và tráo file qua một symlink, trong vòng một hai phút. Ứng dụng đọc chúng khi mở kết nối.')
          : plan.restart
            ? L('Environment variables and `subPath` files are fixed when the container starts, so only the restart moves pods over, batch by batch.', 'Biến môi trường và file `subPath` được cố định khi container khởi động, nên chỉ việc khởi động lại mới chuyển pod sang, từng đợt một.')
            : L('Environment variables and `subPath` files are fixed when the container starts. Updating the Secret changes nothing inside a running pod.', 'Biến môi trường và file `subPath` được cố định khi container khởi động. Cập nhật Secret không thay đổi gì bên trong một pod đang chạy.'),
      state: [
        { id: 'spec', nodeId: 'pods', title: L('Pod spec', 'Pod spec'), rows: [...DELIVERY_SPEC[plan.delivery].map((line, index) => ({ label: String(index + 1), value: line })), { label: L('restart', 'khởi động lại'), value: plan.restart ? L('kubectl rollout restart deploy/orders at +5 min', 'kubectl rollout restart deploy/orders ở phút 5') : L('none', 'không') }] },
        { id: 'pods', nodeId: 'pods', title: L('Per pod', 'Theo từng pod'), columns: ['pod', L('new credential', 'thông tin xác thực mới'), L('logins', 'lần đăng nhập'), L('failed', 'thất bại'), L('first failure', 'lỗi đầu tiên')], rows: podRows(run) },
      ],
    });

    t.phase(L('Retiring the old credential', 'Ngừng thông tin xác thực cũ'));
    t.hop('job', 'db', {
      title:
        plan.strategy === 'single-user'
          ? L('already gone at minute 0', 'đã hết hiệu lực từ phút 0')
          : L(`+${plan.grace} min: ALTER ROLE ${OLD_USER} NOLOGIN`, `+${plan.grace} phút: ALTER ROLE ${OLD_USER} NOLOGIN`),
      detail:
        plan.strategy === 'single-user'
          ? L('With a single user there is no overlap: the old password died the moment the new one was set.', 'Với một user thì không có khoảng chồng lấn: mật khẩu cũ chết ngay khi mật khẩu mới được đặt.')
          : { en: `After ${plan.grace} minutes the job disables the old role and runs \`pg_terminate_backend\` on its sessions, so an attacker who logged in with the leaked password is cut off too.`, vi: `Sau ${plan.grace} phút job vô hiệu hoá role cũ và chạy \`pg_terminate_backend\` trên các session của nó, nên kẻ tấn công đã đăng nhập bằng mật khẩu bị lộ cũng bị cắt.` },
      state: [{ id: 'revoke', nodeId: 'db', title: L('Leaked credential', 'Thông tin xác thực bị lộ'), rows: [{ label: 'user', value: OLD_USER }, { label: L('stops working at', 'hết hiệu lực ở'), value: L(`+${run.leakWindow} min`, `phút ${run.leakWindow}`), changed: true }, { label: L('budget', 'giới hạn'), value: L(`${LEAK_BUDGET} min`, `${LEAK_BUDGET} phút`) }] }],
    });

    t.phase(L('Result', 'Kết quả'));
    const lines = failureLines(run, plan);
    t.local('db', {
      status: run.failures === 0 ? 'success' : 'error',
      title: { en: `${run.failures} failed logins`, vi: `${run.failures} lần đăng nhập thất bại` },
      detail:
        run.failures === 0
          ? L('Every login used a credential that was valid at that moment.', 'Mọi lần đăng nhập đều dùng một thông tin xác thực còn hợp lệ ở thời điểm đó.')
          : L('Pods logged in with the old credential after it stopped working. To users this is a burst of 500s from orders.', 'Các pod đăng nhập bằng thông tin xác thực cũ sau khi nó đã hết hiệu lực. Với người dùng, đây là một loạt lỗi 500 từ orders.'),
      ...(lines.length > 0 ? { state: [{ id: 'log', nodeId: 'db', title: L('Postgres log, first failures', 'Log Postgres, những lỗi đầu tiên'), rows: lines.map((line, index) => ({ label: String(index + 1), value: line })) }] } : {}),
    });

    const ok = run.failures === 0 && run.leakWindow <= LEAK_BUDGET && run.converged === PODS;
    return t.build(
      {
        ok,
        code: ok ? 'rotated' : 'not-yet',
        summary: {
          en: `${run.failures} failed logins, ${run.converged}/${PODS} pods on the new credential, the leaked password worked for ${run.leakWindow} minutes.`,
          vi: `${run.failures} lần đăng nhập thất bại, ${run.converged}/${PODS} pod dùng thông tin xác thực mới, mật khẩu bị lộ còn dùng được ${run.leakWindow} phút.`,
        },
      },
      { failures: run.failures, converged: run.converged, 'leak-window': run.leakWindow },
    );
  },
  evaluate(trace: Trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const num = (id: string) => Number(facts[id] ?? 0);
    const check = (id: string, label: LocalizedText, passed: boolean, detail: LocalizedText): LabCheckResult => ({ id, label, passed, detail });
    return [
      check('no-failures', L('No pod sees a failed login', 'Không pod nào gặp lần đăng nhập thất bại'), num('failures') === 0, { en: `${num('failures')} failed`, vi: `${num('failures')} lần thất bại` }),
      check('leak-window', { en: `The leaked password stops working within ${LEAK_BUDGET} minutes`, vi: `Mật khẩu bị lộ hết hiệu lực trong vòng ${LEAK_BUDGET} phút` }, num('leak-window') <= LEAK_BUDGET, { en: `${num('leak-window')} min`, vi: `${num('leak-window')} phút` }),
      check('converged', { en: `All ${PODS} pods end up on the new credential`, vi: `Cả ${PODS} pod cuối cùng đều dùng thông tin xác thực mới` }, num('converged') === PODS, { en: `${num('converged')} of ${PODS}`, vi: `${num('converged')} trên ${PODS}` }),
    ];
  },
};
