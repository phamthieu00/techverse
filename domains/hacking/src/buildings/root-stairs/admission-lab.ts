import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { findings, HARDENED, ownsHost, plain, uidOutside, violations, type Level, type Workload } from './workloads';

/**
 * Lab: rules for what may start in a cluster. Three namespaces have honest
 * work to do, and the same intruder tries each of them. A rule that everyone
 * passes is worthless, and a rule that stops the honest work will be gone by
 * the end of the week.
 */

type Mode = 'warn' | 'enforce';
type Agent = 'open' | 'named' | 'none';
type Build = 'socket' | 'socket-ro' | 'privileged' | 'rootless' | 'remote';

interface Settings {
  level: Level;
  mode: Mode;
  ownUsers: boolean;
  agent: Agent;
  build: Build;
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    level: pick(config.level, ['privileged', 'baseline', 'restricted'], 'privileged'),
    mode: pick(config.mode, ['warn', 'enforce'], 'warn'),
    ownUsers: config.ownUsers === true,
    agent: pick(config.agent, ['open', 'named', 'none'], 'open'),
    build: pick(config.build, ['socket', 'socket-ro', 'privileged', 'rootless', 'remote'], 'socket'),
  };
}

const LOG_AGENT = plain('node-agents', 'log-agent', { mounts: [{ path: '/var/log', readOnly: true }], seccomp: 'RuntimeDefault' });

const buildJob = (build: Build): Workload => {
  switch (build) {
    case 'socket':
      return plain('ci', 'build-job', { mounts: [{ path: '/var/run/docker.sock', readOnly: false }] });
    case 'socket-ro':
      return plain('ci', 'build-job', { mounts: [{ path: '/var/run/docker.sock', readOnly: true }] });
    case 'privileged':
      return plain('ci', 'build-job', { privileged: true, seccomp: 'Unconfined' });
    case 'rootless':
      // The builder makes its own namespaces, which the default seccomp profile would refuse.
      return plain('ci', 'build-job', { runAsRoot: false, seccomp: 'Unconfined' });
    case 'remote':
      return plain('ci', 'build-job', HARDENED);
  }
};

/** What the intruder submits with a stolen deploy token: every wall removed. */
const INTRUDER = (namespace: string): Workload => plain(namespace, 'cache-warm', { privileged: true, hostPID: true, seccomp: 'Unconfined', mounts: [{ path: '/', readOnly: false }] });

export interface LabResult {
  shop: { orders: string[]; labels: string[]; intruder: string[] };
  /** Whether the shop's own applications start. */
  shopRuns: boolean;
  shopLosesHost: boolean;
  logsCollected: boolean;
  agentsLoseHost: boolean;
  jobLosesHost: boolean;
  /** Host user of an application that broke out through a bug. */
  escapedAs: number;
}

export function judgeCluster(config: LabConfig): LabResult {
  const settings = read(config);
  const orders = plain('shop', 'orders-app', { ...HARDENED, ownUsers: settings.ownUsers });
  // An older image that only works as root inside its container. The rest of it was brought up to date.
  const labels = plain('shop', 'label-printer', { ...HARDENED, runAsRoot: true, ownUsers: settings.ownUsers });
  const refused = (workload: Workload) => violations(workload, settings.level);
  const starts = (workload: Workload) => settings.mode === 'warn' || refused(workload).length === 0;
  const job = buildJob(settings.build);
  return {
    shop: { orders: refused(orders), labels: refused(labels), intruder: refused(INTRUDER('shop')) },
    shopRuns: starts(orders) && starts(labels),
    shopLosesHost: starts(INTRUDER('shop')),
    // Any host directory breaks the Baseline level, so without an exception the collector is refused too.
    logsCollected: settings.agent !== 'none' || violations(LOG_AGENT, 'baseline').length === 0,
    agentsLoseHost: settings.agent === 'open' && ownsHost(INTRUDER('node-agents')),
    jobLosesHost: ownsHost(job),
    escapedAs: uidOutside(labels),
  };
}

const BUILD_LABEL: Record<Build, LocalizedText> = {
  socket: L('the runtime socket, mounted', 'socket của runtime, được gắn vào'),
  'socket-ro': L('the runtime socket, mounted read-only', 'socket của runtime, gắn chỉ đọc'),
  privileged: L('a privileged container with its own Docker', 'container privileged có Docker riêng'),
  rootless: L('a rootless builder in the job', 'trình build rootless ngay trong job'),
  remote: L('a build service on throwaway machines', 'dịch vụ build trên máy dùng một lần'),
};

const listed = (fields: string[]): LocalizedText => (fields.length === 0 ? L('allowed', 'được phép') : same(fields.join(', ')));

