import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { SlotMachines } from './bandit/SlotMachines';
import { CleverCheat } from './cheat/CleverCheat';
import { eightAnswers, oneSlip, rewardTravelsBack } from './episode/scenarios';
import { GridWorld } from './grid/GridWorld';
import { VotesAndBudgets } from './votes/VotesAndBudgets';

export const content: BuildingContent = {
  units: {
    'ai.reward-maze.learning-from-reward': theoryUnit({
      en: () => import('./lessons/learning-from-reward.en'),
      vi: () => import('./lessons/learning-from-reward.vi'),
    }),
    'ai.reward-maze.one-episode': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'First an agent walks the same three rooms three times, and the reward moves back through its table. Then it slips, and two methods draw different conclusions from the same fall. Finally the same idea moves to a language model: eight answers to one prompt, a rule, and new probabilities. Every number is computed.',
        'Trước tiên, một agent đi qua cùng ba căn phòng ba lần, và phần thưởng lùi dần về qua bảng của nó. Rồi nó trượt chân, và hai phương pháp rút ra hai kết luận khác nhau từ cùng một cú ngã. Cuối cùng, ý tưởng đó chuyển sang một mô hình ngôn ngữ: tám câu trả lời cho một prompt, một quy tắc, và những xác suất mới. Mọi con số đều được tính thật.',
      ),
      scenarios: [
        {
          id: 'corridor',
          label: L('A reward travels back', 'Phần thưởng đi ngược về'),
          description: L('Three episodes of Q-learning in three rooms, with every update written out.', 'Ba lượt Q-learning trong ba căn phòng, từng lần cập nhật được viết ra đầy đủ.'),
          build: rewardTravelsBack,
        },
        {
          id: 'slip',
          label: L('One slip, two methods', 'Một cú trượt, hai phương pháp'),
          description: L('Q-learning and SARSA learn different values from the same moves.', 'Q-learning và SARSA học ra những giá trị khác nhau từ cùng các nước đi.'),
          build: oneSlip,
        },
        {
          id: 'group',
          label: L('Eight answers and a rule', 'Tám câu trả lời và một quy tắc'),
          description: L('Rewards become advantages, and advantages become new probabilities.', 'Phần thưởng thành advantage, và advantage thành xác suất mới.'),
          build: eightAnswers,
        },
      ],
    },
    'ai.reward-maze.grid-world': { kind: 'custom', component: GridWorld },
    'ai.reward-maze.slot-machines': { kind: 'custom', component: SlotMachines },
    'ai.reward-maze.teaching-taste': theoryUnit({
      en: () => import('./lessons/teaching-taste.en'),
      vi: () => import('./lessons/teaching-taste.vi'),
    }),
    'ai.reward-maze.the-clever-cheat': { kind: 'custom', component: CleverCheat },
    'ai.reward-maze.models-that-think': theoryUnit({
      en: () => import('./lessons/models-that-think.en'),
      vi: () => import('./lessons/models-that-think.vi'),
    }),
    'ai.reward-maze.votes-and-budgets': { kind: 'custom', component: VotesAndBudgets },
  },
};
