import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { exposesRuntime, findings, ownsHost, plain, type Workload } from './workloads';

/**
 * Challenge: containers nobody deployed keep appearing on the build machine.
 * The build job itself is hardened and passed its audit. It has the socket of
 * the runtime, read-only, and whoever may send requests there may start
 * anything next to the job.
 */

export type RunnerFix = 'delete-image' | 'harden-job' | 'get-only' | 'approve-forks' | 'own-builder';

export interface Runner {
  job: Workload;
  /** What the runtime accepts from the job. */
  api: 'everything' | 'reading' | 'none';
  /** How `image build` works. */
  builder: 'host-runtime' | 'rootless';
  blockedImages: string[];
  forksNeedApproval: boolean;
}

const JOB = plain('ci', 'job-4471', { dropAll: true, runAsRoot: false, noNewPrivileges: false, seccomp: 'RuntimeDefault', mounts: [{ path: '/var/run/docker.sock', readOnly: true }] });
const IMAGE = 'mirror.example/cache-warm:1';
const NEXT_IMAGE = 'mirror.example/node-tools:7';

export function runnerAfter(fix?: string): Runner {
  const now: Runner = { job: JOB, api: 'everything', builder: 'host-runtime', blockedImages: [], forksNeedApproval: false };
  switch (fix) {
    case 'delete-image':
      return { ...now, blockedImages: [IMAGE] };
    case 'harden-job':
      return { ...now, job: { ...JOB, noNewPrivileges: true, ownUsers: true } };
    case 'get-only':
      return { ...now, api: 'reading' };
    case 'approve-forks':
      return { ...now, forksNeedApproval: true };
    case 'own-builder':
      return { ...now, api: 'none', builder: 'rootless', job: { ...JOB, mounts: [], seccomp: 'Unconfined' } };
    default:
      return now;
  }
}

/** Two ways foreign code gets into a job. Only one of them passes a reviewer. */
const ENTRIES = ['fork', 'dependency'] as const;
type Entry = (typeof ENTRIES)[number];

export interface Night {
  entry?: Entry;
  /** The container started beside the job, if any. */
  started?: Workload & { image: string };
  buildWorks: boolean;
}

export function replayNight(runner: Runner): Night {
  const entry = ENTRIES.find((way) => way !== 'fork' || !runner.forksNeedApproval);
  const image = [IMAGE, NEXT_IMAGE].find((name) => !runner.blockedImages.includes(name));
  const reachable = runner.api === 'everything' && runner.job.mounts.some(exposesRuntime);
  const beside = { ...plain('-', 'cache-warm', { privileged: true, seccomp: 'Unconfined', mounts: [{ path: '/', readOnly: false }] }), image: image ?? '' };
  return {
    ...(entry ? { entry } : {}),
    ...(entry && reachable && image ? { started: beside } : {}),
    buildWorks: runner.builder === 'rootless' || runner.api === 'everything',
  };
}

