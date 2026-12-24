import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { doubleRefundChallenge } from './double-refund';
import { harnessLab } from './harness-lab';
import { agentLoop, gates, slowOrStuck } from './scenarios';

export const content: BuildingContent = {
  units: {
    'ai.agent-control-center.agent-primer': theoryUnit({
      en: () => import('./lessons/agent-primer.en'),
      vi: () => import('./lessons/agent-primer.vi'),
    }),
    'ai.agent-control-center.agent-loop': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Follow a support agent through its loop: the harness sends the request and the tool definitions to a rule-based toy model, the model answers with a `tool_use`, the harness validates it, asks a person when the tool is destructive, runs it, and sends the `tool_result` back. Then watch two loop detectors judge a slow deploy and a stuck one, and see what a narrower tool list does to an approval gate.',
        'Hãy theo một agent hỗ trợ đi qua vòng lặp của nó: harness gửi yêu cầu và các định nghĩa công cụ tới một mô hình đồ chơi dựa trên luật, mô hình trả lời bằng một `tool_use`, harness kiểm tra nó, hỏi một người nếu công cụ có tính phá huỷ, chạy nó, rồi gửi `tool_result` trở lại. Sau đó xem hai bộ phát hiện vòng lặp đánh giá một bản deploy chậm và một bản bị kẹt, và xem một danh sách công cụ hẹp hơn thay đổi cổng phê duyệt ra sao.',
      ),
      scenarios: [
        {
          id: 'loop',
          label: L('Plan, act, observe', 'Lập kế hoạch, hành động, quan sát'),
          description: L('A refund in five turns, with one schema error fed back.', 'Một lần hoàn tiền trong năm lượt, có một lỗi schema được trả lại.'),
          build: agentLoop,
        },
        {
          id: 'loop-guard',
          label: L('Slow or stuck?', 'Chậm hay kẹt?'),
          description: L('Same call versus same call and same result.', 'Cùng lời gọi so với cùng lời gọi và cùng kết quả.'),
          build: slowOrStuck,
        },
        {
          id: 'gates',
          label: L('Scopes and approval gates', 'Phạm vi quyền và cổng phê duyệt'),
          description: L('Seven tools versus one, and an approval that was asked for.', 'Bảy công cụ so với một, và một lần phê duyệt đúng yêu cầu.'),
          build: gates,
        },
      ],
    },
    'ai.agent-control-center.harness-tuning': { kind: 'lab', lab: harnessLab },
    'ai.agent-control-center.double-refund': { kind: 'challenge', challenge: doubleRefundChallenge },
  },
};
