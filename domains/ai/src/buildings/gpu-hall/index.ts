import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { loadingModel } from './scenarios/loading';
import { streamingChat } from './scenarios/request';
import { twoCards } from './scenarios/two-cards';
import { FastButWrong, FirstModel, FitTheModel, OutOfMemory, ProductionServer, SlowAndIdle } from './units';

export const content: BuildingContent = {
  units: {
    'ai.gpu-hall.anatomy-of-a-gpu-server': theoryUnit({
      en: () => import('./lessons/anatomy-of-a-gpu-server.en'),
      vi: () => import('./lessons/anatomy-of-a-gpu-server.vi'),
    }),
    'ai.gpu-hall.first-model': { kind: 'custom', component: FirstModel },
    'ai.gpu-hall.serving-engines': theoryUnit({
      en: () => import('./lessons/serving-engines.en'),
      vi: () => import('./lessons/serving-engines.vi'),
    }),
    'ai.gpu-hall.request-through-the-server': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'First follow one chat request from the web application to the GPU and back, and see where text turns into numbers. Then watch what a server does between the command and the first good health check, once with a setting that does not fit. Finally look inside a single step that two cards compute together.',
        'Trước tiên hãy theo một yêu cầu chat từ ứng dụng web tới GPU rồi quay lại, và xem chữ biến thành số ở đâu. Sau đó xem server làm gì từ lúc gõ lệnh tới lần health check tốt đầu tiên, trong đó có một lần với thiết lập không vừa. Cuối cùng nhìn vào bên trong một bước mà hai card cùng tính.',
      ),
      scenarios: [
        {
          id: 'streaming-chat',
          label: L('A streaming chat', 'Một cuộc chat nhận theo luồng'),
          description: L('Gateway, chat template, tokenizer, prefix cache, prefill, and an answer that arrives in pieces.', 'Gateway, chat template, tokenizer, prefix cache, prefill, và một câu trả lời tới từng mẩu.'),
          build: streamingChat,
        },
        {
          id: 'loading',
          label: L('From the disk into the VRAM', 'Từ ổ đĩa vào VRAM'),
          description: L('Weights, runtime and cache claim the card one after the other, and the first try fails.', 'Trọng số, runtime và cache lần lượt chiếm chỗ trên card, và lần thử đầu thất bại.'),
          build: loadingModel,
        },
        {
          id: 'two-cards',
          label: L('One step on two cards', 'Một bước trên hai card'),
          description: L('Half of every matrix on each card, and 128 exchanges for a single token.', 'Mỗi card giữ một nửa mọi ma trận, và 128 lần trao đổi cho một token duy nhất.'),
          build: twoCards,
        },
      ],
    },
    'ai.gpu-hall.fit-the-model': { kind: 'custom', component: FitTheModel },
    'ai.gpu-hall.production-server': { kind: 'custom', component: ProductionServer },
    'ai.gpu-hall.many-gpus': theoryUnit({
      en: () => import('./lessons/many-gpus.en'),
      vi: () => import('./lessons/many-gpus.vi'),
    }),
    'ai.gpu-hall.out-of-memory-at-noon': { kind: 'custom', component: OutOfMemory },
    'ai.gpu-hall.slow-and-idle': { kind: 'custom', component: SlowAndIdle },
    'ai.gpu-hall.fast-but-wrong': { kind: 'custom', component: FastButWrong },
  },
};
