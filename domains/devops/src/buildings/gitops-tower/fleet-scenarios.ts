import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace, type TraceBuilder, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminalPanel } from '../cluster-harbor/kube';
import { AFTER, FLEET, fleetYaml, MOVED, reconcileFleet, runningFleet, runSync, type Fleet, type FleetChange, type SyncItem, type SyncRun } from './fleet';

/**
 * Three syncs above the level of one manifest: a migration in the right
 * order, a hook that waits for something that comes after it, and a
 * generator that stops seeing two directories. Everything is computed in
 * `fleet.ts`.
 */

export const FLEET_NODES: TraceNode[] = [
  { id: 'team', kind: 'user', label: L('Team', 'Đội phát triển'), caption: L('pull requests', 'pull request'), position: { x: 0, y: 0 } },
  { id: 'git', kind: 'storage', label: L('Deploy repository', 'Kho deploy'), caption: 'shop/deploy.git', position: { x: 220, y: 0 } },
  { id: 'appset', kind: 'process', label: L('ApplicationSet controller', 'ApplicationSet controller'), caption: L('writes Applications', 'ghi các Application'), position: { x: 450, y: -110 } },
  { id: 'argocd', kind: 'process', label: L('Application controller', 'Application controller'), caption: L('syncs and deletes', 'sync và xoá'), position: { x: 450, y: 90 } },
  { id: 'cluster', kind: 'server', label: L('Production cluster', 'Cluster production'), caption: 'namespace shop', position: { x: 700, y: 90 } },
];
export const FLEET_LINKS: TraceLink[] = [
  { id: 'team-git', a: 'team', b: 'git', label: L('merge', 'merge') },
  { id: 'git-appset', a: 'git', b: 'appset', label: L('directories', 'thư mục') },
  { id: 'git-argocd', a: 'git', b: 'argocd', label: L('manifests', 'manifest') },
  { id: 'appset-argocd', a: 'appset', b: 'argocd', label: 'Application', logical: true },
  { id: 'argocd-cluster', a: 'argocd', b: 'cluster', label: 'apply, delete' },
  { id: 'team-argocd', a: 'team', b: 'argocd', label: 'argocd CLI' },
];

export function fleetTrace(id: string, title: LocalizedText): TraceBuilder {
  return traceBuilder({ id: `gitops-fleet-${id}`, title, nodes: FLEET_NODES, links: FLEET_LINKS, lanes: ['team', 'git', 'appset', 'argocd', 'cluster'] });
}

export function syncPanel(run: SyncRun): StatePanel {
  const status: Record<SyncRun['rows'][number]['status'], Label> = { Healthy: 'Healthy', Failed: L('failed', 'thất bại'), waiting: L('waiting, no limit', 'đang chờ, không giới hạn') };
  return {
    id: 'operation',
    nodeId: 'argocd',
    title: L('The sync operation', 'Lượt sync'),
    columns: [L('phase', 'giai đoạn'), 'wave', 'resource', L('from', 'từ'), L('to', 'tới'), L('result', 'kết quả')],
    rows: run.rows.map((row) => [row.phase, String(row.wave), `${row.kind}/${row.name}`, `${row.start} s`, row.end === undefined ? '…' : `${row.end} s`, status[row.status]]),
  };
}

export function fleetPanel(fleet: Fleet, id = 'fleet'): StatePanel {
  const names = [...new Set([...fleet.apps.map((app) => app.name), ...fleet.workloads.map((workload) => workload.name)])].sort();
  return {
    id,
    nodeId: 'cluster',
    title: L('Applications and what runs', 'Các Application và thứ đang chạy'),
    columns: ['Application', L('path', 'đường dẫn'), L('running objects', 'object đang chạy')],
    rows: names.map((name): Label[] => {
      const app = fleet.apps.find((one) => one.name === name);
      const live = fleet.workloads.filter((workload) => workload.name === name).map((workload) => workload.kind);
      return [app ? name : L(`${name} (no Application)`, `${name} (không có Application)`), app?.path ?? '-', live.length > 0 ? live.join(', ') : L('nothing', 'không có gì')];
    }),
  };
}

