import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { injectedTicketChallenge } from './injected-ticket';
import { exampleBias, requestAnatomy, validateAndRetry } from './scenarios';
import { triageLab } from './triage-lab';

export const content: BuildingContent = {
  units: {
    'ai.prompt-studio.prompt-primer': theoryUnit({
      en: () => import('./lessons/prompt-primer.en'),
      vi: () => import('./lessons/prompt-primer.vi'),
    }),
    'ai.prompt-studio.prompt-anatomy': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Follow a support ticket through a versioned triage prompt: system rules, few-shot examples and the delimited ticket go to a rule-based toy model, a validator checks the JSON it returns, and a router files the ticket. Then change only the examples, and watch a validator catch a reply that the parser alone would have let through.',
        'Hãy theo một ticket hỗ trợ đi qua một prompt phân loại có phiên bản: luật trong system, các ví dụ few-shot và ticket đã được phân cách được gửi tới một mô hình đồ chơi dựa trên luật, bộ kiểm tra soát JSON nó trả về, rồi bộ định tuyến xếp ticket. Sau đó chỉ thay đổi các ví dụ, và xem bộ kiểm tra bắt được một câu trả lời mà riêng bộ parse sẽ để lọt.',
      ),
      scenarios: [
        {
          id: 'anatomy',
          label: L('Anatomy of a request', 'Giải phẫu một yêu cầu'),
          description: L('System, examples, delimited ticket, validated reply.', 'System, ví dụ, ticket được phân cách, câu trả lời được kiểm tra.'),
          build: requestAnatomy,
        },
        {
          id: 'example-bias',
          label: L('Same ticket, three example sets', 'Cùng ticket, ba bộ ví dụ'),
          description: L('No examples, skewed examples, balanced examples.', 'Không ví dụ, ví dụ lệch, ví dụ cân bằng.'),
          build: exampleBias,
        },
        {
          id: 'validate-retry',
          label: L('Validate and retry', 'Kiểm tra và thử lại'),
          description: L('The schema rejects "urgent"; one retry repairs it.', 'Schema từ chối "urgent"; một lần thử lại sửa được.'),
          build: validateAndRetry,
        },
      ],
    },
    'ai.prompt-studio.triage-prompt': { kind: 'lab', lab: triageLab },
    'ai.prompt-studio.injected-ticket': { kind: 'challenge', challenge: injectedTicketChallenge },
  },
};
