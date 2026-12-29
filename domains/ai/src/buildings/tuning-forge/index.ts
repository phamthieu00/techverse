import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { aThousandInvented, mergeOrLoad, whatTheTeacherKnows } from './passing-on';
import { tuningLab } from './tuning-lab';
import { factsInTheWeights, oneExample, tooManyPasses } from './tuning-scenarios';
import { twoPromptsChallenge } from './two-prompts';
import { AdapterBench } from './view/AdapterBench';
import { DataRoom } from './view/DataRoom';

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
    'ai.tuning-forge.data-that-teaches': theoryUnit({
      en: () => import('./lessons/data-that-teaches.en'),
      vi: () => import('./lessons/data-that-teaches.vi'),
    }),
    'ai.tuning-forge.passing-it-on': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'First a small model learns from the probabilities of a large one, and you can compare it with a student that only saw the label. Then a thousand invented tickets go through four filters. Finally twenty adapters move onto one server, until somebody replaces the base model.',
        'Đầu tiên, một mô hình nhỏ học từ xác suất của một mô hình lớn, và bạn so được nó với mô hình trò chỉ thấy nhãn. Sau đó, một nghìn ticket viết ra đi qua bốn bộ lọc. Cuối cùng, hai mươi adapter dọn về một server, cho tới khi có người thay mô hình gốc.',
      ),
      scenarios: [
        {
          id: 'teacher',
          label: L('Teacher and student', 'Thầy và trò'),
          description: L('What a probability teaches that a label does not.', 'Xác suất dạy được điều gì mà nhãn thì không.'),
          build: whatTheTeacherKnows,
        },
        {
          id: 'synthetic',
          label: L('A thousand invented tickets', 'Một nghìn ticket viết ra'),
          description: L('Write, sort out, read. The counts are assumed.', 'Viết, loại bỏ, đọc. Các số đếm là giả định.'),
          build: aThousandInvented,
        },
        {
          id: 'adapters',
          label: L('Merge or load beside', 'Gộp hay nạp bên cạnh'),
          description: L('Twenty customers, one base model, and a new version.', 'Hai mươi khách hàng, một mô hình gốc, và một phiên bản mới.'),
          build: mergeOrLoad,
        },
      ],
    },
    'ai.tuning-forge.adapter-bench': { kind: 'custom', component: AdapterBench },
    'ai.tuning-forge.data-room': { kind: 'custom', component: DataRoom },
  },
};
