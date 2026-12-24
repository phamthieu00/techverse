import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type Packet, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * One CI/CD run for the checkout-api service: push, build, test, package,
 * deploy. Two runs over the same topology: a commit that travels all the way
 * to production, and one that a unit test stops before anything is published.
 */

export const SERVICE = 'checkout-api';
export const IMAGE_REPO = `registry.example.com/shop/${SERVICE}`;
/** The commit production is running when both scenarios begin. */
export const LIVE_SHA = '4c81d02';
export const GOOD_SHA = '9f2c1e7';
export const BAD_SHA = 'e41b7a3';
const LIVE_DIGEST = 'sha256:a91c04e7…07be';
const NEW_DIGEST = 'sha256:3e7a9bd1…c41f';
const TEST_COUNT = 248;
const REPLICAS = 3;
export const OLD_REPLICA_SET = `${SERVICE}-6c9f7b5d48`;
export const NEW_REPLICA_SET = `${SERVICE}-79b5d6c8f4`;

// Simulated durations, in milliseconds.
const PUSH_MS = 1200;
const QUEUE_MS = 400;
const CHECKOUT_MS = 2500;
const BUILD_MS = 38_000;
const ARTIFACT_MS = 1500;
const TEST_MS = 41_000;
const IMAGE_BUILD_MS = 52_000;
const IMAGE_PUSH_MS = 9000;
const IMAGE_PULL_MS = 6000;
const ROLLOUT_MS = 24_000;
const READINESS_MS = 9000;
const NOTIFY_MS = 800;

/** The pipeline's topology. The replica count is a parameter because the lab runs a bigger Deployment than the scenarios. */
export const pipelineNodes = (replicas: number): TraceNode[] => [
  { id: 'dev', kind: 'user', label: L('Developer', 'Lập trình viên'), caption: 'git push origin main', position: { x: 0, y: 0 } },
  { id: 'repo', kind: 'server', label: L('Git server', 'Máy chủ Git'), caption: `shop/${SERVICE} · main`, position: { x: 220, y: 0 } },
  { id: 'build', kind: 'stage', label: same('Build'), caption: 'npm ci · npm run build', position: { x: 440, y: 0 } },
  { id: 'test', kind: 'stage', label: same('Test'), caption: 'npm test', position: { x: 660, y: 0 } },
  { id: 'package', kind: 'stage', label: L('Package', 'Đóng gói'), caption: 'docker build', position: { x: 880, y: 0 } },
  { id: 'deploy', kind: 'stage', label: L('Deploy', 'Triển khai'), caption: 'kubectl', position: { x: 660, y: 140 } },
  { id: 'registry', kind: 'storage', label: L('Image registry', 'Registry chứa image'), caption: 'registry.example.com', position: { x: 880, y: 140 } },
  { id: 'cluster', kind: 'service', label: L('Production cluster', 'Cluster production'), caption: L(`deployment/${SERVICE} · ${replicas} pods`, `deployment/${SERVICE} · ${replicas} pod`), position: { x: 880, y: 280 } },
];

export const NODES = pipelineNodes(REPLICAS);

export const LINKS: TraceLink[] = [
  { id: 'dev-repo', a: 'dev', b: 'repo', label: 'SSH' },
  { id: 'repo-build', a: 'repo', b: 'build', label: L('trigger', 'kích hoạt'), logical: true },
  { id: 'build-test', a: 'build', b: 'test', label: 'artifact', logical: true },
  { id: 'test-package', a: 'test', b: 'package', logical: true },
  { id: 'package-registry', a: 'package', b: 'registry', label: 'docker push' },
  { id: 'package-deploy', a: 'package', b: 'deploy', logical: true },
  { id: 'deploy-cluster', a: 'deploy', b: 'cluster', label: 'Kubernetes API', logical: true },
  { id: 'registry-cluster', a: 'registry', b: 'cluster', label: L('image pull', 'kéo image') },
];

export const LANES = ['dev', 'repo', 'build', 'test', 'package', 'registry', 'deploy', 'cluster'];

// --- State panels -------------------------------------------------------------

const STAGES = ['build', 'test', 'package', 'deploy'] as const;
type Stage = (typeof STAGES)[number];
type StageState = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

function pipelinePanel(pipeline: number, sha: string, states: Record<Stage, StageState>, changed: Stage[] = []): StatePanel {
  return {
    id: 'pipeline',
    nodeId: 'repo',
    title: L(`Pipeline #${pipeline} for ${sha}`, `Pipeline #${pipeline} cho ${sha}`),
    rows: STAGES.map((stage) => ({ label: stage, value: states[stage], changed: changed.includes(stage) })),
  };
}

