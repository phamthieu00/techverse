import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { failoverLab } from './failover-lab';
import { pendingRebootChallenge } from './pending-reboot-challenge';
import { failoverScenario, replicaScenario, restoreScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'cloud.rds-reservoir.rds-primer': theoryUnit({
      en: () => import('./lessons/rds-primer.en'),
      vi: () => import('./lessons/rds-primer.vi'),
    }),
    'cloud.rds-reservoir.standby-replica-restore': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three copies of a database, three different jobs. First, the **standby** of a Multi-AZ instance: every commit waits for it, it serves no reads, and when the primary disappears it takes over through a DNS change that your application has to notice. Then a **read replica**: it answers queries a little late, refuses writes, and becomes a separate database when someone promotes it. Finally, **automated backups**: they undo a mistake that both of the others would have copied, but always into a new instance.',
        'Ba bản sao của một cơ sở dữ liệu, ba nhiệm vụ khác nhau. Đầu tiên là **standby** của một instance Multi-AZ: commit nào cũng chờ nó, nó không phục vụ lần đọc nào, và khi primary biến mất nó tiếp quản qua một thay đổi DNS mà ứng dụng của bạn phải tự nhận ra. Tiếp theo là **read replica**: nó trả lời truy vấn hơi muộn, từ chối lệnh ghi, và trở thành một cơ sở dữ liệu riêng khi có người promote nó. Cuối cùng là **sao lưu tự động**: chúng gỡ được một sai lầm mà cả hai bản kia đều đã sao chép theo, nhưng luôn gỡ vào một instance mới.',
      ),
      scenarios: [
        { id: 'multi-az-failover', label: L('A Multi-AZ failover', 'Một lần failover Multi-AZ'), description: L('A synchronous commit, a host that vanishes, a DNS record that moves, and an application that finds its way back.', 'Một commit đồng bộ, một host biến mất, một bản ghi DNS được chuyển đi, và một ứng dụng tìm lại đường.'), build: failoverScenario },
        { id: 'replica-lag', label: L('A read replica: lag and promotion', 'Read replica: độ trễ và promotion'), description: L('A stale read two hundred milliseconds after a commit, a refused write, and a promotion that leaves two databases.', 'Một lần đọc dữ liệu cũ hai trăm mili giây sau khi commit, một lệnh ghi bị từ chối, và một lần promote để lại hai cơ sở dữ liệu.'), build: replicaScenario },
        { id: 'point-in-time', label: L('Point-in-time recovery', 'Khôi phục theo thời điểm'), description: L('A DELETE missing one condition, a restore to seven seconds before it, and the rows copied back from a second instance.', 'Một lệnh DELETE thiếu một điều kiện, một lần khôi phục về bảy giây trước đó, và các dòng được chép lại từ một instance thứ hai.'), build: restoreScenario },
      ],
    },
    'cloud.rds-reservoir.survive-the-failover': { kind: 'lab', lab: failoverLab },
    'cloud.rds-reservoir.pending-reboot': { kind: 'challenge', challenge: pendingRebootChallenge },
  },
};
