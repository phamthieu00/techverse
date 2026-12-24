import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { APP, NAMESPACE, terminalPanel } from '../cluster-harbor/kube';
import { appDiff, appGet, appHistory, ARGOCD_NS, at, compare, deployment, ENV_PATH, envOf, eventRows, goTime, reconcile, rollback, setLiveEnv, settle, tagOf, type App, type Clock, type Revision } from './argo';
import { BASE, checkoutApp, commitTo, getPanel, gitLog, initialFiles, install, LINKS, logPanel, newDeployRepo, NODES, overlayOf, replaceLine, REPLICAS, revertOn, revisionOf, setTag, showPanel, type DeployRepo } from './story';

/**
 * Challenge: payments fail in production, on-call rolls the Deployment back
 * with kubectl, and seconds later the rollback is gone. A load-test setting
 * meant for staging was committed to the Kustomize base, so it reached
 * production too, and self-heal defends it. Every diagnostic prints from the
 * repository and the Application that `incident()` builds.
 *
 * Simplified: a payment succeeds when the provider's fixed latency is below
 * `PAYMENT_TIMEOUT_MS`, and pods are replaced instantly.
 */

const TIMEOUT = 'PAYMENT_TIMEOUT_MS';
const PATCH_TAG = '1.7.5';
/** How long the real provider takes per charge, in ms. The stub in staging answers in about 40. */
const LATENCIES = [642, 713, 688, 910, 655, 731];

const STAGING_OVERLAY = overlayOf('staging');
const DEPLOYMENT_FILE = `${BASE}/deployment.yaml`;
const UNDO = `kubectl rollout undo deployment/${APP} -n ${NAMESPACE}`;

const PODS: TraceNode = { id: 'pods', kind: 'server', label: L(`${APP} pods`, `Pod ${APP}`), caption: L(`namespace ${NAMESPACE} · ${REPLICAS} replicas`, `namespace ${NAMESPACE} · ${REPLICAS} replica`), position: { x: 1040, y: 60 } };
const PROVIDER: TraceNode = { id: 'provider', kind: 'service', label: L('Payment provider', 'Nhà cung cấp thanh toán'), caption: 'api.payments.example.com', position: { x: 1300, y: 60 } };
const TRACE_NODES: TraceNode[] = [NODES.dev, NODES.git, NODES.argocd, NODES.cluster, PODS, PROVIDER];
const TRACE_LINKS: TraceLink[] = [...LINKS.filter((link) => link.a !== 'ci'), { id: 'cluster-pods', a: 'cluster', b: 'pods', label: 'rollout' }, { id: 'pods-provider', a: 'pods', b: 'provider', label: 'HTTPS' }];

interface Incident {
  deploy: DeployRepo;
  app: App;
  /** The commit that broke production. */
  cause: string;
  /** What production ran before it: history ID 0. */
  good: Revision;
  t: TraceBuilder;
}

// --- Payments ------------------------------------------------------------------------------------

/** `kubectl logs`: two charges per pod, as the live timeout decides them. */
function paymentLog(app: App, now: Clock): { lines: string[]; accepted: number } {
  const timeout = Number(envOf(deployment(app, APP), TIMEOUT));
  const lines = LATENCIES.map((took, index) => {
    // kubectl prints one pod after the other, so the times jump back for each pod.
    const seconds = (index % 2) * 18 + Math.floor(index / 2) * 6;
    const time = goTime(now - 40 + seconds).replace(' +0000 UTC', 'Z').replace(' ', 'T');
    const order = 88210 + seconds / 3;
    return took > timeout ? `time=${time} level=ERROR msg="charge failed" order=${order} error="no response from provider within ${timeout}ms"` : `time=${time} level=INFO msg="charge accepted" order=${order} took=${took}ms`;
  });
  return { lines, accepted: LATENCIES.filter((took) => took <= timeout).length };
}

const paying = (app: App) => paymentLog(app, 0).accepted === LATENCIES.length;

const LOGS_CMD = `kubectl logs -n ${NAMESPACE} -l app=${APP} --tail=2`;

