import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { forgottenRulesChallenge } from './forgotten-rules';
import { samplingLab } from './sampling-lab';
import { greedyDecoding, nucleusSampling, temperatureSweep } from './scenarios';
import { servingLab } from './serving-lab';
import { batchingCompared, longPrompt, oneRequest } from './serving-scenarios';
import { slowAfterLaunchChallenge } from './slow-after-launch';

export const content: BuildingContent = {
  units: {
    'ai.llm-core.llm-primer': theoryUnit({
      en: () => import('./lessons/llm-primer.en'),
      vi: () => import('./lessons/llm-primer.vi'),
    }),
    'ai.llm-core.next-token': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Follow a prompt through the tokenizer and the model to the sampler, and watch the answer grow one token at a time. Then keep the model’s logits fixed and change only the sampler: first the temperature, then a top-p cut-off.',
        'Hãy theo một prompt đi qua tokenizer và mô hình tới bộ lấy mẫu, và xem câu trả lời lớn dần từng token một. Sau đó giữ nguyên logit của mô hình và chỉ thay đổi bộ lấy mẫu: trước là temperature, sau là ngưỡng cắt top-p.',
      ),
      scenarios: [
        {
          id: 'greedy',
          label: L('Greedy, token by token', 'Greedy, từng token một'),
          description: L('Three forward passes, each choosing the most likely token.', 'Ba lần lan truyền xuôi, mỗi lần chọn token có xác suất cao nhất.'),
          build: greedyDecoding,
        },
        {
          id: 'temperature',
          label: L('Temperature 0.2, 1.0, 1.8', 'Temperature 0,2, 1,0, 1,8'),
          description: L('The same logits through three temperatures.', 'Cùng một bộ logit qua ba mức temperature.'),
          build: temperatureSweep,
        },
        {
          id: 'nucleus',
          label: L('Top-p 0.9 sampling', 'Lấy mẫu với top-p 0,9'),
          description: L('Cut the tail, renormalise, draw three times.', 'Cắt phần đuôi, chuẩn hoá lại, rút mẫu ba lần.'),
          build: nucleusSampling,
        },
      ],
    },
    'ai.llm-core.sampling-controls': { kind: 'lab', lab: samplingLab },
    'ai.llm-core.forgotten-rules': { kind: 'challenge', challenge: forgottenRulesChallenge },
    'ai.llm-core.serving-primer': theoryUnit({
      en: () => import('./lessons/serving-primer.en'),
      vi: () => import('./lessons/serving-primer.vi'),
    }),
    'ai.llm-core.serving-timeline': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'First follow one request: the whole prompt in one prefill step, then a cache that grows by one entry per token. Then give four requests two slots, once with a static batch and once deciding at every step. Finally let someone paste a long document and watch three other answers freeze.',
        'Trước tiên hãy theo một yêu cầu: cả prompt trong một bước prefill, rồi một cache lớn thêm một mục cho mỗi token. Sau đó cho bốn yêu cầu dùng chung hai chỗ, một lần với batch tĩnh và một lần quyết định lại ở mỗi bước. Cuối cùng để ai đó dán vào một tài liệu dài và xem ba câu trả lời khác đứng hình.',
      ),
      scenarios: [
        {
          id: 'one-request',
          label: L('Prefill, cache, decode', 'Prefill, cache, decode'),
          description: L('Where the memory goes, attention by hand, and why the first token costs more than the next.', 'Bộ nhớ đi đâu, tính attention bằng tay, và vì sao token đầu tiên tốn hơn các token sau.'),
          build: oneRequest,
        },
        {
          id: 'batching',
          label: L('Static or continuous batch', 'Batch tĩnh hay liên tục'),
          description: L('A short answer leaves a slot behind. One scheduler wastes it, the other does not.', 'Một câu trả lời ngắn để lại chỗ trống. Một bộ lập lịch bỏ phí nó, bộ kia thì không.'),
          build: batchingCompared,
        },
        {
          id: 'long-prompt',
          label: L('The prompt that froze the others', 'Prompt làm người khác đứng hình'),
          description: L('12,000 prompt tokens in a single step, and the same prompt in chunks.', '12.000 token prompt trong một bước duy nhất, và cùng prompt đó khi chia nhỏ.'),
          build: longPrompt,
        },
      ],
    },
    'ai.llm-core.serving-budget': { kind: 'lab', lab: servingLab },
    'ai.llm-core.slow-after-launch': { kind: 'challenge', challenge: slowAfterLaunchChallenge },
  },
};
