import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { tuningLab } from './tuning-lab';
import { factsInTheWeights, oneExample, tooManyPasses } from './tuning-scenarios';
import { twoPromptsChallenge } from './two-prompts';

export const content: BuildingContent = {
  units: {
    'ai.tuning-forge.tuning-primer': theoryUnit({
      en: () => import('./lessons/tuning-primer.en'),
      vi: () => import('./lessons/tuning-primer.vi'),
    }),
    'ai.tuning-forge.inside-the-forge': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'First a shop teaches its prices to a model, and a month later the prices change. Then follow a single example through the chat template, the loss mask and a LoRA adapter. Finally watch ten passes over the same data, of which only the first few make the model better.',
        'Đầu tiên, một cửa hàng dạy giá bán cho mô hình, và một tháng sau thì giá thay đổi. Sau đó, đi theo đúng một ví dụ qua chat template, loss mask và một adapter LoRA. Cuối cùng, xem mười lượt đi qua cùng một dữ liệu, trong đó chỉ vài lượt đầu làm mô hình tốt lên.',
      ),
      scenarios: [
        {
          id: 'facts',
          label: L('Facts or habits', 'Dữ kiện hay thói quen'),
          description: L('Why a price does not belong in the weights, and what does.', 'Vì sao giá cả không thuộc về trọng số, và thứ gì thì có.'),
          build: factsInTheWeights,
        },
        {
          id: 'example',
          label: L('One example, one step', 'Một ví dụ, một bước'),
          description: L('Template, loss mask, adapter and memory.', 'Template, loss mask, adapter và bộ nhớ.'),
          build: oneExample,
        },
        {
          id: 'epochs',
          label: L('Ten passes', 'Mười lượt'),
          description: L('Learning, memorising and forgetting.', 'Học, thuộc lòng và quên.'),
          build: tooManyPasses,
        },
      ],
    },
    'ai.tuning-forge.tuning-plan': { kind: 'lab', lab: tuningLab },
    'ai.tuning-forge.two-prompts': { kind: 'challenge', challenge: twoPromptsChallenge },
  },
};
