import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { missedBackups } from './backup-challenge';
import { restartLab } from './restart-lab';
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
  },
};