export const listOf = (change: FleetChange) => change.deletedWorkloads.map((workload) => `${workload.kind}/${workload.name}`).join(', ');

// --- Items of the checkout release ---------------------------------------------------------------

export const MIGRATE: SyncItem = { kind: 'Job', name: 'checkout-migrate', phase: 'PreSync', wave: 0, readyS: 25 };
export const ROLLOUT: SyncItem = { kind: 'Deployment', name: 'checkout-api', phase: 'Sync', wave: 1, readyS: 40 };
export const SECRET: SyncItem = { kind: 'ExternalSecret', name: 'orders-db', phase: 'Sync', wave: 0, readyS: 3 };
const SMOKE: SyncItem = { kind: 'Job', name: 'checkout-smoke', phase: 'PostSync', wave: 0, readyS: 12 };

/** Secret, migration and rollout as three waves of one phase, then a smoke test. */
export function inOrder(): Trace {
  const run = runSync([{ ...SECRET, wave: -2 }, { ...MIGRATE, phase: 'Sync', wave: -1, needs: SECRET.name }, { ...ROLLOUT, wave: 0 }, SMOKE]);
  const at = (name: string) => run.rows.find((row) => row.name === name)?.start ?? 0;
  const t = fleetTrace('order', L('Phases and waves, in order', 'Phase và wave, đúng thứ tự'));
  t.phase(L('Release 1.9.0', 'Bản phát hành 1.9.0'));
  t.hop('team', 'git', { duration: 1000, title: L('Merge: new image, new column', 'Merge: image mới, cột mới'), detail: L('The new version reads a column that does not exist yet, so the migration must be finished before the first new pod starts.', 'Phiên bản mới đọc một cột chưa tồn tại, nên migration phải xong trước khi pod mới đầu tiên khởi động.') });
  t.hop('git', 'argocd', { duration: 1000, title: L('Order: phase, wave, kind, name', 'Thứ tự: phase, wave, kind, tên'), detail: L('Argo CD sorts all resources before it applies the first one. The lowest wave goes first, and negative numbers are allowed.', 'Argo CD sắp xếp mọi resource trước khi apply cái đầu tiên. Wave nhỏ nhất đi trước, và số âm cũng được phép.') });
  t.phase(same('Sync'));
  t.hop('argocd', 'cluster', { duration: 3000, title: L('Wave -2: the ExternalSecret', 'Wave -2: ExternalSecret'), detail: L('The operator fetches the password from the secret manager and creates the Secret. Healthy after 3 seconds.', 'Operator lấy mật khẩu từ trình quản lý secret và tạo Secret. Healthy sau 3 giây.') });
  t.hop('argocd', 'cluster', { duration: 25_000, title: L(`Wave -1, from second ${at(MIGRATE.name)}: the migration`, `Wave -1, từ giây ${at(MIGRATE.name)}: migration`), detail: L('A hook Job of the phase Sync. It finds its password and adds the column. The old version ignores the new column and keeps serving.', 'Một Job hook thuộc phase Sync. Nó tìm thấy mật khẩu và thêm cột. Phiên bản cũ bỏ qua cột mới và vẫn phục vụ.') });
  t.hop('argocd', 'cluster', { duration: 40_000, title: L(`Wave 0, from second ${at(ROLLOUT.name)}: the Deployment`, `Wave 0, từ giây ${at(ROLLOUT.name)}: Deployment`), detail: L('Between waves Argo CD waits until everything applied so far is healthy, plus 2 seconds.', 'Giữa các wave, Argo CD chờ tới khi mọi thứ đã apply đều healthy, cộng thêm 2 giây.') });
  t.phase(same('PostSync'));
  t.hop('argocd', 'cluster', { duration: 12_000, status: 'success', title: L('A smoke test closes the release', 'Một smoke test khép lại bản phát hành'), detail: L('PostSync hooks run once all resources are healthy. If this Job fails, the operation is marked as failed, but nothing is rolled back.', 'Hook PostSync chạy khi mọi resource đã healthy. Nếu Job này thất bại, lượt sync bị đánh dấu là lỗi, nhưng không có gì được rollback.'), state: [syncPanel(run)] });
  return t.build({ ok: run.phase === 'Succeeded', code: 'in-order', summary: L(`Done after ${run.endedAt} seconds, and no pod ever met the wrong schema.`, `Xong sau ${run.endedAt} giây, và không pod nào gặp sai schema.`) }, { endedAt: run.endedAt ?? -1 });
}