function run(fix?: string): Trace {
  const runner = runnerAfter(fix);
  const night = replayNight(runner);
  const t = traceBuilder({
    id: fix ? `hacking-runner-${fix}` : 'hacking-runner',
    title: fix ? L('The next night, after your change', 'Đêm kế tiếp, sau thay đổi của bạn') : L('Tuesday night on build-2', 'Đêm thứ Ba trên máy build-2'),
    nodes: [
      { id: 'outsider', kind: 'user', label: L('Outsider', 'Người ngoài'), caption: night.entry === 'dependency' ? L('a package update', 'một bản cập nhật package') : L('a fork', 'một bản fork'), position: { x: 0, y: 110 } },
      { id: 'job', kind: 'stage', label: L('Build job', 'Job build'), caption: 'job-4471', position: { x: 280, y: 110 } },
      { id: 'runtime', kind: 'service', label: same('dockerd'), caption: L('runs as root', 'chạy với quyền root'), position: { x: 560, y: 0 } },
      { id: 'beside', kind: 'process', label: L('Containers beside the job', 'Container cạnh job'), caption: night.started ? night.started.name : L('none', 'không có'), position: { x: 840, y: 0 } },
      { id: 'registry', kind: 'storage', label: L('Registry', 'Registry'), caption: 'registry.paperboat.example', position: { x: 560, y: 220 } },
    ],
    links: [
      { id: 'outsider-job', a: 'outsider', b: 'job' },
      { id: 'job-runtime', a: 'job', b: 'runtime', label: 'docker.sock' },
      { id: 'runtime-beside', a: 'runtime', b: 'beside' },
      { id: 'job-registry', a: 'job', b: 'registry', label: 'push' },
      { id: 'runtime-registry', a: 'runtime', b: 'registry' },
    ],
    lanes: ['outsider', 'job', 'runtime', 'beside', 'registry'],
  });

  t.phase(L('Foreign code', 'Mã lạ'));
  if (runner.forksNeedApproval) t.hop('outsider', 'job', { status: 'dropped', title: L('The pull request from the fork waits', 'Pull request từ bản fork phải chờ'), detail: L('A person has to look at it first. That way is closed as long as the person looks closely.', 'Phải có người xem trước. Lối này đóng lại, miễn là người đó xem kỹ.') });
  t.hop('outsider', 'job', night.entry === 'dependency'
    ? { title: L('An update of a test library brings a script along', 'Bản cập nhật một thư viện test kéo theo một script'), detail: L('It arrives in a branch of our own, opened by the update bot, and nobody has to approve that.', 'Nó tới trong một nhánh của chính ta, do bot cập nhật mở ra, và chẳng ai phải duyệt.') }
    : { title: L('A pull request changes the test script', 'Một pull request sửa script test'), detail: L('The pipeline runs it, as it runs every pull request.', 'Pipeline chạy nó, như chạy mọi pull request khác.') });
  if (runner.api === 'none') {
    t.local('job', { status: 'success', title: L('No socket to talk to', 'Không có socket nào để nói chuyện'), detail: L('The script finds the sources of the shop and a builder that runs under the same ordinary user. There is no way to ask somebody more powerful.', 'Script chỉ thấy mã nguồn của cửa hàng và một trình build chạy bằng chính user thường đó. Không có ai quyền cao hơn để mà nhờ.') });
  } else {
    t.hop('job', 'runtime', { status: night.started ? 'error' : 'dropped', title: L('A request to start another container', 'Một yêu cầu khởi động container khác'), detail: night.started ? L('Sent to the mounted socket. The settings of the job itself are not part of the question.', 'Gửi tới socket được gắn vào. Thiết lập của chính job không nằm trong câu hỏi.') : L('The proxy in front of the socket lets reading through and nothing else.', 'Proxy đứng trước socket chỉ cho đọc, ngoài ra không gì lọt qua.') });
  }
  if (night.started) {
    t.hop('runtime', 'beside', {
      status: 'error',
      title: { en: `${night.started.name} starts`, vi: `${night.started.name} khởi động` },
      detail: L('Privileged, with the disk of the machine. It outlives the job, and with it go the push credentials of every team that builds here.', 'Privileged, có cả ổ đĩa của máy. Nó sống lâu hơn job, và kéo theo thông tin push của mọi nhóm build ở đây.'),
      state: [{ id: 'beside', nodeId: 'beside', title: L('What an audit says about it', 'Rà soát nói gì về nó'), rows: [{ label: 'image', value: night.started.image }, ...findings(night.started).filter((finding) => finding.severity === 'host').map((finding) => ({ label: finding.field, value: L('hands over the machine', 'trao luôn cả máy') }))] }],
    });
  }
  t.phase(L('The honest build', 'Lượt build chính đáng'));
  if (runner.builder === 'rootless') t.local('job', { title: L('The builder works inside the job', 'Trình build làm việc ngay trong job'), detail: L('Rootless BuildKit, or Buildah. It needs a looser seccomp profile than other jobs, and therefore gets machines of its own.', 'BuildKit rootless, hoặc Buildah. Nó cần profile seccomp lỏng hơn các job khác, nên được chạy trên máy riêng.') });
  else t.hop('job', 'runtime', { status: night.buildWorks ? 'delivered' : 'dropped', title: same('POST /build'), detail: night.buildWorks ? L('The runtime builds the image on behalf of the job.', 'Runtime build image thay cho job.') : L('Building is a write as well. The proxy refuses it.', 'Build cũng là thao tác ghi. Proxy từ chối.') });
  if (night.buildWorks) t.hop('job', 'registry', { status: 'success', title: L('The image is pushed', 'Image được push'), detail: L('Release 8.4 can go out.', 'Bản phát hành 8.4 có thể lên đường.') });
  else t.local('job', { status: 'error', title: L('No image, no release', 'Không image, không phát hành'), detail: L('Within a day somebody will ask for the full socket back.', 'Chưa tới một ngày sẽ có người đòi lại socket đầy đủ.') });

  const contained = !night.started && !ownsHost(runner.job);
  const quiet = !night.started;
  const ok = quiet && night.buildWorks;
  return t.build(
    {
      ok,
      code: ok ? 'separated' : quiet ? 'builds-broken' : 'host-lost',
      summary: ok ? L('Foreign code stays in its job, and images are built.', 'Mã lạ nằm lại trong job của nó, và image vẫn được build.') : quiet ? L('Nothing starts beside the job, and nothing is built either.', 'Không gì khởi động cạnh job, mà cũng không gì được build.') : L('A job can still start whatever it likes beside itself.', 'Một job vẫn khởi động được bất cứ thứ gì ngay bên cạnh nó.'),
    },
    { started: night.started !== undefined, buildWorks: night.buildWorks, contained },
  );
}

