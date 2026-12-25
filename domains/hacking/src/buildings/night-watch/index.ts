import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { tuneTheAlarmLab } from './alarm-lab';
import { blamedByTheClock } from './blame-challenge';
import { beforeTheRebuildLab } from './evidence-lab';
import { intrusion } from './intrusion';
import { backAgain } from './return-challenge';
import { cutOpen, mergedAsPrinted, mergedCorrected } from './timeline-scenarios';

export const content: BuildingContent = {
  units: {
    'hacking.night-watch.detection-primer': theoryUnit({
      en: () => import('./lessons/detection-primer.en'),
      vi: () => import('./lessons/detection-primer.vi'),
    }),
    'hacking.night-watch.intrusion-timeline': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One night at Paperboat. An intruder scans the shop server, guesses a password, becomes root and goes for the customer table. The plan is the same both times. The only difference is whether each log line is copied to a second machine and whether a rule may wake somebody up.',
        'Một đêm ở Paperboat. Kẻ xâm nhập quét máy chủ cửa hàng, dò ra một mật khẩu, chiếm quyền root rồi nhắm tới bảng khách hàng. Cả hai lần đều cùng một kế hoạch. Khác biệt duy nhất là mỗi dòng log có được chép sang máy thứ hai hay không, và có quy tắc nào được phép đánh thức ai đó hay không.',
      ),
      scenarios: [
        {
          id: 'alone',
          label: L('Nobody is watching', 'Không ai trông'),
          description: L('The logs stay on the server. The intruder finishes the plan and deletes them last.', 'Log chỉ nằm trên máy chủ. Kẻ xâm nhập làm xong mọi việc, và việc cuối cùng là xoá log.'),
          build: () => intrusion(false),
        },
        {
          id: 'watched',
          label: L('Somebody is watching', 'Có người đang trông'),
          description: L('Every line goes to a log server. Many failures followed by a success page the analyst on call.', 'Mọi dòng log đều được gửi tới máy chủ log. Nhiều lần thất bại rồi một lần thành công sẽ báo động cho người trực.'),
          build: () => intrusion(true),
        },
      ],
    },
    'hacking.night-watch.tune-the-alarm': { kind: 'lab', lab: tuneTheAlarmLab },
    'hacking.night-watch.back-again': { kind: 'challenge', challenge: backAgain },
    'hacking.night-watch.evidence-primer': theoryUnit({
      en: () => import('./lessons/evidence-primer.en'),
      vi: () => import('./lessons/evidence-primer.vi'),
    }),
    'hacking.night-watch.one-timeline': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The same five log lines, from three machines that do not agree on the time. Merged as they were printed they tell a story that never happened. Corrected, they support each other. The third scenario shows what is left once somebody has cut a piece out of a log.',
        'Vẫn năm dòng log đó, từ ba cỗ máy không thống nhất với nhau về giờ giấc. Gộp đúng như in ra thì chúng kể một câu chuyện chưa từng xảy ra. Hiệu chỉnh rồi thì chúng chống lưng cho nhau. Kịch bản thứ ba cho thấy còn lại gì sau khi ai đó cắt mất một khúc log.',
      ),
      scenarios: [
        { id: 'printed', label: L('Merged as printed', 'Gộp đúng như in ra'), description: L('Everybody’s own time, sorted into one table.', 'Giờ riêng của từng máy, sắp chung một bảng.'), build: mergedAsPrinted },
        { id: 'corrected', label: L('Zone and clock corrected', 'Đã sửa múi giờ và đồng hồ'), description: L('Two questions to every source, and one event that both have seen.', 'Hai câu hỏi cho mỗi nguồn, và một sự kiện mà cả hai cùng thấy.'), build: mergedCorrected },
        { id: 'cut', label: L('A hole in the log', 'Lỗ hổng trong file log'), description: L('The intruder removed their lines, and a few too many.', 'Kẻ xâm nhập xoá dòng của mình, và xoá quá tay một chút.'), build: cutOpen },
      ],
    },
    'hacking.night-watch.before-the-rebuild': { kind: 'lab', lab: beforeTheRebuildLab },
    'hacking.night-watch.blamed-by-the-clock': { kind: 'challenge', challenge: blamedByTheClock },
  },
};