/** The same Secret as an ordinary resource: PreSync waits for something that only Sync would create. */
export function hookWaits(): Trace {
  const run = runSync([{ ...MIGRATE, needs: SECRET.name }, SECRET, ROLLOUT, SMOKE]);
  const limited = runSync([{ ...MIGRATE, needs: SECRET.name, deadlineS: 300 }, SECRET, ROLLOUT, SMOKE]);
  const t = fleetTrace('stuck', L('A hook that waits forever', 'Một hook chờ mãi mãi'));
  t.phase(L('First sync of a new environment', 'Lượt sync đầu tiên của một môi trường mới'));
  t.hop('git', 'argocd', { duration: 1000, title: L('The migration is a PreSync hook here', 'Ở đây migration là một hook PreSync'), detail: L('The ExternalSecret is an ordinary resource, so it belongs to the phase Sync. In production nobody noticed: the Secret had existed for a year.', 'ExternalSecret là resource thường nên thuộc phase Sync. Ở production không ai nhận ra: Secret đã tồn tại cả năm nay.') });
  t.hop('argocd', 'cluster', { duration: 1000, title: L('PreSync: the migration Job is created', 'PreSync: Job migration được tạo'), detail: L('Its pod refers to the Secret `orders-db`, which does not exist here. The kubelet cannot start the container and keeps trying.', 'Pod của nó tham chiếu Secret `orders-db`, thứ không tồn tại ở đây. Kubelet không khởi động được container và cứ thử lại.'), state: [syncPanel(run)] });
  t.local('argocd', { duration: 3_600_000, status: 'error', title: L('One hour later: Running', 'Một giờ sau: Running'), detail: L('The Job has not failed, because its container never ran. Argo CD has no time limit for a sync by default. The Secret would be created in the next phase, and the next phase waits for this one.', 'Job chưa thất bại, vì container của nó chưa từng chạy. Mặc định Argo CD không giới hạn thời gian cho một lượt sync. Secret sẽ được tạo ở phase kế tiếp, còn phase kế tiếp đang chờ phase này.'), state: [terminalPanel('argocd', 'argocd app get checkout-qa --show-operation', [`Phase:              ${run.phase}`, `Message:            ${run.message}`])] });
  t.phase(L('The fix does not arrive', 'Bản sửa không tới nơi'));
  t.hop('team', 'git', { duration: 1000, title: L('Merge: the migration moves behind the Secret', 'Merge: migration được dời ra sau Secret'), detail: L('Correct, but the running operation belongs to the old commit, and automated sync does not start a second one next to it.', 'Đúng rồi, nhưng lượt sync đang chạy thuộc về commit cũ, và automated sync không khởi động lượt thứ hai song song với nó.') });
  t.hop('team', 'argocd', { duration: 1000, status: 'success', title: same('argocd app terminate-op checkout-qa'), detail: L(`Now the new commit can be synced. With \`activeDeadlineSeconds: 300\` on the Job the operation would have ended by itself after ${limited.endedAt} seconds, as failed, where an alert can see it.`, `Giờ commit mới mới được sync. Nếu Job có \`activeDeadlineSeconds: 300\`, lượt sync đã tự kết thúc sau ${limited.endedAt} giây với trạng thái lỗi, nơi cảnh báo nhìn thấy được.`), state: [syncPanel(limited)] });
  return t.build({ ok: false, code: 'hook-stuck', summary: L('A PreSync hook must not need anything from its own Application, and every hook needs a deadline.', 'Hook PreSync không được cần tới thứ gì trong chính Application của nó, và hook nào cũng cần một thời hạn.') }, { phase: run.phase, limited: limited.phase });
}

