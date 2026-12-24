import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { integrateLab } from './integrate-lab';
import { conflict, fastForward, threeWay } from './scenarios';
import { vanishedCommit } from './vanished-commit';

export const content: BuildingContent = {
  units: {
    'devops.git-forge.git-history': theoryUnit({
      en: () => import('./lessons/git-history.en'),
      vi: () => import('./lessons/git-history.vi'),
    }),
    'devops.git-forge.merge-paths': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'You build the VAT feature on a branch while Minh keeps working on main. Bring your branch home three times: once when main has not moved, once when Minh changed another file, and once when he changed the very line you did. Watch the history panel on your laptop after each command.',
        'Bạn làm tính năng VAT trên một nhánh riêng trong khi Minh vẫn làm việc trên main. Hãy đưa nhánh của bạn về main ba lần: một lần khi main chưa đi tiếp, một lần khi Minh sửa một file khác, và một lần khi anh ấy sửa đúng dòng bạn đã sửa. Theo dõi bảng lịch sử trên laptop của bạn sau mỗi lệnh.',
      ),
      scenarios: [
        { id: 'fast-forward', label: L('Fast-forward', 'Fast-forward'), description: L('main has not moved: the label just slides forward.', 'main chưa đi tiếp: nhãn chỉ việc trượt lên trước.'), build: fastForward },
        { id: 'three-way', label: L('Three-way merge', 'Merge ba chiều'), description: L('Both sides moved, in different files: a merge commit with two parents.', 'Cả hai bên đều đi tiếp, ở hai file khác nhau: một merge commit có hai cha.'), build: threeWay },
        { id: 'conflict', label: L('Conflict', 'Xung đột'), description: L('Both sides changed the same line: Git stops and asks.', 'Cả hai bên đều sửa cùng một dòng: Git dừng lại và hỏi.'), build: conflict },
      ],
    },
    'devops.git-forge.integrate-and-push': { kind: 'lab', lab: integrateLab },
    'devops.git-forge.vanished-commit': { kind: 'challenge', challenge: vanishedCommit },
  },
};
