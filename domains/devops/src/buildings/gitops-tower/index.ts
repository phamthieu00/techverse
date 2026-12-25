import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { entriesVanish, hookWaits, inOrder } from './fleet-scenarios';
import { syncPolicyLab } from './policy-lab';
import { safeFleetLab } from './safe-fleet-lab';
import { driftScenario, pullScenario, twoAxesScenario } from './scenarios';
import { undoneFix } from './undone-fix';
import { vanishedApps } from './vanished-apps';

export const content: BuildingContent = {
  units: {
    'devops.gitops-tower.pull-based-delivery': theoryUnit({
      en: () => import('./lessons/pull-based-delivery.en'),
      vi: () => import('./lessons/pull-based-delivery.vi'),
    }),
    'devops.gitops-tower.sync-and-drift': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The shop keeps its manifests in one deploy repository, with a Kustomize overlay for staging and one for production. Argo CD follows `main` and applies each overlay as an Application. Watch a release travel by pull request, then see what happens to a manual edit and a deleted manifest, and finally to a release that is `Synced` and broken.',
        'Cửa hàng giữ mọi manifest trong một kho deploy, với một overlay Kustomize cho staging và một cho production. Argo CD theo `main` và apply mỗi overlay dưới dạng một Application. Hãy xem một bản phát hành đi qua các pull request, rồi xem chuyện gì xảy ra với một sửa đổi bằng tay và một manifest bị xoá, và cuối cùng là với một bản phát hành vừa `Synced` vừa hỏng.',
      ),
      scenarios: [
        { id: 'pull', label: L('Pull, then promote', 'Kéo về, rồi đưa lên'), description: L('One image, two pull requests, and no cluster credentials in CI.', 'Một image, hai pull request, và CI không giữ thông tin xác thực nào của cluster.'), build: pullScenario },
        { id: 'drift', label: L('Drift and prune', 'Drift và prune'), description: L('A kubectl edit and a deleted manifest, first under the default policy, then with selfHeal and prune.', 'Một lần sửa bằng kubectl và một manifest bị xoá, trước hết với chính sách mặc định, sau đó với selfHeal và prune.'), build: driftScenario },
        { id: 'two-axes', label: L('Synced, Degraded', 'Synced, Degraded'), description: L('A bad image, a rollback Argo CD refuses, and a revert that works.', 'Một image lỗi, một lần rollback bị Argo CD từ chối, và một lần revert có tác dụng.'), build: twoAxesScenario },
      ],
    },
    'devops.gitops-tower.sync-policy': { kind: 'lab', lab: syncPolicyLab },
    'devops.gitops-tower.undone-fix': { kind: 'challenge', challenge: undoneFix },
    'devops.gitops-tower.gitops-at-scale': theoryUnit({
      en: () => import('./lessons/gitops-at-scale.en'),
      vi: () => import('./lessons/gitops-at-scale.vi'),
    }),
    'devops.gitops-tower.generators-and-waves': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One ApplicationSet now writes the Applications of all services. Follow a release with a database migration through its waves, then the same release in an environment where a hook waits for something that can only come after it. Last, two directories are renamed, and the list of Applications follows.',
        'Giờ một ApplicationSet viết ra Application của mọi service. Hãy theo một bản phát hành kèm migration database đi qua các wave, rồi cũng bản đó ở một môi trường mà hook chờ một thứ chỉ có thể tới sau nó. Cuối cùng, hai thư mục được đổi tên, và danh sách Application đi theo.',
      ),
      scenarios: [
        { id: 'order', label: L('Waves in order', 'Wave đúng thứ tự'), description: L('Secret, migration, rollout and smoke test, on a clock.', 'Secret, migration, rollout và smoke test, theo đồng hồ.'), build: inOrder },
        { id: 'stuck', label: L('A hook that waits forever', 'Một hook chờ mãi mãi'), description: L('PreSync needs what only Sync creates, and nothing sets a limit.', 'PreSync cần thứ chỉ Sync mới tạo ra, và không có giới hạn nào.'), build: hookWaits },
        { id: 'vanish', label: L('Two directories move', 'Hai thư mục dời chỗ'), description: L('A rename in Git deletes two services and a volume.', 'Một lần đổi tên trong Git xoá mất hai service và một volume.'), build: entriesVanish },
      ],
    },
    'devops.gitops-tower.safe-fleet': { kind: 'lab', lab: safeFleetLab },
    'devops.gitops-tower.vanished-apps': { kind: 'challenge', challenge: vanishedApps },
  },
};