function charge(t: TraceBuilder, app: App, now: Clock, detail: LocalizedText, showLog = true): void {
  const { lines, accepted } = paymentLog(app, now);
  t.hop('pods', 'provider', {
    duration: 700,
    status: accepted === LATENCIES.length ? 'success' : 'error',
    title: L(`${accepted} of ${LATENCIES.length} charges accepted`, `${accepted}/${LATENCIES.length} giao dịch được chấp nhận`),
    detail,
    ...(showLog ? { state: [terminalPanel('pods', LOGS_CMD, lines)] } : {}),
  });
}

// --- What happened -------------------------------------------------------------------------------

function undo(t: TraceBuilder, app: App, deploy: DeployRepo, clock: Clock, details: { undo: LocalizedText; after: LocalizedText }, reveal: boolean): void {
  setLiveEnv(app, APP, TIMEOUT, '3000');
  t.hop('dev', 'cluster', { duration: 300, status: 'info', title: same(UNDO), detail: details.undo, state: [terminalPanel('dev', UNDO, [`deployment.apps/${APP} rolled back`])] });
  const decision = reconcile(app, revisionOf(deploy, 'prod'), clock + 3);
  settle(app);
  const panels: StatePanel[] = reveal && decision.log ? [logPanel(decision.log)] : [];
  t.hop('argocd', 'cluster', { duration: 500, status: 'error', title: L('Seconds later the pods are replaced again', 'Vài giây sau, các pod lại bị thay'), detail: details.after, state: panels });
}

function incident(id: string): Incident {
  const deploy = newDeployRepo(initialFiles({ prodTag: '1.7.4', stagingTag: '1.7.4' }), 'checkout: 1.7.4 in production', 'Mai', at(14, 9, 0));
  const good = revisionOf(deploy, 'prod');
  const app = install(checkoutApp('prod', { automated: { prune: true, selfHeal: true } }), good, at(14, 9, 2));
  commitTo(deploy, 'checkout staging: 1.8.0', 'ci-bot', at(18, 10, 12), setTag('staging', '1.8.0'));
  commitTo(deploy, 'catalog prod: 2.3.1', 'ci-bot', at(22, 13, 41), replaceLine('apps/catalog/overlays/prod/kustomization.yaml', /newTag: /, '    newTag: 2.3.1'));
  const cause = commitTo(deploy, 'checkout: 300 ms payment timeout for the load test', 'Duc', at(22, 13, 58), replaceLine(DEPLOYMENT_FILE, /value: "3000"/, '              value: "300"'));
  reconcile(app, revisionOf(deploy, 'prod'), at(22, 13, 59));
  settle(app);

  const t = traceBuilder({ id, title: L('The fix that keeps undoing itself', 'Bản sửa cứ tự hoàn tác'), nodes: TRACE_NODES, links: TRACE_LINKS, lanes: TRACE_NODES.map((node) => node.id) });
  t.phase(L('14:05 Payments fail', '14:05 Thanh toán lỗi'));
  charge(t, app, at(22, 14, 5), L('Since 14:00 no customer can pay. Nobody released checkout today: production runs 1.7.4, as it has for a week. The provider reports normal response times.', 'Từ 14:00 không khách nào thanh toán được. Hôm nay không ai phát hành checkout: production vẫn chạy 1.7.4 như suốt tuần qua. Phía nhà cung cấp báo thời gian phản hồi bình thường.'), false);
  t.local('argocd', {
    duration: 200,
    title: L('Argo CD: Synced, Healthy', 'Argo CD: Synced, Healthy'),
    detail: L('The dashboard is green. The readiness probe does not call the payment provider, so the pods are Ready while every charge fails.', 'Dashboard xanh hết. Readiness probe không gọi tới nhà cung cấp thanh toán, nên pod vẫn Ready trong khi mọi giao dịch đều lỗi.'),
    state: [getPanel(app, revisionOf(deploy, 'prod'))],
  });
  t.phase(L('14:31 On-call rolls back', '14:31 Người trực rollback'));
  undo(t, app, deploy, at(22, 14, 31), {
    undo: L('The standard first move: put the previous ReplicaSet back.', 'Nước đi đầu tiên quen thuộc: đưa ReplicaSet trước đó trở lại.'),
    after: L('The rollout starts, then turns around. `kubectl` reported success.', 'Rollout vừa bắt đầu đã quay ngược lại. `kubectl` vẫn báo thành công.'),
  }, false);
  undo(t, app, deploy, at(22, 14, 38), {
    undo: L('Once more, in case it was a glitch.', 'Thử lại lần nữa, biết đâu chỉ là trục trặc.'),
    after: L('The same again. Something in the cluster disagrees with the rollback.', 'Lại y như vậy. Có thứ gì đó trong cluster không đồng ý với bản rollback.'),
  }, false);
  charge(t, app, at(22, 14, 45), L('Payments are still down.', 'Thanh toán vẫn chưa hoạt động.'), false);
  return { deploy, app, cause: cause.sha, good, t };
}

