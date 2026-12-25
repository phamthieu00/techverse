import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { holdTheKeepLab } from './keep-lab';
import { labelsStoppedPrinting } from './labels-challenge';
import { forgottenAccount, managedAccount, ordinaryTicket } from './ticket-scenarios';

export const content: BuildingContent = {
  units: {
    'hacking.directory-keep.directory-primer': theoryUnit({
      en: () => import('./lessons/directory-primer.en'),
      vi: () => import('./lessons/directory-primer.vi'),
    }),
    'hacking.directory-keep.ticket-for-a-service': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Every signed-in user may ask for a ticket to every service, and the ticket is encrypted with a key made from the password of that service. Watch the same request three times: as part of a normal morning, against a forgotten service account, and against one whose password no person ever chose.',
        'Người dùng nào đã đăng nhập cũng xin được vé tới mọi dịch vụ, và vé được mã hoá bằng khoá tạo từ mật khẩu của dịch vụ đó. Hãy xem cùng một yêu cầu ba lần: trong một buổi sáng bình thường, với một tài khoản dịch vụ bị bỏ quên, và với một tài khoản mà mật khẩu chưa từng do ai đặt.',
      ),
      scenarios: [
        { id: 'ordinary', label: L('An ordinary morning', 'Một buổi sáng bình thường'), description: L('Sign in once, open a report. The password never leaves the PC.', 'Đăng nhập một lần, mở một báo cáo. Mật khẩu không hề rời khỏi PC.'), build: ordinaryTicket },
        { id: 'forgotten', label: L('A forgotten service account', 'Tài khoản dịch vụ bị bỏ quên'), description: L('An old password and an RC4 ticket. The guessing happens where nobody can see it.', 'Mật khẩu cũ và một vé RC4. Việc dò mật khẩu diễn ra ở nơi không ai thấy.'), build: forgottenAccount },
        { id: 'managed', label: L('A managed account', 'Tài khoản được quản lý'), description: L('The request succeeds again, and the ticket is worthless to a thief.', 'Yêu cầu vẫn thành công, nhưng tấm vé vô dụng với kẻ trộm.'), build: managedAccount },
      ],
    },
    'hacking.directory-keep.hold-the-keep': { kind: 'lab', lab: holdTheKeepLab },
    'hacking.directory-keep.labels-stopped-printing': { kind: 'challenge', challenge: labelsStoppedPrinting },
  },
};
