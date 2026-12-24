import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { BAD_SHA, GOOD_SHA, IMAGE_REPO, LANES, LINKS, LIVE_SHA, pipelineNodes, SERVICE } from './scenarios';

/**
 * The pipeline lab: the learner edits the settings of a GitLab-style
 * `.gitlab-ci.yml` and the Deployment's rolling-update strategy, then two
 * commits go through it. The first is good, the second breaks a unit test.
 * Everything the checks look at (what was published, what production runs,
 * how many pods stayed ready) comes out of the simulation below.
 */

/** The sale is on, so the Deployment runs four replicas: 25 % of that is exactly one pod. */
export const LAB_REPLICAS = 4;
/** `kubectl rollout status --timeout=120s` in the deploy job. */
const ROLLOUT_TIMEOUT_S = 120;

export type DeployWhen = 'on_success' | 'always' | 'manual';
export type TagMode = 'sha' | 'latest';

export interface PipelineSettings {
  allowFailure: boolean;
  deployWhen: DeployWhen;
  tagMode: TagMode;
  maxSurge: number;
  maxUnavailable: number;
}

function clampInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(LAB_REPLICAS, Math.max(0, Math.round(value))) : fallback;
}

export function settingsFrom(config: LabConfig): PipelineSettings {
  const when = config.deployWhen;
  return {
    allowFailure: config.allowFailure === true,
    deployWhen: when === 'always' || when === 'manual' ? when : 'on_success',
    tagMode: config.tagMode === 'sha' ? 'sha' : 'latest',
    maxSurge: clampInt(config.maxSurge, 1),
    maxUnavailable: clampInt(config.maxUnavailable, 1),
  };
}

// --- Rolling update -----------------------------------------------------------------

export interface RolloutTick {
  oldPods: number;
  newPods: number;
  newReady: number;
  /** Ready pods at the worst moment of this round, after the old ReplicaSet was scaled down. */
  available: number;
}

export interface RolloutResult {
  complete: boolean;
  ticks: RolloutTick[];
  minAvailable: number;
  maxPods: number;
}

/**
 * The Deployment controller's arithmetic: never more than `replicas + maxSurge`
 * pods in total, never fewer than `replicas - maxUnavailable` ready ones. Each
 * round it scales the new ReplicaSet up as far as the surge allows, scales the
 * old one down as far as availability allows, then the new pods pass (or fail)
 * their readiness probe.
 */
export function simulateRollout(replicas: number, maxSurge: number, maxUnavailable: number, newPodsBecomeReady: boolean): RolloutResult {
  let old = replicas;
  let created = 0;
  let ready = 0;
  let minAvailable = replicas;
  let maxPods = replicas;
  const ticks: RolloutTick[] = [];
  for (let round = 0; round < replicas * 4 + 4; round += 1) {
    const up = Math.max(0, Math.min(replicas - created, replicas + maxSurge - (old + created)));
    created += up;
    maxPods = Math.max(maxPods, old + created);
    const down = Math.max(0, Math.min(old, old + ready - (replicas - maxUnavailable)));
    old -= down;
    const available = old + ready;
    minAvailable = Math.min(minAvailable, available);
    if (newPodsBecomeReady) ready = created;
    ticks.push({ oldPods: old, newPods: created, newReady: ready, available });
    if (old === 0 && ready === replicas) return { complete: true, ticks, minAvailable, maxPods };
    if (up === 0 && down === 0 && !newPodsBecomeReady) break;
  }
  return { complete: false, ticks, minAvailable, maxPods };
}

// --- The two commits ------------------------------------------------------------------

interface Production {
  /** The tag in the Deployment's pod template. */
  templateTag: string;
  /** The commit inside the image the ready pods run. */
  runningSha: string;
  ready: number;
  /** New pods stuck in ImagePullBackOff. */
  stuck: number;
}

interface World {
  settings: PipelineSettings;
  /** Registry tags → the commit whose image they point at. */
  registry: Record<string, string>;
  prod: Production;
  rollouts: number;
  minAvailable: number;
  badPublished: boolean;
  badDeployed: boolean;
  /** Production right after the good commit's pipeline. */
  afterGood?: Production;
  deployResults: string[];
}

