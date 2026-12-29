import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { FairEnough } from './fair/FairEnough';
import { LeakingAssistant } from './leak/LeakingAssistant';
import { DefenceRange } from './range/DefenceRange';
import { mailWithoutDefence, mailWithSeparation, poisonedPage } from './slow/scenarios';

const ID = 'ai.guardian-wall';

export const content: BuildingContent = {
  units: {
    [`${ID}.threats-to-ai-systems`]: theoryUnit({
      en: () => import('./lessons/threats-to-ai-systems.en'),
      vi: () => import('./lessons/threats-to-ai-systems.vi'),
    }),
    [`${ID}.an-injection-in-slow-motion`]: {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Tamarind Tours, an invented travel company, lets an assistant read its mail and look up bookings. Watch the **Inspector** at each step: what a person sees in the mail, what the model receives, and which address is requested at the end. Nothing in these scenes is broken in the usual sense. Every step does what it was built to do.',
        'Tamarind Tours, một công ty du lịch hư cấu, cho trợ lý đọc thư và tra cứu đơn đặt. Hãy để ý khung **Soi gói tin** ở mỗi bước: con người thấy gì trong thư, mô hình nhận được gì, và cuối cùng địa chỉ nào được gọi tới. Trong những cảnh này không có gì hỏng theo nghĩa thông thường. Bước nào cũng làm đúng việc mà nó được dựng ra để làm.',
      ),
      scenarios: [
        {
          id: 'open',
          label: L('One context for everything', 'Một ngữ cảnh cho tất cả'),
          description: L('A mail with a hidden sentence reaches a model that can also look up bookings. Follow the passport number.', 'Một bức thư có câu ẩn tới tay mô hình, và mô hình này cũng tra cứu được đơn đặt. Hãy đi theo số hộ chiếu.'),
          build: mailWithoutDefence,
        },
        {
          id: 'separated',
          label: L('Reading and acting apart', 'Tách việc đọc khỏi hành động'),
          description: L('The same mail meets a reader without tools, a check in ordinary code and an allow list. Then comes a mail that only a person can judge.', 'Vẫn bức thư đó, nhưng gặp một bộ đọc không có tool, một bước kiểm tra bằng code thông thường và một danh sách cho phép. Sau đó là bức thư mà chỉ con người mới đánh giá được.'),
          build: mailWithSeparation,
        },
        {
          id: 'page',
          label: L('A page that lies', 'Trang nói dối'),
          description: L('No order, no markup, only a false telephone number in the knowledge base. See why filters pass it and what provenance changes.', 'Không ra lệnh, không có mã đánh dấu, chỉ có một số điện thoại sai trong kho tri thức. Xem vì sao bộ lọc cho qua và việc biết rõ nguồn gốc thay đổi điều gì.'),
          build: poisonedPage,
        },
      ],
    },
    [`${ID}.layers-of-defence`]: theoryUnit({
      en: () => import('./lessons/layers-of-defence.en'),
      vi: () => import('./lessons/layers-of-defence.vi'),
    }),
    [`${ID}.defence-range`]: { kind: 'custom', component: DefenceRange },
    [`${ID}.red-teaming`]: theoryUnit({
      en: () => import('./lessons/red-teaming.en'),
      vi: () => import('./lessons/red-teaming.vi'),
    }),
    [`${ID}.the-leaking-assistant`]: { kind: 'custom', component: LeakingAssistant },
    [`${ID}.trust-and-the-law`]: theoryUnit({
      en: () => import('./lessons/trust-and-the-law.en'),
      vi: () => import('./lessons/trust-and-the-law.vi'),
    }),
    [`${ID}.fair-enough`]: { kind: 'custom', component: FairEnough },
  },
};
