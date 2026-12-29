import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { ModelBench } from './bench/ModelBench';
import { CustomerGroups } from './groups/CustomerGroups';
import { threeDepots } from './growing/depots';
import { firstSplit } from './growing/first-split';
import { overgrownTree } from './growing/overgrown';
import { PumpStation } from './pumps/PumpStation';
import { ThresholdDesk } from './threshold/ThresholdDesk';

export const content: BuildingContent = {
  units: {
    'ai.field-station.learning-from-data': theoryUnit({
      en: () => import('./lessons/learning-from-data.en'),
      vi: () => import('./lessons/learning-from-data.vi'),
    }),
    'ai.field-station.growing-a-tree': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three algorithms at work, with every number computed as you watch. First a tree tries all 22 possible questions on twelve customers. Then a tree grows on 1,280 customers until no training error is left, and five folds decide where it should have stopped. Finally k-means moves three depots across a map, once from a good start and once from a bad one.',
        'Ba thuật toán đang làm việc, mọi con số đều được tính ngay khi bạn xem. Trước tiên, một cây thử cả 22 câu hỏi có thể trên mười hai khách hàng. Sau đó một cây lớn lên trên 1.280 khách hàng tới khi không còn lỗi huấn luyện nào, và năm phần chia quyết định đáng lẽ nó nên dừng ở đâu. Cuối cùng k-means dời ba kho hàng trên bản đồ, một lần từ khởi đầu tốt và một lần từ khởi đầu xấu.',
      ),
      scenarios: [
        {
          id: 'first-split',
          label: L('The first question', 'Câu hỏi đầu tiên'),
          description: L('Twelve customers, two columns, 22 cuts, and the Gini impurity of each.', 'Mười hai khách hàng, hai cột, 22 vị trí cắt, và Gini impurity của từng vị trí.'),
          build: firstSplit,
        },
        {
          id: 'overgrown',
          label: L('Grown until it memorises', 'Lớn tới khi thuộc lòng'),
          description: L('Training error falls to zero while validation turns around. Cross-validation finds the depth.', 'Lỗi huấn luyện về không trong khi validation quay đầu. Cross-validation tìm ra độ sâu.'),
          build: overgrownTree,
        },
        {
          id: 'three-depots',
          label: L('Three depots and k-means', 'Ba kho hàng và k-means'),
          description: L('Assign, move, repeat, and why the start decides the end.', 'Phân nhóm, dời tâm, lặp lại, và vì sao điểm xuất phát quyết định điểm kết thúc.'),
          build: threeDepots,
        },
      ],
    },
    'ai.field-station.model-bench': { kind: 'custom', component: ModelBench },
    'ai.field-station.metrics-and-thresholds': theoryUnit({
      en: () => import('./lessons/metrics-and-thresholds.en'),
      vi: () => import('./lessons/metrics-and-thresholds.vi'),
    }),
    'ai.field-station.threshold-desk': { kind: 'custom', component: ThresholdDesk },
    'ai.field-station.trees-and-boosting': theoryUnit({
      en: () => import('./lessons/trees-and-boosting.en'),
      vi: () => import('./lessons/trees-and-boosting.vi'),
    }),
    'ai.field-station.customer-groups': { kind: 'custom', component: CustomerGroups },
    'ai.field-station.too-good-to-be-true': { kind: 'custom', component: PumpStation },
  },
};
