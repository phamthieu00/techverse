import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { RunawayBill } from './bill/RunawayBill';
import { GatewayConsole } from './console/GatewayConsole';
import { DriftWatch } from './drift/DriftWatch';
import { normalRequest, providerOutage, wrongHit } from './trace/scenarios';

const ID = 'ai.llmops-tower';

export const content: BuildingContent = {
  units: {
    [`${ID}.the-ai-gateway`]: theoryUnit({
      en: () => import('./lessons/the-ai-gateway.en'),
      vi: () => import('./lessons/the-ai-gateway.vi'),
    }),
    [`${ID}.a-request-through-the-gateway`]: {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A shop chat asks questions through a gateway that can reach two providers. The **state panels** show what the gateway knows at each step: the tokens left for the team, the state of the breaker, the similarity of two questions, and the span that is written at the end. Watch the clock too, because most of these decisions are about seconds.',
        'Chat của một cửa hàng gửi câu hỏi qua một gateway nối tới hai nhà cung cấp. Các **bảng trạng thái** cho thấy gateway biết gì ở mỗi bước: số token còn lại của nhóm, trạng thái circuit breaker, độ giống nhau của hai câu hỏi, và span được ghi ở cuối. Hãy để ý cả đồng hồ, vì phần lớn các quyết định ở đây là chuyện từng giây.',
      ),
      scenarios: [
        {
          id: 'normal',
          label: L('A question, streamed', 'Một câu hỏi, trả lời theo luồng'),
          description: L('Reservation, redaction, cache, route, first chunk and the account at the end.', 'Giữ chỗ token, che tên, cache, chọn tuyến, mẩu đầu tiên và phần quyết toán ở cuối.'),
          build: normalRequest,
        },
        {
          id: 'outage',
          label: L('A provider that says nothing', 'Nhà cung cấp im lặng'),
          description: L('No error arrives. See what the first customer pays for, and why the second one waits less than a second.', 'Không có lỗi nào được báo về. Xem khách thứ nhất phải trả giá cho điều gì, và vì sao khách thứ hai chờ chưa tới một giây.'),
          build: providerOutage,
        },
        {
          id: 'wrong-hit',
          label: L('The cache answers a different question', 'Cache trả lời một câu hỏi khác'),
          description: L('Two questions share almost every word and need different answers. Every measure looks better than before.', 'Hai câu hỏi giống nhau gần như từng chữ mà cần hai câu trả lời khác nhau. Mọi chỉ số đều trông đẹp hơn trước.'),
          build: wrongHit,
        },
      ],
    },
    [`${ID}.what-an-answer-costs`]: theoryUnit({
      en: () => import('./lessons/what-an-answer-costs.en'),
      vi: () => import('./lessons/what-an-answer-costs.vi'),
    }),
    [`${ID}.gateway-console`]: { kind: 'custom', component: GatewayConsole },
    [`${ID}.seeing-inside`]: theoryUnit({
      en: () => import('./lessons/seeing-inside.en'),
      vi: () => import('./lessons/seeing-inside.vi'),
    }),
    [`${ID}.the-runaway-bill`]: { kind: 'custom', component: RunawayBill },
    [`${ID}.mlops-for-tables`]: theoryUnit({
      en: () => import('./lessons/mlops-for-tables.en'),
      vi: () => import('./lessons/mlops-for-tables.vi'),
    }),
    [`${ID}.drift-watch`]: { kind: 'custom', component: DriftWatch },
  },
};
