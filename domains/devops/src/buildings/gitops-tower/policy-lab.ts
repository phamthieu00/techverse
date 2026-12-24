import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { APP, NAMESPACE, terminalPanel, yamlPanel } from '../cluster-harbor/kube';
import { appDiff, applicationYaml, at, compare, deployment, envOf, reconcile, REPLICAS_PATH, replicasOf, scaleTo, selfHealDelay, setLiveEnv, settle, tagOf, type App, type Clock, type Decision, type Revision } from './argo';
import { checkoutApp, commitTo, dropPromo, getPanel, initialFiles, install, join, LINKS, logPanel, newDeployRepo, NODES, PROMO, REPLICAS, revisionOf, setTag, showPanel } from './story';

/**
 * The lab: one sale day for `checkout-prod`. The learner writes the
 * Application's sync policy and decides who owns `spec.replicas`; then a HPA
 * scales up, a pull request ships 1.8.0 and deletes promo-banner, and somebody
 * edits the live Deployment. Everything Argo CD does comes from `argo.ts`.
 *
 * Simplified: the HPA wants 8 replicas all day and reaches them in one step
 * (its default scale-up policy would take two 15-second periods), and a tug of
 * war over `replicas` is counted from the two loops' timers rather than traced
 * round by round.
 */

export type Ignore = 'none' | '/spec/replicas' | '/spec';

export interface PolicySettings {
  automated: boolean;
  prune: boolean;
  selfHeal: boolean;
  replicasInGit: boolean;
  ignore: Ignore;
  respect: boolean;
}

export const IGNORES: readonly Ignore[] = ['none', '/spec/replicas', '/spec'];

export function policySettings(config: LabConfig): PolicySettings {
  return {
    automated: config.automated !== false,
    prune: config.prune === true,
    selfHeal: config.selfHeal === true,
    replicasInGit: config.replicasInGit !== false,
    ignore: IGNORES.find((value) => value === config.ignore) ?? 'none',
    respect: config.respect === true,
  };
}

/** What the HPA asks for while the sale runs. */
const PEAK = 8;
const HPA_PERIOD_S = 15;
const NEW_TAG = '1.8.0';

const OPEN = at(22, 12, 0);
const RELEASE = at(22, 12, 20);
const EDIT = at(22, 15, 0);
const CLOSE = at(22, 15, 30);

/** How often self-heal cuts the replicas back while the HPA keeps raising them, over `seconds`. */
export function tugOfWar(seconds: number): number {
  let cuts = 0;
  let lastHeal = 0;
  let raisedAt = 0;
  for (;;) {
    const healAt = Math.max(raisedAt, lastHeal + selfHealDelay(cuts));
    if (healAt >= seconds) return cuts;
    cuts += 1;
    lastHeal = healAt;
    raisedAt = (Math.floor(healAt / HPA_PERIOD_S) + 1) * HPA_PERIOD_S;
  }
}

const HPA_NODE: TraceNode = { id: 'hpa', kind: 'process', label: L('HPA controller', 'HPA controller'), caption: L('every 15 s · min 3 · max 10', 'mỗi 15 giây · min 3 · max 10'), position: { x: 1040, y: -60 } };
const LAB_NODES: TraceNode[] = [NODES.dev, NODES.git, NODES.argocd, NODES.cluster, HPA_NODE];
const LAB_LINKS: TraceLink[] = [...LINKS.filter((link) => link.a !== 'ci'), { id: 'hpa-cluster', a: 'hpa', b: 'cluster', label: 'scale subresource' }];

interface Pass {
  decision: Decision;
  /** Replicas before and after this one sync. */
  before: number;
  after: number;
  /** Times Argo CD lowered the HPA's count until `until`, this sync included. */
  cuts: number;
}

/** Whether Argo CD sees a difference on the checkout-api Deployment. */
function drifted(app: App, head: Revision): boolean {
  return compare(app, head).resources.some(({ manifest, status }) => manifest.kind === 'Deployment' && manifest.name === APP && status === 'OutOfSync');
}