type PanelRow = [label: Label, value: string, changed?: boolean];

const SERVICE_ENDPOINTS = L('Service endpoints', 'Endpoint của Service');

function productionPanel(rows: PanelRow[]): StatePanel {
  return {
    id: 'production',
    nodeId: 'cluster',
    title: L(`deployment/${SERVICE} in production`, `deployment/${SERVICE} trên production`),
    rows: rows.map(([label, value, changed]) => ({ label, value, changed: changed ?? false })),
  };
}

function registryPanel(rows: PanelRow[]): StatePanel {
  return {
    id: 'registry-tags',
    nodeId: 'registry',
    title: L(`Tags of ${IMAGE_REPO}`, `Các tag của ${IMAGE_REPO}`),
    rows: rows.map(([label, value, changed]) => ({ label, value, changed: changed ?? false })),
  };
}

/** Production as both scenarios find it: three ready pods of the live commit. */
const STEADY_PRODUCTION: PanelRow[] = [
  [`${OLD_REPLICA_SET} (${LIVE_SHA})`, `${REPLICAS}/${REPLICAS} Ready`],
  [SERVICE_ENDPOINTS,`${REPLICAS} × ${LIVE_SHA}`],
];

// --- Packets ------------------------------------------------------------------

function pushPacket(sha: string, message: string): Packet {
  return {
    id: `push-${sha}`,
    summary: `git push origin main (${LIVE_SHA}..${sha})`,
    tone: 'data',
    layers: [
      {
        name: 'Git',
        summary: `refs/heads/main ${LIVE_SHA} → ${sha}`,
        fields: [
          { name: 'Ref', value: 'refs/heads/main' },
          { name: 'Old → new', value: `${LIVE_SHA} → ${sha}`, note: L('A fast-forward: the new commit has the one running in production as its parent.', 'Fast-forward: commit mới nhận commit đang chạy trên production làm cha.') },
          { name: 'Commit message', value: message },
          { name: 'Pack', value: '5 objects, 1.3 KiB' },
        ],
      },
      {
        name: 'SSH',
        summary: `git@git.example.com:shop/${SERVICE}.git`,
        fields: [
          { name: 'Remote', value: `git@git.example.com:shop/${SERVICE}.git` },
          { name: 'Service', value: 'git-receive-pack' },
        ],
      },
    ],
  };
}

function triggerPacket(sha: string, pipeline: number): Packet {
  return {
    id: `trigger-${pipeline}`,
    summary: `pipeline #${pipeline}: job build @ ${sha}`,
    tone: 'control',
    layers: [
      {
        name: 'Push event',
        summary: 'refs/heads/main',
        fields: [
          { name: 'Event', value: 'push' },
          { name: 'Ref', value: 'refs/heads/main', note: L('The pipeline is configured to run for every push to main.', 'Pipeline được cấu hình để chạy cho mọi lượt push vào main.') },
          { name: 'After', value: sha },
        ],
      },
      {
        name: 'Job',
        summary: 'build',
        fields: [
          { name: 'Pipeline', value: `#${pipeline}` },
          { name: 'Job', value: 'build' },
          { name: 'Runner', value: 'runner-07 (docker executor)' },
          { name: 'Image', value: 'node:22-alpine', note: L('Every job starts in a fresh container, so nothing leaks in from earlier runs.', 'Mỗi job khởi động trong một container mới, nên không có gì sót lại từ các lượt chạy trước.') },
        ],
      },
    ],
  };
}

function artifactPacket(sha: string): Packet {
  return {
    id: `artifact-${sha}`,
    summary: 'artifact dist/ (1.8 MB)',
    tone: 'data',
    layers: [
      {
        name: 'Artifact',
        summary: 'dist/',
        fields: [
          { name: 'paths', value: 'dist/' },
          { name: 'Size', value: '1.8 MB' },
          { name: 'Commit', value: sha, note: L('The artifact is bound to the commit that produced it.', 'Artifact gắn liền với commit đã tạo ra nó.') },
          { name: 'expire_in', value: '1 day' },
        ],
      },
    ],
  };
}