type Stage = 'build' | 'test' | 'package' | 'deploy';
const STAGES: Stage[] = ['build', 'test', 'package', 'deploy'];

function pipelinePanel(pipeline: number, sha: string, states: Partial<Record<Stage, Label>>): StatePanel {
  return {
    id: 'pipeline',
    nodeId: 'repo',
    title: L(`Pipeline #${pipeline} for ${sha}`, `Pipeline #${pipeline} cho ${sha}`),
    rows: STAGES.map((stage) => ({ label: stage, value: states[stage] ?? 'pending', changed: states[stage] !== undefined })),
  };
}

function registryPanel(world: World): StatePanel {
  return {
    id: 'registry-tags',
    nodeId: 'registry',
    title: L(`Tags of ${IMAGE_REPO}`, `Các tag của ${IMAGE_REPO}`),
    columns: ['tag', 'commit'],
    rows: Object.entries(world.registry).map(([tag, sha]) => [`${SERVICE}:${tag}`, sha]),
  };
}

function productionPanel(prod: Production): StatePanel {
  return {
    id: 'production',
    nodeId: 'cluster',
    title: L(`deployment/${SERVICE} in production`, `deployment/${SERVICE} trên production`),
    rows: [
      { label: L('pod template image', 'image trong pod template'), value: `${SERVICE}:${prod.templateTag}` },
      { label: L('ready pods', 'pod sẵn sàng'), value: L(`${prod.ready}/${LAB_REPLICAS} running ${prod.runningSha}`, `${prod.ready}/${LAB_REPLICAS} đang chạy ${prod.runningSha}`) },
      ...(prod.stuck > 0 ? [{ label: 'ImagePullBackOff', value: String(prod.stuck), changed: true }] : []),
    ],
  };
}

function rolloutPanel(result: RolloutResult): StatePanel {
  return {
    id: 'rollout',
    nodeId: 'cluster',
    title: L('Rolling update, round by round', 'Rolling update qua từng vòng'),
    columns: [L('round', 'vòng'), L('old', 'cũ'), L('new (ready)', 'mới (sẵn sàng)'), L('ready at worst', 'sẵn sàng lúc thấp nhất')],
    rows: result.ticks.map((tick, index) => [String(index + 1), String(tick.oldPods), `${tick.newPods} (${tick.newReady})`, `${tick.available}/${LAB_REPLICAS}`]),
  };
}

interface Commit {
  sha: string;
  pipeline: number;
  message: string;
  testsPass: boolean;
}

const COMMITS: Commit[] = [
  { sha: GOOD_SHA, pipeline: 1842, message: 'fix: round order totals to whole cents', testsPass: true },
  { sha: BAD_SHA, pipeline: 1843, message: 'feat: apply coupon to the cart total', testsPass: false },
];

