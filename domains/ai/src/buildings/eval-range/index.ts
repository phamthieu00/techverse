import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { alwaysGreenChallenge } from './always-green';
import { flatteringJudgeChallenge } from './flattering-judge';
import { liveLab } from './live-lab';
import { luckyStart, shadowThenCanary, whoAnswers } from './live-scenarios';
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
    'ai.eval-range.after-release-primer': theoryUnit({
      en: () => import('./lessons/after-release-primer.en'),
      vi: () => import('./lessons/after-release-primer.vi'),
    }),
    'ai.eval-range.live-quality': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three stories from the time after the release. A test that is checked every day finds a winner that does not exist. Then see whose opinion reaches you through thumbs, and how a mixed sample gets its true rate back. Finally a new prompt goes from shadow traffic to a canary and back again.',
        'Ba câu chuyện từ thời gian sau khi phát hành. Một thí nghiệm bị xem mỗi ngày tìm ra một người thắng không tồn tại. Sau đó, xem ý kiến của ai tới được bạn qua nút đánh giá, và một mẫu trộn lấy lại tỷ lệ đúng bằng cách nào. Cuối cùng, một prompt mới đi từ lưu lượng shadow tới canary rồi quay lại.',
      ),
      scenarios: [
        {
          id: 'peeking',
          label: L('The winner of day six', 'Người thắng của ngày thứ sáu'),
          description: L('An A/B test of a change without any effect, read every day.', 'Một A/B test cho thay đổi không có tác động, bị xem mỗi ngày.'),
          build: luckyStart,
        },
        {
          id: 'feedback',
          label: L('Whom you hear from', 'Bạn đang nghe ai nói'),
          description: L('Thumbs, behaviour, and a sample with weights.', 'Lượt đánh giá, hành vi, và một mẫu có trọng số.'),
          build: whoAnswers,
        },
        {
          id: 'canary',
          label: L('Shadow, canary, test case', 'Shadow, canary, ca test'),
          description: L('What a copy of the traffic can show, and what it cannot.', 'Bản sao của lưu lượng cho thấy được gì, và không cho thấy được gì.'),
          build: shadowThenCanary,
        },
      ],
    },
    'ai.eval-range.live-experiment': { kind: 'lab', lab: liveLab },
    'ai.eval-range.flattering-judge': { kind: 'challenge', challenge: flatteringJudgeChallenge },
  },
};
