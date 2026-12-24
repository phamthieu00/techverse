import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { acceptQueueLab } from './accept-queue-lab';
import { outOfPorts } from './ports-challenge';
import { bindScenario, closeScenario, namesScenario, SCENARIO_TEXT } from './scenarios';

export const content: BuildingContent = {
  units: {
    'linux.network-barracks.host-network-primer': theoryUnit({
      en: () => import('./lessons/host-network-primer.en'),
      vi: () => import('./lessons/host-network-primer.vi'),
    }),
    'linux.network-barracks.sockets-and-names': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three short traces of what one host knows about its own connections: a service that only answers on the server itself, a socket state that clears itself next to one that never does, and a name that `dig` and the application resolve differently. Open the state panels to see `ss` and `getent` as the host would print them.',
        'Ba trace ngắn về những gì một máy biết về các kết nối của chính nó: một service chỉ trả lời ngay trên server, một trạng thái socket tự hết đặt cạnh một trạng thái không bao giờ hết, và một cái tên mà `dig` và ứng dụng phân giải ra hai kết quả khác nhau. Hãy mở các bảng trạng thái để xem `ss` và `getent` đúng như máy in ra.',
      ),
      scenarios: [
        { id: 'bind', ...SCENARIO_TEXT.bind, build: bindScenario },
        { id: 'close', ...SCENARIO_TEXT.close, build: closeScenario },
        { id: 'names', ...SCENARIO_TEXT.names, build: namesScenario },
      ],
    },
    'linux.network-barracks.accept-queue': { kind: 'lab', lab: acceptQueueLab },
    'linux.network-barracks.out-of-ports': { kind: 'challenge', challenge: outOfPorts },
  },
};
