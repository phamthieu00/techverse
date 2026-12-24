import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { APP, NAMESPACE, terminalPanel } from '../cluster-harbor/kube';
import { appDiff, appHistory, appList, at, compare, deployment, envOf, reconcile, rollback, setLiveEnv, settle, tagOf, type App, type Revision } from './argo';
import { checkoutApp, commitTo, dropPromo, getPanel, gitLog, IMAGE_REPO, initialFiles, install, LINKS, logPanel, newDeployRepo, NODES, overlayOf, PROMO, revertOn, revisionOf, setTag, showPanel, type DeployRepo } from './story';

/**
 * Three days on the deploy repository from `story.ts`: a release that reaches
 * staging and then production without anyone holding cluster credentials, a
 * manual edit and a deleted manifest under two sync policies, and a bad image
 * that is Synced and Degraded at once. Every status, diff and log line comes
 * out of `argo.ts`.
 */

const LANES = ['dev', 'ci', 'git', 'argocd', 'cluster'];
const BROKEN = [`${IMAGE_REPO}:1.8.1`];

const FULL = { prune: true, selfHeal: true };

function diffPanel(app: App, revision: Revision) {
  return terminalPanel('argocd', `argocd app diff ${app.name}`, appDiff(app, revision), 'diff');
}

function historyPanel(app: App) {
  return terminalPanel('argocd', `argocd app history ${app.name}`, appHistory(app), 'history');
}

/** The push event: Argo CD hears about the commit, fetches it and renders the overlay. */
function notify(t: TraceBuilder, sha: string, first = false): void {
  t.hop('git', 'argocd', {
    duration: 300,
    title: L(`Push event: main is at ${sha}`, `Sự kiện push: main đang ở ${sha}`),
    detail: first
      ? L(
          'A webhook tells Argo CD to refresh now. Without one it polls: every 120 seconds plus up to 60 seconds of jitter, so a commit is noticed within three minutes. The event carries no instructions, only "look again".',
          'Một webhook báo Argo CD refresh ngay. Không có webhook thì nó tự hỏi định kỳ: cứ 120 giây cộng thêm tối đa 60 giây jitter, nên một commit được phát hiện trong vòng ba phút. Sự kiện này không mang theo mệnh lệnh nào, chỉ là "hãy nhìn lại đi".',
        )
      : L('Argo CD fetches the commit and renders the overlay again.', 'Argo CD fetch commit và render lại overlay.'),
  });
}

// --- 1. A release by pull request ----------------------------------------------------------------

