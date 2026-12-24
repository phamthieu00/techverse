import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { alwaysSucceeds } from './backup-challenge';
import { pathLab } from './path-lab';
import { notFoundScenario, pipefailScenario, pipelineScenario } from './scenarios';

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
  },
};
