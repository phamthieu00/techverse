import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { exit137 } from './exit-challenge';
import { strangeOwner } from './owner-challenge';
import { rootlessLab } from './rootless-lab';
import { layersScenario, ownersScenario, refusedScenario, ROOTLESS_TEXT } from './rootless-scenarios';
import { byHandScenario, pidOneScenario, rootInsideScenario, SCENARIO_TEXT } from './scenarios';
import { sizingLab } from './sizing-lab';

export const content: BuildingContent = {
  units: {
    'linux.namespace-vaults.container-primitives': theoryUnit({
      en: () => import('./lessons/container-primitives.en'),
      vi: () => import('./lessons/container-primitives.vi'),
    }),
    'linux.namespace-vaults.piece-by-piece': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three traces of the kernel features behind every container: one built by hand with `mount`, `unshare` and `pivot_root`, the special rules for PID 1 of a PID namespace, and what "root" may do with and without a user namespace. Open the state panels to see `ps`, `/proc/PID/ns`, `uid_map` and `CapEff` change.',
        'Ba trace về các tính năng kernel đứng sau mọi container: một container dựng bằng tay với `mount`, `unshare` và `pivot_root`, những quy tắc riêng cho PID 1 của một PID namespace, và "root" được làm gì khi có và khi không có user namespace. Hãy mở các bảng trạng thái để xem `ps`, `/proc/PID/ns`, `uid_map` và `CapEff` thay đổi.',
      ),
      scenarios: [
        { id: 'by-hand', ...SCENARIO_TEXT['by-hand'], build: byHandScenario },
        { id: 'pid-one', ...SCENARIO_TEXT['pid-one'], build: pidOneScenario },
        { id: 'root-inside', ...SCENARIO_TEXT['root-inside'], build: rootInsideScenario },
      ],
    },
    'linux.namespace-vaults.size-to-cgroup': { kind: 'lab', lab: sizingLab },
    'linux.namespace-vaults.exit-137': { kind: 'challenge', challenge: exit137 },
    'linux.namespace-vaults.images-and-rootless': theoryUnit({
      en: () => import('./lessons/images-and-rootless.en'),
      vi: () => import('./lessons/images-and-rootless.vi'),
    }),
    'linux.namespace-vaults.layers-and-owners': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'First, what an overlay does when a container reads, changes and deletes files of its image. Then one directory with three owners, seen from the host and from a rootless container. Last, four things a rootless container is refused, each with its remedy. The state panels show the layers and the output of `ls -ln`.',
        'Trước tiên là việc overlay làm khi một container đọc, sửa và xoá file của image. Tiếp theo là một thư mục có ba chủ sở hữu, nhìn từ máy và từ một container rootless. Cuối cùng là bốn việc mà container rootless bị từ chối, kèm cách xử lý từng việc. Các bảng trạng thái cho thấy các layer và output của `ls -ln`.',
      ),
      scenarios: [
        { id: 'layers', ...ROOTLESS_TEXT.layers, build: layersScenario },
        { id: 'owners', ...ROOTLESS_TEXT.owners, build: ownersScenario },
        { id: 'refused', ...ROOTLESS_TEXT.refused, build: refusedScenario },
      ],
    },
    'linux.namespace-vaults.run-it-rootless': { kind: 'lab', lab: rootlessLab },
    'linux.namespace-vaults.owned-by-100998': { kind: 'challenge', challenge: strangeOwner },
  },
};