export function pullScenario(): Trace {
  const deploy = newDeployRepo(initialFiles({ prodTag: '1.7.4', stagingTag: '1.7.4' }), 'checkout: base and overlays', 'Mai', at(14, 9, 0));
  const first = { staging: revisionOf(deploy, 'staging'), prod: revisionOf(deploy, 'prod') };
  const staging = install(checkoutApp('staging', { automated: FULL }), first.staging, at(14, 9, 2));
  const prod = install(checkoutApp('prod', { automated: FULL }), first.prod, at(14, 9, 2));
  const list = (deployRepo: DeployRepo) => terminalPanel('argocd', 'argocd app list', appList([{ app: prod, head: revisionOf(deployRepo, 'prod') }, { app: staging, head: revisionOf(deployRepo, 'staging') }]), 'list');

  const t = traceBuilder({ id: 'gitops-pull', title: L('checkout-api 1.8.0, from build to production', 'checkout-api 1.8.0, từ build tới production'), nodes: Object.values(NODES), links: LINKS, lanes: LANES });

  t.phase(L('Build', 'Build'));
  t.local('ci', {
    duration: 1200,
    title: same(`docker push ${IMAGE_REPO}:1.8.0`),
    detail: L(
      'The pipeline builds, tests and pushes the image, exactly as before. What it no longer has is a kubeconfig: there is no link from CI to the cluster in this picture, and nothing to steal from a compromised runner that could change production directly.',
      'Pipeline build, test và push image, y như trước. Thứ nó không còn giữ là kubeconfig: trong hình này không có đường nối nào từ CI tới cluster, và một runner bị chiếm quyền cũng không có gì để kẻ tấn công lấy đi mà sửa thẳng production.',
    ),
  });
  const bump = commitTo(deploy, 'checkout staging: 1.8.0', 'ci-bot', at(22, 10, 0), setTag('staging', '1.8.0'));
  t.hop('ci', 'git', {
    duration: 500,
    title: L('Last job: commit the new tag', 'Job cuối: commit tag mới'),
    detail: L(
      `\`kustomize edit set image ${IMAGE_REPO}:1.8.0\` in \`${overlayOf('staging')}\`, then commit and push. The deployment is this one-line diff.`,
      `\`kustomize edit set image ${IMAGE_REPO}:1.8.0\` trong \`${overlayOf('staging')}\`, rồi commit và push. Lần triển khai chính là diff một dòng này.`,
    ),
    state: [showPanel(deploy, bump)],
  });

  t.phase(L('Staging', 'Staging'));
  notify(t, bump.sha, true);
  const toStaging = revisionOf(deploy, 'staging');
  t.local('argocd', {
    duration: 400,
    title: L('Render, then compare: OutOfSync', 'Render rồi so sánh: OutOfSync'),
    detail: L(
      'The repo-server runs Kustomize on the overlay; the application-controller compares the result with the live objects. `<` is live, `>` is Git. One field differs, so `checkout-staging` is `OutOfSync`.',
      'repo-server chạy Kustomize trên overlay; application-controller so kết quả với các object đang chạy. `<` là live, `>` là Git. Có một trường khác nhau, nên `checkout-staging` là `OutOfSync`.',
    ),
    state: [diffPanel(staging, toStaging)],
  });
  const stagingSync = reconcile(staging, toStaging, at(22, 10, 1));
  t.hop('argocd', 'cluster', {
    duration: 700,
    title: L('Sync: apply the manifests', 'Sync: apply các manifest'),
    detail: L(
      'Automated sync is on, so the controller applies the manifests itself, with its own service account, from inside the cluster. The app is `Synced` at once, because the live objects now say what Git says. It is still `Progressing`: the pods are being replaced.',
      'Automated sync đang bật, nên controller tự apply các manifest, bằng service account của chính nó, từ bên trong cluster. Ứng dụng `Synced` ngay lập tức, vì object đang chạy giờ đã ghi đúng những gì Git ghi. Nó vẫn đang `Progressing`: các pod còn đang được thay.',
    ),
    state: [logPanel(stagingSync.log ?? ''), getPanel(staging, toStaging)],
  });
  settle(staging, BROKEN);
  t.hop('cluster', 'argocd', {
    duration: 1500,
    status: 'success',
    title: L('Rollout finished: Healthy', 'Rollout xong: Healthy'),
    detail: L('Argo CD watches the Deployment status. All updated replicas are available, so health goes from `Progressing` to `Healthy`.', 'Argo CD watch status của Deployment. Mọi replica mới đều available, nên health chuyển từ `Progressing` sang `Healthy`.'),
    state: [list(deploy)],
  });

  t.phase(L('Promote to production', 'Đưa lên production'));
  const promote = commitTo(deploy, 'checkout prod: 1.8.0', 'Linh', at(22, 14, 0), setTag('prod', '1.8.0'));
  t.hop('dev', 'git', {
    duration: 900,
    title: L('Pull request: the same tag in the prod overlay', 'Pull request: cùng tag đó trong overlay prod'),
    detail: L(
      'Promotion copies the tag that staging has been running for four hours, not a rebuild. A reviewer sees exactly what changes in production, approves and merges. Branch protection on the deploy repository is now your production access control.',
      'Đưa lên production là chép lại tag mà staging đã chạy suốt bốn giờ, không phải build lại. Người review thấy chính xác production sẽ đổi gì, duyệt rồi merge. Branch protection trên kho deploy giờ chính là cơ chế kiểm soát quyền vào production.',
    ),
    state: [showPanel(deploy, promote)],
  });
  notify(t, promote.sha);
  const stagingHead = revisionOf(deploy, 'staging');
  const prodHead = revisionOf(deploy, 'prod');
  const untouched = reconcile(staging, stagingHead, at(22, 14, 1));
  t.local('argocd', {
    duration: 300,
    title: L('checkout-staging: nothing to do', 'checkout-staging: không có gì phải làm'),
    detail: L('Both Applications follow `main`, so both see the new commit. The staging overlay renders the same manifests as before and stays `Synced`. Each environment has its own path; that is what keeps them apart.', 'Cả hai Application đều theo `main`, nên cả hai đều thấy commit mới. Overlay staging render ra đúng các manifest cũ và vẫn `Synced`. Mỗi môi trường có path riêng; đó là thứ giữ chúng tách biệt.'),
    state: [logPanel(untouched.log ?? '')],
  });
  const prodSync = reconcile(prod, prodHead, at(22, 14, 1));
  t.hop('argocd', 'cluster', {
    duration: 700,
    title: L('checkout-prod: sync', 'checkout-prod: sync'),
    detail: L('Only the Deployment changes: `configured`. Everything else is `unchanged`.', 'Chỉ Deployment thay đổi: `configured`. Mọi thứ khác là `unchanged`.'),
    state: [logPanel(prodSync.log ?? ''), getPanel(prod, prodHead)],
  });
  settle(prod, BROKEN);
  t.hop('cluster', 'argocd', {
    duration: 2000,
    status: 'success',
    title: same('argocd app list'),
    detail: L('Both environments run 1.8.0. The full audit trail (who, what, when, who approved) is the history of one repository.', 'Cả hai môi trường đều chạy 1.8.0. Toàn bộ dấu vết kiểm tra (ai, cái gì, khi nào, ai duyệt) là lịch sử của một kho Git.'),
    state: [list(deploy), terminalPanel('git', "git log --pretty='%h %cd %an: %s' --date=iso --name-only -2", gitLog(deploy, 2), 'log-git')],
  });

  const tags = { staging: tagOf(deployment(staging, APP)), prod: tagOf(deployment(prod, APP)) };
  const ok = [compare(staging, stagingHead), compare(prod, prodHead)].every((c) => c.status === 'Synced' && c.health === 'Healthy');
  return t.build(
    { ok, code: 'promoted', summary: L(`Two one-line commits took ${tags.prod} to staging and then to production. Nobody ran kubectl, and CI never held a cluster credential.`, `Hai commit, mỗi commit một dòng, đã đưa ${tags.prod} lên staging rồi lên production. Không ai chạy kubectl, và CI chưa từng giữ thông tin xác thực nào của cluster.`) },
    { staging: tags.staging, prod: tags.prod },
  );
}

