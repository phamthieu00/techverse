import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { fdLab } from './fd-lab';
import { sleepingExport } from './hang-challenge';
import { dStateScenario, leakScenario, straceScenario } from './inspect-scenarios';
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
    'linux.process-hall.inside-a-process': theoryUnit({
      en: () => import('./lessons/inside-a-process.en'),
      vi: () => import('./lessons/inside-a-process.vi'),
    }),
    'linux.process-hall.asking-the-kernel': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three processes with three problems. One loses a descriptor with every failed request, one ignores even SIGKILL, and one was healthy until somebody looked at it with strace. Watch what the kernel knows about each of them.',
        'Ba tiến trình với ba vấn đề. Một cái mất một descriptor sau mỗi request thất bại, một cái phớt lờ cả SIGKILL, và một cái vẫn khoẻ cho tới khi có người dùng strace nhìn vào. Hãy xem kernel biết gì về từng cái.',
      ),
      scenarios: [
        { id: 'fd-leak', label: L('One forgotten close()', 'Một close() bị quên'), description: L('Failed requests leave a descriptor behind until accept() returns EMFILE.', 'Request thất bại để lại một descriptor, cho tới khi accept() trả về EMFILE.'), build: leakScenario },
        { id: 'd-state', label: L('kill -9 has no effect', 'kill -9 không có tác dụng'), description: L('A process waits in fsync() for a volume that has stopped answering.', 'Một tiến trình chờ trong fsync() một ổ đĩa đã ngừng trả lời.'), build: dStateScenario },
        { id: 'strace-cost', label: L('The price of strace', 'Cái giá của strace'), description: L('Two stops per system call turn a fast worker into a slow one.', 'Hai lần dừng cho mỗi system call biến một worker nhanh thành chậm.'), build: straceScenario },
      ],
    },
    'linux.process-hall.descriptor-budget': { kind: 'lab', lab: fdLab },
    'linux.process-hall.the-sleeping-export': { kind: 'challenge', challenge: sleepingExport },
  },
};
