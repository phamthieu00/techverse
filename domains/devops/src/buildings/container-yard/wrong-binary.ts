import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digest, short } from './docker';
import type { Arch } from './recipe';

/**
 * Challenge: label-printer, a small Go service, is published for two
 * architectures and still dies with "exec format error" on the arm64 nodes.
 * The build stage is pinned to the runner for speed and `go build` was never
 * told the target, so the arm64 manifest carries an amd64 binary. Scheduling,
 * pulling and starting are computed from the image index and the nodes.
 */

const IMAGE = 'registry.example.com/shop/label-printer';
const REPLICAS = 4;
const RUNNER: Arch = 'amd64';

/** Kubernetes leaves vowels and look-alike characters out of generated names. */
const nameSuffix = (seed: string, length: number) => short(digest(seed)).slice(0, length).replace(/[013ae]/g, 'x');

interface Build {
  platforms: Arch[];
  /** GOARCH=$TARGETARCH is passed to go build. */
  passesTarget: boolean;
}

interface ManifestEntry {
  platform: Arch;
  digest: string;
  /** Architecture of the binary inside, as `file` would report it. */
  binary: Arch;
}

const BROKEN: Build = { platforms: ['amd64', 'arm64'], passesTarget: false };

function buildIndex(build: Build): ManifestEntry[] {
  return build.platforms.map((platform) => {
    // Go compiles for the machine it runs on unless GOARCH says otherwise, and the stage runs on the runner.
    const binary = build.passesTarget ? platform : RUNNER;
    return { platform, binary, digest: digest(`label-printer|${platform}|${binary}`) };
  });
}

interface ClusterNode {
  name: string;
  arch: Arch;
  /** Pods of this service that still fit. */
  room: number;
}

const CLUSTER: ClusterNode[] = [
  { name: 'worker-a', arch: 'amd64', room: 1 },
  { name: 'worker-b', arch: 'amd64', room: 1 },
  { name: 'worker-c', arch: 'arm64', room: 2 },
  { name: 'worker-d', arch: 'arm64', room: 2 },
];

type PodStatus = 'Running' | 'CrashLoopBackOff' | 'ImagePullBackOff' | 'Pending';

interface Pod {
  name: string;
  node?: ClusterNode;
  status: PodStatus;
  message?: string;
}

interface Attempt {
  index: ManifestEntry[];
  pods: Pod[];
}

function rollOut(build: Build, only?: Arch): Attempt {
  const index = buildIndex(build);
  const free = CLUSTER.map((node) => ({ ...node }));
  const pods = Array.from({ length: REPLICAS }, (_, i): Pod => {
    const name = `label-printer-${nameSuffix(JSON.stringify(build), 10)}-${nameSuffix(`pod-${i}`, 5)}`;
    const candidates = free.filter((node) => node.room > 0 && (!only || node.arch === only));
    // The default spreading prefers the node with the fewest replicas; every node starts with none.
    const node = candidates.sort((a, b) => used(a) - used(b))[0];
    if (!node) return { name, status: 'Pending', message: `0/${CLUSTER.length} nodes are available: 2 Insufficient cpu, 2 node(s) didn't match Pod's node affinity/selector.` };
    node.room -= 1;
    const entry = index.find((candidate) => candidate.platform === node.arch);
    if (!entry) return { name, node, status: 'ImagePullBackOff', message: `failed to pull and unpack image "${IMAGE}:3.2.0": no match for platform in manifest ${digest(JSON.stringify(index))}: not found` };
    if (entry.binary !== node.arch) return { name, node, status: 'CrashLoopBackOff', message: 'exec /label-printer: exec format error' };
    return { name, node, status: 'Running' };
  });
  return { index, pods };
}

function used(node: ClusterNode): number {
  return (CLUSTER.find((original) => original.name === node.name)?.room ?? 0) - node.room;
}

