import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { tuneTheHashLab } from './hash-lab';
import { argon2id, plainMd5, saltedSha256 } from './scenarios';
import { lowAndSlow } from './spray-challenge';

export const content: BuildingContent = {
  units: {
    'hacking.password-forge.password-primer': theoryUnit({
      en: () => import('./lessons/password-primer.en'),
      vi: () => import('./lessons/password-primer.vi'),
    }),
    'hacking.password-forge.cracking-a-dump': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Paperboat’s customer table has leaked. The six rows you see belong to the same people with the same passwords every time, and the attacker brings the same list of one billion candidates and one GPU. Only the way the passwords were stored changes. The guess rates are rounded assumptions, and every time shown is computed from them for the whole table of 40,000 accounts.',
        'Bảng khách hàng của Paperboat đã bị lộ. Sáu dòng bạn thấy luôn là của những người đó với những mật khẩu đó, và kẻ tấn công luôn mang theo cùng một danh sách một tỷ ứng viên với một GPU. Chỉ có cách lưu mật khẩu là thay đổi. Tốc độ đoán là các giả định đã làm tròn, và mọi mốc thời gian đều được tính từ đó cho cả bảng 40.000 tài khoản.',
      ),
      scenarios: [
        {
          id: 'md5',
          label: L('MD5 without a salt', 'MD5 không salt'),
          description: L('One guess is compared with the whole table, and two people with the same password stand out before the first guess.', 'Mỗi lần đoán được so với cả bảng, và hai người dùng chung mật khẩu lộ ra trước cả lần đoán đầu tiên.'),
          build: plainMd5,
        },
        {
          id: 'sha256',
          label: L('SHA-256 with a salt', 'SHA-256 có salt'),
          description: L('Every guess now counts for one account only. The hash is still so fast that the outcome hardly changes.', 'Giờ mỗi lần đoán chỉ dùng được cho một tài khoản. Nhưng hash vẫn nhanh tới mức kết cục gần như không đổi.'),
          build: saltedSha256,
        },
        {
          id: 'argon2id',
          label: L('Argon2id, 19 MiB and 2 passes', 'Argon2id, 19 MiB và 2 lượt'),
          description: L('Every guess needs memory and time. Patterns survive for years, while the most popular passwords still fall on the first day.', 'Mỗi lần đoán tốn bộ nhớ và thời gian. Các mật khẩu theo khuôn mẫu trụ được nhiều năm, còn những mật khẩu phổ biến nhất vẫn rơi ngay ngày đầu.'),
          build: argon2id,
        },
      ],
    },
    'hacking.password-forge.tune-the-hash': { kind: 'lab', lab: tuneTheHashLab },
    'hacking.password-forge.low-and-slow': { kind: 'challenge', challenge: lowAndSlow },
  },
};