function runCommit(t: TraceBuilder, world: World, commit: Commit): void {
  const { settings } = world;
  const { sha, pipeline } = commit;
  const states: Partial<Record<Stage, Label>> = {};

  t.phase(L(`Pipeline #${pipeline} · ${sha}`, `Pipeline #${pipeline} · ${sha}`));
  t.hop('dev', 'repo', {
    duration: 1200,
    title: same('git push'),
    detail: L(`Commit ${sha} "${commit.message}" lands on main.`, `Commit ${sha} "${commit.message}" được đưa lên main.`),
  });
  states.build = 'passed';
  t.hop('repo', 'build', { wait: 400, duration: 2500, title: L('Pipeline triggered', 'Kích hoạt pipeline'), detail: L(`Pipeline #${pipeline} starts for ${sha}.`, `Pipeline #${pipeline} bắt đầu cho ${sha}.`) });
  t.local('build', { duration: 38_000, title: same('npm ci && npm run build'), detail: L('The code compiles; dist/ is saved as an artifact.', 'Mã biên dịch thành công; dist/ được lưu thành artifact.'), state: [pipelinePanel(pipeline, sha, { ...states })] });
  t.hop('build', 'test', { duration: 1500, title: L('Artifact handed over', 'Bàn giao artifact'), detail: L('The test job downloads dist/.', 'Job test tải dist/ về.') });

  // Test stage.
  let pipelineGreen = true;
  if (commit.testsPass) {
    states.test = 'passed';
    t.local('test', {
      duration: 41_000,
      status: 'success',
      title: same('npm test'),
      detail: L('248 tests pass; the job exits with code 0.', '248 test đều qua; job kết thúc với exit code 0.'),
      state: [pipelinePanel(pipeline, sha, { ...states })],
    });
  } else if (settings.allowFailure) {
    states.test = L('failed (allowed to fail)', 'failed (được phép thất bại)');
    t.local('test', {
      duration: 41_000,
      status: 'error',
      title: L('npm test: 1 failure, ignored', 'npm test: 1 lỗi, bị bỏ qua'),
      detail: L(
        'One test fails and the job exits with code 1, but the job has allow_failure: true. GitLab shows it with an orange warning and treats the stage as passed, so the pipeline carries on as if nothing happened.',
        'Một test thất bại và job kết thúc với exit code 1, nhưng job có allow_failure: true. GitLab hiển thị nó kèm cảnh báo màu cam và coi stage như đã qua, nên pipeline cứ thế chạy tiếp như chưa có gì xảy ra.',
      ),
      state: [pipelinePanel(pipeline, sha, { ...states })],
    });
  } else {
    pipelineGreen = false;
    states.test = 'failed';
    t.local('test', {
      duration: 41_000,
      status: 'error',
      title: L('npm test: 1 failure', 'npm test: 1 lỗi'),
      detail: L(
        'cart.total › applies the coupon before tax fails and the job exits with code 1. The job is failed, and so is the stage.',
        'Test cart.total › applies the coupon before tax thất bại và job kết thúc với exit code 1. Job thất bại, và stage cũng thất bại theo.',
      ),
      state: [pipelinePanel(pipeline, sha, { ...states })],
    });
  }

  // Package stage (when: on_success).
  const tag = settings.tagMode === 'sha' ? sha : 'latest';
  if (pipelineGreen) {
    states.package = 'passed';
    world.registry[tag] = sha;
    if (sha === BAD_SHA) world.badPublished = true;
    t.hop('test', 'package', { duration: 500, title: L('Next stage', 'Stage kế tiếp'), detail: L('Every job so far counts as passed, so package starts.', 'Mọi job tới giờ đều được tính là đã qua, nên package bắt đầu.') });
    t.hop('package', 'registry', {
      duration: 9000,
      title: same(`docker push ${SERVICE}:${tag}`),
      detail:
        settings.tagMode === 'sha'
          ? L(`The image is pushed as ${SERVICE}:${sha}. A new tag that will only ever mean this commit.`, `Image được đẩy lên với tên ${SERVICE}:${sha}. Một tag mới, mãi mãi chỉ mang nghĩa commit này.`)
          : L(`The image is pushed as ${SERVICE}:latest. The tag already existed, so the registry simply moves it to the new image; nothing records which commit it pointed at before.`, `Image được đẩy lên với tên ${SERVICE}:latest. Tag này đã tồn tại, nên registry chỉ việc trỏ nó sang image mới; không có gì ghi lại trước đó nó trỏ vào commit nào.`),
      state: [registryPanel(world), pipelinePanel(pipeline, sha, { ...states })],
    });
  } else {
    states.package = 'skipped';
    t.local('test', { title: L('Package skipped', 'Package bị bỏ qua'), detail: L('package has the default when: on_success, so a failed stage before it means it never starts. No image is built for this commit.', 'package dùng mặc định when: on_success, nên một stage phía trước thất bại thì nó không bao giờ bắt đầu. Không image nào được build cho commit này.'), state: [pipelinePanel(pipeline, sha, { ...states })] });
  }

  // Deploy stage.
  const deployRuns = settings.deployWhen === 'always' || (settings.deployWhen === 'on_success' && pipelineGreen);
  if (!deployRuns) {
    if (settings.deployWhen === 'manual') {
      states.deploy = 'manual';
      t.local('deploy', {
        title: L('Waiting for a click', 'Chờ một cú bấm'),
        detail: L('deploy has when: manual, so it waits for someone to press play. Nobody does: that is continuous delivery, not continuous deployment. Production does not change.', 'deploy có when: manual, nên nó chờ ai đó bấm nút chạy. Không ai bấm cả: đó là continuous delivery, không phải continuous deployment. Production không thay đổi.'),
        state: [pipelinePanel(pipeline, sha, { ...states }), productionPanel(world.prod)],
      });
    } else {
      states.deploy = 'skipped';
      t.local('deploy', { title: L('Deploy skipped', 'Deploy bị bỏ qua'), detail: L('The pipeline is red, so deploy (when: on_success) never starts. Production keeps what it had.', 'Pipeline đỏ, nên deploy (when: on_success) không bao giờ bắt đầu. Production giữ nguyên.'), state: [pipelinePanel(pipeline, sha, { ...states }), productionPanel(world.prod)] });
    }
    world.deployResults.push(states.deploy);
    if (sha === GOOD_SHA) world.afterGood = { ...world.prod };
    return;
  }

  t.hop('package', 'deploy', { duration: 1500, title: L('Deploy job starts', 'Bắt đầu job deploy'), detail: settings.deployWhen === 'always' && !pipelineGreen ? L('deploy has when: always, so it runs even though an earlier stage failed.', 'deploy có when: always, nên nó vẫn chạy dù một stage phía trước đã thất bại.') : L('All earlier stages passed.', 'Mọi stage phía trước đều đã qua.') });

  if (settings.maxSurge === 0 && settings.maxUnavailable === 0) {
    states.deploy = 'failed';
    t.hop('deploy', 'cluster', {
      duration: 600,
      status: 'error',
      title: L('Manifest rejected', 'Manifest bị từ chối'),
      detail: L(
        'The API server refuses the Deployment: The Deployment "checkout-api" is invalid: spec.strategy.rollingUpdate.maxUnavailable: Invalid value: 0: may not be 0 when `maxSurge` is 0. With neither room to add a pod nor permission to remove one, a rollout could never make progress.',
        'API server từ chối Deployment: The Deployment "checkout-api" is invalid: spec.strategy.rollingUpdate.maxUnavailable: Invalid value: 0: may not be 0 when `maxSurge` is 0. Không được thêm pod mà cũng không được bớt pod thì rollout không bao giờ tiến lên được.',
      ),
      state: [pipelinePanel(pipeline, sha, { ...states }), productionPanel(world.prod)],
    });
    world.deployResults.push('invalid');
    if (sha === GOOD_SHA) world.afterGood = { ...world.prod };
    return;
  }

  if (tag === world.prod.templateTag) {
    states.deploy = 'passed';
    t.hop('deploy', 'cluster', {
      duration: 600,
      title: same(`kubectl set image … api=${IMAGE_REPO}:${tag}`),
      detail: L(
        `The pod template already says ${SERVICE}:${tag}, so the patch changes nothing. No change to the template means no new ReplicaSet and no new pods: nothing pulls the new image. kubectl rollout status immediately reports deployment "${SERVICE}" successfully rolled out, the job is green, and the pods keep running ${world.prod.runningSha}.`,
        `Pod template vốn đã ghi ${SERVICE}:${tag}, nên lệnh patch không thay đổi gì. Template không đổi nghĩa là không có ReplicaSet mới, không có pod mới: không ai kéo image mới về. kubectl rollout status lập tức báo deployment "${SERVICE}" successfully rolled out, job xanh, còn các pod vẫn chạy ${world.prod.runningSha}.`,
      ),
      state: [pipelinePanel(pipeline, sha, { ...states }), productionPanel(world.prod)],
    });
    world.deployResults.push('no-op');
    if (sha === GOOD_SHA) world.afterGood = { ...world.prod };
    return;
  }

  world.prod.templateTag = tag;
  if (sha === BAD_SHA) world.badDeployed = true;
  const imageExists = world.registry[tag] === sha;
  t.hop('deploy', 'cluster', {
    duration: 600,
    title: same(`kubectl set image … api=${IMAGE_REPO}:${tag}`),
    detail: L(
      `The pod template changes to ${SERVICE}:${tag}, so the Deployment controller creates a new ReplicaSet and starts the rolling update with maxSurge ${settings.maxSurge} and maxUnavailable ${settings.maxUnavailable}.`,
      `Pod template đổi sang ${SERVICE}:${tag}, nên Deployment controller tạo một ReplicaSet mới và bắt đầu rolling update với maxSurge ${settings.maxSurge} và maxUnavailable ${settings.maxUnavailable}.`,
    ),
  });
  const result = simulateRollout(LAB_REPLICAS, settings.maxSurge, settings.maxUnavailable, imageExists);
  world.rollouts += 1;
  world.minAvailable = Math.min(world.minAvailable, result.minAvailable);
  const last = result.ticks[result.ticks.length - 1];
  if (imageExists) {
    t.hop('registry', 'cluster', { duration: 6000, title: L('Image pull', 'Kéo image'), detail: L(`Each new pod pulls ${SERVICE}:${tag}.`, `Mỗi pod mới kéo ${SERVICE}:${tag} về.`) });
    world.prod = { templateTag: tag, runningSha: sha, ready: LAB_REPLICAS, stuck: 0 };
    states.deploy = 'passed';
    const dipped = result.minAvailable < LAB_REPLICAS;
    t.local('cluster', {
      duration: 9000 * result.ticks.length,
      status: dipped ? 'error' : 'success',
      title: same('Rolling update'),
      detail: dipped
        ? L(
            `The rollout finishes in ${result.ticks.length} rounds, but maxUnavailable ${settings.maxUnavailable} lets the controller remove old pods before their replacements are ready: at the worst moment only ${result.minAvailable} of ${LAB_REPLICAS} pods were serving. During the sale, that is lost capacity.`,
            `Rollout hoàn tất sau ${result.ticks.length} vòng, nhưng maxUnavailable ${settings.maxUnavailable} cho phép controller gỡ pod cũ trước khi pod thay thế sẵn sàng: lúc tệ nhất chỉ còn ${result.minAvailable}/${LAB_REPLICAS} pod phục vụ. Giữa đợt khuyến mãi, đó là năng lực bị mất.`,
          )
        : L(
            `The rollout finishes in ${result.ticks.length} rounds and never drops below ${result.minAvailable} ready pods: at most ${result.maxPods} pods existed at once, the surge paying for the safety.`,
            `Rollout hoàn tất sau ${result.ticks.length} vòng và không lúc nào xuống dưới ${result.minAvailable} pod sẵn sàng: cùng lúc có tối đa ${result.maxPods} pod, phần surge chính là cái giá cho sự an toàn ấy.`,
          ),
      state: [rolloutPanel(result), productionPanel(world.prod)],
    });
    t.hop('cluster', 'deploy', { duration: 400, status: 'success', title: same('kubectl rollout status'), detail: L(`deployment "${SERVICE}" successfully rolled out. The job exits with code 0.`, `deployment "${SERVICE}" successfully rolled out. Job kết thúc với exit code 0.`), state: [pipelinePanel(pipeline, sha, { ...states })] });
    world.deployResults.push('rolled-out');
  } else {
    world.prod = { templateTag: tag, runningSha: world.prod.runningSha, ready: last?.available ?? world.prod.ready, stuck: last?.newPods ?? 0 };
    states.deploy = 'failed';
    t.local('cluster', {
      duration: ROLLOUT_TIMEOUT_S * 1000,
      status: 'error',
      title: same('ImagePullBackOff'),
      detail: L(
        `The new pods ask the registry for ${SERVICE}:${tag}, which was never pushed: manifest unknown. They sit in ErrImagePull, then ImagePullBackOff, and never become ready. ${result.minAvailable < LAB_REPLICAS ? `Meanwhile maxUnavailable let the controller remove old pods, so only ${result.minAvailable} of ${LAB_REPLICAS} are serving.` : `maxUnavailable 0 kept all ${LAB_REPLICAS} old pods serving.`}`,
        `Các pod mới xin registry image ${SERVICE}:${tag}, thứ chưa bao giờ được đẩy lên: manifest unknown. Chúng kẹt ở ErrImagePull, rồi ImagePullBackOff, và không bao giờ sẵn sàng. ${result.minAvailable < LAB_REPLICAS ? `Trong lúc đó maxUnavailable cho phép controller gỡ pod cũ, nên chỉ còn ${result.minAvailable}/${LAB_REPLICAS} pod phục vụ.` : `maxUnavailable 0 giữ cả ${LAB_REPLICAS} pod cũ tiếp tục phục vụ.`}`,
      ),
      state: [rolloutPanel(result), productionPanel(world.prod)],
    });
    t.hop('cluster', 'deploy', { duration: 400, status: 'error', title: same('kubectl rollout status'), detail: L(`After ${ROLLOUT_TIMEOUT_S} s: error: timed out waiting for the condition. The deploy job exits with code 1.`, `Sau ${ROLLOUT_TIMEOUT_S} giây: error: timed out waiting for the condition. Job deploy kết thúc với exit code 1.`), state: [pipelinePanel(pipeline, sha, { ...states })] });
    world.deployResults.push('image-pull-failed');
  }
  if (sha === GOOD_SHA) world.afterGood = { ...world.prod };
}