const NODES: TraceNode[] = [
  { id: 'runner', kind: 'stage', label: L('CI runner', 'CI runner'), caption: 'linux/amd64', position: { x: 0, y: 0 } },
  { id: 'registry', kind: 'storage', label: L('Registry', 'Registry'), caption: 'label-printer:3.2.0', position: { x: 240, y: 0 } },
  { id: 'scheduler', kind: 'process', label: L('Scheduler', 'Scheduler'), caption: L('4 replicas', '4 replica'), position: { x: 240, y: 170 } },
  { id: 'amd64', kind: 'server', label: L('Old nodes', 'Node cũ'), caption: 'worker-a · worker-b · amd64', position: { x: 500, y: -70 } },
  { id: 'arm64', kind: 'server', label: L('New nodes', 'Node mới'), caption: 'worker-c · worker-d · arm64', position: { x: 500, y: 110 } },
];
const LINKS: TraceLink[] = [
  { id: 'runner-registry', a: 'runner', b: 'registry', label: 'push' },
  { id: 'registry-amd64', a: 'registry', b: 'amd64', label: 'pull' },
  { id: 'registry-arm64', a: 'registry', b: 'arm64', label: 'pull' },
  { id: 'scheduler-amd64', a: 'scheduler', b: 'amd64', logical: true },
  { id: 'scheduler-arm64', a: 'scheduler', b: 'arm64', logical: true },
];

function podsPanel(pods: Pod[]): StatePanel {
  return { id: 'pods', nodeId: 'scheduler', title: L('Pods', 'Pod'), columns: ['pod', 'node', 'arch', 'status'], rows: pods.map((pod) => [pod.name.slice(-5), pod.node?.name ?? '-', pod.node?.arch ?? '-', pod.status]) };
}

function play(id: string, attempt: Attempt, build: { title: LocalizedText; detail: LocalizedText }): Trace {
  const t = traceBuilder({ id: `container-binary-${id}`, title: L('Half of the pods cannot start', 'Một nửa số pod không khởi động được'), nodes: NODES, links: LINKS, lanes: ['runner', 'registry', 'scheduler', 'amd64', 'arm64'] });
  t.phase(L('Build and push', 'Build và push'));
  t.hop('runner', 'registry', { duration: 45_000, ...build });
  t.phase(L('Rollout', 'Rollout'));
  t.local('scheduler', { duration: 1000, title: L('Place four replicas', 'Xếp bốn replica'), detail: L('The old nodes have room for one more pod each. The new ones are nearly empty.', 'Mỗi node cũ chỉ còn chỗ cho một pod. Các node mới gần như trống.'), state: [podsPanel(attempt.pods)] });
  for (const arch of ['amd64', 'arm64'] as const) {
    const here = attempt.pods.filter((pod) => pod.node?.arch === arch);
    if (here.length === 0) continue;
    const bad = here.find((pod) => pod.status !== 'Running');
    t.hop('registry', arch, {
      duration: 8000,
      status: bad ? 'error' : 'success',
      title: bad ? L(`${here.length} pods: ${bad.status}`, `${here.length} pod: ${bad.status}`) : L(`${here.length} pods Running`, `${here.length} pod Running`),
      detail: bad?.message ? L(`\`${bad.message}\``, `\`${bad.message}\``) : L('The kubelet picked the manifest for its architecture, and the binary starts.', 'Kubelet chọn manifest đúng kiến trúc của nó, và chương trình khởi động được.'),
    });
  }
  const count = (status: PodStatus) => attempt.pods.filter((pod) => pod.status === status).length;
  const running = count('Running');
  const ok = running === REPLICAS;
  const code = ok ? 'all-running' : count('Pending') > 0 ? 'pending' : count('ImagePullBackOff') > 0 ? 'no-platform' : 'exec-format';
  t.local('scheduler', { duration: 60_000, status: ok ? 'success' : 'error', title: L(`${running} of ${REPLICAS} running`, `${running}/${REPLICAS} đang chạy`), detail: ok ? L('Both architectures carry their share.', 'Cả hai kiến trúc đều gánh phần của mình.') : L('Labels are printed at half speed and the queue in the warehouse grows.', 'Nhãn chỉ được in với nửa tốc độ và hàng chờ trong kho dài ra.'), state: [podsPanel(attempt.pods)] });
  return t.build({ ok, code, summary: ok ? L('All four replicas run, two on each architecture.', 'Cả bốn replica đều chạy, mỗi kiến trúc hai cái.') : L(`${running} of ${REPLICAS} replicas run.`, `Chỉ ${running}/${REPLICAS} replica chạy.`) }, { running, pending: count('Pending') });
}

