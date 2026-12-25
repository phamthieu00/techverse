import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { shell, table, terminalPanel } from '../cluster-harbor/kube';
import { AFTER, BEFORE, FLEET, fleetYaml, generate, MOVED, reconcileFleet, runningFleet, type Fleet, type FleetChange, type FleetSpec, type Repo } from './fleet';
import { fleetPanel, fleetTrace, listOf } from './fleet-scenarios';

/**
 * Challenge: a rename in the deploy repository deleted two services. It was
 * reverted and the volume restored; now the move is to be made again. Each fix
 * changes the ApplicationSet, and the same commit is replayed through `fleet.ts`.
 */

const SERVICES = Object.keys(BEFORE).length;

function play(spec: FleetSpec): { fleet: Fleet; change: FleetChange; lost: string[]; unmanaged: string[] } {
  const fleet = runningFleet();
  const change = reconcileFleet(fleet, spec, AFTER);
  const names = Object.keys(AFTER).map((path) => path.split('/').at(-1) ?? path);
  return {
    fleet,
    change,
    lost: [...new Set(change.deletedWorkloads.map((workload) => workload.name))].sort(),
    unmanaged: names.filter((name) => !fleet.apps.some((app) => app.name === name && !change.broken.includes(name))).sort(),
  };
}

