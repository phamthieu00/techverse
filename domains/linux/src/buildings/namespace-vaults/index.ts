import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { exit137 } from './exit-challenge';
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
  },
};