/** Two directories move one level down, out of sight of `apps/*`. */
export function entriesVanish(): Trace {
  const fleet = runningFleet();
  const before = fleetPanel(fleet, 'before');
  const change = reconcileFleet(fleet, FLEET, AFTER);
  const t = fleetTrace('vanish', L('Two directories move', 'Hai thư mục dời chỗ'));
  t.phase(L('Four services, one ApplicationSet', 'Bốn service, một ApplicationSet'));
  t.hop('git', 'appset', { duration: 1000, title: L('The generator lists apps/*', 'Generator liệt kê apps/*'), detail: L('Every directory becomes an Application. Nobody has to write one by hand any more.', 'Mỗi thư mục trở thành một Application. Không ai còn phải viết tay nữa.'), state: [terminalPanel('appset', 'cat shop-prod.yaml', fleetYaml(FLEET)), before] });
  t.phase(L('A tidy-up', 'Một lần dọn dẹp'));
  t.hop('team', 'git', { duration: 1000, title: L('Merge: search and recommend move to apps/discovery', 'Merge: search và recommend dời vào apps/discovery'), detail: L('A pure rename. Not one line of any manifest changes, and the review says so.', 'Chỉ là đổi tên. Không một dòng nào trong manifest thay đổi, và lượt review cũng ghi như vậy.') });
  t.hop('git', 'appset', { duration: 1000, status: 'error', title: L('apps/* stands for exactly one level', 'apps/* chỉ khớp đúng một cấp'), detail: L(`\`${MOVED.join('` and `')}\` are no longer matched. Instead there is \`apps/discovery\`, which holds two directories and no manifests.`, `\`${MOVED.join('` và `')}\` không còn được khớp. Thay vào đó là \`apps/discovery\`, thứ chứa hai thư mục mà không có manifest nào.`) });
  t.hop('appset', 'argocd', { duration: 1000, status: 'error', title: L(`Delete ${change.deletedApps.length} Applications, create ${change.created.length}`, `Xoá ${change.deletedApps.length} Application, tạo ${change.created.length}`), detail: L('With the default policy `sync`, the list of Applications follows the generator in both directions.', 'Với policy mặc định `sync`, danh sách Application đi theo generator ở cả hai chiều.') });
  t.hop('argocd', 'cluster', { duration: 5000, status: 'error', title: L('The finalizer deletes what they deployed', 'Finalizer xoá những gì chúng đã deploy'), detail: L(`\`resources-finalizer.argocd.argoproj.io\` turns the deletion of an Application into the deletion of its objects: ${listOf(change)}. This is not pruning, so \`prune: false\` would not have helped.`, `\`resources-finalizer.argocd.argoproj.io\` biến việc xoá một Application thành xoá luôn các object của nó: ${listOf(change)}. Đây không phải prune, nên \`prune: false\` cũng không cứu được.`), state: [fleetPanel(fleet, 'after')] });
  return t.build({ ok: false, code: 'apps-deleted', summary: L('A rename in Git switched off two services and deleted the volume with the search index. Every controller did what it was told.', 'Một lần đổi tên trong Git đã tắt hai service và xoá volume chứa chỉ mục tìm kiếm. Controller nào cũng làm đúng điều được bảo.') }, { deleted: change.deletedWorkloads.length, broken: change.broken.length });
}
