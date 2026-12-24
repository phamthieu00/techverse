import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { encapsulationScenario, fragmentationScenario, pmtudScenario, SCENARIO_TEXT } from './scenarios';
import { stalledClone } from './stalled-clone';
import { tunnelLab } from './tunnel-lab';

export const content: BuildingContent = {
  units: {
    'networking.osi-gatehouse.layers-and-encapsulation': theoryUnit({
      en: () => import('./lessons/layers-and-encapsulation.en'),
      vi: () => import('./lessons/layers-and-encapsulation.vi'),
    }),
    'networking.osi-gatehouse.encapsulation-walk': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three journeys through the layers. First a request grows five headers on the way down and loses them on the way up, while the switch and the router each read only as deep as they need. Then a datagram too big for a tunnel is fragmented, and finally TCP discovers the tunnel’s MTU instead.',
        'Ba hành trình qua các tầng. Đầu tiên một yêu cầu mọc thêm năm header khi đi xuống và mất dần chúng khi đi lên, trong khi switch và router mỗi thiết bị chỉ đọc sâu đến mức cần thiết. Sau đó một datagram quá lớn cho tunnel bị phân mảnh, và cuối cùng TCP tự dò ra MTU của tunnel thay vì bị phân mảnh.',
      ),
      scenarios: [
        { id: 'encapsulation', ...SCENARIO_TEXT.encapsulation, build: encapsulationScenario },
        { id: 'fragmentation', ...SCENARIO_TEXT.fragmentation, build: fragmentationScenario },
        { id: 'pmtud', ...SCENARIO_TEXT.pmtud, build: pmtudScenario },
      ],
    },
    'networking.osi-gatehouse.tunnel-mtu-lab': { kind: 'lab', lab: tunnelLab },
    'networking.osi-gatehouse.the-stalled-clone': { kind: 'challenge', challenge: stalledClone },
  },
};
