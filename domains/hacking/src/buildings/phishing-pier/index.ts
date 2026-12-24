import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { dmarcRolloutLab } from './dmarc-lab';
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
  },
};