// --- 2. A manual edit and a deleted manifest -----------------------------------------------------

export function driftScenario(): Trace {
  const deploy = newDeployRepo(initialFiles({ prodTag: '1.8.0', stagingTag: '1.8.0' }), 'checkout: 1.8.0 everywhere', 'Mai', at(15, 9, 0));
  const prod = install(checkoutApp('prod', { automated: { prune: false, selfHeal: false } }), revisionOf(deploy, 'prod'), at(15, 9, 2));
  const setEnv = `kubectl set env deployment/${APP} -n ${NAMESPACE} LOG_LEVEL=debug`;

  const t = traceBuilder({ id: 'gitops-drift', title: L('Drift under two sync policies', 'Drift dưới hai chính sách sync'), nodes: [NODES.dev, NODES.git, NODES.argocd, NODES.cluster], links: LINKS.filter((link) => link.a !== 'ci'), lanes: LANES.filter((lane) => lane !== 'ci') });

  t.phase(same('automated: {}'));
  setLiveEnv(prod, APP, 'LOG_LEVEL', 'debug');
  settle(prod);
  t.hop('dev', 'cluster', {
    duration: 300,
    status: 'info',
    title: same(setEnv),
    detail: L('Someone chases a bug and turns on debug logs straight in the cluster. The change works, and Git knows nothing about it.', 'Ai đó đang đuổi theo một bug và bật log debug thẳng trong cluster. Thay đổi có hiệu lực, còn Git không hề hay biết.'),
    state: [terminalPanel('dev', setEnv, [`deployment.apps/${APP} env updated`])],
  });
  const revision = revisionOf(deploy, 'prod');
  const left = reconcile(prod, revision, at(22, 9, 0));
  t.hop('cluster', 'argocd', {
    duration: 300,
    status: 'info',
    title: L('Detected, and left alone', 'Phát hiện, nhưng để yên'),
    detail: L(
      'Argo CD watches the live objects, so it sees the drift within seconds and marks the app `OutOfSync`. But `automated: {}` syncs each commit only once, and this commit has already been synced. By default a manual change is reported, not reverted.',
      'Argo CD watch các object đang chạy, nên nó thấy drift chỉ sau vài giây và đánh dấu ứng dụng là `OutOfSync`. Nhưng `automated: {}` chỉ sync mỗi commit một lần, và commit này đã được sync rồi. Mặc định, thay đổi bằng tay được báo ra chứ không bị hoàn tác.',
    ),
    state: [diffPanel(prod, revision), logPanel(left.log ?? '')],
  });

  const removal = commitTo(deploy, 'checkout: remove the promo banner', 'Linh', at(22, 11, 0), dropPromo);
  t.hop('dev', 'git', {
    duration: 700,
    title: L(`Pull request: delete ${PROMO}`, `Pull request: xoá ${PROMO}`),
    detail: L('The campaign is over. The pull request deletes the manifest and its line in the base `kustomization.yaml`.', 'Chiến dịch đã hết. Pull request xoá manifest và dòng tương ứng trong `kustomization.yaml` của base.'),
    state: [showPanel(deploy, removal)],
  });
  const without = revisionOf(deploy, 'prod');
  reconcile(prod, without, at(22, 11, 1));
  settle(prod);
  t.hop('argocd', 'cluster', {
    duration: 700,
    status: 'info',
    title: L('Sync: the edit is gone, the banner is not', 'Sync: sửa đổi tay biến mất, banner thì không'),
    detail: L(
      `A new commit means a new sync, and it applies every manifest: \`LOG_LEVEL\` is back to \`${envOf(deployment(prod, APP), 'LOG_LEVEL')}\`, hours after the edit, because of an unrelated change. The deleted manifest is the opposite: Argo CD will not delete a live object unless you allow it, so \`${PROMO}\` is \`ignored (requires pruning)\` and keeps running.`,
      `Commit mới nghĩa là một lần sync mới, và nó apply mọi manifest: \`LOG_LEVEL\` quay lại \`${envOf(deployment(prod, APP), 'LOG_LEVEL')}\`, nhiều giờ sau khi bị sửa, chỉ vì một thay đổi không liên quan. Manifest bị xoá thì ngược lại: Argo CD không xoá object đang chạy nếu bạn chưa cho phép, nên \`${PROMO}\` là \`ignored (requires pruning)\` và vẫn tiếp tục chạy.`,
    ),
    state: [getPanel(prod, without)],
  });
  const waiting = reconcile(prod, without, at(22, 11, 4));
  t.local('argocd', {
    duration: 200,
    status: 'error',
    title: L('OutOfSync from now on', 'OutOfSync kể từ giờ'),
    detail: L('Nothing will change this until someone prunes by hand (`argocd app sync checkout-prod --prune`). An app that is always `OutOfSync` is one whose real drift nobody notices.', 'Sẽ không có gì thay đổi cho tới khi ai đó prune bằng tay (`argocd app sync checkout-prod --prune`). Một ứng dụng lúc nào cũng `OutOfSync` là ứng dụng mà khi drift thật, không ai để ý.'),
    state: [logPanel(waiting.log ?? '')],
  });

  t.phase(same('prune: true, selfHeal: true'));
  prod.automated = FULL;
  t.hop('dev', 'argocd', {
    duration: 300,
    title: same('argocd app set checkout-prod --auto-prune --self-heal'),
    detail: L('Both are off by default. If the Application manifest itself lives in Git, make this change there; otherwise the next sync of its parent puts the old policy back.', 'Cả hai đều tắt theo mặc định. Nếu bản thân manifest Application cũng nằm trong Git, hãy sửa ở đó; nếu không, lần sync kế tiếp của ứng dụng cha sẽ đưa chính sách cũ trở lại.'),
  });
  reconcile(prod, without, at(22, 11, 10));
  t.hop('argocd', 'cluster', {
    duration: 500,
    status: 'success',
    title: L(`${PROMO}: pruned`, `${PROMO}: pruned`),
    detail: L('The controller may now delete what Git no longer declares, but only objects that carry its own tracking annotation. Something you created by hand in the same namespace is not touched.', 'Giờ controller được phép xoá những gì Git không còn khai báo, nhưng chỉ các object mang annotation theo dõi của chính nó. Thứ bạn tạo bằng tay trong cùng namespace không bị động tới.'),
    state: [getPanel(prod, without)],
  });
  setLiveEnv(prod, APP, 'LOG_LEVEL', 'debug');
  t.hop('dev', 'cluster', { duration: 300, status: 'info', title: same(setEnv), detail: L('The same edit as this morning.', 'Vẫn sửa đổi như sáng nay.'), state: [terminalPanel('dev', setEnv, [`deployment.apps/${APP} env updated`])] });
  const healed = reconcile(prod, without, at(22, 11, 20));
  settle(prod);
  t.hop('argocd', 'cluster', {
    duration: 400,
    status: 'success',
    title: L('Self-heal: reverted within seconds', 'Self-heal: hoàn tác sau vài giây'),
    detail: L(
      'With `selfHeal: true` drift alone is enough to trigger a sync, and it applies only the resources that differ. If something keeps changing them back, each further attempt waits longer: 2, 6, 18 seconds, up to 5 minutes. To keep debug logs on, commit them.',
      'Với `selfHeal: true`, chỉ riêng drift đã đủ kích hoạt sync, và nó chỉ apply những resource bị lệch. Nếu có thứ gì cứ sửa chúng lại, mỗi lần thử tiếp theo sẽ chờ lâu hơn: 2, 6, 18 giây, tối đa 5 phút. Muốn giữ log debug thì hãy commit nó.',
    ),
    state: [logPanel(healed.log ?? ''), getPanel(prod, without)],
  });

  const end = compare(prod, without);
  const promoGone = deployment(prod, PROMO) === undefined;
  const level = envOf(deployment(prod, APP), 'LOG_LEVEL');
  return t.build(
    {
      ok: end.status === 'Synced' && promoGone && level === 'info',
      code: 'converged',
      summary: L('By default automated sync only follows new commits: it reports manual edits and leaves deleted resources running. selfHeal closes the first gap, prune the second.', 'Mặc định, automated sync chỉ chạy theo commit mới: nó báo ra các sửa đổi bằng tay và để các resource đã bị xoá khỏi Git tiếp tục chạy. selfHeal lấp khoảng trống thứ nhất, prune lấp khoảng trống thứ hai.'),
    },
    { promoGone, logLevel: level, sync: end.status },
  );
}

