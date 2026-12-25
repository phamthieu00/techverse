import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { mailStillRead } from './consent-challenge';
import { dmarcRolloutLab } from './dmarc-lab';
import { consentGrant } from './grant-scenarios';
import { paymentControlsLab } from './payment-lab';
import { delivery } from './scenarios';
import { stolenSession } from './session-challenge';

export const content: BuildingContent = {
  units: {
    'hacking.phishing-pier.phishing-primer': theoryUnit({
      en: () => import('./lessons/phishing-primer.en'),
      vi: () => import('./lessons/phishing-primer.vi'),
    }),
    'hacking.phishing-pier.spoofed-sender': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The bookkeeper of a small accounting firm receives mail from the director of Paperboat. Follow three such messages through the receiving server: it looks up SPF, DKIM and DMARC records in public DNS and compares every result with the address the reader will see.',
        'Nhân viên kế toán của một công ty nhỏ nhận thư từ giám đốc của Paperboat. Hãy theo ba lá thư như vậy đi qua server nhận: nó tra các bản ghi SPF, DKIM và DMARC trên DNS công khai, rồi so từng kết quả với địa chỉ mà người đọc sẽ nhìn thấy.',
      ),
      scenarios: [
        {
          id: 'genuine',
          label: L('The real director', 'Vị giám đốc thật'),
          description: L('SPF and DKIM pass for paperboat.example, which is also the domain in From:.', 'SPF và DKIM đều đạt cho paperboat.example, cũng chính là tên miền trong From:.'),
          build: () => delivery('genuine'),
        },
        {
          id: 'forged',
          label: L('A forged sender', 'Người gửi giả mạo'),
          description: L('SPF passes too, but for a domain of the forger. Nothing matches the visible sender, and p=reject turns the message away.', 'SPF cũng đạt, nhưng là cho tên miền của kẻ giả mạo. Không gì khớp với người gửi hiển thị, và p=reject chặn lá thư lại.'),
          build: () => delivery('forged'),
        },
        {
          id: 'lookalike',
          label: L('A lookalike domain', 'Một tên miền nhái'),
          description: L('The attacker owns this domain and has configured it properly. All three checks pass, and the message is still a scam.', 'Kẻ tấn công sở hữu tên miền này và cấu hình nó đàng hoàng. Cả ba kiểm tra đều đạt, mà thư vẫn là lừa đảo.'),
          build: () => delivery('lookalike'),
        },
      ],
    },
    'hacking.phishing-pier.dmarc-rollout': { kind: 'lab', lab: dmarcRolloutLab },
    'hacking.phishing-pier.stolen-session': { kind: 'challenge', challenge: stolenSession },
    'hacking.phishing-pier.payment-fraud-primer': theoryUnit({
      en: () => import('./lessons/payment-fraud-primer.en'),
      vi: () => import('./lessons/payment-fraud-primer.vi'),
    }),
    'hacking.phishing-pier.consent-grant': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'This time the page is real, the sign-in uses a passkey, and the mailbox is lost all the same: the colleague allows an application to read it. Follow the tokens, and compare what a password change, a revoked grant and a consent policy each do about them.',
        'Lần này trang là thật, việc đăng nhập dùng passkey, vậy mà hộp thư vẫn mất: đồng nghiệp cho phép một ứng dụng đọc nó. Hãy lần theo các token, rồi so xem việc đổi mật khẩu, thu hồi grant và chính sách chấp thuận mỗi cách tác động gì tới chúng.',
      ),
      scenarios: [
        {
          id: 'password',
          label: L('Password changed', 'Đổi mật khẩu'),
          description: L('The usual first aid. The application does not notice it.', 'Cách sơ cứu quen thuộc. Ứng dụng không hề hấn gì.'),
          build: () => consentGrant('password'),
        },
        {
          id: 'revoked',
          label: L('Grant revoked', 'Thu hồi grant'),
          description: L('The right list is cleaned up. One token still lives until its hour is over.', 'Dọn đúng danh sách cần dọn. Một token vẫn sống tới khi hết một giờ của nó.'),
          build: () => consentGrant('revoked'),
        },
        {
          id: 'policy',
          label: L('Stopped by a consent policy', 'Bị chính sách chấp thuận chặn'),
          description: L('The colleague presses Accept, and it is not enough.', 'Đồng nghiệp bấm Chấp nhận, nhưng chừng đó chưa đủ.'),
          build: () => consentGrant('policy'),
        },
      ],
    },
    'hacking.phishing-pier.payment-controls': { kind: 'lab', lab: paymentControlsLab },
    'hacking.phishing-pier.mail-still-read': { kind: 'challenge', challenge: mailStillRead },
  },
};
