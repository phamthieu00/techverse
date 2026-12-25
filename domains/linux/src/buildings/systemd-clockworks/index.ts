import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, same } from '@techverse/i18n';
import { missedBackups } from './backup-challenge';
import { readOnlyFeed } from './readonly-challenge';
import { restartLab } from './restart-lab';
import { sandboxLab } from './sandbox-lab';
import { breakInScenario, socketScenario } from './sandbox-scenarios';
import { afterNetworkOnline, afterNetworkTarget, SCENARIO_TEXT } from './scenarios';

export const content: BuildingContent = {
  units: {
    'linux.systemd-clockworks.systemd-primer': theoryUnit({
      en: () => import('./lessons/systemd-primer.en'),
      vi: () => import('./lessons/systemd-primer.vi'),
    }),
    'linux.systemd-clockworks.boot-ordering': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One VM boots twice with the same service and two different unit files. Follow systemd as it builds the start transaction, waits (or does not wait) for the network, and decides when "Started" may be logged.',
        'Cùng một VM khởi động hai lần với cùng một service nhưng hai file unit khác nhau. Hãy theo dõi systemd dựng transaction khởi động, chờ (hoặc không chờ) mạng, và quyết định khi nào được ghi "Started".',
      ),
      scenarios: [
        { id: 'network-target', ...SCENARIO_TEXT['network-target'], build: afterNetworkTarget },
        { id: 'network-online', ...SCENARIO_TEXT['network-online'], build: afterNetworkOnline },
      ],
    },
    'linux.systemd-clockworks.restart-policy': { kind: 'lab', lab: restartLab },
    'linux.systemd-clockworks.missed-backups': { kind: 'challenge', challenge: missedBackups },
    'linux.systemd-clockworks.sandboxing': theoryUnit({
      en: () => import('./lessons/sandboxing.en'),
      vi: () => import('./lessons/sandboxing.vi'),
    }),
    'linux.systemd-clockworks.two-break-ins': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'The same bug is exploited twice, once in a service with default settings and once in a hardened one. Watch which setting stops which attempt. The third run shows systemd holding a port open while the service behind it is replaced.',
        'Cùng một lỗi bị khai thác hai lần, một lần trong service với thiết lập mặc định và một lần trong service đã siết chặt. Hãy xem thiết lập nào chặn lần thử nào. Lượt thứ ba cho thấy systemd giữ cổng mở trong khi service phía sau được thay thế.',
      ),
      scenarios: [
        { id: 'open', label: L('Default settings', 'Thiết lập mặc định'), description: L('The service runs as root. One bug costs the whole host.', 'Service chạy bằng root. Một lỗi làm mất cả máy.'), build: () => breakInScenario(false) },
        { id: 'hardened', label: L('The same bug, hardened', 'Cùng lỗi đó, đã siết chặt'), description: L('Each attempt is stopped, by a different line of the unit.', 'Mỗi lần thử đều bị chặn, bởi một dòng khác nhau trong unit.'), build: () => breakInScenario(true) },
        { id: 'socket', label: same('Socket activation'), description: L('A restart during which no customer is refused.', 'Một lần restart mà không khách hàng nào bị từ chối.'), build: socketScenario },
      ],
    },
    'linux.systemd-clockworks.harden-the-unit': { kind: 'lab', lab: sandboxLab },
    'linux.systemd-clockworks.read-only-for-one': { kind: 'challenge', challenge: readOnlyFeed },
  },
};
