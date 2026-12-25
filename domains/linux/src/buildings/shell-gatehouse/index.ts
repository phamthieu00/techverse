import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { alwaysSucceeds } from './backup-challenge';
import { logLab } from './log-lab';
import { pathLab } from './path-lab';
import { quietReport } from './report-challenge';
import { notFoundScenario, pipefailScenario, pipelineScenario } from './scenarios';
import { countScenario, xargsScenario } from './stream-scenarios';

export const content: BuildingContent = {
  units: {
    'linux.shell-gatehouse.shell-primer': theoryUnit({
      en: () => import('./lessons/shell-primer.en'),
      vi: () => import('./lessons/shell-primer.vi'),
    }),
    'linux.shell-gatehouse.pipeline-anatomy': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'One command line, taken apart. Watch bash find each program through PATH, build the pipes, fork a child per command, wire file descriptors with dup2() and open(), and finally collect every exit status.',
        'Mổ xẻ một dòng lệnh. Hãy xem bash tìm từng chương trình theo PATH, dựng các pipe, fork một tiến trình con cho mỗi lệnh, nối file descriptor bằng dup2() và open(), rồi cuối cùng nhận về mọi exit status.',
      ),
      scenarios: [
        {
          id: 'pipeline',
          label: L('grep | sort | uniq -c > file', 'grep | sort | uniq -c > file'),
          description: L('Three processes, two pipes and a redirection, on a real log.', 'Ba tiến trình, hai pipe và một chuyển hướng, chạy trên một file log thật.'),
          build: pipelineScenario,
        },
        {
          id: 'not-found',
          label: L('Command not found (127)', 'Không tìm thấy lệnh (127)'),
          description: L('A typo: the PATH search comes back empty.', 'Gõ nhầm: tìm theo PATH không ra kết quả.'),
          build: notFoundScenario,
        },
        {
          id: 'pipefail',
          label: L('A failure the pipeline hides', 'Lỗi bị pipeline che mất'),
          description: L('grep fails, wc succeeds, and $? only reports wc.', 'grep thất bại, wc thành công, và $? chỉ báo kết quả của wc.'),
          build: pipefailScenario,
        },
      ],
    },
    'linux.shell-gatehouse.path-lab': { kind: 'lab', lab: pathLab },
    'linux.shell-gatehouse.always-succeeds': { kind: 'challenge', challenge: alwaysSucceeds },
    'linux.shell-gatehouse.log-tools': theoryUnit({
      en: () => import('./lessons/log-tools.en'),
      vi: () => import('./lessons/log-tools.vi'),
    }),
    'linux.shell-gatehouse.data-through-pipes': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Follow the data, not the processes. Eight log lines go through a counting pipeline, first with sort and then without it, and you see which tools let lines stream past and which must hold them all. Then find and xargs meet a file name with a space in it, and the wrong file is deleted.',
        'Hãy theo dõi dữ liệu thay vì tiến trình. Tám dòng log đi qua một pipeline đếm, lần đầu có sort, lần sau không, và bạn thấy công cụ nào cho dòng chảy qua, công cụ nào phải giữ lại tất cả. Sau đó find và xargs gặp một tên file có dấu cách, và file bị xoá lại là file khác.',
      ),
      scenarios: [
        {
          id: 'sorted',
          label: L('sort, then uniq -c', 'sort rồi uniq -c'),
          description: L('Equal lines become neighbours, so each client gets one count.', 'Các dòng giống nhau nằm cạnh nhau, nên mỗi client có một số đếm.'),
          build: () => countScenario(true),
        },
        {
          id: 'unsorted',
          label: L('uniq -c without sort', 'uniq -c mà không sort'),
          description: L('The same log, the same tools, a wrong answer and exit status 0.', 'Cùng log, cùng công cụ, câu trả lời sai và exit status 0.'),
          build: () => countScenario(false),
        },
        {
          id: 'xargs',
          label: L('xargs and a space', 'xargs và một dấu cách'),
          description: L('One path becomes two arguments, and rm deletes a file nobody named.', 'Một đường dẫn thành hai đối số, và rm xoá một file không ai nhắc tới.'),
          build: xargsScenario,
        },
      ],
    },
    'linux.shell-gatehouse.ask-the-access-log': { kind: 'lab', lab: logLab },
    'linux.shell-gatehouse.quietly-wrong-report': { kind: 'challenge', challenge: quietReport },
  },
};
