import { L } from '@techverse/i18n';
import { type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { AFTER, FLEET, generate, reconcileFleet, runningFleet, runSync, type FleetSpec, type SyncRun } from './fleet';
import { fleetPanel, fleetTrace, MIGRATE, ROLLOUT, SECRET, syncPanel } from './fleet-scenarios';

/**
 * Lab: half a year with one ApplicationSet. An accident in the repository, a
 * service that really should go, a cluster that is rebuilt, a team that
 * reaches too far and a migration that hangs.
 */

type Secrets = 'plain' | 'sealed' | 'external';
type Vanish = 'sync' | 'create-update' | 'preserve';
type Migration = 'none' | 'presync' | 'deadline';
interface Setup {
  secrets: Secrets;
  vanish: Vanish;
  preview: boolean;
  project: 'default' | 'team';
  migration: Migration;
}

function read(config: LabConfig): Setup {
  const pick = <T extends string>(value: unknown, all: readonly T[]): T => all.find((one) => one === value) ?? (all[0] as T);
  return {
    secrets: pick(config.secrets, ['plain', 'sealed', 'external']),
    vanish: pick(config.vanish, ['sync', 'create-update', 'preserve']),
    preview: config.preview === true,
    project: pick(config.project, ['default', 'team']),
    migration: pick(config.migration, ['none', 'presync', 'deadline']),
  };
}

const specOf = (setup: Setup): FleetSpec => ({ ...FLEET, applicationsSync: setup.vanish === 'create-update' ? 'create-update' : 'sync', preserve: setup.vanish === 'preserve' });

/** The rename that hides two directories. The preview lists "2 Applications deleted" in the pull request, and the team fixes the pattern first. */
function rename(setup: Setup) {
  const spec = specOf(setup);
  const fleet = runningFleet(spec);
  const visible = setup.preview ? { ...spec, directories: [{ path: 'apps/*' }, { path: 'apps/discovery', exclude: true }, { path: 'apps/discovery/*' }] } : spec;
  const change = reconcileFleet(fleet, visible, AFTER);
  // A service is lost if it was deleted, or if no Application can update it any more.
  const unmanaged = ['search', 'recommend'].filter((name) => !fleet.apps.some((app) => app.name === name && !change.broken.includes(name)));
  return { fleet, change, unmanaged };
}

/** The catalog is switched off for good: its directory is deleted, on purpose and with approval. */
function retire(setup: Setup) {
  const fleet = runningFleet(specOf(setup));
  const repo = Object.fromEntries(Object.entries({ 'apps/checkout': { volume: false }, 'apps/search': { volume: true }, 'apps/recommend': { volume: false } }));
  reconcileFleet(fleet, specOf(setup), repo);
  return { fleet, gone: !fleet.workloads.some((workload) => workload.name === 'catalog') };
}

/** A release whose migration hangs on a table lock, followed by an urgent fix. */
function hangingMigration(setup: Setup): { run: SyncRun; early: boolean; blocked: boolean } {
  const items = setup.migration === 'none' ? [{ ...ROLLOUT, wave: 0 }] : [{ ...MIGRATE, readyS: Number.POSITIVE_INFINITY, ...(setup.migration === 'deadline' ? { deadlineS: 300 } : {}) }, { ...SECRET }, ROLLOUT];
  const run = runSync(items);
  return { run, early: setup.migration === 'none', blocked: run.phase === 'Running' };
}

export const safeFleetLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('No password is readable in Git, a rebuilt cluster comes up by itself, a rename takes nothing down, a retired service is really gone, no team can reach Argo CD itself, and a stuck migration blocks nobody for long.', 'Không mật khẩu nào đọc được trong Git, cluster dựng lại tự chạy lên, một lần đổi tên không làm gì sập, service đã cho nghỉ thì biến mất thật, không đội nào với tới được chính Argo CD, và một migration bị kẹt không chặn ai quá lâu.'),
  brief: L(
    'One ApplicationSet creates an Application for each directory in `apps/*`. In the next six months: somebody **moves two services** into a subdirectory. The catalog is **retired**: its directory is deleted, with everybody\'s approval, and it should stop costing money. The staging cluster is **rebuilt from nothing**, and nobody has a backup of what lived only inside it. A team merges a manifest that would change the **RBAC settings of Argo CD**. And a **migration hangs** behind a table lock on the evening when an urgent fix has to go out. Set the fleet up once, so that it survives all five.',
    'Một ApplicationSet tạo một Application cho mỗi thư mục trong `apps/*`. Trong sáu tháng tới: có người **dời hai service** vào một thư mục con. Catalog được **cho nghỉ**: thư mục của nó bị xoá, mọi người đều duyệt, và nó phải thôi tốn tiền. Cluster staging được **dựng lại từ con số không**, và không ai có bản sao lưu của những gì chỉ nằm bên trong nó. Một đội merge một manifest có thể đổi **thiết lập RBAC của Argo CD**. Và một **migration bị treo** sau một khoá bảng đúng buổi tối cần đưa bản sửa khẩn cấp ra. Hãy thiết lập một lần sao cho qua được cả năm chuyện.',
  ),
  params: [
    {
      id: 'secrets',
      kind: 'select',
      label: L('Database passwords', 'Mật khẩu database'),
      options: [
        { value: 'plain', label: L('Secret manifests in Git', 'Manifest Secret trong Git') },
        { value: 'sealed', label: L('SealedSecret, key only in the cluster', 'SealedSecret, khoá chỉ nằm trong cluster') },
        { value: 'external', label: L('ExternalSecret, value in a secret manager', 'ExternalSecret, giá trị nằm trong trình quản lý secret') },
      ],
      default: 'plain',
    },
    {
      id: 'vanish',
      kind: 'select',
      label: L('When a directory is no longer matched', 'Khi một thư mục không còn được khớp'),
      options: [
        { value: 'sync', label: L('Delete the Application and what it deployed (default)', 'Xoá Application và những gì nó đã deploy (mặc định)') },
        { value: 'create-update', label: L('Keep the Application (applicationsSync: create-update)', 'Giữ Application (applicationsSync: create-update)') },
        { value: 'preserve', label: L('Delete it, keep the workloads (preserveResourcesOnDeletion)', 'Xoá nó, giữ workload (preserveResourcesOnDeletion)') },
      ],
      default: 'sync',
    },
    { id: 'preview', kind: 'toggle', label: L('CI comments which Applications and objects a pull request adds, changes and deletes', 'CI bình luận pull request sẽ thêm, đổi và xoá những Application và object nào'), default: false },
    {
      id: 'project',
      kind: 'select',
      label: L('Project of the Applications', 'Project của các Application'),
      options: [
        { value: 'default', label: L('default: any repository, any namespace, any kind', 'default: mọi kho, mọi namespace, mọi kind') },
        { value: 'team', label: L('shop: this repository, namespace shop, no cluster-wide kinds', 'shop: kho này, namespace shop, không có kind cấp cluster') },
      ],
      default: 'default',
    },
    {
      id: 'migration',
      kind: 'select',
      label: L('Database migration', 'Migration database'),
      options: [
        { value: 'none', label: L('A Job next to the Deployment, same wave', 'Một Job cạnh Deployment, cùng wave') },
        { value: 'presync', label: L('PreSync hook', 'Hook PreSync') },
        { value: 'deadline', label: L('PreSync hook with activeDeadlineSeconds: 300', 'Hook PreSync kèm activeDeadlineSeconds: 300') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const moved = rename(setup);
    const retired = retire(setup);
    const hang = hangingMigration(setup);
    const readable = setup.secrets === 'plain';
    const rebuilt = setup.secrets !== 'sealed';
    const contained = setup.project === 'team';
    const lost = moved.change.deletedWorkloads.length;
    const renameOk = lost === 0 && moved.unmanaged.length === 0;
    const releaseOk = !hang.early && !hang.blocked;
    const ok = !readable && rebuilt && renameOk && retired.gone && contained && releaseOk;
    const status = (good: boolean) => (good ? 'success' : 'error');

    const t = fleetTrace('half-year', L('Half a year with one ApplicationSet', 'Nửa năm với một ApplicationSet'));
    t.phase(L('The rename', 'Lần đổi tên'));
    t.hop('team', 'git', { duration: 60_000, status: setup.preview ? 'success' : 'info', title: setup.preview ? L('The pull request says: 2 Applications deleted', 'Pull request ghi rõ: xoá 2 Application') : L('The pull request says: files renamed', 'Pull request ghi: đổi tên file'), detail: setup.preview ? L('CI renders the ApplicationSet before and after. The author adds `apps/discovery/*` to the generator in the same commit.', 'CI render ApplicationSet trước và sau. Tác giả thêm `apps/discovery/*` vào generator trong cùng commit.') : L(`\`apps/*\` now matches ${generate(FLEET.directories, AFTER).map((app) => `\`${app.name}\``).join(', ')}. Nobody looks at that list.`, `Giờ \`apps/*\` khớp với ${generate(FLEET.directories, AFTER).map((app) => `\`${app.name}\``).join(', ')}. Không ai nhìn vào danh sách đó.`) });
    t.hop('argocd', 'cluster', { duration: 10_000, status: status(renameOk), title: renameOk ? L('The Applications follow to the new path', 'Các Application đi theo sang đường dẫn mới') : lost > 0 ? L(`${lost} running objects are deleted`, `${lost} object đang chạy bị xoá`) : L('The services run, and nobody updates them', 'Service vẫn chạy, và không ai cập nhật chúng'), detail: renameOk ? L('Same names, new paths: an update, not a deletion.', 'Cùng tên, đường dẫn mới: là cập nhật, không phải xoá.') : lost > 0 ? L('Deployments, and the volume with the search index.', 'Các Deployment, và cả volume chứa chỉ mục tìm kiếm.') : L('No outage, which is worth something. But from today on every merge for these two services goes nowhere.', 'Không có sự cố, điều đó cũng đáng giá. Nhưng từ hôm nay, mọi lượt merge cho hai service này không đi tới đâu.'), state: [fleetPanel(moved.fleet, 'renamed')] });
    t.phase(L('The retirement', 'Cho nghỉ'));
    t.hop('argocd', 'cluster', { duration: 10_000, status: status(retired.gone), title: retired.gone ? L('The catalog is gone', 'Catalog đã biến mất') : L('The catalog still runs', 'Catalog vẫn đang chạy'), detail: retired.gone ? L('Its directory was deleted, and so were its Application and its pods.', 'Thư mục của nó bị xoá, Application và pod cũng vậy.') : L('The setting that protects against accidents also protects what should go. Somebody has to remember to delete it by hand.', 'Thiết lập bảo vệ khỏi tai nạn cũng bảo vệ luôn thứ cần ra đi. Phải có người nhớ để xoá tay.'), state: [fleetPanel(retired.fleet, 'retired')] });
    t.phase(L('The new staging cluster', 'Cluster staging mới'));
    t.hop('git', 'argocd', { duration: 60_000, status: status(rebuilt && !readable), title: readable ? L('It starts, and so would anybody else\'s', 'Nó chạy lên, và của ai khác cũng vậy') : rebuilt ? L('The operator fetches the passwords again', 'Operator lấy lại các mật khẩu') : L('No SealedSecret can be decrypted', 'Không giải mã được SealedSecret nào'), detail: readable ? L('The passwords are in Git in base64, which is an encoding and not a protection. Everyone with a clone has them, for ever.', 'Mật khẩu nằm trong Git dưới dạng base64, vốn là cách mã hoá ký tự chứ không phải bảo vệ. Ai có bản clone là có chúng, mãi mãi.') : rebuilt ? L('Git holds only names. The values live in the secret manager, which was not rebuilt.', 'Git chỉ giữ tên. Giá trị nằm trong trình quản lý secret, thứ không bị dựng lại.') : L('The private key existed only in the old cluster. All passwords have to be set and sealed again.', 'Khoá riêng chỉ tồn tại trong cluster cũ. Mọi mật khẩu phải được đặt lại rồi niêm phong lại.') });
    t.phase(L('One namespace too far', 'Với quá một namespace'));
    t.local('argocd', { duration: 1000, status: status(contained), title: contained ? L('The project refuses the manifest', 'Project từ chối manifest') : L('The ConfigMap argocd-rbac-cm is replaced', 'ConfigMap argocd-rbac-cm bị thay thế'), detail: contained ? L('The namespace `argocd` is not among its destinations. The sync fails with a clear message.', 'Namespace `argocd` không nằm trong các đích của nó. Lượt sync thất bại với thông báo rõ ràng.') : L('The project `default` allows everything, so write access to this repository is write access to Argo CD, and with it to every cluster it manages.', 'Project `default` cho phép mọi thứ, nên quyền ghi vào kho này là quyền ghi vào Argo CD, kéo theo mọi cluster nó quản lý.') });
    t.phase(L('The hanging migration', 'Migration bị treo'));
    t.hop('argocd', 'cluster', { duration: hang.blocked ? 7_200_000 : 300_000, status: status(releaseOk), title: hang.early ? L('New pods meet the old schema', 'Pod mới gặp schema cũ') : hang.blocked ? L('Two hours: Running', 'Hai giờ: Running') : L(`Failed after ${hang.run.endedAt} seconds, then the fix goes out`, `Thất bại sau ${hang.run.endedAt} giây, rồi bản sửa ra được`), detail: hang.early ? L('Nothing makes the Deployment wait for the Job, so the new version asks for a column that is not there.', 'Không có gì bắt Deployment chờ Job, nên phiên bản mới đòi một cột chưa có.') : hang.blocked ? L('The operation has no time limit, and while it runs automated sync starts nothing else. The urgent fix waits in Git.', 'Lượt sync không có giới hạn thời gian, và trong lúc nó chạy, automated sync không khởi động gì khác. Bản sửa khẩn cấp nằm chờ trong Git.') : L('The old version kept running, somebody was told, and the next commit could be synced.', 'Phiên bản cũ vẫn chạy, có người được báo, và commit kế tiếp sync được.'), state: [syncPanel(hang.run)] });
    return t.build(
      { ok, code: ok ? 'fleet-safe' : 'fleet-hurt', summary: ok ? L('Five events, no outage, and nothing left behind.', 'Năm biến cố, không sự cố nào, và không để lại rác.') : L('Something in this half year went wrong. The checks say what.', 'Có điều gì đó trong nửa năm này đã hỏng. Các mục kiểm tra cho biết là gì.') },
      { readable, rebuilt, deleted: lost, unmanaged: moved.unmanaged.length, retired: retired.gone, contained, early: hang.early, blocked: hang.blocked },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'unreadable', label: L('No password can be read in Git', 'Không đọc được mật khẩu nào trong Git'), passed: facts.readable === false },
      { id: 'rebuild', label: L('A rebuilt cluster gets its passwords by itself', 'Cluster dựng lại tự có mật khẩu'), passed: facts.rebuilt === true },
      { id: 'rename', label: L('After the rename both services run and still follow Git', 'Sau khi đổi tên, cả hai service vẫn chạy và vẫn theo Git'), passed: facts.deleted === 0 && facts.unmanaged === 0, detail: L(`${facts.deleted} objects deleted, ${facts.unmanaged} services without a working Application`, `${facts.deleted} object bị xoá, ${facts.unmanaged} service không còn Application hoạt động`) },
      { id: 'retired', label: L('The retired service is gone', 'Service đã cho nghỉ biến mất'), passed: facts.retired === true },
      { id: 'contained', label: L('The team repository cannot change Argo CD', 'Kho của đội không đổi được Argo CD'), passed: facts.contained === true },
      { id: 'migration', label: L('The migration comes first and cannot block the next release', 'Migration chạy trước và không chặn được bản phát hành sau'), passed: facts.early === false && facts.blocked === false },
    ];
  },
};