// --- 3. Two axes ---------------------------------------------------------------------------------

export function twoAxesScenario(): Trace {
  const deploy = newDeployRepo(initialFiles({ prodTag: '1.8.0', stagingTag: '1.8.0' }), 'checkout: 1.8.0 everywhere', 'Mai', at(20, 9, 0));
  const good = revisionOf(deploy, 'prod');
  const prod = install(checkoutApp('prod', { automated: FULL }), good, at(20, 9, 2));
  const t = traceBuilder({ id: 'gitops-two-axes', title: L('Synced is not Healthy', 'Synced không có nghĩa là Healthy'), nodes: [NODES.dev, NODES.git, NODES.argocd, NODES.cluster], links: LINKS.filter((link) => link.a !== 'ci'), lanes: LANES.filter((lane) => lane !== 'ci') });

  t.phase(L('A bad release', 'Một bản phát hành lỗi'));
  const badCommit = commitTo(deploy, 'checkout prod: 1.8.1', 'Linh', at(22, 15, 0), setTag('prod', '1.8.1'));
  t.hop('dev', 'git', {
    duration: 600,
    title: L('Merge: 1.8.1 straight to production', 'Merge: 1.8.1 thẳng lên production'),
    detail: L('It was an urgent fix, so nobody waited for staging. This image exits at startup because a required variable is missing.', 'Đây là bản sửa gấp, nên không ai chờ staging. Image này thoát ngay lúc khởi động vì thiếu một biến môi trường bắt buộc.'),
    state: [showPanel(deploy, badCommit)],
  });
  const bad = revisionOf(deploy, 'prod');
  reconcile(prod, bad, at(22, 15, 1));
  t.hop('argocd', 'cluster', {
    duration: 700,
    title: L('Synced, Progressing', 'Synced, Progressing'),
    detail: L('The sync operation has succeeded: every manifest was applied. That is all a sync promises. Whether the new pods work is a different question, and the answer takes time.', 'Thao tác sync đã thành công: mọi manifest đã được apply. Đó là tất cả những gì sync hứa hẹn. Pod mới có chạy được hay không là câu hỏi khác, và câu trả lời cần thời gian.'),
    state: [getPanel(prod, bad)],
  });
  settle(prod, BROKEN);
  t.hop('cluster', 'argocd', {
    duration: 3000,
    wait: 600_000,
    status: 'error',
    title: L('Ten minutes later: Synced, Degraded', 'Mười phút sau: Synced, Degraded'),
    detail: L(
      'The new pods crash-loop, but health stays `Progressing` until the Deployment passes `progressDeadlineSeconds`, 600 by default. The cluster matches Git perfectly, and Git is wrong. The old pods still serve, because the rolling update never got a Ready replacement.',
      'Các pod mới crash-loop, nhưng health vẫn là `Progressing` cho tới khi Deployment vượt `progressDeadlineSeconds`, mặc định 600. Cluster khớp Git hoàn hảo, và chính Git mới sai. Pod cũ vẫn phục vụ, vì rolling update chưa lần nào có được pod thay thế ở trạng thái Ready.',
    ),
    state: [getPanel(prod, bad)],
  });

  t.phase(L('Rolling back in the tool', 'Rollback trong công cụ'));
  const goodId = prod.history.find((entry) => entry.sha === good.sha)?.id ?? 0;
  const command = `argocd app rollback ${prod.name} ${goodId}`;
  const refused = rollback(prod, good, at(22, 15, 13));
  t.hop('dev', 'argocd', {
    duration: 200,
    status: 'dropped',
    title: same(command),
    detail: L('Refused. A rollback is a sync to an older commit, and automated sync would go straight back to the tip of `main`. Argo CD will not start a fight with itself.', 'Bị từ chối. Rollback là một lần sync về commit cũ hơn, và automated sync sẽ lập tức quay lại đỉnh `main`. Argo CD không bắt đầu một cuộc giằng co với chính nó.'),
    state: [historyPanel(prod), terminalPanel('dev', command, refused.lines, 'rollback')],
  });
  prod.automated = undefined;
  rollback(prod, good, at(22, 15, 15));
  settle(prod, BROKEN);
  t.hop('dev', 'argocd', {
    duration: 300,
    status: 'info',
    title: L('--sync-policy manual, then rollback: OutOfSync, Healthy', '--sync-policy manual rồi rollback: OutOfSync, Healthy'),
    detail: L(
      'With automated sync off the rollback goes through and 1.8.0 is back. Now it is the other way round: production works, and it no longer matches Git. That is a pause, not a fix. Nothing anyone merges reaches production, and whoever turns automated sync back on deploys 1.8.1 again.',
      'Tắt automated sync thì rollback chạy được và 1.8.0 trở lại. Giờ tình thế đảo ngược: production chạy tốt, nhưng không còn khớp với Git. Đó là tạm dừng, không phải đã sửa. Không gì được merge còn tới được production, và ai bật lại automated sync là triển khai lại 1.8.1.',
    ),
    state: [getPanel(prod, bad), historyPanel(prod)],
  });

  t.phase(L('Rolling back in Git', 'Rollback trong Git'));
  const reverted = revertOn(deploy, badCommit.sha, 'Linh', at(22, 15, 25));
  t.hop('dev', 'git', {
    duration: 700,
    status: 'success',
    title: same(`git revert ${badCommit.sha}`),
    detail: L('A new commit that undoes the bad one, through the same pull request flow. History keeps both, with the reason in the message.', 'Một commit mới hoàn tác commit lỗi, đi qua đúng quy trình pull request. Lịch sử giữ cả hai, kèm lý do trong message.'),
    state: [terminalPanel('dev', `git revert --no-edit ${badCommit.sha}`, reverted.lines, 'revert')],
  });
  const fixed = revisionOf(deploy, 'prod');
  prod.automated = FULL;
  const quiet = reconcile(prod, fixed, at(22, 15, 26));
  t.hop('git', 'argocd', {
    duration: 300,
    status: 'success',
    title: L('Synced, Healthy, and automated again', 'Synced, Healthy, và lại tự động'),
    detail: L(
      'Git now renders what is already running, so the app is `Synced` without another rollout, and turning `automated` back on is safe. Had you reverted first, with automated sync still on, this would have been the whole recovery: one merge.',
      'Git giờ render ra đúng thứ đang chạy, nên ứng dụng `Synced` mà không cần thêm lần rollout nào, và bật lại `automated` là an toàn. Nếu bạn revert ngay từ đầu, khi automated sync vẫn bật, thì đây đã là toàn bộ việc khôi phục: một lần merge.',
    ),
    state: [logPanel(quiet.log ?? ''), getPanel(prod, fixed)],
  });

  const end = compare(prod, fixed);
  return t.build(
    {
      ok: end.status === 'Synced' && end.health === 'Healthy',
      code: 'reverted',
      summary: L('Sync status compares the cluster with Git; health says whether it works. The bad release was Synced and Degraded, the rollback OutOfSync and Healthy; only a commit made both green.', 'Trạng thái sync so cluster với Git; health cho biết nó có chạy được không. Bản phát hành lỗi thì Synced mà Degraded, bản rollback thì Healthy mà OutOfSync; chỉ một commit mới đưa cả hai về xanh.'),
    },
    { tag: tagOf(deployment(prod, APP)), sync: end.status, health: end.health, refused: !refused.ok },
  );
}
