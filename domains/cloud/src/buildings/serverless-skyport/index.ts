import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { chargedTwiceChallenge } from './charged-twice-challenge';
import { queueLab } from './queue-lab';
import { environmentScenario, gatewayScenario, poisonScenario } from './skyport-scenarios';

export const content: BuildingContent = {
  units: {
    'cloud.serverless-skyport.functions-and-queues': theoryUnit({
      en: () => import('./lessons/functions-and-queues.en'),
      vi: () => import('./lessons/functions-and-queues.vi'),
    }),
    'cloud.serverless-skyport.cold-slow-poisoned': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A function exists only while it is needed, and that shows. Watch an environment being created, reused and joined by a second one. Then see an API give up on a function that is still working. Finally, follow one malformed order through a queue and count how often its innocent neighbours are charged.',
        'Một function chỉ tồn tại khi có việc cần tới nó, và điều đó để lại dấu vết. Hãy xem một environment được tạo ra, dùng lại rồi có thêm cái thứ hai. Tiếp theo, xem một API bỏ cuộc trong khi function vẫn đang làm việc. Cuối cùng, theo một đơn hỏng đi qua hàng đợi và đếm xem các đơn vô can đứng cạnh nó bị trừ tiền bao nhiêu lần.',
      ),
      scenarios: [
        { id: 'environments', label: L('Cold and warm', 'Lạnh và ấm'), description: L('A first request, a second one, and two at the same time.', 'Một request đầu tiên, một request sau đó, và hai cái cùng lúc.'), build: environmentScenario },
        { id: 'gateway-limit', label: L('Thirty seconds at the door', 'Ba mươi giây trước cửa'), description: L('A 42-second function behind an HTTP API.', 'Một function chạy 42 giây sau một HTTP API.'), build: gatewayScenario },
        { id: 'poison-message', label: L('A poison message', 'Một message độc'), description: L('One bad order in a batch of ten, with and without partial responses.', 'Một đơn hỏng trong lô mười đơn, có và không có partial response.'), build: poisonScenario },
      ],
    },
    'cloud.serverless-skyport.orders-on-a-queue': { kind: 'lab', lab: queueLab },
    'cloud.serverless-skyport.charged-twice': { kind: 'challenge', challenge: chargedTwiceChallenge },
  },
};