function replay(id: string, spec: FleetSpec, fix?: { title: LocalizedText; detail: LocalizedText }): Trace {
  const t = fleetTrace(`vanished-${id}`, L('Moving search and recommend', 'Dời search và recommend'));
  if (fix) {
    t.phase(L('Your fix', 'Cách sửa của bạn'));
    t.local('appset', { duration: 1000, ...fix, state: [terminalPanel('appset', 'cat shop-prod.yaml', fleetYaml(spec))] });
  }
  const { fleet, change, lost, unmanaged } = play(spec);
  t.phase(L('The move', 'Lần dời chỗ'));
  t.hop('team', 'git', { duration: 1000, title: same('git mv apps/{search,recommend} apps/discovery/'), detail: L('No manifest changes, only where two of them live.', 'Không manifest nào thay đổi, chỉ đổi chỗ ở của hai trong số đó.') });
  t.hop('git', 'appset', { duration: 1000, title: L('The generator runs again', 'Generator chạy lại'), detail: L(`It now finds: ${generate(spec.directories, AFTER).map((app) => `\`${app.path}\``).join(', ')}.`, `Giờ nó tìm thấy: ${generate(spec.directories, AFTER).map((app) => `\`${app.path}\``).join(', ')}.`) });
  t.hop('appset', 'argocd', { duration: 1000, status: change.deletedApps.length > 0 ? 'error' : 'info', title: L(`Applications: ${change.deletedApps.length} deleted, ${change.created.length} created, ${change.moved.length} moved`, `Application: xoá ${change.deletedApps.length}, tạo ${change.created.length}, dời ${change.moved.length}`), detail: change.broken.length > 0 ? L(`Without anything to render: ${change.broken.map((name) => `\`${name}\``).join(', ')}.`, `Không có gì để render: ${change.broken.map((name) => `\`${name}\``).join(', ')}.`) : L('Every Application has a directory with manifests.', 'Application nào cũng có thư mục chứa manifest.') });
  const ok = lost.length === 0 && unmanaged.length === 0;
  t.hop('argocd', 'cluster', {
    duration: 5000,
    status: ok ? 'success' : 'error',
    title: lost.length > 0 ? L(`${change.deletedWorkloads.length} objects deleted`, `${change.deletedWorkloads.length} object bị xoá`) : unmanaged.length > 0 ? L(`${unmanaged.length} services are frozen`, `${unmanaged.length} service bị đóng băng`) : L('Nothing is interrupted', 'Không có gì bị gián đoạn'),
    detail: lost.length > 0 ? L(listOf(change), listOf(change)) : unmanaged.length > 0 ? L('They run, but no Application renders their manifests any more, so the next release for them does nothing.', 'Chúng vẫn chạy, nhưng không Application nào còn render manifest của chúng, nên bản phát hành kế tiếp không có tác dụng.') : L('The Applications kept their names and got a new path. For the cluster nothing changed at all.', 'Các Application giữ nguyên tên và nhận đường dẫn mới. Với cluster thì không có gì thay đổi.'),
    state: [fleetPanel(fleet)],
  });
  return t.build(
    { ok, code: ok ? 'moved' : lost.length > 0 ? 'services-deleted' : 'services-frozen', summary: ok ? L(`All ${SERVICES} services run and follow Git from where they live now.`, `Cả ${SERVICES} service đều chạy và theo Git từ chỗ ở mới.`) : lost.length > 0 ? L(`Down: ${lost.join(', ')}.`, `Đã sập: ${lost.join(', ')}.`) : L(`Running without a working Application: ${unmanaged.join(', ')}.`, `Đang chạy mà không có Application hoạt động: ${unmanaged.join(', ')}.`) },
    { lost: lost.length, unmanaged: unmanaged.length },
  );
}

// --- Diagnostics ------------------------------------------------------------------------------

const incident = () => play(FLEET);
/** A directory without manifests renders to nothing, so even `discovery` is Synced. */
const APPS_COMMAND = "kubectl get applications -n argocd -o custom-columns='NAME:.metadata.name,SYNC:.status.sync.status,PATH:.spec.source.path'";
const FINALIZER_COMMAND = "kubectl get applications -n argocd -o custom-columns='NAME:.metadata.name,OWNER:.metadata.ownerReferences[0].name,FINALIZERS:.metadata.finalizers'";

function treeOf(repo: Repo): string[] {
  return Object.keys(repo).sort().map((path) => `${path}/kustomization.yaml`);
}

type Fix = 'no-prune' | 'keep-apps' | 'preserve' | 'deeper' | 'both-levels';
const FIXES: Record<Fix, { spec: FleetSpec; title: LocalizedText; detail: LocalizedText; feedback: LocalizedText }> = {
  'no-prune': {
    spec: FLEET,
    title: L('prune: false in the template', 'prune: false trong template'),
    detail: L('Automated sync no longer deletes objects that disappear from an Application.', 'Automated sync không còn xoá object biến mất khỏi một Application.'),
    feedback: L('Pruning works inside an Application that exists: one manifest is gone, one object is deleted. Here the Applications themselves were deleted, and their finalizer removes everything they ever deployed. `prune` is not asked.', 'Prune hoạt động bên trong một Application còn tồn tại: mất một manifest thì xoá một object. Ở đây chính Application bị xoá, và finalizer của nó gỡ mọi thứ nó từng deploy. Không ai hỏi tới `prune`.'),
  },
  'keep-apps': {
    spec: { ...FLEET, applicationsSync: 'create-update' },
    title: same('applicationsSync: create-update'),
    detail: L('The controller may create and update Applications, but not delete them.', 'Controller được tạo và cập nhật Application, nhưng không được xoá.'),
    feedback: L('Nothing goes down, and that makes it a good brake for a fleet you do not fully trust. But the two Applications still point at `apps/search` and `apps/recommend`, which no longer exist. The services run on, frozen. A real retirement would now have to be done by hand, too.', 'Không có gì sập, nên đây là một cái phanh tốt cho một hạm đội mà bạn chưa hoàn toàn tin. Nhưng hai Application vẫn trỏ vào `apps/search` và `apps/recommend`, những nơi không còn tồn tại. Service vẫn chạy, nhưng bị đóng băng. Từ giờ việc cho nghỉ thật sự cũng phải làm bằng tay.'),
  },
  preserve: {
    spec: { ...FLEET, preserve: true },
    title: same('preserveResourcesOnDeletion: true'),
    detail: L('Generated Applications lose their finalizer.', 'Các Application được sinh ra không còn finalizer.'),
    feedback: L('The Applications are deleted and their pods survive as orphans. No outage, and nobody left who would update them, notice drift or show their health.', 'Application bị xoá còn pod sống sót như những đứa trẻ mồ côi. Không có sự cố, nhưng cũng không còn ai cập nhật, phát hiện drift hay hiển thị health của chúng.'),
  },
  deeper: {
    spec: { ...FLEET, directories: [{ path: 'apps/*/*' }] },
    title: same('path: apps/*/*'),
    detail: L('The pattern now matches the new, deeper place.', 'Mẫu giờ khớp với chỗ mới, sâu hơn một cấp.'),
    feedback: L('Now the generator finds the two that moved and loses the two that stayed. The outage changes its address: checkout is down.', 'Giờ generator tìm thấy hai service đã dời và đánh mất hai service ở lại. Sự cố chỉ đổi địa chỉ: checkout đã sập.'),
  },
  'both-levels': {
    spec: { ...FLEET, directories: [{ path: 'apps/*' }, { path: 'apps/discovery', exclude: true }, { path: 'apps/discovery/*' }] },
    title: L('Both levels, in the same commit as the move', 'Cả hai cấp, trong cùng commit với lần dời chỗ'),
    detail: L('`apps/*` without `apps/discovery`, plus `apps/discovery/*`.', '`apps/*` trừ `apps/discovery`, cộng thêm `apps/discovery/*`.'),
    feedback: L('Fixed. The name comes from the last part of the path, so it is still `search`. The controller finds an Application with that name and changes its path. The objects in the cluster are the same ones as before.', 'Đã sửa xong. Tên lấy từ phần cuối của đường dẫn nên vẫn là `search`. Controller thấy đã có Application mang tên đó và chỉ đổi đường dẫn của nó. Các object trong cluster vẫn là những object cũ.'),
  },
};

export const vanishedApps: ChallengeDefinition = {
  brief: L(
    'The team that owns **search** and **recommend** moved both into `apps/discovery/`. The pull request showed renamed files and nothing else. One minute after the merge both services were gone from production, and the volume with the search index with them. The commit was reverted and the index rebuilt overnight. The team still wants its directory. You look after the ApplicationSet.',
    'Đội phụ trách **search** và **recommend** đã dời cả hai vào `apps/discovery/`. Pull request chỉ cho thấy các file được đổi tên, không có gì khác. Một phút sau khi merge, cả hai service biến mất khỏi production, kéo theo volume chứa chỉ mục tìm kiếm. Commit được revert và chỉ mục được dựng lại suốt đêm. Đội vẫn muốn có thư mục của mình. Bạn là người trông coi ApplicationSet.',
  ),
  objective: L(`The move is merged again. All ${SERVICES} services keep running without a deleted object, and each has an Application that renders its manifests.`, `Lần dời chỗ được merge lại. Cả ${SERVICES} service vẫn chạy, không object nào bị xoá, và mỗi service có một Application render được manifest của nó.`),
  symptom: () => replay('symptom', FLEET),
  diagnostics: [
    { id: 'appset', label: L('The ApplicationSet', 'ApplicationSet'), command: 'cat argocd/shop-prod.yaml', run: () => shell('cat argocd/shop-prod.yaml', fleetYaml(FLEET)) },
    { id: 'apps', label: L('Applications after the merge', 'Các Application sau khi merge'), command: APPS_COMMAND, run: () => shell(APPS_COMMAND, table([['NAME', 'SYNC', 'PATH'], ...incident().fleet.apps.map((app) => [app.name, 'Synced', app.path])])) },
    { id: 'tree', label: L('The repository, before and after', 'Kho mã, trước và sau'), command: 'git ls-tree -r --name-only', run: () => ['main~1', 'main'].map((rev, index) => shell(`git ls-tree -r --name-only ${rev} apps | grep kustomization`, treeOf(index === 0 ? BEFORE : AFTER))).join('\n\n') },
    { id: 'finalizer', label: L('What happens when an Application is deleted', 'Điều gì xảy ra khi một Application bị xoá'), command: FINALIZER_COMMAND, run: () => shell(FINALIZER_COMMAND, table([['NAME', 'OWNER', 'FINALIZERS'], ...incident().fleet.apps.map((app) => [app.name, 'shop-prod', '[resources-finalizer.argocd.argoproj.io]'])])) },
    { id: 'preview', label: L('What the generator would make of the moved files', 'Generator sẽ tạo ra gì từ các file đã dời'), command: "argocd appset create --dry-run argocd/shop-prod.yaml -o json | jq -r '.status.resources[].name'", run: () => shell("argocd appset create --dry-run argocd/shop-prod.yaml -o json | jq -r '.status.resources[].name'", generate(FLEET.directories, AFTER).map((app) => app.name)) },
    { id: 'workloads', label: L('What runs in the namespace', 'Thứ đang chạy trong namespace'), command: 'kubectl get deploy,pvc -n shop -o name', run: () => shell('kubectl get deploy,pvc -n shop -o name', incident().fleet.workloads.map((workload) => (workload.kind === 'Deployment' ? `deployment.apps/${workload.name}` : `persistentvolumeclaim/${workload.name}`))) },
  ],
  fixes: [
    { id: 'no-prune', label: L('Set prune: false in the Application template', 'Đặt prune: false trong template của Application') },
    { id: 'deeper', label: L('Change the pattern from apps/* to apps/*/*', 'Đổi mẫu từ apps/* thành apps/*/*') },
    { id: 'keep-apps', label: L('Set applicationsSync: create-update', 'Đặt applicationsSync: create-update') },
    { id: 'both-levels', label: L('Match apps/* except apps/discovery, plus apps/discovery/*', 'Khớp apps/* trừ apps/discovery, cộng thêm apps/discovery/*') },
    { id: 'preserve', label: L('Set preserveResourcesOnDeletion: true', 'Đặt preserveResourcesOnDeletion: true') },
  ],
  attempt(fixId) {
    if (!(fixId in FIXES)) return { solved: false, trace: replay('none', FLEET), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    const { spec, title, detail, feedback } = FIXES[fixId as Fix];
    const trace = replay(fixId, spec, { title, detail });
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Nobody deleted a manifest. Compare the list of Applications with the list of directories: who writes the first list?', 'Không ai xoá manifest nào. Hãy so danh sách Application với danh sách thư mục: ai viết ra danh sách thứ nhất?'),
    L(`Why is there an Application called \`discovery\`, and none for ${MOVED.join(' and ')}? Think about what \`*\` stands for in a path.`, `Vì sao có một Application tên \`discovery\`, mà không có cái nào cho ${MOVED.join(' và ')}? Hãy nghĩ xem \`*\` đại diện cho gì trong một đường dẫn.`),
    L('Some settings only soften the fall. The goal is that the Applications never disappear from the list, and that they point to where the files are.', 'Vài thiết lập chỉ làm cú ngã êm hơn. Mục tiêu là các Application không bao giờ biến khỏi danh sách, và chúng trỏ đúng nơi có file.'),
  ],
  solution: L(
    'A git generator with `apps/*` matches exactly one level, like `*` in a shell. After the move `apps/search` was gone, and `apps/discovery` was a new directory without manifests. The ApplicationSet controller keeps the list of Applications equal to the output of the generator, so it **deleted** two of them. Generated Applications carry the finalizer `resources-finalizer.argocd.argoproj.io`, which deletes everything they deployed, volumes included. The move is harmless when the generator is changed **in the same commit** and the **names stay the same**: then the controller only updates the path. For next time: let CI run `argocd appset create --dry-run` with `revision` set to the pull request branch, and print which Applications a pull request adds and removes, protect volumes that matter with `Prune=false,Delete=false` in `argocd.argoproj.io/sync-options`, and treat every edit of a generator or a name template like a change to production, because that is what it is.',
    'Git generator với `apps/*` khớp đúng một cấp, giống `*` trong shell. Sau khi dời, `apps/search` không còn, còn `apps/discovery` là một thư mục mới không có manifest. ApplicationSet controller giữ cho danh sách Application luôn bằng đầu ra của generator, nên nó đã **xoá** hai cái. Application được sinh ra mang finalizer `resources-finalizer.argocd.argoproj.io`, thứ xoá mọi thứ chúng đã deploy, kể cả volume. Lần dời chỗ trở nên vô hại khi generator được sửa **trong cùng commit** và **tên giữ nguyên**: khi đó controller chỉ cập nhật đường dẫn. Cho lần sau: để CI chạy `argocd appset create --dry-run` với `revision` là nhánh của pull request, và in ra pull request thêm, bớt những Application nào, bảo vệ các volume quan trọng bằng `Prune=false,Delete=false` trong `argocd.argoproj.io/sync-options`, và coi mọi lần sửa generator hay mẫu đặt tên như một thay đổi trên production, vì đúng là như vậy.',
  ),
};
