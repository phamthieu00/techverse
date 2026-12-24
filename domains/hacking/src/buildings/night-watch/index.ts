import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { tuneTheAlarmLab } from './alarm-lab';
import { intrusion } from './intrusion';
import { backAgain } from './return-challenge';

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
  },
};