/** One reconciliation, the HPA's answer to it, and the tug of war that follows if neither side gives in. */
function pass(app: App, head: Revision, clock: Clock, until: Clock): Pass {
  const before = replicasOf(deployment(app, APP));
  const decision = reconcile(app, head, clock);
  const after = replicasOf(deployment(app, APP));
  let cuts = after < before ? 1 : 0;
  scaleTo(app, APP, PEAK);
  settle(app);
  // The HPA has raised the count again. If that alone is drift, self-heal cuts it again, and so on.
  if (cuts > 0 && app.automated?.selfHeal && drifted(app, head)) cuts = decision.selfHeal ? tugOfWar(until - clock) : cuts + tugOfWar(until - clock - HPA_PERIOD_S);
  return { decision, before, after, cuts };
}

function decisionPanel(decision: Decision): StatePanel[] {
  return decision.log ? [logPanel(decision.log)] : [];
}

const NOT_AUTOMATED = L('There is no `automated` policy, so Argo CD marks the app `OutOfSync` and waits for a person. `prune` and `selfHeal` are part of `automated`; without it they do nothing.', 'Không có chính sách `automated`, nên Argo CD đánh dấu ứng dụng `OutOfSync` rồi chờ con người. `prune` và `selfHeal` là một phần của `automated`; thiếu nó thì chúng không có tác dụng gì.');

