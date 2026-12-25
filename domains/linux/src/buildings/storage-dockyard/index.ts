import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { arrayLab } from './array-lab';
import { bootScenario, rebuildScenario, snapshotScenario, STORAGE_TEXT } from './storage-scenarios';
import { stillFull } from './volume-challenge';

export const content: BuildingContent = {
  units: {
    'linux.storage-dockyard.volumes-and-arrays': theoryUnit({
      en: () => import('./lessons/volumes-and-arrays.en'),
      vi: () => import('./lessons/volumes-and-arrays.vi'),
    }),
    'linux.storage-dockyard.three-bad-days': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three accidents that begin quietly. A RAID 5 is rebuilt and meets a sector nobody has read for months. A snapshot collects more changes than it has room for. And a server does not come back, because one line in fstab names a disk that is gone. The state panels show `/proc/mdstat`, `lvs` and the file itself.',
        'Ba tai nạn bắt đầu rất lặng lẽ. Một RAID 5 được dựng lại và gặp một sector nhiều tháng không ai đọc. Một snapshot gom nhiều thay đổi hơn sức chứa. Và một server không quay lại, vì một dòng trong fstab nêu tên một cái đĩa đã không còn. Các bảng trạng thái cho thấy `/proc/mdstat`, `lvs` và chính file đó.',
      ),
      scenarios: [
        { id: 'rebuild', ...STORAGE_TEXT.rebuild, build: rebuildScenario },
        { id: 'snapshot', ...STORAGE_TEXT.snapshot, build: snapshotScenario },
        { id: 'boot', ...STORAGE_TEXT.boot, build: bootScenario },
      ],
    },
    'linux.storage-dockyard.plan-the-array': { kind: 'lab', lab: arrayLab },
    'linux.storage-dockyard.still-full': { kind: 'challenge', challenge: stillFull },
  },
};
