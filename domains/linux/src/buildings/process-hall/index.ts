import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { forcedKill, gracefulStop } from './scenarios';
import { stopLab } from './stop-lab';
import { zombieHorde } from './zombie-challenge';

export const content: BuildingContent = {
  units: {
    'linux.process-hall.process-primer': theoryUnit({
      en: () => import('./lessons/process-primer.en'),
      vi: () => import('./lessons/process-primer.vi'),
    }),
    'linux.process-hall.process-lifecycle': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A shell starts a server, and a stop script later asks it to terminate. Every step goes through the kernel: watch the system calls on the way in, the signals on the way out, and the process table changing underneath.',
        'Một shell khởi động một server, rồi sau đó một script dừng yêu cầu nó kết thúc. Bước nào cũng đi qua kernel: hãy xem các system call ở chiều đi, các tín hiệu ở chiều về, và bảng tiến trình thay đổi bên dưới.',
      ),
      scenarios: [
        {
          id: 'sigterm-handled',
          label: L('SIGTERM handled', 'SIGTERM được xử lý'),
          description: L(
            'The handler runs, the last request is answered, and the parent reaps exit status 0.',
            'Handler chạy, yêu cầu cuối cùng được trả lời, và tiến trình cha nhận exit status 0.',
          ),
          build: gracefulStop,
        },
        {
          id: 'sigterm-ignored',
          label: L('SIGTERM ignored, then SIGKILL', 'Bỏ qua SIGTERM, rồi nhận SIGKILL'),
          description: L(
            'The signal is discarded, the grace period runs out, and SIGKILL ends the process with status 137.',
            'Tín hiệu bị loại bỏ, thời gian ân hạn trôi hết, và SIGKILL kết thúc tiến trình với status 137.',
          ),
          build: forcedKill,
        },
      ],
    },
    'linux.process-hall.graceful-stop': { kind: 'lab', lab: stopLab },
    'linux.process-hall.zombie-horde': { kind: 'challenge', challenge: zombieHorde },
  },
};
