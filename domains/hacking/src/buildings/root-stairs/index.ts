import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { admissionLab } from './admission-lab';
import { accountWithoutSudo } from './docker-challenge';
import { uninvitedContainers } from './runner-challenge';
import { helperRepaired, helperWithPath, lessInSudoers, lessRepaired, nightlyRepaired, writableNightly } from './scenarios';
import { tameSudoersLab } from './sudoers-lab';
import { wallsRemoved, wallsStand, wallsWalkedAround } from './wall-scenarios';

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
    'hacking.root-stairs.container-walls-primer': theoryUnit({
      en: () => import('./lessons/container-walls-primer.en'),
      vi: () => import('./lessons/container-walls-primer.vi'),
    }),
    'hacking.root-stairs.three-containers': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three containers on one machine, and in each of them somebody else now runs the code. The first has all its walls. In the second, one word removed them. The third is hardened by the book and has a door in it. Watch which wall answers each request, and what an audit would have said beforehand.',
        'Ba container trên cùng một máy, và trong mỗi container giờ có kẻ khác đang chạy mã. Cái thứ nhất còn đủ tường. Ở cái thứ hai, một từ đã gỡ sạch tường. Cái thứ ba được gia cố đúng sách vở nhưng lại có một cánh cửa. Hãy xem bức tường nào trả lời từng yêu cầu, và nếu rà soát từ trước thì đã thấy gì.',
      ),
      scenarios: [
        { id: 'standing', label: L('All walls in place', 'Còn đủ các bức tường'), description: L('Default isolation, no extra rights, and a user namespace of its own.', 'Cách ly mặc định, không quyền thừa, và có user namespace riêng.'), build: wallsStand },
        { id: 'privileged', label: L('The word privileged', 'Một chữ privileged'), description: L('It was meant to fix one error message.', 'Vốn chỉ để xử lý một thông báo lỗi.'), build: wallsRemoved },
        { id: 'socket', label: L('A read-only socket', 'Một socket chỉ đọc'), description: L('A hardened container that may talk to the runtime.', 'Một container được gia cố nhưng nói chuyện được với runtime.'), build: wallsWalkedAround },
      ],
    },
    'hacking.root-stairs.rules-at-the-door': { kind: 'lab', lab: admissionLab },
    'hacking.root-stairs.uninvited-container': { kind: 'challenge', challenge: uninvitedContainers },
  },
};
