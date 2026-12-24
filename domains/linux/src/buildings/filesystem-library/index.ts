import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { noSpaceLeft } from './inode-challenge';
import { deletedOpenScenario, linksScenario, mountShadowScenario } from './scenarios';
import { sharedDirLab } from './shared-dir-lab';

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
  },
};
