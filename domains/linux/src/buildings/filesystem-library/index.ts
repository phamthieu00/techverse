import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { emptyPrices } from './crash-challenge';
import { noSpaceLeft } from './inode-challenge';
import { deletedOpenScenario, linksScenario, mountShadowScenario } from './scenarios';
import { saveLab } from './save-lab';
import { sharedDirLab } from './shared-dir-lab';
import { bufferedScenario, replaceScenario } from './write-scenarios';

export const content: BuildingContent = {
  units: {
    'linux.filesystem-library.fs-primer': theoryUnit({
      en: () => import('./lessons/fs-primer.en'),
      vi: () => import('./lessons/fs-primer.vi'),
    }),
    'linux.filesystem-library.under-the-names': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A file name is only a directory entry pointing at an inode, and a path only reaches the filesystem that is mounted there. Watch the kernel keep the inode table, the link count and the block count, and see why du and df can disagree.',
        'Tên file chỉ là một mục trong thư mục trỏ tới một inode, và một đường dẫn chỉ chạm tới filesystem đang được mount ở đó. Hãy xem kernel giữ bảng inode, số link và số block ra sao, và vì sao du với df có thể nói khác nhau.',
      ),
      scenarios: [
        {
          id: 'links',
          label: L('Hard links and symlinks', 'Hard link và symlink'),
          description: L('Two names for one inode, a path that dangles, and a link that cannot cross filesystems.', 'Hai tên cho một inode, một đường dẫn bị treo, và một link không thể vượt qua filesystem.'),
          build: linksScenario,
        },
        {
          id: 'deleted-open',
          label: L('Deleted, but still open', 'Đã xoá, nhưng vẫn đang mở'),
          description: L('rm a 7.8 GiB log that a process is writing: du drops, df does not.', 'rm một file log 7.8 GiB mà một tiến trình đang ghi: du giảm, df thì không.'),
          build: deletedOpenScenario,
        },
        {
          id: 'mount-shadow',
          label: L('Files hidden under a mount', 'File bị che dưới một điểm mount'),
          description: L('Data written before a volume was mounted fills the root disk where no path can reach it.', 'Dữ liệu ghi trước khi ổ được mount làm đầy ổ gốc ở chỗ không đường dẫn nào chạm tới.'),
          build: mountShadowScenario,
        },
      ],
    },
    'linux.filesystem-library.shared-dir-lab': { kind: 'lab', lab: sharedDirLab },
    'linux.filesystem-library.no-space-left': { kind: 'challenge', challenge: noSpaceLeft },
    'linux.filesystem-library.durable-writes': theoryUnit({
      en: () => import('./lessons/durable-writes.en'),
      vi: () => import('./lessons/durable-writes.vi'),
    }),
    'linux.filesystem-library.the-life-of-a-write': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A write passes through RAM, the journal and the disk, and a power cut can come at any point. Watch an order that was confirmed but never left the page cache, a config file replaced with two flushes in the right order, and the same replacement without them, which leaves an empty file. The panel always shows what a reboot would find.',
        'Một lần ghi đi qua RAM, journal rồi tới đĩa, và mất điện có thể ập tới ở bất kỳ điểm nào. Hãy xem một đơn hàng đã được xác nhận nhưng chưa từng rời page cache, một file cấu hình được thay với hai lần đẩy xuống đĩa đúng thứ tự, và cũng lần thay đó nhưng thiếu chúng, để lại một file rỗng. Bảng trạng thái luôn cho biết sau khi khởi động lại sẽ thấy gì.',
      ),
      scenarios: [
        {
          id: 'buffered',
          label: L('write() and nothing else', 'Chỉ write(), không gì khác'),
          description: L('Confirmed to the customer, lost 12 seconds later.', 'Đã xác nhận với khách, 12 giây sau thì mất.'),
          build: bufferedScenario,
        },
        {
          id: 'safe',
          label: L('fsync, rename, fsync', 'fsync, rename, fsync'),
          description: L('At every moment the old file or the new one, always complete.', 'Lúc nào cũng là file cũ hoặc file mới, luôn nguyên vẹn.'),
          build: () => replaceScenario(true),
        },
        {
          id: 'rename-only',
          label: L('rename without fsync, on XFS', 'rename không fsync, trên XFS'),
          description: L('The name reaches the disk before the content.', 'Cái tên xuống tới đĩa trước nội dung.'),
          build: () => replaceScenario(false),
        },
      ],
    },
    'linux.filesystem-library.survive-the-power-cut': { kind: 'lab', lab: saveLab },
    'linux.filesystem-library.empty-after-the-crash': { kind: 'challenge', challenge: emptyPrices },
  },
};
