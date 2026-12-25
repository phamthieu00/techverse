import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { rightCodeWrongPerson } from './code-challenge';
import { tuneTheHashLab } from './hash-lab';
import { argon2id, plainMd5, saltedSha256 } from './scenarios';
import { tuneSecondFactorLab } from './second-factor-lab';
import { lowAndSlow } from './spray-challenge';
import { driftingClock, ordinarySignIn, relayedCode } from './totp-scenarios';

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
    'hacking.password-forge.second-factor-primer': theoryUnit({
      en: () => import('./lessons/second-factor-primer.en'),
      vi: () => import('./lessons/second-factor-primer.vi'),
    }),
    'hacking.password-forge.six-digit-code': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Where do the six digits come from, and what do they prove? Follow one code from the clock of the phone to the check on the server, then a phone whose clock is wrong, then a code that is typed into the wrong page. All codes are computed with the published test secret of RFC 6238.',
        'Sáu chữ số ấy từ đâu ra, và chúng chứng minh điều gì? Hãy theo một mã từ đồng hồ điện thoại tới bước kiểm tra trên máy chủ, rồi một chiếc điện thoại sai giờ, rồi một mã bị gõ vào nhầm trang. Mọi mã đều được tính bằng bí mật thử nghiệm đã công bố trong RFC 6238.',
      ),
      scenarios: [
        {
          id: 'compute',
          label: L('Computed twice, used once', 'Tính hai lần, dùng một lần'),
          description: L('Phone and server do the same sum. The second use of the code is refused.', 'Điện thoại và máy chủ làm cùng một phép tính. Lần dùng thứ hai của mã bị từ chối.'),
          build: ordinarySignIn,
        },
        {
          id: 'drift',
          label: L('A clock 95 seconds slow', 'Đồng hồ chậm 95 giây'),
          description: L('Right secret, right sum, wrong moment.', 'Đúng bí mật, đúng phép tính, sai thời điểm.'),
          build: driftingClock,
        },
        {
          id: 'relay',
          label: L('Typed into the wrong page', 'Gõ vào nhầm trang'),
          description: L('A page in the middle passes the code on within seconds.', 'Một trang đứng giữa chuyển tiếp mã chỉ trong vài giây.'),
          build: relayedCode,
        },
      ],
    },
    'hacking.password-forge.tune-second-factor': { kind: 'lab', lab: tuneSecondFactorLab },
    'hacking.password-forge.right-code-wrong-person': { kind: 'challenge', challenge: rightCodeWrongPerson },
  },
};
