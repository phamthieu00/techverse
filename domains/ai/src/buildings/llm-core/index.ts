import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { forgottenRulesChallenge } from './forgotten-rules';
import { samplingLab } from './sampling-lab';
import { greedyDecoding, nucleusSampling, temperatureSweep } from './scenarios';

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
  },
};
