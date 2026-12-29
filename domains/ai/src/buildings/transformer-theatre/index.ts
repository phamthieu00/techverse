import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { oneSentence, withoutMask, withoutPositions } from './block/scenarios';
import { Detective } from './detective/Detective';
import { Switchboard } from './experts/Switchboard';
import { TinyGpt } from './tiny-gpt/TinyGpt';
import { Workshop } from './tokenizer/Workshop';

const ID = 'ai.transformer-theatre';

export const content: BuildingContent = {
  units: {
    [`${ID}.tokenizers`]: theoryUnit({ en: () => import('./lessons/tokenizers.en'), vi: () => import('./lessons/tokenizers.vi') }),
    [`${ID}.tokenizer-workshop`]: { kind: 'custom', component: Workshop },
    [`${ID}.inside-a-block`]: theoryUnit({ en: () => import('./lessons/inside-a-block.en'), vi: () => import('./lessons/inside-a-block.vi') }),
    [`${ID}.one-token-through-the-block`]: {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'This block has the parts of a real one: embedding, positions, two heads, an MLP and an unembedding. Its weights were set by hand so that every number has a meaning you can read. The text it knows consists of sentences such as `cat sees dog ? cat`: after the question mark comes the animal that stood **first**. The **state panels** show the actual matrices of each step.',
        'Block này có đủ các phần của một block thật: embedding, vị trí, hai head, một MLP và unembedding. Trọng số được đặt bằng tay để con số nào cũng có ý nghĩa đọc được. Văn bản mà nó biết gồm những câu như `mèo thấy chó ? mèo`: sau dấu hỏi là con vật đứng **trước**. Các **bảng trạng thái** cho thấy đúng những ma trận của từng bước.',
      ),
      scenarios: [
        {
          id: 'sentence',
          label: L('One sentence', 'Một câu'),
          description: L('Follow four words from embedding to prediction. Watch which column of the stream each part fills in.', 'Đi theo bốn từ từ embedding tới dự đoán. Hãy để ý mỗi phần điền vào cột nào của stream.'),
          build: oneSentence,
        },
        {
          id: 'no-mask',
          label: L('Without the mask', 'Không có mask'),
          description: L('The words after the reader are visible in training. The loss becomes wonderful and the writing useless.', 'Khi huấn luyện, các từ đứng sau người đọc bị lộ. Loss trở nên tuyệt vời còn văn bản thì vô dụng.'),
          build: withoutMask,
        },
        {
          id: 'no-positions',
          label: L('Without positions', 'Không có vị trí'),
          description: L('Two sentences with opposite answers go through a block that does not know where its words stand.', 'Hai câu có đáp án trái ngược đi qua một block không biết các từ của mình đứng ở đâu.'),
          build: withoutPositions,
        },
      ],
    },
    [`${ID}.expert-switchboard`]: { kind: 'custom', component: Switchboard },
    [`${ID}.how-a-model-is-trained`]: theoryUnit({ en: () => import('./lessons/how-a-model-is-trained.en'), vi: () => import('./lessons/how-a-model-is-trained.vi') }),
    [`${ID}.tiny-gpt`]: { kind: 'custom', component: TinyGpt },
    [`${ID}.attention-detective`]: { kind: 'custom', component: Detective },
  },
};