export function runPolicyLab(s: PolicySettings): Trace {
  const deploy = newDeployRepo(initialFiles({ prodTag: '1.7.4', stagingTag: NEW_TAG, replicasInGit: s.replicasInGit }), 'checkout: 1.7.4 in production', 'Mai', at(15, 9, 0));
  const app = checkoutApp('prod', { ...(s.automated ? { automated: { prune: s.prune, selfHeal: s.selfHeal } } : {}), ignore: s.ignore === 'none' ? [] : [s.ignore], respectIgnore: s.respect });
  const first = revisionOf(deploy, 'prod');
  install(app, first, at(15, 9, 2));
  scaleTo(app, APP, REPLICAS);

  const t = traceBuilder({ id: 'gitops-policy-lab', title: L('A sale day for checkout-prod', 'Một ngày khuyến mãi của checkout-prod'), nodes: LAB_NODES, links: LAB_LINKS, lanes: LAB_NODES.map((node) => node.id) });
  let cuts = 0;

  t.local('argocd', {
    duration: 300,
    title: L('The Application you wrote', 'Application bạn đã viết'),
    detail: s.replicasInGit
      ? L(`\`${APP}\` runs 1.7.4 with \`replicas: ${REPLICAS}\` in the base, and an HPA with \`minReplicas: 3\`, \`maxReplicas: 10\`.`, `\`${APP}\` chạy 1.7.4 với \`replicas: ${REPLICAS}\` trong base, và một HPA có \`minReplicas: 3\`, \`maxReplicas: 10\`.`)
      : L(`\`${APP}\` runs 1.7.4. The base has never declared \`replicas\`; the HPA (\`minReplicas: 3\`, \`maxReplicas: 10\`) owns the number.`, `\`${APP}\` chạy 1.7.4. Base chưa bao giờ khai báo \`replicas\`; HPA (\`minReplicas: 3\`, \`maxReplicas: 10\`) sở hữu con số này.`),
    state: [yamlPanel('argocd', same('checkout-prod.yaml'), applicationYaml(app))],
  });

  // --- The HPA scales up ----------------------------------------------------------------
  t.phase(L('12:00 The sale starts', '12:00 Bắt đầu khuyến mãi'));
  scaleTo(app, APP, PEAK);
  t.hop('hpa', 'cluster', {
    duration: 400,
    title: L(`HPA: ${REPLICAS} → ${PEAK} replicas`, `HPA: ${REPLICAS} → ${PEAK} replica`),
    detail: L('CPU is above target, so the HPA writes a higher `spec.replicas` through the scale subresource. That is its job, and it changes the same field Git may be declaring.', 'CPU vượt ngưỡng, nên HPA ghi một `spec.replicas` lớn hơn qua scale subresource. Đó là việc của nó, và nó sửa đúng trường mà Git có thể đang khai báo.'),
    state: [terminalPanel('hpa', `kubectl get events -n ${NAMESPACE} --field-selector reason=SuccessfulRescale`, [`Normal   SuccessfulRescale   horizontalpodautoscaler/${APP}   New size: ${PEAK}; reason: cpu resource utilization (percentage of request) above target`])],
  });
  const seen = compare(app, first);
  const drift = seen.status === 'OutOfSync' ? [terminalPanel('argocd', `argocd app diff ${app.name}`, appDiff(app, first), 'diff')] : [];
  const morning = pass(app, first, OPEN + 30, RELEASE);
  cuts += morning.cuts;
  if (morning.decision.operation) {
    t.hop('argocd', 'cluster', {
      duration: 900,
      status: 'error',
      title: L(`Self-heal: ${morning.before} → ${morning.after}, ${morning.cuts} times in 20 minutes`, `Self-heal: ${morning.before} → ${morning.after}, ${morning.cuts} lần trong 20 phút`),
      detail: L(
        `To Argo CD the HPA is just another manual edit. It puts \`replicas: ${REPLICAS}\` back, the HPA raises it again within 15 seconds, and the two loops fight, slowed only by self-heal's back-off (2 s, 6 s, 18 s… up to 5 minutes). Each round kills five serving pods at peak.`,
        `Với Argo CD, HPA chẳng khác gì một sửa đổi bằng tay. Nó đặt lại \`replicas: ${REPLICAS}\`, HPA lại nâng lên trong vòng 15 giây, và hai vòng lặp giằng co nhau, chỉ chậm dần nhờ back-off của self-heal (2 s, 6 s, 18 s… tối đa 5 phút). Mỗi vòng giết năm pod đang phục vụ ngay giờ cao điểm.`,
      ),
      state: [...drift, ...decisionPanel(morning.decision)],
    });
  } else {
    t.local('argocd', {
      duration: 300,
      status: seen.status === 'Synced' ? 'success' : 'info',
      title: seen.status === 'Synced' ? L('Still Synced', 'Vẫn Synced') : L('OutOfSync, because of the HPA', 'OutOfSync, chỉ vì HPA'),
      detail:
        seen.status === 'Synced'
          ? s.replicasInGit
            ? L(`\`${s.ignore}\` is left out of the comparison, so the HPA's change is not drift.`, `\`${s.ignore}\` không được đưa vào phép so sánh, nên thay đổi của HPA không phải là drift.`)
            : L('Git does not declare `replicas`, and a field nobody declared cannot drift. This needs no special configuration at all.', 'Git không khai báo `replicas`, mà trường không ai khai báo thì không thể drift. Cách này không cần cấu hình đặc biệt nào.')
          : s.automated
            ? L(`Git says ${REPLICAS}, the cluster says ${PEAK}. Without self-heal nothing is reverted, but the app will now be \`OutOfSync\` for as long as the HPA does its job.`, `Git ghi ${REPLICAS}, cluster ghi ${PEAK}. Không có self-heal thì không gì bị hoàn tác, nhưng ứng dụng sẽ \`OutOfSync\` suốt thời gian HPA còn làm việc của nó.`)
            : NOT_AUTOMATED,
      state: [...drift, ...decisionPanel(morning.decision)],
    });
  }

  // --- The release ----------------------------------------------------------------------
  t.phase(L('12:20 A release', '12:20 Một bản phát hành'));
  const release = commitTo(deploy, `checkout: ${NEW_TAG} to production, remove the promo banner`, 'Linh', RELEASE, (files) => dropPromo(setTag('prod', NEW_TAG)(files)));
  const head = revisionOf(deploy, 'prod');
  t.hop('dev', 'git', {
    duration: 600,
    title: L(`Merge: ${NEW_TAG}, and ${PROMO} deleted`, `Merge: ${NEW_TAG}, và xoá ${PROMO}`),
    detail: L('One pull request bumps the production tag and deletes a Deployment nobody needs any more.', 'Một pull request nâng tag của production và xoá một Deployment không còn ai cần.'),
    state: [showPanel(deploy, release)],
  });
  const shipped = pass(app, head, RELEASE + 60, EDIT);
  cuts += shipped.cuts;
  const promoGone = deployment(app, PROMO) === undefined;
  const tag = tagOf(deployment(app, APP));
  if (shipped.decision.operation) {
    const parts: LocalizedText[] = [
      tag === NEW_TAG
        ? L(`${NEW_TAG} is out.`, `${NEW_TAG} đã lên.`)
        : L(`The sync ran, but \`${s.ignore}\` is ignored and \`RespectIgnoreDifferences\` is on, so the new image was swapped for the live one before applying: still ${tag}.`, `Sync đã chạy, nhưng \`${s.ignore}\` bị bỏ qua và \`RespectIgnoreDifferences\` đang bật, nên image mới bị thay bằng image đang chạy trước khi apply: vẫn là ${tag}.`),
      promoGone
        ? L(`\`${PROMO}\` was pruned.`, `\`${PROMO}\` đã được prune.`)
        : L(`\`${PROMO}\` is \`ignored (requires pruning)\`: without \`prune: true\` a deleted manifest leaves its object running.`, `\`${PROMO}\` là \`ignored (requires pruning)\`: không có \`prune: true\` thì manifest bị xoá vẫn để lại object đang chạy.`),
      ...(shipped.after < shipped.before
        ? [
            s.ignore === 'none'
              ? L(`The manifest says \`replicas: ${REPLICAS}\`, so the sync also cut ${shipped.before} pods to ${shipped.after} in the middle of the sale. As soon as the HPA scaled up again, the app was \`OutOfSync\` again.`, `Manifest ghi \`replicas: ${REPLICAS}\`, nên lần sync này cũng cắt ${shipped.before} pod xuống ${shipped.after} ngay giữa đợt khuyến mãi. HPA vừa scale lên lại là ứng dụng lại \`OutOfSync\`.`)
              : L(`And it cut ${shipped.before} pods to ${shipped.after} until the HPA scaled up again: \`ignoreDifferences\` only affects the comparison. A sync still applies the whole manifest, \`replicas: ${REPLICAS}\` included.`, `Và nó cắt ${shipped.before} pod xuống ${shipped.after} cho tới khi HPA scale lên lại: \`ignoreDifferences\` chỉ ảnh hưởng tới phép so sánh. Một lần sync vẫn apply cả manifest, gồm cả \`replicas: ${REPLICAS}\`.`),
          ]
        : [L(`The HPA's ${shipped.after} replicas were left alone.`, `${shipped.after} replica của HPA được giữ nguyên.`)]),
    ];
    t.hop('argocd', 'cluster', {
      duration: 900,
      status: tag === NEW_TAG && promoGone && shipped.after === shipped.before ? 'success' : 'error',
      title: L(`Sync: ${tag}, ${shipped.after} replicas${promoGone ? '' : `, ${PROMO} still running`}`, `Sync: ${tag}, ${shipped.after} replica${promoGone ? '' : `, ${PROMO} vẫn chạy`}`),
      detail: join(...parts),
      state: [...decisionPanel(shipped.decision), getPanel(app, head)],
    });
  } else {
    t.local('argocd', {
      duration: 300,
      status: 'error',
      title: L(`Nothing is deployed: still ${tag}`, `Không gì được triển khai: vẫn là ${tag}`),
      detail: s.automated
        ? L(`\`${s.ignore}\` covers the image as well, so the new tag is not a difference. All Argo CD sees is a resource to prune, and pruning is off. The release is silently skipped.`, `\`${s.ignore}\` bao trùm cả image, nên tag mới không được tính là khác biệt. Argo CD chỉ thấy một resource cần prune, mà prune lại tắt. Bản phát hành bị bỏ qua trong im lặng.`)
        : NOT_AUTOMATED,
      state: [...decisionPanel(shipped.decision), getPanel(app, head)],
    });
  }

  // --- The manual edit ------------------------------------------------------------------
  t.phase(L('15:00 A manual edit', '15:00 Một sửa đổi bằng tay'));
  const command = `kubectl set env deployment/${APP} -n ${NAMESPACE} LOG_LEVEL=debug`;
  setLiveEnv(app, APP, 'LOG_LEVEL', 'debug');
  settle(app);
  t.hop('dev', 'cluster', {
    duration: 300,
    status: 'info',
    title: same(command),
    detail: L('Somebody turns on debug logs for five minutes and forgets about it. Those logs contain customer addresses.', 'Ai đó bật log debug "năm phút thôi" rồi quên luôn. Những log đó chứa địa chỉ khách hàng.'),
    state: [terminalPanel('dev', command, [`deployment.apps/${APP} env updated`])],
  });
  const noticed = drifted(app, head);
  const healed = pass(app, head, EDIT + 5, CLOSE);
  cuts += healed.cuts;
  const level = envOf(deployment(app, APP), 'LOG_LEVEL');
  const reverted = level === 'info';
  t.hop('argocd', 'cluster', {
    duration: 500,
    status: reverted && healed.after === healed.before ? 'success' : 'error',
    title: reverted ? L('Self-heal: LOG_LEVEL is info again', 'Self-heal: LOG_LEVEL lại là info') : L('LOG_LEVEL stays debug', 'LOG_LEVEL vẫn là debug'),
    detail: reverted
      ? healed.after < healed.before
        ? L(`The edit is gone within seconds. But healing re-applies the whole Deployment, so \`replicas\` went from ${healed.before} to ${healed.after} with it, until the HPA scaled up again.`, `Sửa đổi biến mất sau vài giây. Nhưng heal là apply lại cả Deployment, nên \`replicas\` cũng rơi từ ${healed.before} xuống ${healed.after} theo, cho tới khi HPA scale lên lại.`)
        : L('Drift alone triggers a sync, and only the Deployment is re-applied. The HPA\'s replica count survives.', 'Chỉ riêng drift đã kích hoạt sync, và chỉ Deployment được apply lại. Số replica của HPA vẫn còn nguyên.')
      : !s.automated
        ? NOT_AUTOMATED
        : !noticed
          ? L(`Argo CD does not even report it: the variable lives under \`${s.ignore}\`, which you told it to ignore.`, `Argo CD thậm chí không báo: biến này nằm dưới \`${s.ignore}\`, thứ bạn đã bảo nó bỏ qua.`)
          : L('The app is `OutOfSync`, but this commit was already synced once. Without `selfHeal: true` the edit stays until the next commit.', 'Ứng dụng `OutOfSync`, nhưng commit này đã được sync một lần. Không có `selfHeal: true` thì sửa đổi vẫn nằm đó cho tới commit tiếp theo.'),
    state: [...decisionPanel(healed.decision), getPanel(app, head)],
  });

  // --- 15:30 ----------------------------------------------------------------------------
  t.phase(same('15:30'));
  const end = compare(app, head);
  const liveReplicas = replicasOf(deployment(app, APP));
  t.local('argocd', {
    duration: 200,
    status: end.status === 'Synced' && end.health === 'Healthy' ? 'success' : 'error',
    title: same(`${end.status}, ${end.health}`),
    detail: L(`Live: ${tagOf(deployment(app, APP))}, ${liveReplicas} replicas, \`LOG_LEVEL=${level}\`. Argo CD lowered the HPA's replica count ${cuts} time(s) today.`, `Đang chạy: ${tagOf(deployment(app, APP))}, ${liveReplicas} replica, \`LOG_LEVEL=${level}\`. Hôm nay Argo CD đã hạ số replica của HPA ${cuts} lần.`),
    state: [getPanel(app, head), ...(end.status === 'OutOfSync' ? [terminalPanel('argocd', `argocd app diff ${app.name}`, appDiff(app, head).slice(0, 14), 'diff')] : [])],
  });

  const facts = { tag: tagOf(deployment(app, APP)), promoGone, logLevel: level, cuts, sync: end.status, health: end.health };
  const checks = policyChecks(facts);
  const ok = checks.every((check) => check.passed);
  return t.build(
    {
      ok,
      code: ok ? 'converged' : 'not-yet',
      summary: {
        // The outcome banner is plain text; only the check list renders inline code.
        en: checks.map((check) => `${check.label.en.replaceAll('`', '')}: ${check.passed ? 'yes' : 'no'}`).join(' · '),
        vi: checks.map((check) => `${check.label.vi.replaceAll('`', '')}: ${check.passed ? 'có' : 'không'}`).join(' · '),
      },
    },
    facts,
  );
}

function policyChecks(facts: Record<string, string | number | boolean>): LabCheckResult[] {
  return [
    { id: 'released', label: L(`The merge alone puts \`${NEW_TAG}\` into production`, `Chỉ cần merge là \`${NEW_TAG}\` lên production`), passed: facts.tag === NEW_TAG, detail: L(`Running: ${String(facts.tag)}.`, `Đang chạy: ${String(facts.tag)}.`) },
    { id: 'pruned', label: L(`\`${PROMO}\`, deleted in Git, is gone from the cluster`, `\`${PROMO}\` đã xoá trong Git thì cũng biến mất khỏi cluster`), passed: facts.promoGone === true },
    { id: 'reverted', label: L('The manual `LOG_LEVEL=debug` is reverted without a new commit', '`LOG_LEVEL=debug` sửa tay được hoàn tác mà không cần commit mới'), passed: facts.logLevel === 'info', detail: same(`LOG_LEVEL=${String(facts.logLevel)}`) },
    { id: 'hpa-kept', label: L('Argo CD never lowers the replica count the HPA chose', 'Argo CD không bao giờ hạ số replica mà HPA đã chọn'), passed: facts.cuts === 0, detail: L(`Lowered ${String(facts.cuts)} time(s).`, `Đã hạ ${String(facts.cuts)} lần.`) },
    { id: 'settled', label: L('The day ends `Synced` and `Healthy`, with the HPA still at its peak', 'Cuối ngày ứng dụng `Synced` và `Healthy`, trong khi HPA vẫn ở mức đỉnh'), passed: facts.sync === 'Synced' && facts.health === 'Healthy', detail: same(`${String(facts.sync)}, ${String(facts.health)}`) },
  ];
}

export const syncPolicyLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'A merge is all it takes to release and to clean up, manual edits do not survive, and the HPA keeps control of the replica count, with the Application `Synced` and `Healthy` at the end.',
    'Chỉ cần merge là vừa phát hành vừa dọn dẹp xong, sửa đổi bằng tay không tồn tại được, HPA giữ quyền quyết định số replica, và cuối cùng Application `Synced` và `Healthy`.',
  ),
  brief: L(
    `Write the sync policy of the \`checkout-prod\` Application, then let one sale day run against it. At 12:00 the HPA scales \`${APP}\` from ${REPLICAS} to ${PEAK} replicas and keeps it there. At 12:20 a pull request ships ${NEW_TAG} and deletes \`${PROMO}\`. At 15:00 somebody runs \`kubectl set env … LOG_LEVEL=debug\` in production. The defaults below are what \`argocd app set checkout-prod --sync-policy automated\` gives you. There is more than one good answer to the question of who owns \`spec.replicas\`.`,
    `Viết chính sách sync cho Application \`checkout-prod\`, rồi để một ngày khuyến mãi chạy với nó. Lúc 12:00 HPA scale \`${APP}\` từ ${REPLICAS} lên ${PEAK} replica và giữ nguyên ở đó. Lúc 12:20 một pull request phát hành ${NEW_TAG} và xoá \`${PROMO}\`. Lúc 15:00 ai đó chạy \`kubectl set env … LOG_LEVEL=debug\` trên production. Giá trị mặc định bên dưới chính là thứ \`argocd app set checkout-prod --sync-policy automated\` cho bạn. Câu hỏi ai sở hữu \`spec.replicas\` có nhiều hơn một câu trả lời đúng.`,
  ),
  params: [
    { id: 'automated', kind: 'toggle', label: same('syncPolicy.automated'), help: L('Sync by itself when a new commit makes the app OutOfSync.', 'Tự sync khi một commit mới làm ứng dụng OutOfSync.'), default: true },
    { id: 'prune', kind: 'toggle', label: same('automated.prune: true'), help: L('Delete live objects that Git no longer declares.', 'Xoá các object đang chạy mà Git không còn khai báo.'), default: false },
    { id: 'selfHeal', kind: 'toggle', label: same('automated.selfHeal: true'), help: L('Sync again when the live objects drift, without a new commit.', 'Sync lại khi object đang chạy bị lệch, không cần commit mới.'), default: false },
    { id: 'replicasInGit', kind: 'toggle', label: L(`replicas: ${REPLICAS} in base/deployment.yaml`, `replicas: ${REPLICAS} trong base/deployment.yaml`), help: L('Off: the manifest has never declared the field.', 'Tắt: manifest chưa bao giờ khai báo trường này.'), default: true },
    {
      id: 'ignore',
      kind: 'select',
      label: L('ignoreDifferences on the Deployment', 'ignoreDifferences cho Deployment'),
      help: L('Fields left out when comparing live with Git.', 'Các trường không tính khi so live với Git.'),
      options: [
        { value: 'none', label: L('(none)', '(không có)') },
        { value: REPLICAS_PATH, label: same(`jsonPointers: [${REPLICAS_PATH}]`) },
        { value: '/spec', label: same('jsonPointers: [/spec]') },
      ],
      default: 'none',
    },
    { id: 'respect', kind: 'toggle', label: same('syncOptions: RespectIgnoreDifferences=true'), help: L('Also leave those fields alone when applying.', 'Cũng không động tới các trường đó khi apply.'), default: false },
  ],
  simulate: (config) => runPolicyLab(policySettings(config)),
  evaluate: (trace) => policyChecks(trace.facts ?? {}),
};
