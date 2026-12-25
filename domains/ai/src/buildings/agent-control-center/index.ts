import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { doubleRefundChallenge } from './double-refund';
import { frozenServiceChallenge } from './frozen-service';
import { harnessLab } from './harness-lab';
import { longrunLab } from './longrun-lab';
import { growingBill, leadAndWorkers, lostInSummary } from './longrun-scenarios';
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
    'ai.agent-control-center.long-tasks-primer': theoryUnit({
      en: () => import('./lessons/long-tasks-primer.en'),
      vi: () => import('./lessons/long-tasks-primer.vi'),
    }),
    'ai.agent-control-center.context-over-time': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One job, 24 or more services, and a context window that does not grow with it. First watch the size of each request until one no longer fits, and then the same job with old results cleared. Next, see a summary drop the only sentence that mattered. Last, a lead agent hands the work to three workers, once carelessly and once properly, and a crash in the middle has to be survived.',
        'Một công việc, 24 dịch vụ trở lên, và một context window không lớn lên theo. Trước tiên hãy xem kích thước từng yêu cầu cho tới khi có một cái không còn vừa, rồi xem cùng công việc đó khi các kết quả cũ được xoá. Tiếp theo, xem một bản tóm tắt bỏ mất đúng câu quan trọng nhất. Cuối cùng, một agent điều phối giao việc cho ba worker, một lần qua loa và một lần đàng hoàng, và phải vượt qua một lần sập giữa chừng.',
      ),
      scenarios: [
        {
          id: 'growing-bill',
          label: L('The growing request', 'Yêu cầu ngày càng lớn'),
          description: L('Keep everything until it no longer fits, or clear old results and keep notes.', 'Giữ tất cả tới khi không còn vừa, hoặc xoá kết quả cũ và giữ ghi chú.'),
          build: growingBill,
        },
        {
          id: 'lost-in-summary',
          label: L('Lost in the summary', 'Mất trong bản tóm tắt'),
          description: L('A rule from the first message is gone after compaction, and nobody notices.', 'Một luật ở tin nhắn đầu tiên biến mất sau compaction, và không ai để ý.'),
          build: lostInSummary,
        },
        {
          id: 'lead-and-workers',
          label: L('A lead and three workers', 'Một điều phối và ba worker'),
          description: L('A short brief, a full brief, and a crash after a change was sent.', 'Giao việc sơ sài, giao việc đầy đủ, và một lần sập sau khi đã gửi thay đổi.'),
          build: leadAndWorkers,
        },
      ],
    },
    'ai.agent-control-center.long-run-plan': { kind: 'lab', lab: longrunLab },
    'ai.agent-control-center.frozen-service': { kind: 'challenge', challenge: frozenServiceChallenge },
  },
};