function imagePacket(id: string, summary: string, transfer: string): Packet {
  return {
    id,
    summary,
    tone: 'data',
    layers: [
      {
        name: 'OCI image',
        summary: `${IMAGE_REPO}:${GOOD_SHA}`,
        fields: [
          { name: 'Repository', value: IMAGE_REPO },
          { name: 'Tag', value: GOOD_SHA, note: L('The commit SHA: one tag, one commit, never reused.', 'SHA của commit: một tag ứng với một commit, không bao giờ dùng lại.') },
          { name: 'Digest', value: NEW_DIGEST, note: L('The hash of the image manifest. A tag can be moved; a digest cannot.', 'Hash của manifest image. Tag có thể bị trỏ sang chỗ khác; digest thì không.') },
          { name: 'Media type', value: 'application/vnd.oci.image.manifest.v1+json' },
        ],
      },
      {
        name: 'Layers',
        summary: transfer,
        fields: [
          { name: 'Total', value: '7 layers, 48.6 MB' },
          { name: 'Transferred', value: transfer, note: L('Layers are content-addressed, so a layer the other side already has is never sent again.', 'Layer được định danh bằng nội dung, nên layer nào bên kia đã có thì không bao giờ phải gửi lại.') },
        ],
      },
    ],
  };
}

// --- Shared opening -----------------------------------------------------------

interface Run {
  sha: string;
  pipeline: number;
  message: string;
  pushDetail: LocalizedText;
  triggerDetail: LocalizedText;
  buildDetail: LocalizedText;
  artifactDetail: LocalizedText;
}

/** Push, trigger, build and hand the artifact to the test stage: identical in shape for every commit. */
function pushAndBuild(t: TraceBuilder, run: Run): void {
  const { sha, pipeline } = run;

  t.phase(L('Source', 'Mã nguồn'));
  t.hop('dev', 'repo', {
    duration: PUSH_MS,
    title: same('git push'),
    detail: run.pushDetail,
    packet: pushPacket(sha, run.message),
    state: [productionPanel(STEADY_PRODUCTION)],
  });
  t.hop('repo', 'build', {
    wait: QUEUE_MS,
    duration: CHECKOUT_MS,
    title: L('Pipeline triggered', 'Kích hoạt pipeline'),
    detail: run.triggerDetail,
    packet: triggerPacket(sha, pipeline),
    state: [pipelinePanel(pipeline, sha, { build: 'running', test: 'pending', package: 'pending', deploy: 'pending' }, ['build'])],
  });

  t.phase(L('Continuous integration', 'Tích hợp liên tục'));
  t.local('build', {
    duration: BUILD_MS,
    title: L('Install and compile', 'Cài đặt và biên dịch'),
    detail: run.buildDetail,
    state: [pipelinePanel(pipeline, sha, { build: 'passed', test: 'pending', package: 'pending', deploy: 'pending' }, ['build'])],
  });
  t.hop('build', 'test', {
    duration: ARTIFACT_MS,
    title: L('Artifact handed over', 'Bàn giao artifact'),
    detail: run.artifactDetail,
    packet: artifactPacket(sha),
    state: [pipelinePanel(pipeline, sha, { build: 'passed', test: 'running', package: 'pending', deploy: 'pending' }, ['test'])],
  });
}

// --- Scenario 1: the commit reaches production --------------------------------