// --- Diagnostics, computed from the runner as it stands -------------------------

const now = runnerAfter();
const tonight = replayNight(now);
const table = (rows: string[][]): string => {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0))).join('  ')).join('\n');
};

const running = () => {
  const all = [{ ...now.job, image: 'registry.paperboat.example/ci-node:22' }, ...(tonight.started ? [tonight.started] : [])];
  return table([['NAME', 'IMAGE', 'PRIVILEGED', 'MOUNTS'], ...all.map((entry) => [entry.name, entry.image, String(entry.privileged), entry.mounts.map((mount) => `${mount.path}:${mount.readOnly ? 'ro' : 'rw'}`).join(',') || '-'])]);
};

const jobAudit = () => table([['CHECK', 'RESULT'], ['privileged', now.job.privileged ? 'FAIL' : 'ok'], ['runs as root', now.job.runAsRoot ? 'FAIL' : 'ok (10001)'], ['capabilities', now.job.dropAll ? 'ok (all dropped)' : 'default set'], ['seccomp', now.job.seccomp === 'Unconfined' ? 'FAIL' : `ok (${now.job.seccomp})`], ['writable host paths', now.job.mounts.some((mount) => !mount.readOnly) ? 'FAIL' : 'ok (none)']]);

const daemonLog = () =>
  table([
    ['TIME', 'REQUEST', 'CALLER', 'STATUS'],
    ['23:41:07', 'GET  /_ping', now.job.name, '200'],
    ...(tonight.started ? [['23:41:09', 'POST /containers/create?name=cache-warm', now.job.name, '201'], ['23:41:09', 'POST /containers/cache-warm/start', now.job.name, '204']] : []),
    ['23:44:52', 'POST /build?t=orders-app:8.4', now.job.name, '200'],
  ]);

const jobSource = () => table([['STEP', 'COMES FROM', 'RUNS'], ['checkout', 'pull request 318 (fork)', 'git'], ['test', 'pull request 318 (fork)', 'npm test'], ['build', 'pipeline.yml', 'docker build -t orders-app:8.4 .']]);

const history = () => table([['DATE', 'STARTED BY', 'TRIGGER', 'IMAGE'], ['Oct 04', 'job-4102', 'pull request 291 (fork)', 'mirror.example/speed-up:3'], ['Oct 19', 'job-4260', 'branch bot/update-test-utils', NEXT_IMAGE], ['Nov 03', now.job.name, 'pull request 318 (fork)', IMAGE]]);

const FEEDBACK: Record<RunnerFix, LocalizedText> = {
  'delete-image': L('The image has had three names in a month. The next one starts tomorrow night, because the way it is started is untouched.', 'Trong một tháng image này đã mang ba cái tên. Cái tiếp theo sẽ chạy tối mai, vì cách khởi động nó vẫn còn nguyên.'),
  'harden-job': L('Good settings for the job, and it had most of them already. But the work is done by the runtime, in a second container whose settings the request chooses. A user namespace around the caller changes nothing about the one who is called.', 'Thiết lập tốt cho job, và phần lớn nó đã có sẵn. Nhưng người ra tay là runtime, trong một container thứ hai mà thiết lập do yêu cầu quyết định. Đặt user namespace quanh bên gọi không thay đổi gì ở bên được gọi.'),
  'get-only': L('This does stop the foreign container. It stops the build as well, because building is a write request. If you allow that one too, the script may send its own build, and you are choosing among requests that all run with the rights of root.', 'Cách này có chặn được container lạ. Nhưng nó chặn luôn cả việc build, vì build là yêu cầu ghi. Nếu cho phép luôn yêu cầu đó thì script gửi được lượt build của riêng nó, và bạn lại ngồi chọn lựa giữa những yêu cầu đều chạy với quyền root.'),
  'approve-forks': L('A sensible rule, and not enough. The history shows a run that came from the update bot, in a branch of your own. Whoever may change a dependency still reaches the runtime.', 'Quy tắc hợp lý, nhưng chưa đủ. Lịch sử cho thấy một lượt chạy đến từ bot cập nhật, trong nhánh của chính bạn. Ai thay được một dependency thì vẫn với tới runtime.'),
  'own-builder': L('Now the job can build images without asking anybody more powerful. Foreign code still runs in it, which is what a build system is for, but there is nothing next to it that takes orders. The build machine itself has to be reinstalled, and every credential that lay on it replaced.', 'Giờ job build được image mà không phải nhờ ai quyền cao hơn. Mã lạ vẫn chạy trong đó, vì hệ thống build sinh ra để làm việc ấy, nhưng bên cạnh không còn ai nhận lệnh. Bản thân máy build phải được cài lại, và mọi thông tin xác thực từng nằm trên đó phải được thay.'),
};

