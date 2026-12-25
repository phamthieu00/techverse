import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { breakingCalls } from './breaking-calls';
import { bloatScenario, farScenario, nearScenario } from './latency-scenes';
import { queueLab } from './queue-lab';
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
    'networking.osi-gatehouse.where-latency-comes-from': theoryUnit({
      en: () => import('./lessons/where-latency-comes-from.en'),
      vi: () => import('./lessons/where-latency-comes-from.vi'),
    }),
    'networking.osi-gatehouse.latency-up-close': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The same page twice, first from a server 14,000 km away and then through an edge nearby: count the round trips and see which of them get shorter. The third scenario leaves distance aside. A single upload fills the buffer of a modem, and a phone call has to wait behind it.',
        'Cùng một trang, hai lần: lần đầu từ máy chủ cách 14.000 km, lần sau qua một edge ở gần. Hãy đếm số vòng khứ hồi và xem vòng nào ngắn lại. Kịch bản thứ ba bỏ khoảng cách sang một bên. Chỉ một lần tải lên đã lấp đầy bộ đệm của modem, và cuộc gọi phải chờ phía sau nó.',
      ),
      scenarios: [
        { id: 'far', label: L('A distant server', 'Máy chủ ở xa'), description: L('Six round trips, and hardly any time spent on bandwidth.', 'Sáu vòng khứ hồi, và gần như không tốn thời gian cho băng thông.'), build: farScenario },
        { id: 'near', label: L('A nearby edge', 'Edge ở gần'), description: L('Short handshakes, but the way to the origin remains.', 'Bắt tay ngắn lại, nhưng đường tới máy chủ gốc vẫn còn.'), build: nearScenario },
        { id: 'bufferbloat', label: L('A full buffer', 'Bộ đệm đầy'), description: L('An upload ruins a call on a healthy line.', 'Một lần tải lên phá hỏng cuộc gọi trên đường truyền khoẻ mạnh.'), build: bloatScenario },
      ],
    },
    'networking.osi-gatehouse.queue-control-lab': { kind: 'lab', lab: queueLab },
    'networking.osi-gatehouse.the-breaking-calls': { kind: 'challenge', challenge: breakingCalls },
  },
};