export function pipelineSuccess(): Trace {
  const sha = GOOD_SHA;
  const pipeline = 1842;
  const t = traceBuilder({
    id: 'devops-pipeline-run-success',
    title: L('Pipeline run: commit to production', 'Lượt chạy pipeline: từ commit đến production'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  pushAndBuild(t, {
    sha,
    pipeline,
    message: 'fix: round order totals to whole cents',
    pushDetail: L(
      `The developer pushes commit ${sha} and main moves forward from ${LIVE_SHA}. From here on, everything is derived from this exact SHA, so any result can be traced back to one change.`,
      `Lập trình viên push commit ${sha}, và nhánh main tiến lên từ ${LIVE_SHA}. Từ đây mọi thứ đều được dựng từ đúng SHA này, nên kết quả nào cũng truy ngược được về một thay đổi duy nhất.`,
    ),
    triggerDetail: L(
      `The push event matches the pipeline's trigger for main, so the Git server creates pipeline #${pipeline} and a runner picks up its first job. The job starts in a clean container and checks out exactly ${sha}, which is what makes a run reproducible.`,
      `Sự kiện push khớp với điều kiện kích hoạt cho nhánh main, nên máy chủ Git tạo pipeline #${pipeline} và một runner nhận job đầu tiên. Job chạy trong một container sạch và checkout đúng commit ${sha}, nhờ vậy lượt chạy nào cũng lặp lại được.`,
    ),
    buildDetail: L(
      'npm ci installs exactly the versions pinned in the lockfile, then the TypeScript compiler produces dist/. Pinned dependencies mean the same commit always yields the same build.',
      'npm ci cài đúng các phiên bản đã ghim trong lockfile, rồi trình biên dịch TypeScript tạo ra thư mục dist/. Dependency được ghim nghĩa là cùng một commit luôn cho ra cùng một bản build.',
    ),
    artifactDetail: L(
      'The compiled output is stored as a pipeline artifact and downloaded by the next stage. The tests therefore run against the very files that were built, not against a second build.',
      'Kết quả biên dịch được lưu thành artifact của pipeline và stage kế tiếp tải nó về. Nhờ vậy test chạy trên chính những file vừa build, chứ không phải trên một bản build thứ hai.',
    ),
  });

  t.local('test', {
    duration: TEST_MS,
    title: L('Unit tests', 'Chạy unit test'),
    detail: L(
      `The test job runs ${TEST_COUNT} unit tests and every one passes, so the process exits with code 0. The exit code is the whole contract: zero lets the pipeline continue, anything else stops it.`,
      `Job test chạy ${TEST_COUNT} unit test và tất cả đều qua, nên tiến trình kết thúc với exit code 0. Exit code là toàn bộ giao kèo: bằng 0 thì pipeline đi tiếp, khác 0 thì dừng.`,
    ),
    state: [
      {
        id: 'test-report',
        nodeId: 'test',
        title: L('Test report', 'Báo cáo test'),
        rows: [
          { label: L('passed', 'qua'), value: String(TEST_COUNT), changed: true },
          { label: L('failed', 'thất bại'), value: '0' },
          { label: 'exit code', value: '0', changed: true },
        ],
      },
      pipelinePanel(pipeline, sha, { build: 'passed', test: 'passed', package: 'pending', deploy: 'pending' }, ['test']),
    ],
  });
  t.hop('test', 'package', {
    duration: 500,
    title: L('Gate opens', 'Mở cổng kiểm soát'),
    detail: L(
      'A green test stage unlocks the next one. Stages run in order precisely so that nothing gets packaged before it has been verified.',
      'Stage test xanh thì stage sau mới được mở. Các stage chạy tuần tự chính là để không thứ gì được đóng gói trước khi được kiểm chứng.',
    ),
    packet: {
      id: 'gate-test-passed',
      summary: `test passed: ${TEST_COUNT}/${TEST_COUNT}, exit code 0`,
      tone: 'control',
      layers: [
        {
          name: 'Job result',
          summary: 'test: passed',
          fields: [
            { name: 'Job', value: 'test' },
            { name: 'Tests', value: `${TEST_COUNT} passed, 0 failed` },
            { name: 'Exit code', value: '0', note: L('The only thing the pipeline looks at to decide whether the next stage may start.', 'Thứ duy nhất pipeline nhìn vào để quyết định stage kế tiếp có được chạy hay không.') },
          ],
        },
      ],
    },
    state: [pipelinePanel(pipeline, sha, { build: 'passed', test: 'passed', package: 'running', deploy: 'pending' }, ['package'])],
  });

  t.phase(L('Package', 'Đóng gói'));
  t.local('package', {
    duration: IMAGE_BUILD_MS,
    title: same('docker build'),
    detail: L(
      'Docker builds the image from the Dockerfile, reusing five cached layers and rebuilding only the two that changed. The image is tagged with the commit SHA instead of latest, so the tag alone says exactly which code is inside.',
      'Docker build image từ Dockerfile, dùng lại năm layer trong cache và chỉ build lại hai layer có thay đổi. Image được gắn tag bằng SHA của commit thay vì latest, nên chỉ nhìn tag là biết chính xác bên trong là mã nào.',
    ),
    state: [
      {
        id: 'image',
        nodeId: 'package',
        title: L('Image built on the runner', 'Image vừa build trên runner'),
        rows: [
          { label: 'tag', value: `${SERVICE}:${sha}`, changed: true },
          { label: 'digest', value: NEW_DIGEST, changed: true },
          { label: L('layers', 'layer'), value: L('5 CACHED, 2 built', '5 CACHED, 2 build lại') },
          { label: L('size', 'kích thước'), value: '48.6 MB' },
        ],
      },
    ],
  });
  t.hop('package', 'registry', {
    duration: IMAGE_PUSH_MS,
    title: same('docker push'),
    detail: L(
      'The image is pushed to the registry; layers that already exist there are skipped, because a layer is addressed by the hash of its content. The registry is now the one place every environment pulls this version from.',
      'Image được đẩy lên registry; những layer đã có sẵn ở đó được bỏ qua, vì layer được định danh bằng hash của nội dung. Từ giờ registry là nơi duy nhất mà mọi môi trường kéo phiên bản này về.',
    ),
    packet: imagePacket('image-push', `docker push ${IMAGE_REPO}:${sha}`, '2 layers pushed (14.2 MB), 5 already exist'),
    state: [
      registryPanel([
        [`${SERVICE}:${sha}`, NEW_DIGEST, true],
        [`${SERVICE}:${LIVE_SHA}`, LIVE_DIGEST],
      ]),
      pipelinePanel(pipeline, sha, { build: 'passed', test: 'passed', package: 'passed', deploy: 'pending' }, ['package']),
    ],
  });

  t.phase(L('Deploy', 'Triển khai'));
  t.hop('package', 'deploy', {
    duration: 1500,
    title: L('Deploy job starts', 'Bắt đầu job deploy'),
    detail: L(
      'With the image published, the deploy job receives its reference. The image that passed the tests is the one that ships: build once, deploy that same artifact.',
      'Image đã được xuất bản, nên job deploy nhận tham chiếu tới nó. Image đã qua test cũng chính là image được đưa lên production: build một lần, triển khai đúng artifact ấy.',
    ),
    packet: {
      id: 'deploy-job',
      summary: `job deploy: ${SERVICE}:${sha} → production`,
      tone: 'control',
      layers: [
        {
          name: 'Job',
          summary: 'deploy',
          fields: [
            { name: 'Pipeline', value: `#${pipeline}` },
            { name: 'Job', value: 'deploy' },
            { name: 'Environment', value: 'production' },
            { name: 'Image', value: `${IMAGE_REPO}:${sha}`, note: L('Not rebuilt for production: the same bytes that were tested.', 'Không build lại cho production: vẫn đúng những byte đã được test.') },
          ],
        },
      ],
    },
    state: [pipelinePanel(pipeline, sha, { build: 'passed', test: 'passed', package: 'passed', deploy: 'running' }, ['deploy'])],
  });
  t.hop('deploy', 'cluster', {
    duration: 600,
    title: L('Update the desired state', 'Cập nhật trạng thái mong muốn'),
    detail: L(
      'kubectl patches the Deployment so that its pod template points at the new image. The job starts no containers itself: it changes the desired state, and the Deployment controller works to make reality match it.',
      'kubectl patch Deployment để pod template trỏ sang image mới. Job không tự khởi động container nào: nó chỉ đổi trạng thái mong muốn, còn Deployment controller lo đưa thực tế về đúng trạng thái đó.',
    ),
    packet: {
      id: 'kubectl-set-image',
      summary: `kubectl set image deployment/${SERVICE} api=${IMAGE_REPO}:${sha}`,
      tone: 'http',
      layers: [
        {
          name: 'HTTP',
          summary: `PATCH /apis/apps/v1/namespaces/shop/deployments/${SERVICE}`,
          fields: [
            { name: 'Method', value: 'PATCH' },
            { name: 'Path', value: `/apis/apps/v1/namespaces/shop/deployments/${SERVICE}` },
            { name: 'Content-Type', value: 'application/strategic-merge-patch+json' },
            { name: 'Authorization', value: 'Bearer <service account token>', note: L('The pipeline authenticates as a service account that may only patch this Deployment.', 'Pipeline xác thực bằng một service account chỉ được phép patch đúng Deployment này.') },
          ],
        },
        {
          name: 'Patch',
          summary: 'spec.template.spec.containers[api].image',
          fields: [
            { name: 'containers[api].image', value: `${IMAGE_REPO}:${sha}`, note: L('Changing the pod template is what triggers a rollout.', 'Thay đổi pod template chính là thứ kích hoạt một lượt rollout.') },
          ],
        },
      ],
    },
    state: [
      productionPanel([
        [`${OLD_REPLICA_SET} (${LIVE_SHA})`, `${REPLICAS}/${REPLICAS} Ready`],
        [`${NEW_REPLICA_SET} (${sha})`, '0/1 ContainerCreating', true],
        [SERVICE_ENDPOINTS,`${REPLICAS} × ${LIVE_SHA}`],
      ]),
    ],
  });
  t.hop('registry', 'cluster', {
    duration: IMAGE_PULL_MS,
    title: L('Image pull', 'Kéo image'),
    detail: L(
      'The controller has created one extra pod from the new template, and the kubelet on its node pulls the image from the registry. Every layer is verified against its digest, so the node runs byte for byte what CI pushed.',
      'Controller đã tạo thêm một pod theo template mới, và kubelet trên node của pod đó kéo image từ registry về. Mỗi layer đều được kiểm tra theo digest, nên node chạy đúng từng byte mà CI đã đẩy lên.',
    ),
    packet: imagePacket('image-pull', `pull ${IMAGE_REPO}:${sha}`, '2 layers pulled (14.2 MB), 5 already on the node'),
  });
  t.local('cluster', {
    duration: ROLLOUT_MS,
    title: same('Rolling update'),
    detail: L(
      `With maxSurge 1 and maxUnavailable 0 the controller adds one new pod, waits until it is Ready, removes one old pod, and repeats. Capacity never drops below ${REPLICAS} pods, so users notice nothing.`,
      `Với maxSurge 1 và maxUnavailable 0, controller thêm một pod mới, chờ nó Ready, bỏ một pod cũ, rồi cứ thế lặp lại. Năng lực phục vụ không bao giờ xuống dưới ${REPLICAS} pod, nên người dùng không nhận ra điều gì.`,
    ),
    state: [
      productionPanel([
        [`${OLD_REPLICA_SET} (${LIVE_SHA})`, '2/2 Ready', true],
        [`${NEW_REPLICA_SET} (${sha})`, '1/2 Ready', true],
        [SERVICE_ENDPOINTS,`2 × ${LIVE_SHA}, 1 × ${sha}`, true],
      ]),
    ],
  });
  t.local('cluster', {
    duration: READINESS_MS,
    status: 'success',
    title: L('Health check', 'Kiểm tra sức khoẻ'),
    detail: L(
      'Each new pod must answer its readiness probe, GET /healthz, with 200 before the Service sends it any traffic. When the third pod passes, the old ReplicaSet is scaled to zero.',
      'Mỗi pod mới phải trả lời readiness probe GET /healthz bằng mã 200 thì Service mới gửi traffic cho nó. Khi pod thứ ba vượt qua, ReplicaSet cũ được scale về 0.',
    ),
    state: [
      {
        id: 'readiness',
        nodeId: 'cluster',
        title: L('Readiness probe', 'Readiness probe'),
        rows: [
          { label: 'httpGet', value: 'GET /healthz :8080' },
          { label: L('result', 'kết quả'), value: L('200 OK × 3 pods', '200 OK × 3 pod'), changed: true },
        ],
      },
      productionPanel([
        [`${OLD_REPLICA_SET} (${LIVE_SHA})`, '0/0', true],
        [`${NEW_REPLICA_SET} (${sha})`, `${REPLICAS}/${REPLICAS} Ready`, true],
        [SERVICE_ENDPOINTS,`${REPLICAS} × ${sha}`, true],
      ]),
    ],
  });
  const minutes = Math.round((t.now + 400) / 60_000);
  t.hop('cluster', 'deploy', {
    duration: 400,
    status: 'success',
    title: L('Rollout complete', 'Rollout hoàn tất'),
    detail: L(
      `kubectl rollout status reports all ${REPLICAS} replicas updated and available, so the deploy job exits with code 0 and the pipeline turns green. About ${minutes} minutes after the push, ${sha} is serving production.`,
      `kubectl rollout status báo cả ${REPLICAS} replica đã được cập nhật và sẵn sàng, nên job deploy kết thúc với exit code 0 và pipeline chuyển xanh. Khoảng ${minutes} phút sau lượt push, ${sha} đã phục vụ trên production.`,
    ),
    packet: {
      id: 'rollout-status',
      summary: `deployment "${SERVICE}" successfully rolled out`,
      tone: 'control',
      layers: [
        {
          name: 'Rollout status',
          summary: `deployment/${SERVICE}`,
          fields: [
            { name: 'updatedReplicas', value: String(REPLICAS) },
            { name: 'availableReplicas', value: String(REPLICAS) },
            { name: 'Message', value: `deployment "${SERVICE}" successfully rolled out` },
          ],
        },
      ],
    },
    state: [pipelinePanel(pipeline, sha, { build: 'passed', test: 'passed', package: 'passed', deploy: 'passed' }, ['deploy'])],
  });

  return t.build(
    {
      ok: true,
      code: 'deployed',
      summary: L(
        `Every stage passed: commit ${sha} was built once, tested, published as an image and rolled out pod by pod. Production moved from ${LIVE_SHA} to ${sha} without downtime.`,
        `Mọi stage đều qua: commit ${sha} được build một lần, test, xuất bản thành image rồi rollout từng pod một. Production chuyển từ ${LIVE_SHA} sang ${sha} mà không gián đoạn.`,
      ),
    },
    { productionVersion: sha, imagePublished: true, stagesPassed: STAGES.length, totalMs: t.now },
  );
}

// --- Scenario 2: a unit test stops the pipeline -------------------------------

export function pipelineTestFailure(): Trace {
  const sha = BAD_SHA;
  const pipeline = 1843;
  const t = traceBuilder({
    id: 'devops-pipeline-run-test-failure',
    title: L('Pipeline run: stopped by a failing test', 'Lượt chạy pipeline: bị một test thất bại chặn lại'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  pushAndBuild(t, {
    sha,
    pipeline,
    message: 'feat: apply coupon to the cart total',
    pushDetail: L(
      `The developer pushes commit ${sha}, which changes how a coupon is applied to the cart total. At this moment production is running ${LIVE_SHA}.`,
      `Lập trình viên push commit ${sha}, thay đổi cách áp dụng mã giảm giá vào tổng giỏ hàng. Lúc này production đang chạy ${LIVE_SHA}.`,
    ),
    triggerDetail: L(
      `As for every push to main, the Git server creates a pipeline, this time #${pipeline}, and a runner picks up the build job. The pipeline has no idea whether the commit is good; finding out is its job.`,
      `Như mọi lượt push vào main, máy chủ Git tạo một pipeline, lần này là #${pipeline}, và một runner nhận job build. Pipeline không biết commit này tốt hay xấu; tìm ra điều đó chính là việc của nó.`,
    ),
    buildDetail: L(
      'Dependencies install and the code compiles without a single error. A green build only proves that the code is well-formed, not that it computes the right answer.',
      'Dependency được cài và mã biên dịch không một lỗi nào. Build xanh chỉ chứng tỏ mã đúng cú pháp và đúng kiểu, chưa chứng tỏ nó tính ra kết quả đúng.',
    ),
    artifactDetail: L(
      'The compiled output moves on to the test stage as an artifact. Whatever the tests find, they find it in exactly the files that would have shipped.',
      'Kết quả biên dịch chuyển sang stage test dưới dạng artifact. Test tìm thấy gì thì cũng là tìm thấy trên chính những file lẽ ra sẽ được phát hành.',
    ),
  });

  t.local('test', {
    duration: TEST_MS,
    status: 'error',
    title: L('A unit test fails', 'Một unit test thất bại'),
    detail: L(
      `${TEST_COUNT - 1} tests pass and one fails: for a 100.00 cart with a 10.00 coupon and 10% tax it expects 99.00 but receives 100.00, because the new code subtracts the coupon after adding the tax. The test runner exits with code 1.`,
      `${TEST_COUNT - 1} test qua và một test thất bại: với giỏ hàng 100.00, mã giảm giá 10.00 và thuế 10%, test mong đợi 99.00 nhưng nhận về 100.00, vì đoạn mã mới trừ mã giảm giá sau khi đã cộng thuế. Trình chạy test kết thúc với exit code 1.`,
    ),
    state: [
      {
        id: 'test-report',
        nodeId: 'test',
        title: L('Test report', 'Báo cáo test'),
        rows: [
          { label: L('passed', 'qua'), value: String(TEST_COUNT - 1) },
          { label: L('failed', 'thất bại'), value: '1', changed: true },
          { label: L('failing test', 'test thất bại'), value: 'cart.total › applies the coupon before tax', changed: true },
          { label: L('expected / received', 'mong đợi / nhận về'), value: '99.00 / 100.00', changed: true },
          { label: 'exit code', value: '1', changed: true },
        ],
      },
      pipelinePanel(pipeline, sha, { build: 'passed', test: 'failed', package: 'pending', deploy: 'pending' }, ['test']),
    ],
  });
  t.local('test', {
    title: L('Pipeline stops', 'Pipeline dừng lại'),
    detail: L(
      'A non-zero exit code marks the job as failed, and a failed stage cancels every stage after it. Package and deploy are skipped: they are not attempted and rolled back, they simply never start.',
      'Exit code khác 0 đánh dấu job thất bại, và một stage thất bại sẽ huỷ mọi stage phía sau. Package và deploy bị bỏ qua: không phải chạy thử rồi rollback, mà đơn giản là không bao giờ bắt đầu.',
    ),
    state: [pipelinePanel(pipeline, sha, { build: 'passed', test: 'failed', package: 'skipped', deploy: 'skipped' }, ['package', 'deploy'])],
  });

  t.phase(L('What did not happen', 'Những gì đã không xảy ra'));
  t.local('registry', {
    title: L('Nothing published', 'Không có gì được xuất bản'),
    detail: L(
      `No image was built, so the registry has no tag ${sha}. Its newest image is still ${LIVE_SHA}, and nothing downstream can pull the broken code by accident.`,
      `Không có image nào được build, nên registry không có tag ${sha}. Image mới nhất vẫn là ${LIVE_SHA}, và không thành phần nào phía sau có thể vô tình kéo đoạn mã lỗi về.`,
    ),
    state: [
      registryPanel([
        [`${SERVICE}:${LIVE_SHA}`, LIVE_DIGEST],
        [`${SERVICE}:${sha}`, 'manifest unknown'],
      ]),
    ],
  });
  t.local('cluster', {
    title: L('Production unchanged', 'Production giữ nguyên'),
    detail: L(
      `The Deployment was never touched: ${REPLICAS} pods of ${LIVE_SHA} keep serving traffic. The bug was caught before any user could meet it, which is the entire point of testing before deploying.`,
      `Deployment không hề bị đụng tới: ${REPLICAS} pod chạy ${LIVE_SHA} vẫn tiếp tục phục vụ. Lỗi bị chặn lại trước khi bất kỳ người dùng nào gặp phải, và đó chính là lý do phải test trước khi triển khai.`,
    ),
    state: [productionPanel(STEADY_PRODUCTION)],
  });

  t.phase(L('Feedback', 'Phản hồi'));
  t.local('repo', {
    title: L('Commit marked as failed', 'Commit bị đánh dấu thất bại'),
    detail: L(
      `The Git server attaches the result to commit ${sha} as a failed status: main is red. The team's first job is now to fix or revert it, and the status records why this commit never shipped.`,
      `Máy chủ Git gắn kết quả vào commit ${sha} dưới dạng trạng thái thất bại: main đang đỏ. Việc đầu tiên của cả nhóm lúc này là sửa hoặc revert, còn trạng thái ấy ghi lại vì sao commit này không bao giờ được phát hành.`,
    ),
    state: [
      {
        id: 'commit-status',
        nodeId: 'repo',
        title: L(`Status of commit ${sha}`, `Trạng thái của commit ${sha}`),
        rows: [
          { label: 'ci/pipeline', value: 'failed', changed: true },
          { label: L('failed job', 'job thất bại'), value: 'test' },
          { label: 'main', value: L(`${sha} (red)`, `${sha} (đỏ)`), changed: true },
        ],
      },
    ],
  });
  const feedbackSeconds = Math.round((t.now + NOTIFY_MS) / 1000);
  t.hop('repo', 'dev', {
    duration: NOTIFY_MS,
    title: L('Feedback to the author', 'Phản hồi cho tác giả'),
    detail: L(
      `About ${feedbackSeconds} seconds after the push, the developer is notified with the name of the failing test and a link to the log. Fast, specific feedback is what keeps the fix small: one more commit, one more run.`,
      `Khoảng ${feedbackSeconds} giây sau lượt push, lập trình viên nhận thông báo kèm tên test thất bại và đường dẫn tới log. Phản hồi nhanh và cụ thể giúp việc sửa luôn nhỏ gọn: thêm một commit, thêm một lượt chạy.`,
    ),
    packet: {
      id: 'pipeline-failed-notification',
      summary: `pipeline #${pipeline} failed: test (1 of ${TEST_COUNT} tests)`,
      tone: 'control',
      layers: [
        {
          name: 'Notification',
          summary: `pipeline #${pipeline} failed`,
          fields: [
            { name: 'Commit', value: sha },
            { name: 'Status', value: 'failed' },
            { name: 'Failed job', value: 'test' },
            { name: 'Failing test', value: 'cart.total › applies the coupon before tax', note: L('Naming the exact test turns "the build is broken" into something one person can act on.', 'Nêu đúng tên test biến câu "build hỏng rồi" thành việc một người có thể bắt tay vào xử lý.') },
            { name: 'Log', value: `https://git.example.com/shop/${SERVICE}/-/pipelines/${pipeline}` },
          ],
        },
      ],
    },
  });

  return t.build(
    {
      ok: false,
      code: 'tests-failed',
      summary: L(
        `The pipeline stopped at the test stage. No image was built or published, and production is still running ${LIVE_SHA}: the failure cost one red pipeline instead of an incident.`,
        `Pipeline dừng ở stage test. Không image nào được build hay xuất bản, và production vẫn chạy ${LIVE_SHA}: thất bại này chỉ tốn một pipeline đỏ thay vì một sự cố.`,
      ),
    },
    { productionVersion: LIVE_SHA, imagePublished: false, failedStage: 'test', stagesPassed: 1, totalMs: t.now },
  );
}
