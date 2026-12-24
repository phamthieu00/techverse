import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { alwaysGreenChallenge } from './always-green';
import { releaseLab } from './release-lab';
import { betterOrLucky, judgeTheJudge, retrievalMetrics } from './scenarios';

export const content: BuildingContent = {
  units: {
    'ai.eval-range.eval-primer': theoryUnit({
      en: () => import('./lessons/eval-primer.en'),
      vi: () => import('./lessons/eval-primer.vi'),
    }),
    'ai.eval-range.measured-claims': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three claims about quality, each replaced by arithmetic you can check by hand. First score one ranking with precision, recall, reciprocal rank and nDCG. Then ask whether 85% is better than 82% on 100 examples, with intervals, a paired test and fresh samples. Finally grade a model grader against people, and see why 84.5% agreement can mean very little.',
        'Ba lời khẳng định về chất lượng, mỗi lời được thay bằng một phép tính bạn có thể tự kiểm tra bằng tay. Đầu tiên, chấm một bảng xếp hạng bằng precision, recall, reciprocal rank và nDCG. Sau đó, hỏi xem 85% có tốt hơn 82% trên 100 ví dụ hay không, bằng khoảng tin cậy, một phép kiểm định theo cặp và các mẫu mới. Cuối cùng, chấm điểm một bộ chấm bằng mô hình so với con người, và xem vì sao mức đồng thuận 84,5% có thể chẳng nói lên điều gì nhiều.',
      ),
      scenarios: [
        {
          id: 'retrieval',
          label: L('Score a ranking', 'Chấm một bảng xếp hạng'),
          description: L('precision@k, recall@k, reciprocal rank and nDCG, worked out by hand.', 'precision@k, recall@k, reciprocal rank và nDCG, tính bằng tay.'),
          build: retrievalMetrics,
        },
        {
          id: 'noise',
          label: L('82% or 85%?', '82% hay 85%?'),
          description: L('Wilson intervals, McNemar’s test and five fresh samples.', 'Khoảng tin cậy Wilson, kiểm định McNemar và năm mẫu mới.'),
          build: betterOrLucky,
        },
        {
          id: 'judge',
          label: L('Grade the grader', 'Chấm điểm bộ chấm'),
          description: L('Agreement, Cohen’s kappa and a judge that rewards length.', 'Tỷ lệ đồng thuận, Cohen’s kappa và một judge thưởng cho độ dài.'),
          build: judgeTheJudge,
        },
      ],
    },
    'ai.eval-range.release-gate': { kind: 'lab', lab: releaseLab },
    'ai.eval-range.always-green': { kind: 'challenge', challenge: alwaysGreenChallenge },
  },
};