export const uninvitedContainers: ChallengeDefinition = {
  brief: L(
    'On the build machine `build-2` a container called `cache-warm` is running. No team knows it. It was deleted twice in the past weeks and came back, each time under another image name. The build jobs passed the security audit in September: not privileged, not root, no writable host paths.',
    'Trên máy build `build-2` có một container tên `cache-warm` đang chạy. Không nhóm nào biết nó. Mấy tuần qua nó đã bị xoá hai lần rồi lại quay về, mỗi lần dưới một tên image khác. Các job build đã qua đợt rà soát bảo mật hồi tháng 9: không privileged, không root, không có đường dẫn nào của máy chủ ghi được.',
  ),
  objective: L('No job can start anything outside itself, wherever its code comes from, and images are still built.', 'Không job nào khởi động được thứ gì bên ngoài nó, dù mã đến từ đâu, và image vẫn được build.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'running', label: L('Containers on the machine', 'Container trên máy'), command: 'container-audit list --host build-2', run: running },
    { id: 'audit', label: L('The audit of the build job', 'Kết quả rà soát job build'), command: `container-audit check ${JOB.name}`, run: jobAudit },
    { id: 'daemon', label: L('Requests the runtime received', 'Các yêu cầu runtime đã nhận'), command: 'container-audit api-log --host build-2 --since 23:40', run: daemonLog },
    { id: 'source', label: L('Where the steps of the job come from', 'Các bước của job đến từ đâu'), command: `ci job show ${JOB.name} --steps`, run: jobSource },
    { id: 'history', label: L('Earlier unknown containers', 'Các container lạ trước đây'), command: 'container-audit unknown --host build-2 --since 60d', run: history },
  ],
  fixes: [
    { id: 'delete-image', label: L('Delete the container and block its image on this machine', 'Xoá container và chặn image của nó trên máy này') },
    { id: 'harden-job', label: L('Harden the job further: no-new-privileges and a user namespace of its own', 'Gia cố job thêm nữa: no-new-privileges và user namespace riêng') },
    { id: 'get-only', label: L('Put a proxy in front of the socket that lets only reading requests through', 'Đặt trước socket một proxy chỉ cho các yêu cầu đọc đi qua') },
    { id: 'approve-forks', label: L('Require approval before pull requests from forks are run', 'Yêu cầu phê duyệt trước khi chạy pull request từ bản fork') },
    { id: 'own-builder', label: L('Remove the socket and build with a rootless builder on separate machines', 'Gỡ socket và build bằng trình build rootless trên các máy riêng') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as RunnerFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Who started `cache-warm`? The machine keeps a record of the requests to its runtime.', 'Ai đã khởi động `cache-warm`? Máy có ghi lại các yêu cầu gửi tới runtime của nó.'),
    L('Read the list of mounts of the job once more. What does the audit check, and what does it not ask?', 'Hãy đọc lại danh sách mount của job. Đợt rà soát kiểm tra những gì, và không hỏi điều gì?'),
    L('Two of the three earlier cases have something in common, and the third does not. Your change has to cover all of them, and `docker build` has to go on working somehow.', 'Hai trong ba lần trước có điểm chung, lần còn lại thì không. Thay đổi của bạn phải bao được cả ba, và bằng cách nào đó việc build vẫn phải chạy.'),
  ],
  solution: L(
    'The job had the **socket of the runtime**, and that is worth more than all its other settings together. The runtime runs as root and carries out what it is asked, so a script in the job could order a second container with every wall removed. The audit counted `readOnly` as good news, but the flag protects the file and not the requests that go through it. The repair is to stop needing the socket: a **rootless builder**, or a build service on machines that are thrown away. Afterwards add a rule at admission that rejects runtime sockets and `hostPath` for build jobs, so that nobody puts it back. The machine was in foreign hands, so reinstall it and replace what was stored there.',
    'Job có **socket của runtime**, và thứ đó nặng ký hơn mọi thiết lập khác cộng lại. Runtime chạy với quyền root và làm theo những gì được yêu cầu, nên một script trong job đặt được một container thứ hai không còn bức tường nào. Đợt rà soát coi `readOnly` là tin tốt, nhưng cờ này bảo vệ file chứ không bảo vệ khỏi những yêu cầu đi qua nó. Cách sửa là thôi không cần tới socket nữa: dùng **trình build rootless**, hoặc một dịch vụ build trên các máy dùng xong bỏ. Sau đó thêm quy tắc lúc tiếp nhận để từ chối socket của runtime và `hostPath` với job build, để không ai gắn nó trở lại. Máy này đã nằm trong tay kẻ khác, nên hãy cài lại nó và thay mọi thứ từng được cất ở đó.',
  ),
};
