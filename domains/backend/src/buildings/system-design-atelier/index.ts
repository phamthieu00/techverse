import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { consensusLab } from './consensus-lab';
import { countAnyTerm, countOwnTerm, splitVote } from './raft-scenarios';
import { sizeTheStoreLab } from './size-the-store';
import { asyncLag, partition, readYourWrites } from './three-copies';
import { twoOclockElections } from './two-oclock-elections';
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
    'backend.system-design-atelier.raft-primer': theoryUnit({
      en: () => import('./lessons/raft-primer.en'),
      vi: () => import('./lessons/raft-primer.vi'),
    }),
    'backend.system-design-atelier.raft-elections': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Five members, step by step. In the first run two candidates split the votes, and random timers settle it. The other two runs replay Figure 8 of the Raft paper: an entry of an old term reaches a majority of the members, and the leader has to decide whether that is enough. Watch the logs panel: a member votes only for a candidate whose last entry is at least as recent as its own.',
        'Năm thành viên, đi từng bước. Ở lần chạy đầu, hai ứng viên chia đôi số phiếu, và bộ đếm giờ ngẫu nhiên phân định. Hai lần chạy còn lại phát lại Hình 8 trong bài báo Raft: một entry thuộc term cũ tới được đa số thành viên, và leader phải quyết định như vậy đã đủ chưa. Hãy theo dõi bảng log: một thành viên chỉ bầu cho ứng viên có entry cuối ít nhất cũng mới bằng của mình.',
      ),
      scenarios: [
        {
          id: 'split-vote',
          label: L('A split vote', 'Phiếu bị chia đôi'),
          description: L('Nobody wins term 3. New random timers let one member start first in term 4.', 'Không ai thắng term 3. Bộ đếm giờ ngẫu nhiên mới để một thành viên khởi động trước ở term 4.'),
          build: splitVote,
        },
        {
          id: 'count-any-term',
          label: L('Counting copies of an old entry', 'Đếm bản sao của entry cũ'),
          description: L('The leader commits an entry of an earlier term because three of five have it, and the write is lost.', 'Leader commit một entry thuộc term trước vì ba trên năm đã có nó, và lượt ghi bị mất.'),
          build: countAnyTerm,
        },
        {
          id: 'count-own-term',
          label: L('Counting only the own term', 'Chỉ đếm term của mình'),
          description: L('The same crashes with the rule of Raft: the write is acknowledged later, and it stays.', 'Cũng những cú sập đó với quy tắc của Raft: lượt ghi được xác nhận muộn hơn, và nó ở lại.'),
          build: countOwnTerm,
        },
      ],
    },
    'backend.system-design-atelier.consensus-group': { kind: 'lab', lab: consensusLab },
    'backend.system-design-atelier.two-oclock-elections': { kind: 'challenge', challenge: twoOclockElections },
  },
};