// --- Diagnostics ------------------------------------------------------------------------------

const shell = (command: string, output: string[]) => [`$ ${command}`, ...output].join('\n');
const FILE_ARCH: Record<Arch, string> = { amd64: 'x86-64', arm64: 'ARM aarch64' };

function dockerfileText(build: Build): string[] {
  return [
    'FROM --platform=$BUILDPLATFORM golang:1.25 AS build',
    'WORKDIR /src',
    'COPY . .',
    ...(build.passesTarget ? ['ARG TARGETOS TARGETARCH', 'RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -o /label-printer .'] : ['RUN CGO_ENABLED=0 go build -o /label-printer .']),
    '',
    'FROM gcr.io/distroless/static-debian13',
    'COPY --from=build /label-printer /label-printer',
    'ENTRYPOINT ["/label-printer"]',
  ];
}

// --- Fixes ------------------------------------------------------------------------------------

type Fix = 'no-cache' | 'pull-always' | 'node-selector' | 'amd64-only' | 'target-arch';

const FIXES: Record<Fix, { label: LocalizedText; build: Build; only?: Arch; step: { title: LocalizedText; detail: LocalizedText }; feedback: LocalizedText }> = {
  'no-cache': {
    label: L('Rebuild with --no-cache and push again', 'Build lại với --no-cache rồi push lại'),
    build: BROKEN,
    step: { title: L('docker buildx build --no-cache', 'docker buildx build --no-cache'), detail: L('Every step runs again, with the same instructions.', 'Mọi bước chạy lại, với đúng các lệnh cũ.') },
    feedback: L('The same amd64 binary comes out. The cache was not wrong, it faithfully remembered a compile step that builds for the runner.', 'Vẫn ra đúng chương trình amd64 cũ. Cache không sai, nó chỉ nhớ trung thực một bước biên dịch cho kiến trúc của runner.'),
  },
  'pull-always': {
    label: L('Set imagePullPolicy: Always and restart the pods', 'Đặt imagePullPolicy: Always và khởi động lại pod'),
    build: BROKEN,
    step: { title: L('Every pod asks the registry again', 'Mọi pod hỏi lại registry'), detail: L('The arm64 nodes receive the arm64 manifest, as before.', 'Các node arm64 nhận manifest arm64, như trước.') },
    feedback: L('The nodes already had the right image for their platform. What is wrong is inside it, and pulling it again does not change that.', 'Các node vốn đã có đúng image cho nền tảng của mình. Cái sai nằm bên trong image, pull lại không thay đổi được điều đó.'),
  },
  'node-selector': {
    label: L('Add nodeSelector kubernetes.io/arch: amd64', 'Thêm nodeSelector kubernetes.io/arch: amd64'),
    build: BROKEN,
    only: 'amd64',
    step: { title: L('Keep the pods away from arm64', 'Giữ pod tránh xa arm64'), detail: L('The image stays as it is, the Deployment avoids the nodes it cannot run on.', 'Image giữ nguyên, Deployment tránh những node nó không chạy được.') },
    feedback: L('No pod crashes any more, and two are Pending: the amd64 nodes have room for one each. As an emergency brake this is reasonable. It also gives up the capacity that was bought last week for exactly this.', 'Không pod nào còn sập, nhưng hai pod ở lại Pending: mỗi node amd64 chỉ còn chỗ cho một. Làm phanh khẩn cấp thì hợp lý. Nhưng nó cũng bỏ phí phần tài nguyên vừa mua tuần trước chính vì việc này.'),
  },
  'amd64-only': {
    label: L('Publish only linux/amd64, since that build works', 'Chỉ phát hành linux/amd64, vì bản đó chạy được'),
    build: { platforms: ['amd64'], passesTarget: false },
    step: { title: L('Push an index with one entry', 'Push một index có một mục'), detail: L('The broken arm64 manifest is gone.', 'Manifest arm64 hỏng không còn nữa.') },
    feedback: L('Now the error comes earlier: the index has no entry for arm64, so the kubelet cannot even pull. Clearer than a crash, but the pods still do not run.', 'Giờ lỗi tới sớm hơn: index không có mục nào cho arm64, nên kubelet còn chẳng pull được. Rõ ràng hơn là sập, nhưng pod vẫn không chạy.'),
  },
  'target-arch': {
    label: L('Pass GOOS=$TARGETOS and GOARCH=$TARGETARCH to go build', 'Truyền GOOS=$TARGETOS và GOARCH=$TARGETARCH cho go build'),
    build: { platforms: ['amd64', 'arm64'], passesTarget: true },
    step: { title: L('Cross-compile for each target', 'Biên dịch chéo cho từng kiến trúc đích'), detail: L('The compiler still runs natively on the runner, and now it knows for whom it compiles.', 'Trình biên dịch vẫn chạy native trên runner, và giờ nó biết mình đang biên dịch cho ai.') },
    feedback: L('Fixed. The stage stays on the fast native platform, and each manifest carries a binary for the platform it promises.', 'Đã sửa xong. Stage vẫn chạy native cho nhanh, và mỗi manifest mang đúng chương trình cho nền tảng mà nó hứa.'),
  },
};

