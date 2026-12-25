import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { oldConfig } from './old-config';
import { rollingLab } from './rolling-lab';
import { handlerSkipped, inBatches, runTwice } from './scenarios';

export const content: BuildingContent = {
  units: {
    'devops.ansible-yard.playbooks-and-handlers': theoryUnit({
      en: () => import('./lessons/playbooks-and-handlers.en'),
      vi: () => import('./lessons/playbooks-and-handlers.vi'),
    }),
    'devops.ansible-yard.three-runs': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A playbook writes the configuration of `orders-app` and restarts it when the file has changed. Run it twice and compare a module with a shell command. Then let an unrelated task fail before the restart. Last, roll out a value that most servers cannot carry, once everywhere and once in batches.',
        'Một playbook ghi cấu hình của `orders-app` và khởi động lại nó khi file thay đổi. Hãy chạy hai lần rồi so một module với một lệnh shell. Sau đó để một task không liên quan bị lỗi trước lúc khởi động lại. Cuối cùng, đưa ra một giá trị mà phần lớn máy chủ không chịu nổi, một lần ở mọi nơi và một lần theo từng đợt.',
      ),
      scenarios: [
        { id: 'twice', label: L('The same run, twice', 'Cùng một lần chạy, hai lượt'), description: L('changed, then ok, and what a shell command does instead.', 'changed, rồi ok, và một lệnh shell thì làm gì.'), build: runTwice },
        { id: 'skipped', label: L('The lost handler', 'Handler bị mất'), description: L('A later error leaves a new file next to an old process.', 'Một lỗi phía sau để lại file mới bên cạnh tiến trình cũ.'), build: handlerSkipped },
        { id: 'batches', label: L('In batches', 'Theo từng đợt'), description: L('serial and max_fail_percentage against a bad value.', 'serial và max_fail_percentage trước một giá trị sai.'), build: inBatches },
      ],
    },
    'devops.ansible-yard.rolling-change': { kind: 'lab', lab: rollingLab },
    'devops.ansible-yard.old-config': { kind: 'challenge', challenge: oldConfig },
  },
};