// --- Checks ---------------------------------------------------------------------------

type Facts = NonNullable<Trace['facts']>;

function checksFrom(facts: Facts): LabCheckResult[] {
  const rollouts = Number(facts.rollouts ?? 0);
  const minAvailable = Number(facts.minAvailable ?? 0);
  return [
    {
      id: 'good-ships',
      label: L(`The passing commit ${GOOD_SHA} ends up running on every pod`, `Commit đạt ${GOOD_SHA} cuối cùng chạy trên mọi pod`),
      passed: facts.goodServed === true,
      detail: L(`After pipeline #1842 production runs ${String(facts.servedAfterGood)}.`, `Sau pipeline #1842, production chạy ${String(facts.servedAfterGood)}.`),
    },
    {
      id: 'bad-stopped',
      label: L(`The failing commit ${BAD_SHA} is neither published nor deployed`, `Commit lỗi ${BAD_SHA} không được xuất bản cũng không được triển khai`),
      passed: facts.badPublished === false && facts.badDeployed === false,
      detail: L(`Image published: ${facts.badPublished ? 'yes' : 'no'}. Deployment pointed at it: ${facts.badDeployed ? 'yes' : 'no'}.`, `Image được xuất bản: ${facts.badPublished ? 'có' : 'không'}. Deployment trỏ tới nó: ${facts.badDeployed ? 'có' : 'không'}.`),
    },
    {
      id: 'capacity',
      label: L(`A rollout happens and never leaves fewer than ${LAB_REPLICAS} ready pods`, `Có rollout và không lúc nào còn dưới ${LAB_REPLICAS} pod sẵn sàng`),
      passed: rollouts > 0 && minAvailable >= LAB_REPLICAS,
      detail: rollouts > 0 ? L(`Lowest number of ready pods: ${minAvailable} of ${LAB_REPLICAS}.`, `Số pod sẵn sàng thấp nhất: ${minAvailable}/${LAB_REPLICAS}.`) : L('No rollout ran: the pod template never changed.', 'Không có rollout nào: pod template chưa hề thay đổi.'),
    },
    {
      id: 'traceable',
      label: L('The image tag in the Deployment names the commit that is running', 'Tag image trong Deployment cho biết đúng commit đang chạy'),
      passed: facts.templateTag === facts.runningSha,
      detail: L(`Pod template: ${SERVICE}:${String(facts.templateTag)}; pods run ${String(facts.runningSha)}.`, `Pod template: ${SERVICE}:${String(facts.templateTag)}; pod đang chạy ${String(facts.runningSha)}.`),
    },
  ];
}