const isFix = (id: string): id is Fix => id in FIXES;
const INITIAL_STEP = { title: L('Build 3.2.0 for amd64 and arm64', 'Build 3.2.0 cho amd64 và arm64'), detail: L('`docker buildx build --platform linux/amd64,linux/arm64 --push` finishes without a warning.', '`docker buildx build --platform linux/amd64,linux/arm64 --push` kết thúc không có cảnh báo nào.') };

export const wrongBinary: ChallengeDefinition = {
  brief: L(
    'Your cluster got two arm64 nodes last week because they are cheaper. label-printer 3.2.0 was built for both architectures, as the platform team asked, and the registry shows both. Two pods run. The other two restart all the time, and the warehouse is waiting for its labels. On your amd64 laptop the image works.',
    'Tuần trước cluster của bạn có thêm hai node arm64 vì chúng rẻ hơn. label-printer 3.2.0 đã được build cho cả hai kiến trúc theo yêu cầu của đội nền tảng, và registry hiện đủ cả hai. Hai pod chạy. Hai pod còn lại khởi động lại liên tục, còn kho hàng thì đang chờ nhãn. Trên laptop amd64 của bạn, image chạy bình thường.',
  ),
  objective: L('All four replicas run, using the old and the new nodes.', 'Cả bốn replica đều chạy, dùng cả node cũ lẫn node mới.'),
  symptom: () => play('symptom', rollOut(BROKEN), INITIAL_STEP),
  diagnostics: [
    {
      id: 'pods',
      label: L('Pods and their nodes', 'Pod và node của chúng'),
      command: 'kubectl get pods -o wide',
      run: () =>
        shell('kubectl get pods -l app=label-printer -o wide', [
          'NAME                              READY   STATUS             RESTARTS   AGE   IP            NODE',
          ...rollOut(BROKEN).pods.map((pod, i) => `${pod.name.padEnd(33)} ${pod.status === 'Running' ? '1/1' : '0/1'}     ${pod.status.padEnd(18)} ${pod.status === 'Running' ? '0' : '9'}          24m   10.244.${CLUSTER.findIndex((node) => node.name === pod.node?.name) + 1}.${20 + i}   ${pod.node?.name ?? '<none>'}`),
        ]),
    },
    {
      id: 'logs',
      label: L('Logs of a failing pod', 'Log của một pod lỗi'),
      command: 'kubectl logs <pod> --previous',
      run: () => {
        const pod = rollOut(BROKEN).pods.find((candidate) => candidate.status !== 'Running');
        return shell(`kubectl logs ${pod?.name ?? '<pod>'} --previous`, [pod?.message ?? '']);
      },
    },
    { id: 'nodes', label: L('Architecture of the nodes', 'Kiến trúc của các node'), command: 'kubectl get nodes -L kubernetes.io/arch', run: () => shell('kubectl get nodes -L kubernetes.io/arch', ['NAME       STATUS   ROLES    AGE    ARCH', ...CLUSTER.map((node) => `${node.name}   Ready    <none>   ${node.arch === 'arm64' ? '6d  ' : '212d'}   ${node.arch}`)]) },
    {
      id: 'index',
      label: L('What the tag points at', 'Tag trỏ tới cái gì'),
      command: 'docker buildx imagetools inspect',
      run: () => shell(`docker buildx imagetools inspect ${IMAGE}:3.2.0`, [`Name:      ${IMAGE}:3.2.0`, 'MediaType: application/vnd.oci.image.index.v1+json', '', 'Manifests:', ...buildIndex(BROKEN).flatMap((entry) => [`  Name:      ${IMAGE}:3.2.0@${entry.digest}`, '  MediaType: application/vnd.oci.image.manifest.v1+json', `  Platform:  linux/${entry.platform}`])]),
    },
    {
      id: 'binary',
      label: L('The program inside each image', 'Chương trình bên trong mỗi image'),
      command: 'crane export <digest> - | tar -xO label-printer | file -',
      run: () => buildIndex(BROKEN).map((entry) => shell(`crane export ${IMAGE}@sha256:${short(entry.digest)}… - | tar -xO label-printer | file -     # linux/${entry.platform}`, [`/dev/stdin: ELF 64-bit LSB executable, ${FILE_ARCH[entry.binary]}, version 1 (SYSV), statically linked, stripped`])).join('\n\n'),
    },
    { id: 'dockerfile', label: L('The Dockerfile', 'Dockerfile'), command: 'cat Dockerfile', run: () => shell('cat Dockerfile', dockerfileText(BROKEN)) },
  ],
  fixes: (Object.keys(FIXES) as Fix[]).map((id) => ({ id, label: FIXES[id].label })),
  attempt(fixId) {
    if (!isFix(fixId)) return { solved: false, trace: play('symptom', rollOut(BROKEN), INITIAL_STEP), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { build, only, step, feedback } = FIXES[fixId];
    const trace = play(fixId, rollOut(build, only), step);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Sort the pods by node. What do the two that work have in common?', 'Hãy sắp các pod theo node. Hai pod chạy được có điểm gì chung?'),
    L('The index promises a platform. Nobody checks that promise during a build or a pull. How can you look at the file itself?', 'Index hứa một nền tảng. Không ai kiểm tra lời hứa đó khi build hay khi pull. Làm sao để nhìn vào chính file đó?'),
    L('`--platform=$BUILDPLATFORM` keeps the compiler on the architecture of the runner. Which architecture does `go build` compile for when nobody tells it?', '`--platform=$BUILDPLATFORM` giữ trình biên dịch ở kiến trúc của runner. Khi không ai nói gì, `go build` biên dịch cho kiến trúc nào?'),
  ],
  solution: L(
    'Pinning the build stage to `$BUILDPLATFORM` is good practice: the compiler runs natively instead of under slow emulation. It has a second half that was missing. A native compiler produces native programs unless it is told otherwise, so both images got an amd64 binary, and the arm64 one was labelled arm64 because that is what `--platform` asked for. The label comes from the request, not from an inspection of the files. `ARG TARGETOS TARGETARCH` brings the target into the stage, and `GOOS` and `GOARCH` pass it on. Two habits prevent a repetition: run the image of each platform once in CI (`docker run --platform linux/arm64 … --version`, emulation is fast enough for that), and remember the pair of errors. "exec format error" means a program for another CPU was started. "no match for platform in manifest" means the index has no entry for this node.',
    'Ghim stage build vào `$BUILDPLATFORM` là cách làm tốt: trình biên dịch chạy native thay vì qua lớp giả lập chậm chạp. Nhưng nó còn nửa thứ hai, và nửa đó bị thiếu. Trình biên dịch native tạo ra chương trình native trừ khi được bảo khác đi, nên cả hai image đều nhận chương trình amd64, còn image arm64 mang nhãn arm64 chỉ vì `--platform` yêu cầu như vậy. Cái nhãn đến từ yêu cầu, không phải từ việc kiểm tra file. `ARG TARGETOS TARGETARCH` đưa kiến trúc đích vào trong stage, và `GOOS` cùng `GOARCH` truyền nó tiếp. Hai thói quen giúp tránh lặp lại: chạy thử image của từng nền tảng một lần trong CI (`docker run --platform linux/arm64 … --version`, giả lập đủ nhanh cho việc đó), và nhớ cặp lỗi này. "exec format error" nghĩa là một chương trình của CPU khác vừa được khởi động. "no match for platform in manifest" nghĩa là index không có mục nào cho node này.',
  ),
};
