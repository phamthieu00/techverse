import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { acceptQueueLab } from './accept-queue-lab';
import { firewallLab } from './firewall-lab';
import { acceptScenario, familyScenario, FIREWALL_TEXT, reloadScenario } from './firewall-scenarios';
import { outOfPorts } from './ports-challenge';
import { publishedPort } from './published-challenge';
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
    'linux.network-barracks.nftables-on-a-host': theoryUnit({
      en: () => import('./lessons/nftables-on-a-host.en'),
      vi: () => import('./lessons/nftables-on-a-host.vi'),
    }),
    'linux.network-barracks.firewall-surprises': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three surprises on one host: rules that cover only IPv4, an accept that another table overrules, and a reload that stops half-way while your session goes on. The panels show the ruleset and the lines of `nft monitor trace`, so you can see which rule decided.',
        'Ba điều bất ngờ trên một máy: bộ quy tắc chỉ bao gồm IPv4, một accept bị table khác gạt đi, và một lần nạp lại dừng giữa chừng trong khi phiên của bạn vẫn chạy. Các bảng cho thấy bộ quy tắc và các dòng của `nft monitor trace`, để bạn biết quy tắc nào đã quyết định.',
      ),
      scenarios: [
        { id: 'family', ...FIREWALL_TEXT.family, build: familyScenario },
        { id: 'accept', ...FIREWALL_TEXT.accept, build: acceptScenario },
        { id: 'script', ...FIREWALL_TEXT.script, build: () => reloadScenario('script') },
        { id: 'transaction', ...FIREWALL_TEXT.transaction, build: () => reloadScenario('transaction') },
      ],
    },
    'linux.network-barracks.close-the-host': { kind: 'lab', lab: firewallLab },
    'linux.network-barracks.published-anyway': { kind: 'challenge', challenge: publishedPort },
  },
};