export function runPipelineLab(settings: PipelineSettings): Trace {
  const t = traceBuilder({ id: 'devops-pipeline-lab', title: L('Two commits through your pipeline', 'Hai commit đi qua pipeline của bạn'), nodes: pipelineNodes(LAB_REPLICAS), links: LINKS, lanes: LANES });
  const initialTag = settings.tagMode === 'sha' ? LIVE_SHA : 'latest';
  const world: World = {
    settings,
    registry: { [initialTag]: LIVE_SHA },
    prod: { templateTag: initialTag, runningSha: LIVE_SHA, ready: LAB_REPLICAS, stuck: 0 },
    rollouts: 0,
    minAvailable: LAB_REPLICAS,
    badPublished: false,
    badDeployed: false,
    deployResults: [],
  };
  for (const commit of COMMITS) runCommit(t, world, commit);

  const afterGood = world.afterGood ?? world.prod;
  const facts: Facts = {
    goodServed: afterGood.runningSha === GOOD_SHA && afterGood.ready === LAB_REPLICAS,
    servedAfterGood: afterGood.runningSha,
    badPublished: world.badPublished,
    badDeployed: world.badDeployed,
    rollouts: world.rollouts,
    minAvailable: world.minAvailable,
    templateTag: world.prod.templateTag,
    runningSha: world.prod.runningSha,
    deploys: world.deployResults.join(','),
  };
  const checks = checksFrom(facts);
  const ok = checks.every((check) => check.passed);
  const verdict = (passed: boolean): LocalizedText => (passed ? L('yes', 'có') : L('no', 'không'));
  const summary = (locale: 'en' | 'vi') =>
    checks.map((check) => `${check.label[locale]}: ${verdict(check.passed)[locale]}`).join(' · ');
  return t.build({ ok, code: ok ? 'as-intended' : 'not-yet', summary: { en: summary('en'), vi: summary('vi') } }, facts);
}

