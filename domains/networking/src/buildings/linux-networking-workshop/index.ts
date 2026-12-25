import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { overlayLab } from './overlay-lab';
import { deliveredScenario, OVERLAY_TEXT, staleScenario, tooBigScenario } from './overlay-scenarios';
import { outboundScenario, publishedScenario, SCENARIO_TEXT, switchedScenario } from './scenarios';
import { silentSandboxes } from './silent-sandboxes';
import { smallTalkOnly } from './small-talk-only';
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
    'networking.linux-networking-workshop.overlay-networks': theoryUnit({
      en: () => import('./lessons/overlay-networks.en'),
      vi: () => import('./lessons/overlay-networks.vi'),
    }),
    'networking.linux-networking-workshop.between-two-hosts': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Two pods on two hosts, and a network in between that knows nothing about pods. Follow a ping through three lookups into a **VXLAN** tunnel and out again. Then see what happens when one table entry is out of date, and when a pod sends packets as large as the host’s.',
        'Hai pod trên hai host, và ở giữa là một mạng không biết gì về pod. Hãy theo một gói ping qua ba lần tra bảng, vào một tunnel **VXLAN** rồi đi ra. Sau đó xem chuyện gì xảy ra khi một mục trong bảng đã cũ, và khi pod gửi những gói lớn ngang với gói của host.',
      ),
      scenarios: [
        { id: 'delivered', ...OVERLAY_TEXT.delivered, build: deliveredScenario },
        { id: 'stale', ...OVERLAY_TEXT.stale, build: staleScenario },
        { id: 'too-big', ...OVERLAY_TEXT.tooBig, build: tooBigScenario },
      ],
    },
    'networking.linux-networking-workshop.overlay-lab': { kind: 'lab', lab: overlayLab },
    'networking.linux-networking-workshop.small-talk-only': { kind: 'challenge', challenge: smallTalkOnly },
  },
};