export const admissionLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Nobody who controls a container controls the machine under it, and the shop, the logs and the builds go on working.', 'Không ai chiếm được một container mà chiếm luôn được cả máy bên dưới, trong khi cửa hàng, log và việc build vẫn chạy.'),
  brief: L(
    'The cluster of Paperboat has three namespaces. `shop` runs the applications, one of them an old image that insists on being root in its container. `node-agents` runs one log collector, which really does need a directory of the host. `ci` builds images. An intruder has a stolen deploy token for the first two and can get code into a build through a pull request. The levels are those of the Pod Security Standards; the agent and the build job need rules of their own.',
    'Cluster của Paperboat có ba namespace. `shop` chạy các ứng dụng, trong đó có một image cũ nhất định đòi làm root trong container của nó. `node-agents` chạy một trình thu thập log, thứ thật sự cần một thư mục của máy chủ. `ci` thì build image. Kẻ xâm nhập có token deploy đánh cắp cho hai namespace đầu, và đưa được mã vào lượt build qua pull request. Các mức ở đây là của Pod Security Standards; còn agent và job build thì cần quy tắc riêng.',
  ),
  params: [
    {
      id: 'level',
      kind: 'select',
      label: L('Pod Security level for the shop', 'Mức Pod Security cho shop'),
      options: (['privileged', 'baseline', 'restricted'] as const).map((value) => ({ value, label: same(value) })),
      default: 'privileged',
    },
    {
      id: 'mode',
      kind: 'select',
      label: L('What happens on a violation', 'Khi vi phạm thì'),
      options: [
        { value: 'warn', label: L('warn: a message, and the pod starts', 'warn: hiện thông báo, pod vẫn chạy') },
        { value: 'enforce', label: L('enforce: the pod is rejected', 'enforce: pod bị từ chối') },
      ],
      default: 'warn',
    },
    { id: 'ownUsers', kind: 'toggle', label: L('Shop pods get their own user namespace', 'Pod của shop có user namespace riêng'), help: L('In the manifest: hostUsers: false. Stable since Kubernetes 1.36.', 'Trong manifest: hostUsers: false. Ổn định từ Kubernetes 1.36.'), default: false },
    {
      id: 'agent',
      kind: 'select',
      label: L('Exception for the log collector', 'Ngoại lệ cho trình thu thập log'),
      options: [
        { value: 'open', label: L('the namespace node-agents is exempt', 'miễn kiểm tra cả namespace node-agents') },
        { value: 'named', label: L('one image, one path, read-only', 'đúng một image, một đường dẫn, chỉ đọc') },
        { value: 'none', label: L('no exceptions for anyone', 'không ngoại lệ cho ai') },
      ],
      default: 'open',
    },
    {
      id: 'build',
      kind: 'select',
      label: L('Build jobs work with', 'Job build làm việc với'),
      options: (['socket', 'socket-ro', 'privileged', 'rootless', 'remote'] as const).map((value) => ({ value, label: BUILD_LABEL[value] })),
      default: 'socket',
    },
  ],
  simulate(config): Trace {
    const settings = read(config);
    const result = judgeCluster(config);
    const job = buildJob(settings.build);
    const t = traceBuilder({
      id: 'hacking-admission',
      title: L('One day at the admission desk', 'Một ngày ở quầy kiểm soát'),
      nodes: [
        { id: 'team', kind: 'client', label: L('Teams', 'Các nhóm'), caption: L('honest work', 'công việc chính đáng'), position: { x: 0, y: 0 } },
        { id: 'intruder', kind: 'user', label: L('Intruder', 'Kẻ xâm nhập'), caption: L('stolen deploy token', 'token deploy đánh cắp'), position: { x: 0, y: 240 } },
        { id: 'admission', kind: 'firewall', label: L('Admission check', 'Kiểm tra khi tiếp nhận'), caption: `${settings.level} · ${settings.mode}`, position: { x: 320, y: 120 } },
        { id: 'ci', kind: 'stage', label: L('Build job', 'Job build'), caption: 'ci', position: { x: 320, y: 300 } },
        { id: 'node', kind: 'server', label: L('The machine', 'Máy chủ'), caption: 'node-3', position: { x: 640, y: 120 } },
      ],
      links: [
        { id: 'team-admission', a: 'team', b: 'admission' },
        { id: 'intruder-admission', a: 'intruder', b: 'admission' },
        { id: 'intruder-ci', a: 'intruder', b: 'ci', label: 'pull request' },
        { id: 'team-ci', a: 'team', b: 'ci' },
        { id: 'admission-node', a: 'admission', b: 'node' },
        { id: 'ci-node', a: 'ci', b: 'node' },
      ],
      lanes: ['team', 'intruder', 'admission', 'ci', 'node'],
    });

    t.phase(same('shop'));
    t.hop('team', 'admission', {
      status: result.shopRuns ? 'success' : 'error',
      title: result.shopRuns ? L('Both applications start', 'Cả hai ứng dụng đều khởi động') : L('The label printer is rejected', 'Trình in nhãn bị từ chối'),
      detail: result.shopRuns
        ? L('The honest manifests pass, or at worst produce a warning.', 'Manifest chính đáng đi qua, cùng lắm là kèm một cảnh báo.')
        : L('Restricted asks for a user that is not root, and this image cannot work without. With a user namespace of its own the rule would be waived, because that root is nobody outside.', 'Restricted đòi user không phải root, mà image này thì không chạy nổi nếu thiếu root. Nếu pod có user namespace riêng thì quy tắc này được bỏ qua, vì root đó ra ngoài chẳng là ai.'),
      state: [{ id: 'verdicts', nodeId: 'admission', title: L('What the level says', 'Mức đã chọn nói gì'), columns: ['pod', L('verdict', 'kết luận')], rows: [['orders-app', listed(result.shop.orders)], ['label-printer', listed(result.shop.labels)], ['cache-warm', listed(result.shop.intruder)]] }],
    });
    t.hop('intruder', 'admission', { status: result.shopLosesHost ? 'delivered' : 'dropped', title: L('A pod without walls: cache-warm', 'Một pod không tường: cache-warm'), detail: result.shopLosesHost ? (settings.level === 'privileged' ? L('This level forbids nothing.', 'Mức này không cấm gì cả.') : L('The violation is noted, the token owner sees a warning, and the pod starts. The token owner is the intruder.', 'Vi phạm được ghi lại, người cầm token thấy cảnh báo, và pod vẫn chạy. Mà người cầm token chính là kẻ xâm nhập.')) : L('Rejected, field by field. What is left to the intruder is an ordinary container.', 'Bị từ chối, theo từng trường. Thứ còn lại cho kẻ xâm nhập là một container bình thường.') });
    if (result.shopLosesHost) t.hop('admission', 'node', { status: 'error', title: L('The machine is lost', 'Mất cả máy'), detail: L('Host processes, host disk, every capability. One stolen token was enough.', 'Tiến trình của máy, ổ đĩa của máy, mọi capability. Chỉ cần một token bị đánh cắp.') });
    t.local('node', {
      status: result.escapedAs === 0 ? 'error' : 'success',
      title: { en: `A runtime bug: the process arrives as user ${result.escapedAs}`, vi: `Một lỗi của runtime: tiến trình bước ra với user ${result.escapedAs}` },
      detail: result.escapedAs === 0 ? L('Root in the container is the same root as outside. As soon as a wall has a hole, that decides the day.', 'Root trong container chính là root ở ngoài. Hễ tường thủng một lỗ là điều đó định đoạt tất cả.') : L('Root inside, a number without an owner outside. The next patch day can be an ordinary one.', 'Bên trong là root, bên ngoài là một con số vô chủ. Ngày vá lỗi sắp tới có thể diễn ra bình thường.'),
    });

    t.phase(same('node-agents'));
    t.hop('team', 'admission', { status: result.logsCollected ? 'success' : 'error', title: L('The log collector reads /var/log', 'Trình thu thập log đọc /var/log'), detail: result.logsCollected ? L('The directory is mounted read-only, and the agent sends the lines on.', 'Thư mục được gắn chỉ đọc, agent chuyển các dòng log đi.') : L('Rejected like everyone else. From today the logs of all machines stay where an intruder can delete them.', 'Bị từ chối như mọi pod khác. Từ hôm nay, log của mọi máy nằm lại nơi kẻ xâm nhập xoá được.') });
    t.hop('intruder', 'admission', { status: result.agentsLoseHost ? 'error' : 'dropped', title: L('The same pod, in the exempt namespace', 'Vẫn pod đó, trong namespace được miễn'), detail: result.agentsLoseHost ? L('An exempt namespace is exempt for everybody who may create pods in it. The exception was meant for one image and applies to all.', 'Namespace được miễn thì miễn cho bất kỳ ai tạo được pod trong đó. Ngoại lệ dành cho một image, nhưng áp dụng cho tất cả.') : L('The exception describes one image by its digest, one path, read-only. Everything else is rejected here too.', 'Ngoại lệ mô tả đúng một image theo digest, một đường dẫn, chỉ đọc. Mọi thứ khác ở đây cũng bị từ chối.') });

    t.phase(same('ci'));
    t.hop('team', 'ci', { status: 'success', title: L('An image is built', 'Một image được build'), detail: L('Every variant in this lab can do that.', 'Cách nào trong lab này cũng làm được.'), state: [{ id: 'job', nodeId: 'ci', title: L('Findings in the build job', 'Phát hiện ở job build'), rows: findings(job).length > 0 ? findings(job).map((finding) => ({ label: finding.field, value: finding.severity === 'host' ? L('hands over the machine', 'trao luôn cả máy') : L('one wall fewer', 'mất một bức tường') })) : [{ label: L('nothing', 'không có gì'), value: '' }] }] });
    t.hop('intruder', 'ci', { title: L('A changed test script in a pull request', 'Một script test bị sửa trong pull request'), detail: L('Running foreign code is the job of a build system. The question is what surrounds it.', 'Chạy mã của người khác vốn là việc của hệ thống build. Vấn đề là xung quanh nó có gì.') });
    t.hop('ci', 'node', {
      status: result.jobLosesHost ? 'error' : 'success',
      title: result.jobLosesHost ? L('The script reaches the machine', 'Script với tới máy chủ') : L('The script stays in the job', 'Script nằm lại trong job'),
      detail: {
        socket: L('It asks the runtime for a container without walls and gets one.', 'Nó xin runtime một container không tường, và được cho.'),
        'socket-ro': L('Read-only applies to the file, not to the requests sent through it.', 'Chỉ đọc là đối với file, không phải đối với yêu cầu gửi qua nó.'),
        privileged: L('The inner Docker belongs to the job. So does everything else, because the job is privileged.', 'Docker bên trong thuộc về job. Mọi thứ khác cũng vậy, vì job là privileged.'),
        rootless: L('The builder needs no root and no socket. It does need a looser seccomp profile, so that exception is written down for this namespace, and the pods here run nothing else.', 'Trình build không cần root, không cần socket. Nó có cần một profile seccomp lỏng hơn, nên ngoại lệ đó được ghi rõ cho namespace này, và pod ở đây không chạy gì khác.'),
        remote: L('The job sends its sources to a builder. That machine is used once and holds no other secrets.', 'Job gửi mã nguồn tới một trình build. Máy đó chỉ dùng một lần và không giữ bí mật nào khác.'),
      }[settings.build],
    });

    const hostSafe = !result.shopLosesHost && !result.agentsLoseHost && !result.jobLosesHost && result.escapedAs !== 0;
    const ok = hostSafe && result.shopRuns && result.logsCollected;
    return t.build(
      {
        ok,
        code: ok ? 'walls-hold' : hostSafe ? 'work-stopped' : 'host-lost',
        summary: ok ? L('Three attempts, three containers, no machine.', 'Ba lần thử, ba container, không mất máy nào.') : hostSafe ? L('The machines are safe, and somebody’s work has stopped.', 'Máy chủ an toàn, nhưng công việc của ai đó đã dừng lại.') : L('At least one way from a container to the machine is open.', 'Vẫn còn ít nhất một lối đi từ container ra cả máy.'),
      },
      { shopRuns: result.shopRuns, shopLosesHost: result.shopLosesHost, escapedAs: result.escapedAs, logsCollected: result.logsCollected, agentsLoseHost: result.agentsLoseHost, jobLosesHost: result.jobLosesHost },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'shop-runs', label: L('Both shop applications start', 'Cả hai ứng dụng của shop đều khởi động'), passed: facts.shopRuns === true },
      { id: 'shop-token', label: L('A stolen deploy token for the shop does not win the machine', 'Token deploy của shop bị đánh cắp cũng không chiếm được máy'), passed: facts.shopLosesHost === false },
      { id: 'escape', label: L('Whoever breaks out through a bug is not root outside', 'Ai thoát ra nhờ một lỗi thì ở ngoài không phải là root'), passed: facts.escapedAs !== 0, detail: { en: `Host user: ${String(facts.escapedAs)}`, vi: `User trên máy chủ: ${String(facts.escapedAs)}` } },
      { id: 'logs', label: L('The logs of the machines are collected', 'Log của các máy được thu thập'), passed: facts.logsCollected === true },
      { id: 'agent-token', label: L('The exception for the agent helps nobody else', 'Ngoại lệ cho agent không giúp được ai khác'), passed: facts.agentsLoseHost === false },
      { id: 'build', label: L('Foreign code in a build stays in the build', 'Mã lạ trong lượt build nằm lại trong lượt build'), passed: facts.jobLosesHost === false },
    ];
  },
};