function symptom(): Trace {
  const { t } = incident('gitops-undone-fix');
  return t.build({ ok: false, code: 'payments-down', summary: L('Two rollbacks reported success and neither lasted. Every charge still fails, and Argo CD says Synced and Healthy.', 'Hai lần rollback đều báo thành công nhưng không lần nào giữ được. Mọi giao dịch vẫn lỗi, còn Argo CD báo Synced và Healthy.') });
}

/** An hour later the next change to production is merged. Does it arrive, and do payments survive it? */
function finish({ deploy, app, t }: Incident): Trace {
  t.phase(L('16:00 A security patch', '16:00 Một bản vá bảo mật'));
  const patch = commitTo(deploy, `checkout prod: ${PATCH_TAG} (OpenSSL security patch)`, 'Linh', at(22, 16, 0), setTag('prod', PATCH_TAG));
  t.hop('dev', 'git', { duration: 500, title: L(`Merge: ${PATCH_TAG} to production`, `Merge: ${PATCH_TAG} lên production`), detail: L('The next ordinary change to the same Application. It changes one tag and knows nothing about the incident.', 'Thay đổi bình thường tiếp theo của chính Application này. Nó chỉ đổi một tag và không biết gì về sự cố.'), state: [showPanel(deploy, patch)] });
  const revision = revisionOf(deploy, 'prod');
  const timeoutBefore = envOf(deployment(app, APP), TIMEOUT);
  const decision = reconcile(app, revision, at(22, 16, 1));
  settle(app);
  const live = deployment(app, APP);
  const tag = tagOf(live);
  const timeout = envOf(live, TIMEOUT);
  if (decision.operation) {
    t.hop('argocd', 'cluster', {
      duration: 700,
      status: timeout === timeoutBefore ? 'success' : 'error',
      title: L(`Sync: ${tag}, ${TIMEOUT}=${timeout}`, `Sync: ${tag}, ${TIMEOUT}=${timeout}`),
      detail: timeout === timeoutBefore ? L('A new commit, so automated sync applies every manifest as Git has it.', 'Có commit mới, nên automated sync apply mọi manifest đúng như Git ghi.') : L(`A new commit, so automated sync applies every manifest as Git has it, and Git still says \`${timeout}\`.`, `Có commit mới, nên automated sync apply mọi manifest đúng như Git ghi, và Git vẫn ghi \`${timeout}\`.`),
      state: [...(decision.log ? [logPanel(decision.log)] : []), getPanel(app, revision)],
    });
  } else {
    t.local('argocd', { duration: 300, status: 'error', title: L(`Merged, but production stays on ${tag}`, `Đã merge, nhưng production vẫn ở ${tag}`), detail: L('The sync policy is manual. The app is `OutOfSync`, and the security patch waits for someone to notice.', 'Chính sách sync là thủ công. Ứng dụng `OutOfSync`, còn bản vá bảo mật thì chờ có ai đó để ý.'), state: [getPanel(app, revision)] });
  }
  const paid = paying(app);
  charge(t, app, at(22, 16, 5), paid ? L('The timeout is above what the provider needs.', 'Timeout cao hơn mức nhà cung cấp cần.') : L(`The provider needs 600 to 900 ms; checkout-api gives up after ${timeout}.`, `Nhà cung cấp cần 600 tới 900 ms; checkout-api bỏ cuộc sau ${timeout}.`));

  const end = compare(app, revision);
  const automated = app.automated !== undefined;
  const ok = paid && tag === PATCH_TAG && end.status === 'Synced' && end.health === 'Healthy' && automated;
  return t.build(
    {
      ok,
      code: ok ? 'fixed-in-git' : !paid ? 'payments-down' : 'deploys-blocked',
      summary: ok
        ? L(`Payments work, ${PATCH_TAG} arrived by itself, and the cluster matches Git with automated sync on.`, `Thanh toán hoạt động, ${PATCH_TAG} tự lên, và cluster khớp với Git trong khi automated sync vẫn bật.`)
        : !paid
          ? L(`At 16:05 production runs ${TIMEOUT}=${timeout} and every charge fails.`, `Lúc 16:05 production chạy ${TIMEOUT}=${timeout} và mọi giao dịch đều lỗi.`)
          : L(`Payments work, but the merged security patch never reached production: it still runs ${tag}.`, `Thanh toán hoạt động, nhưng bản vá bảo mật đã merge không bao giờ tới production: nó vẫn chạy ${tag}.`),
    },
    { paid, tag, timeout: Number(timeout), sync: end.status, health: end.health, automated },
  );
}

