import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { syncPolicyLab } from './policy-lab';
import { driftScenario, pullScenario, twoAxesScenario } from './scenarios';
import { undoneFix } from './undone-fix';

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
  },
};
