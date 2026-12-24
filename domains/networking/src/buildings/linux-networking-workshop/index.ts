import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { outboundScenario, publishedScenario, SCENARIO_TEXT, switchedScenario } from './scenarios';
import { silentSandboxes } from './silent-sandboxes';
import { wiringLab } from './wiring-lab';

export const content: BuildingContent = {
  units: {
    'networking.linux-networking-workshop.namespaces-bridges-and-hooks': theoryUnit({
      en: () => import('./lessons/namespaces-bridges-and-hooks.en'),
      vi: () => import('./lessons/namespaces-bridges-and-hooks.vi'),
    }),
    'networking.linux-networking-workshop.inside-the-host': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One Linux host, opened up. First a ping between two network namespaces, which the bridge switches without the IP stack ever noticing. Then a connection from a namespace to the internet, through every netfilter hook and back. Finally a connection from the LAN into a published port, the way a container receives it. Watch the capture panel: the same packet shows up on several interfaces, sometimes with a different address.',
        'Một host Linux, được mở ra xem bên trong. Đầu tiên là một lần ping giữa hai network namespace, được bridge chuyển mạch mà IP stack không hề hay biết. Sau đó là một kết nối từ namespace ra Internet, đi qua mọi hook của netfilter rồi quay về. Cuối cùng là một kết nối từ LAN vào một cổng được publish, đúng cách một container nhận nó. Hãy theo dõi bảng bắt gói: cùng một gói hiện ra trên nhiều interface, đôi khi với địa chỉ khác nhau.',
      ),
      scenarios: [
        { id: 'switched', ...SCENARIO_TEXT.switched, build: switchedScenario },
        { id: 'outbound', ...SCENARIO_TEXT.outbound, build: outboundScenario },
        { id: 'published', ...SCENARIO_TEXT.published, build: publishedScenario },
      ],
    },
    'networking.linux-networking-workshop.wiring-lab': { kind: 'lab', lab: wiringLab },
    'networking.linux-networking-workshop.the-silent-sandboxes': { kind: 'challenge', challenge: silentSandboxes },
  },
};
