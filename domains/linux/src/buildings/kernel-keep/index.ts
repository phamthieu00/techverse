import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { outOfCommit } from './commit-challenge';
import { oomLab } from './oom-lab';
import { loadScenario, pageCacheScenario, SCENARIO_TEXT, syscallScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'linux.kernel-keep.kernel-primer': theoryUnit({
      en: () => import('./lessons/kernel-primer.en'),
      vi: () => import('./lessons/kernel-primer.vi'),
    }),
    'linux.kernel-keep.kernel-at-work': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three short traces of the kernel doing its job: a program crossing into kernel space with system calls, the page cache taking "free" memory and handing it back, and a load average that climbs while the CPUs sit idle. Open the state panels to see `strace -c`, `free -m`, `top` and `vmstat` as the kernel would report them.',
        'Ba trace ngắn về kernel đang làm việc: một chương trình bước vào kernel space bằng system call, page cache lấy bộ nhớ "free" rồi trả lại, và một load average tăng vọt trong khi CPU ngồi không. Hãy mở các bảng trạng thái để xem `strace -c`, `free -m`, `top` và `vmstat` đúng như kernel báo cáo.',
      ),
      scenarios: [
        { id: 'syscalls', ...SCENARIO_TEXT.syscalls, build: syscallScenario },
        { id: 'page-cache', ...SCENARIO_TEXT['page-cache'], build: pageCacheScenario },
        { id: 'load', ...SCENARIO_TEXT.load, build: loadScenario },
      ],
    },
    'linux.kernel-keep.oom-lab': { kind: 'lab', lab: oomLab },
    'linux.kernel-keep.out-of-commit': { kind: 'challenge', challenge: outOfCommit },
  },
};
