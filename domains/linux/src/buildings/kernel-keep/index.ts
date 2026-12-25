import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { bottleneckLab } from './bottleneck-lab';
import { outOfCommit } from './commit-challenge';
import { loadForty } from './load-challenge';
import { oomLab } from './oom-lab';
import { cpuScenario, PRESSURE_TEXT, utilScenario } from './pressure-scenarios';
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
    'linux.kernel-keep.finding-the-bottleneck': theoryUnit({
      en: () => import('./lessons/finding-the-bottleneck.en'),
      vi: () => import('./lessons/finding-the-bottleneck.vi'),
    }),
    'linux.kernel-keep.busy-is-not-full': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Two numbers that mislead almost everybody once. First `%util`, which reads 100 on a drive that is bored and on a volume that is at its limit. Then a slow CPU, which has three causes that need three different cures. The panels show `iostat`, `mpstat` and the pressure files.',
        'Hai con số từng đánh lừa hầu hết mọi người ít nhất một lần. Trước hết là `%util`, cùng hiện 100 trên một ổ đĩa đang rảnh rang và trên một volume đã chạm giới hạn. Sau đó là chuyện CPU chậm, với ba nguyên nhân cần ba cách chữa khác nhau. Các bảng cho thấy `iostat`, `mpstat` và các file pressure.',
      ),
      scenarios: [
        { id: 'util', ...PRESSURE_TEXT.util, build: utilScenario },
        { id: 'cpu', ...PRESSURE_TEXT.cpu, build: cpuScenario },
      ],
    },
    'linux.kernel-keep.next-bottleneck': { kind: 'lab', lab: bottleneckLab },
    'linux.kernel-keep.load-forty': { kind: 'challenge', challenge: loadForty },
  },
};
