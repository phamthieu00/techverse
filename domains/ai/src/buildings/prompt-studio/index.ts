import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { cacheLife, endedEarly, grammarMask } from './contract-scenarios';
import { extractionLab } from './extraction-lab';
import { injectedTicketChallenge } from './injected-ticket';
import { exampleBias, requestAnatomy, validateAndRetry } from './scenarios';
import { triageLab } from './triage-lab';
import { tripledBillChallenge } from './tripled-bill';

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
    'ai.prompt-studio.output-contract': theoryUnit({
      en: () => import('./lessons/output-contract.en'),
      vi: () => import('./lessons/output-contract.vi'),
    }),
    'ai.prompt-studio.masks-and-prefixes': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'See what a grammar does to the next token, including the moment when it forces the model to invent an order number. Then follow two replies that arrive with status 200 and are still not JSON. Last, watch a cached prefix being written, read twice and lost to one reworded tool description.',
        'Xem một ngữ pháp làm gì với token kế tiếp, kể cả lúc nó ép mô hình bịa ra một mã đơn hàng. Sau đó theo hai câu trả lời tới với mã 200 mà vẫn không phải JSON. Cuối cùng, xem một phần đầu được ghi vào cache, được đọc hai lần rồi mất đi chỉ vì mô tả của một tool được viết lại.',
      ),
      scenarios: [
        {
          id: 'grammar-mask',
          label: L('A grammar masks tokens', 'Ngữ pháp che token'),
          description: L('The same scores in words, with a schema, and with a schema that allows null.', 'Cùng bộ điểm khi yêu cầu bằng lời, khi có schema, và khi schema cho phép null.'),
          build: grammarMask,
        },
        {
          id: 'ended-early',
          label: L('Status 200, not JSON', 'Mã 200, không phải JSON'),
          description: L('A reply cut by the token limit and a refusal, both parsed too early.', 'Một câu trả lời bị giới hạn token cắt ngang và một lời từ chối, cả hai bị parse quá sớm.'),
          build: endedEarly,
        },
        {
          id: 'cache-life',
          label: L('The life of a cached prefix', 'Vòng đời của một phần đầu trong cache'),
          description: L('Write, read, read, one edit, write again: with the bill after each request.', 'Ghi, đọc, đọc, một lần sửa, ghi lại: kèm hoá đơn sau mỗi yêu cầu.'),
          build: cacheLife,
        },
      ],
    },
    'ai.prompt-studio.extraction-contract': { kind: 'lab', lab: extractionLab },
    'ai.prompt-studio.tripled-bill': { kind: 'challenge', challenge: tripledBillChallenge },
  },
};