// --- Fixes ---------------------------------------------------------------------------------------

type Fix = 'undo' | 'argocd-rollback' | 'pause-rollback' | 'ignore-env' | 'revert';
const FIX_IDS: Fix[] = ['undo', 'argocd-rollback', 'pause-rollback', 'ignore-env', 'revert'];

const FIX_AT = at(22, 14, 50);

function attemptFix(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const inc = incident(`gitops-undone-fix-${fix}`);
  const { deploy, app, cause, good, t } = inc;
  t.phase(L('14:50 Your fix', '14:50 Cách sửa của bạn'));
  let feedback: LocalizedText;
  switch (fix) {
    case 'undo': {
      undo(t, app, deploy, FIX_AT, {
        undo: L('The third time.', 'Lần thứ ba.'),
        after: L('The live Deployment differs from Git, `selfHeal` is on, so Argo CD applies the Git version again.', 'Deployment đang chạy khác với Git, `selfHeal` đang bật, nên Argo CD apply lại bản trong Git.'),
      }, true);
      feedback = L(
        '`kubectl rollout undo` changes the live Deployment, and to Argo CD that is drift. With `selfHeal: true` it re-applies Git within seconds, exactly as it is meant to. No change made with `kubectl` can last here, however often you repeat it, because the wrong value is not in the cluster: it is in Git.',
        '`kubectl rollout undo` sửa Deployment đang chạy, mà với Argo CD thì đó là drift. Với `selfHeal: true`, nó apply lại bản trong Git sau vài giây, đúng như thiết kế. Không thay đổi nào làm bằng `kubectl` giữ được ở đây, dù lặp lại bao nhiêu lần, vì giá trị sai không nằm trong cluster: nó nằm trong Git.',
      );
      break;
    }
    case 'argocd-rollback': {
      const result = rollback(app, good, FIX_AT);
      t.hop('dev', 'argocd', {
        duration: 200,
        status: 'dropped',
        title: same(`argocd app rollback ${app.name} 0`),
        detail: L('Refused by the API server of Argo CD. Nothing in the cluster has changed.', 'API server của Argo CD từ chối. Không có gì trong cluster thay đổi.'),
        state: [terminalPanel('dev', `argocd app rollback ${app.name} 0`, result.lines, 'rollback')],
      });
      feedback = L(
        'Argo CD refuses: `rollback cannot be initiated when auto-sync is enabled`. A rollback deploys an older commit while `main` still points at the newer one, so automated sync would undo it at once. The history ID is the right commit; the tool is the wrong place to go back to it.',
        'Argo CD từ chối: `rollback cannot be initiated when auto-sync is enabled`. Rollback triển khai một commit cũ hơn trong khi `main` vẫn trỏ vào commit mới, nên automated sync sẽ lập tức hoàn tác nó. ID trong history chỉ đúng commit; chỉ là công cụ này không phải chỗ để quay về commit đó.',
      );
      break;
    }
    case 'pause-rollback': {
      app.automated = undefined;
      rollback(app, good, FIX_AT);
      settle(app);
      t.hop('dev', 'argocd', {
        duration: 500,
        status: 'info',
        title: L('--sync-policy manual, then rollback to ID 0', '--sync-policy manual, rồi rollback về ID 0'),
        detail: L('With automated sync off the rollback is accepted. The app is `OutOfSync`, because `main` still contains the bad commit.', 'Tắt automated sync thì rollback được chấp nhận. Ứng dụng `OutOfSync`, vì `main` vẫn chứa commit lỗi.'),
        state: [getPanel(app, revisionOf(deploy, 'prod')), terminalPanel('argocd', `argocd app history ${app.name}`, appHistory(app), 'history')],
      });
      charge(t, app, FIX_AT + 60, L('Customers can pay again.', 'Khách hàng lại thanh toán được.'));
      feedback = L(
        `This does stop the bleeding, and in a real emergency it can be the right first minute. But it leaves production detached from Git: the ${PATCH_TAG} security patch was merged at 16:00 and never deployed, and nobody was told. Whoever turns automated sync back on also deploys the 300 ms timeout again, because \`main\` still contains it. A pause has to end with a commit.`,
        `Cách này đúng là cầm được máu, và trong tình huống khẩn cấp thật thì nó có thể là việc đúng cho phút đầu tiên. Nhưng nó để production tách khỏi Git: bản vá bảo mật ${PATCH_TAG} được merge lúc 16:00 mà không hề được triển khai, và không ai được báo. Ai bật lại automated sync cũng sẽ triển khai lại luôn timeout 300 ms, vì \`main\` vẫn chứa nó. Tạm dừng thì phải kết thúc bằng một commit.`,
      );
      break;
    }
    case 'ignore-env': {
      app.ignore = [ENV_PATH];
      setLiveEnv(app, APP, TIMEOUT, '3000');
      settle(app);
      const command = `kubectl set env deployment/${APP} -n ${NAMESPACE} ${TIMEOUT}=3000`;
      t.hop('dev', 'cluster', {
        duration: 500,
        status: 'info',
        title: same(command),
        detail: L(`First \`ignoreDifferences\` with \`${ENV_PATH}\` in the Application, then the manual edit.`, `Trước hết thêm \`ignoreDifferences\` với \`${ENV_PATH}\` vào Application, rồi mới sửa tay.`),
        state: [terminalPanel('dev', command, [`deployment.apps/${APP} env updated`])],
      });
      const quiet = reconcile(app, revisionOf(deploy, 'prod'), FIX_AT + 5);
      t.local('argocd', { duration: 200, title: L('Synced: the edit is ignored', 'Synced: sửa đổi được bỏ qua'), detail: L('Self-heal has nothing to react to, because the environment is no longer compared.', 'Self-heal không có gì để phản ứng, vì các biến môi trường không còn được đem ra so sánh.'), state: quiet.log ? [logPanel(quiet.log)] : [] });
      charge(t, app, FIX_AT + 60, L('Customers can pay again. The dashboard is green too.', 'Khách hàng lại thanh toán được. Dashboard cũng xanh.'));
      feedback = L(
        `It held for 70 minutes. \`ignoreDifferences\` only leaves a field out of the comparison; a sync still applies the whole manifest, so the next commit brought \`${TIMEOUT}=300\` back, at a moment when nobody was looking. Adding \`RespectIgnoreDifferences=true\` would keep the edit, but then Git says 300, production runs 3000, and Argo CD reports \`Synced\`. Ignore fields that a controller owns, not a wrong value.`,
        `Nó giữ được 70 phút. \`ignoreDifferences\` chỉ loại một trường khỏi phép so sánh; sync vẫn apply cả manifest, nên commit tiếp theo đưa \`${TIMEOUT}=300\` trở lại, đúng lúc không ai theo dõi. Thêm \`RespectIgnoreDifferences=true\` thì giữ được sửa đổi, nhưng khi đó Git ghi 300, production chạy 3000, còn Argo CD báo \`Synced\`. Hãy bỏ qua các trường do một controller sở hữu, đừng bỏ qua một giá trị sai.`,
      );
      break;
    }
    case 'revert': {
      const { commit, lines } = revertOn(deploy, cause, 'Linh', FIX_AT);
      t.hop('dev', 'git', {
        duration: 700,
        title: same(`git revert ${cause}`),
        detail: L(`The commit changed \`${DEPLOYMENT_FILE}\`, which every environment includes. The revert goes through a pull request like any other change.`, `Commit đó sửa \`${DEPLOYMENT_FILE}\`, file mà mọi môi trường đều dùng. Bản revert đi qua pull request như mọi thay đổi khác.`),
        state: [terminalPanel('dev', `git revert --no-edit ${cause}`, lines, 'revert'), showPanel(deploy, commit)],
      });
      const revision = revisionOf(deploy, 'prod');
      const decision = reconcile(app, revision, FIX_AT + 60);
      settle(app);
      t.hop('argocd', 'cluster', {
        duration: 700,
        status: 'success',
        title: L(`Automated sync: ${TIMEOUT}=${envOf(deployment(app, APP), TIMEOUT)}`, `Automated sync: ${TIMEOUT}=${envOf(deployment(app, APP), TIMEOUT)}`),
        detail: L('The same mechanism that kept undoing the rollback now carries the fix out.', 'Chính cơ chế đã liên tục hoàn tác bản rollback giờ lại thực thi bản sửa.'),
        state: [...(decision.log ? [logPanel(decision.log)] : []), getPanel(app, revision)],
      });
      charge(t, app, FIX_AT + 120, L('Customers can pay again.', 'Khách hàng lại thanh toán được.'));
      feedback = L(
        `Fixed. Git no longer asks for the 300 ms timeout, so Argo CD now works for you: it rolled the revert out, and it delivered ${PATCH_TAG} at 16:00 without breaking payments. Follow up by giving the load test its own value: a patch in \`${STAGING_OVERLAY}\`, not in the base. Base changes reach every environment that includes it, at the same time.`,
        `Đã sửa xong. Git không còn yêu cầu timeout 300 ms, nên giờ Argo CD làm việc cho bạn: nó đã triển khai bản revert, và đưa ${PATCH_TAG} lên lúc 16:00 mà không làm hỏng thanh toán. Việc cần làm tiếp: cho bài load test giá trị riêng bằng một patch trong \`${STAGING_OVERLAY}\`, không phải trong base. Thay đổi ở base tới mọi môi trường dùng nó, cùng một lúc.`,
      );
      break;
    }
  }
  return { trace: finish(inc), feedback };
}

