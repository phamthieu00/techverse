import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { integrateLab } from './integrate-lab';
import { lostRemerge } from './lost-remerge';
import { mergeDayLab } from './merge-day-lab';
import { conflict, fastForward, threeWay } from './scenarios';
import { mergeQueue, staleGreen, upToDate } from './team-scenarios';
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
    'devops.git-forge.trunk-and-pull-requests': theoryUnit({
      en: () => import('./lessons/trunk-and-pull-requests.en'),
      vi: () => import('./lessons/trunk-and-pull-requests.vi'),
    }),
    'devops.git-forge.two-green-one-red': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Lan renames a function. Minh, at the same time, writes a new file that calls it by its old name. Both pull requests are green and Git sees no conflict. Land the same pair under three rules and watch where the mistake shows up: on main, on the pull request, or in the queue.',
        'Lan đổi tên một hàm. Cùng lúc đó, Minh viết một file mới gọi hàm ấy bằng tên cũ. Cả hai pull request đều xanh và Git không thấy xung đột nào. Hãy đưa cùng cặp thay đổi này lên main theo ba quy tắc và xem lỗi lộ ra ở đâu: trên main, trên pull request, hay trong hàng đợi.',
      ),
      scenarios: [
        { id: 'stale', label: L('Green once is enough', 'Xanh một lần là đủ'), description: L('Both ticks are about a main that has moved on: main turns red.', 'Cả hai dấu xanh nói về một main đã cũ: main chuyển đỏ.'), build: staleGreen },
        { id: 'up-to-date', label: L('Branch must be up to date', 'Nhánh phải cập nhật'), description: L('The check runs again on the current main and fails where it is cheap.', 'Check chạy lại trên main hiện tại và thất bại ở chỗ ít tốn kém.'), build: upToDate },
        { id: 'queue', label: L('Merge queue', 'Merge queue'), description: L('The queue tests the main that would exist after each merge.', 'Hàng đợi test đúng cái main sẽ có sau mỗi lượt merge.'), build: mergeQueue },
      ],
    },
    'devops.git-forge.merge-policy': { kind: 'lab', lab: mergeDayLab },
    'devops.git-forge.lost-remerge': { kind: 'challenge', challenge: lostRemerge },
  },
};