export const pipelineLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Make the pipeline ship good commits automatically, stop broken ones, keep every image traceable, and roll out without losing capacity.',
    'Làm cho pipeline tự động phát hành commit tốt, chặn commit hỏng, giữ mọi image truy vết được, và rollout mà không mất năng lực phục vụ.',
  ),
  brief: L(
    `You inherit the checkout-api pipeline in the middle of a sale. Production runs ${LIVE_SHA} on ${LAB_REPLICAS} replicas. Someone marked the flaky test job **allow_failure: true**, the image is tagged **latest**, and the Deployment uses the Kubernetes default strategy of 25 % surge and 25 % unavailable, which for ${LAB_REPLICAS} replicas is one pod each. Each run pushes two commits: ${GOOD_SHA}, which is good, and ${BAD_SHA}, which breaks a unit test. Change the settings until both commits do what they should.`,
    `Bạn tiếp quản pipeline của checkout-api giữa lúc đang có đợt khuyến mãi. Production chạy ${LIVE_SHA} trên ${LAB_REPLICAS} replica. Có người đã đánh dấu job test hay chập chờn là **allow_failure: true**, image được gắn tag **latest**, và Deployment dùng chiến lược mặc định của Kubernetes là surge 25 % và unavailable 25 %, với ${LAB_REPLICAS} replica tức là mỗi thứ một pod. Mỗi lần chạy sẽ push hai commit: ${GOOD_SHA} là commit tốt, ${BAD_SHA} làm hỏng một unit test. Hãy chỉnh các thiết lập cho tới khi cả hai commit đều đi đúng đường của nó.`,
  ),
  params: [
    {
      id: 'allowFailure',
      kind: 'toggle',
      label: L('test job: allow_failure: true', 'job test: allow_failure: true'),
      help: L('An allowed failure shows a warning but does not stop the pipeline.', 'Lỗi được cho phép chỉ hiện cảnh báo chứ không dừng pipeline.'),
      default: true,
    },
    {
      id: 'deployWhen',
      kind: 'select',
      label: L('deploy job: when', 'job deploy: when'),
      options: [
        { value: 'on_success', label: L('on_success (the default)', 'on_success (mặc định)') },
        { value: 'always', label: same('always') },
        { value: 'manual', label: same('manual') },
      ],
      default: 'on_success',
    },
    {
      id: 'tagMode',
      kind: 'select',
      label: L('Image tag', 'Tag của image'),
      options: [
        { value: 'latest', label: same('checkout-api:latest') },
        { value: 'sha', label: same('checkout-api:$CI_COMMIT_SHORT_SHA') },
      ],
      default: 'latest',
    },
    { id: 'maxSurge', kind: 'number', label: same('strategy.rollingUpdate.maxSurge'), help: L('Extra pods allowed above the replica count during a rollout.', 'Số pod được phép vượt quá số replica trong lúc rollout.'), min: 0, max: LAB_REPLICAS, step: 1, unit: 'pods', default: 1 },
    { id: 'maxUnavailable', kind: 'number', label: same('strategy.rollingUpdate.maxUnavailable'), help: L('Pods that may be missing from the replica count during a rollout.', 'Số pod được phép thiếu so với số replica trong lúc rollout.'), min: 0, max: LAB_REPLICAS, step: 1, unit: 'pods', default: 1 },
  ],
  simulate: (config) => runPipelineLab(settingsFrom(config)),
  evaluate: (trace) => checksFrom(trace.facts ?? {}),
};