// --- Diagnostics -------------------------------------------------------------------------------

const NOW = at(22, 14, 45);
const EVENTS_CMD = `kubectl get events -n ${ARGOCD_NS} --field-selector involvedObject.name=checkout-prod`;
const POLICY_CMD = `kubectl get application checkout-prod -n ${ARGOCD_NS} -o jsonpath='{.spec.syncPolicy}'`;
const LOG_CMD = "git log --pretty='%h %cd %an: %s' --date=iso --name-only -4";

function shell(command: string, lines: string[]): string {
  return [`$ ${command}`, ...lines].join('\n');
}

/** Builds the incident afresh, so a diagnostic never sees what another one did. */
function inspect(read: (inc: Incident) => [command: string, lines: string[]]): string {
  return shell(...read(incident('diag')));
}

const DIFF_CMD = `argocd app diff checkout-prod --revision ${incident('diag').good.sha}`;

export const undoneFix: ChallengeDefinition = {
  brief: L(
    `Since 14:00 no payment goes through in production. Nobody released checkout today, and the payment provider reports normal response times of 600 to 900 ms. On-call ran \`${UNDO}\` twice; both times it printed \`rolled back\`, and both times the pods were replaced again seconds later. Argo CD shows \`checkout-prod\` as \`Synced\` and \`Healthy\`. Staging, which talks to a stub instead of the real provider, works. It is 14:45, and a security patch for checkout is due to be merged at 16:00.`,
    `Từ 14:00 không giao dịch thanh toán nào trên production thành công. Hôm nay không ai phát hành checkout, và nhà cung cấp thanh toán báo thời gian phản hồi bình thường, 600 tới 900 ms. Người trực đã chạy \`${UNDO}\` hai lần; cả hai lần đều in ra \`rolled back\`, và cả hai lần các pod lại bị thay sau vài giây. Argo CD hiển thị \`checkout-prod\` là \`Synced\` và \`Healthy\`. Staging, vốn gọi tới một stub thay vì nhà cung cấp thật, vẫn chạy tốt. Bây giờ là 14:45, và một bản vá bảo mật cho checkout sẽ được merge lúc 16:00.`,
  ),
  objective: L(
    `Payments work and keep working, \`checkout-prod\` is \`Synced\` and \`Healthy\` with automated sync on, and the ${PATCH_TAG} patch reaches production at 16:00 by itself.`,
    `Thanh toán hoạt động và tiếp tục hoạt động, \`checkout-prod\` ở trạng thái \`Synced\` và \`Healthy\` với automated sync vẫn bật, và bản vá ${PATCH_TAG} tự lên production lúc 16:00.`,
  ),
  symptom,
  diagnostics: [
    { id: 'logs', label: L('What checkout-api logs', 'checkout-api ghi log gì'), command: LOGS_CMD, run: () => inspect(({ app }) => [LOGS_CMD, paymentLog(app, NOW).lines]) },
    { id: 'get', label: L('The Application', 'Application'), command: 'argocd app get checkout-prod', run: () => inspect(({ app, deploy }) => ['argocd app get checkout-prod', appGet(app, revisionOf(deploy, 'prod'))]) },
    { id: 'events', label: L("Argo CD's events for the Application", 'Event của Argo CD về Application'), command: EVENTS_CMD, run: () => inspect(({ app }) => [EVENTS_CMD, eventRows(app, NOW)]) },
    { id: 'policy', label: L('The full sync policy', 'Chính sách sync đầy đủ'), command: POLICY_CMD, run: () => inspect(({ app }) => [POLICY_CMD, [JSON.stringify({ automated: app.automated })]]) },
    { id: 'history', label: L('What was deployed, and when', 'Cái gì đã được triển khai, lúc nào'), command: 'argocd app history checkout-prod', run: () => inspect(({ app }) => ['argocd app history checkout-prod', appHistory(app)]) },
    { id: 'git-log', label: L('Recent commits in the deploy repository', 'Các commit gần đây trong kho deploy'), command: LOG_CMD, run: () => inspect(({ deploy }) => [LOG_CMD, gitLog(deploy, 4)]) },
    { id: 'diff', label: L('Live objects against the revision of history ID 0', 'Object đang chạy so với revision của history ID 0'), command: DIFF_CMD, run: () => inspect(({ app, good }) => [DIFF_CMD, appDiff(app, good)]) },
  ],
  fixes: [
    { id: 'undo', label: L('Run `kubectl rollout undo` again and watch the rollout', 'Chạy lại `kubectl rollout undo` và theo dõi rollout') },
    { id: 'argocd-rollback', label: L('`argocd app rollback checkout-prod 0`', '`argocd app rollback checkout-prod 0`') },
    { id: 'pause-rollback', label: L('`argocd app set checkout-prod --sync-policy manual`, then roll back to ID 0', '`argocd app set checkout-prod --sync-policy manual`, rồi rollback về ID 0') },
    { id: 'ignore-env', label: L(`Add \`ignoreDifferences\` for the container's \`env\`, then \`kubectl set env ${TIMEOUT}=3000\``, `Thêm \`ignoreDifferences\` cho \`env\` của container, rồi \`kubectl set env ${TIMEOUT}=3000\``) },
    { id: 'revert', label: L('`git revert` the commit that changed the base, through a pull request', '`git revert` commit đã sửa base, qua pull request') },
  ],
  attempt(fixId) {
    if (!FIX_IDS.includes(fixId as Fix)) return { solved: false, trace: symptom(), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { trace, feedback } = attemptFix(fixId as Fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('A rollback that prints success and does not last has an opponent. Look at the events of the Application, and at the part of its sync policy that `argocd app get` does not print.', 'Một bản rollback báo thành công mà không giữ được tức là có đối thủ. Hãy xem event của Application, và phần chính sách sync mà `argocd app get` không in ra.'),
    L('Nobody released checkout, yet `argocd app history` shows a deployment at 13:59. Which commit was that, and which file did it change?', 'Không ai phát hành checkout, vậy mà `argocd app history` cho thấy một lần triển khai lúc 13:59. Đó là commit nào, và nó sửa file nào?'),
    L('The file is in the base, so production got a value meant for staging. Argo CD will defend whatever Git says; which fix changes what Git says?', 'File đó nằm trong base, nên production nhận một giá trị vốn dành cho staging. Argo CD sẽ bảo vệ bất cứ thứ gì Git ghi; cách sửa nào thay đổi điều Git ghi?'),
  ],
  solution: L(
    `At 13:58 a commit for a load test in staging lowered \`${TIMEOUT}\` from 3000 to 300, but it edited \`${DEPLOYMENT_FILE}\`. Production includes that base, so automated sync rolled the change out at 13:59. The staging stub answers in 40 ms; the real provider needs 600 to 900, so every charge in production timed out. Argo CD was right to say \`Synced\` and \`Healthy\`: the cluster matched Git and the pods were Ready. \`kubectl rollout undo\` made the live Deployment differ from Git, and \`selfHeal: true\` put it back within seconds. \`argocd app rollback\` is refused while automated sync is on; switching automated sync off makes it work but stops every later delivery, and the bad commit is still waiting in \`main\`. Ignoring \`env\` hides the edit only until the next sync applies the whole manifest. The fix is \`git revert\` through a pull request: from then on the same automation spreads the good value. Then put the load-test value where it belongs, in a patch under \`${STAGING_OVERLAY}\`, and ask reviewers to treat a change to the base as a change to production.`,
    `Lúc 13:58, một commit phục vụ load test trên staging hạ \`${TIMEOUT}\` từ 3000 xuống 300, nhưng lại sửa \`${DEPLOYMENT_FILE}\`. Production dùng chính base đó, nên automated sync đã triển khai thay đổi lúc 13:59. Stub ở staging trả lời trong 40 ms; nhà cung cấp thật cần 600 tới 900, nên mọi giao dịch trên production đều quá thời gian. Argo CD báo \`Synced\` và \`Healthy\` là đúng: cluster khớp với Git và các pod đều Ready. \`kubectl rollout undo\` làm Deployment đang chạy khác với Git, và \`selfHeal: true\` đưa nó về như cũ sau vài giây. \`argocd app rollback\` bị từ chối khi automated sync đang bật; tắt automated sync thì rollback chạy được nhưng mọi lần triển khai sau đó đều dừng, và commit lỗi vẫn nằm chờ trong \`main\`. Bỏ qua \`env\` chỉ giấu được sửa đổi cho tới khi lần sync kế tiếp apply cả manifest. Cách sửa là \`git revert\` qua pull request: từ đó chính cơ chế tự động ấy sẽ lan truyền giá trị đúng. Sau đó hãy đặt giá trị của load test vào đúng chỗ, trong một patch dưới \`${STAGING_OVERLAY}\`, và đề nghị người review coi mỗi thay đổi ở base là một thay đổi trên production.`,
  ),
};
