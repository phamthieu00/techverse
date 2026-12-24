import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { accountWithoutSudo } from './docker-challenge';
import { helperRepaired, helperWithPath, lessInSudoers, lessRepaired, nightlyRepaired, writableNightly } from './scenarios';
import { tameSudoersLab } from './sudoers-lab';

export const content: BuildingContent = {
  units: {
    'hacking.root-stairs.privesc-primer': theoryUnit({
      en: () => import('./lessons/privesc-primer.en'),
      vi: () => import('./lessons/privesc-primer.vi'),
    }),
    'hacking.root-stairs.sudo-to-root': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three conveniences on Paperboat’s shop server, each set up by somebody who only wanted to get a job done. An intruder already has an ordinary account there. Watch how each convenience turns into root, then play the repaired version: the intruder types the same commands, and the answers are different.',
        'Ba thứ tiện lợi trên máy chủ shop của Paperboat, thứ nào cũng do một người chỉ muốn xong việc dựng lên. Kẻ xâm nhập đã có sẵn một tài khoản thường ở đó. Hãy xem từng thứ biến thành root ra sao, rồi chạy bản đã vá: kẻ xâm nhập gõ vẫn những lệnh ấy, nhưng câu trả lời thì khác.',
      ),
      scenarios: [
        { id: 'less', label: L('Log viewer in sudoers', 'Công cụ xem log trong sudoers'), description: L('The rule names one program and one file. The program can do more than show a file.', 'Quy tắc ghi rõ một chương trình và một file. Nhưng chương trình đó làm được nhiều hơn là hiện file.'), build: lessInSudoers },
        { id: 'less-fixed', label: L('Log viewer, repaired', 'Công cụ xem log, đã vá'), description: L('The support team reads the log through a group. No root is involved.', 'Bộ phận hỗ trợ đọc log nhờ một nhóm. Không cần tới root.'), build: lessRepaired },
        { id: 'suid', label: L('SUID helper', 'Chương trình SUID'), description: L('A small backup program runs as root and asks the caller’s PATH where to find tar.', 'Một chương trình sao lưu nhỏ chạy với quyền root và hỏi PATH của người gọi xem tar nằm ở đâu.'), build: helperWithPath },
        { id: 'suid-fixed', label: L('SUID helper, repaired', 'Chương trình SUID, đã vá'), description: L('The SUID bit is gone, tar has a full path, and sudo cleans the environment.', 'Bit SUID đã bỏ, tar có đường dẫn đầy đủ, và sudo dọn sạch môi trường.'), build: helperRepaired },
        { id: 'cron', label: L('Nightly script', 'Script chạy đêm'), description: L('Root runs a file every night that a whole group may edit.', 'Mỗi đêm root chạy một file mà cả nhóm sửa được.'), build: writableNightly },
        { id: 'cron-fixed', label: L('Nightly script, repaired', 'Script chạy đêm, đã vá'), description: L('The script and its directory belong to root.', 'Script và thư mục chứa nó thuộc về root.'), build: nightlyRepaired },
      ],
    },
    'hacking.root-stairs.tame-sudoers': { kind: 'lab', lab: tameSudoersLab },
    'hacking.root-stairs.account-without-sudo': { kind: 'challenge', challenge: accountWithoutSudo },
  },
};
