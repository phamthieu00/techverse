import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { sizeTheStoreLab } from './size-the-store';
import { asyncLag, partition, readYourWrites } from './three-copies';
import { twoPrimaries } from './two-primaries';

export const content: BuildingContent = {
  units: {
    'backend.system-design-atelier.distributed-data-primer': theoryUnit({
      en: () => import('./lessons/distributed-data-primer.en'),
      vi: () => import('./lessons/distributed-data-primer.vi'),
    }),
    'backend.system-design-atelier.three-copies': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The same small fact, a delivery slot, kept on three machines. In the first two runs a PostgreSQL primary streams its WAL to two asynchronous standbys, and the page is read from whichever standby comes next; watch `replay_lsn` in the replication panel. In the third run the three machines form a consensus group like `etcd`, and the leader is cut off from the other two; watch the **term** and which entries are committed.',
        'Cùng một mẩu dữ liệu nhỏ, khung giờ giao hàng, được giữ trên ba máy. Trong hai lần chạy đầu, một primary PostgreSQL truyền WAL tới hai standby bất đồng bộ, và trang được đọc từ standby nào tới lượt; hãy theo dõi `replay_lsn` trong bảng replication. Ở lần chạy thứ ba, ba máy lập thành một nhóm đồng thuận như `etcd`, và leader bị cắt khỏi hai máy kia; hãy theo dõi **term** và những entry nào được commit.',
      ),
      scenarios: [
        {
          id: 'async-lag',
          label: L('Asynchronous followers', 'Follower bất đồng bộ'),
          description: L('The write succeeds, then the page shows the old value, the new one, and the old one again.', 'Lượt ghi thành công, rồi trang hiện giá trị cũ, giá trị mới, rồi lại giá trị cũ.'),
          build: asyncLag,
        },
        {
          id: 'read-your-writes',
          label: L('Read-your-writes', 'Đọc được điều mình vừa ghi'),
          description: L('The session remembers the WAL position of its write and skips standbys that have not reached it.', 'Session nhớ vị trí WAL của lượt ghi và bỏ qua những standby chưa đi tới đó.'),
          build: readYourWrites,
        },
        {
          id: 'partition',
          label: L('A partition and an election', 'Phân vùng mạng và một cuộc bầu cử'),
          description: L('The cut-off leader cannot commit, the majority elects a new one, and one history survives.', 'Leader bị cắt rời không commit được, phe đa số bầu leader mới, và chỉ một lịch sử còn lại.'),
          build: partition,
        },
      ],
    },
    'backend.system-design-atelier.size-the-store': { kind: 'lab', lab: sizeTheStoreLab },
    'backend.system-design-atelier.two-primaries': { kind: 'challenge', challenge: twoPrimaries },
  },
};
