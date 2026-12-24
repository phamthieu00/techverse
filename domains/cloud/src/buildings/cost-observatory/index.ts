import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { commitmentLab } from './commitment-lab';
import { natSurchargeChallenge } from './nat-surcharge-challenge';
import { commitmentDayScenario, runawayScenario, tagTimelineScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'cloud.cost-observatory.cost-primer': theoryUnit({
      en: () => import('./lessons/cost-primer.en'),
      vi: () => import('./lessons/cost-primer.vi'),
    }),
    'cloud.cost-observatory.watching-the-money': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three stories about time. First, one day of a **Savings Plan**: the commitment is charged every hour, used or not, and a plan sized to the average wastes the night. Then a **forgotten fleet**: billing data arrives late, three alerts come at three different moments, and none of them stops an instance. Finally, a **cost allocation tag**: it explains the days on which it was there, and no backfill gives a name to the days before.',
        'Ba câu chuyện về thời gian. Đầu tiên là một ngày của **Savings Plan**: cam kết bị tính tiền mỗi giờ, dùng hay không cũng vậy, và một plan theo mức trung bình bỏ phí cả ban đêm. Tiếp theo là một **đội máy bị bỏ quên**: dữ liệu billing tới muộn, ba cảnh báo đến vào ba thời điểm khác nhau, và không cái nào dừng được một instance. Cuối cùng là một **cost allocation tag**: nó giải thích những ngày nó có mặt, và không backfill nào đặt tên được cho những ngày trước đó.',
      ),
      scenarios: [
        { id: 'commitment-day', label: L('One day of a Savings Plan', 'Một ngày của Savings Plan'), description: L('Night, day and evening against one commitment, then utilisation, coverage and the bill for four sizes.', 'Ban đêm, ban ngày và buổi tối với cùng một cam kết, rồi utilisation, coverage và hoá đơn cho bốn mức.'), build: commitmentDayScenario },
        { id: 'runaway-fleet', label: L('A forgotten fleet', 'Một đội máy bị bỏ quên'), description: L('Forty instances left running before the holidays: who notices, when, and what each hour of delay costs.', 'Bốn mươi instance bị bỏ chạy trước kỳ nghỉ: ai nhận ra, lúc nào, và mỗi giờ chậm trễ tốn bao nhiêu.'), build: runawayScenario },
        { id: 'tag-timeline', label: L('A tag and the days before it', 'Một tag và những ngày trước nó'), description: L('Tagging, activation, a backfill, the part that stays untagged for good, and the split of a shared cost.', 'Gắn tag, kích hoạt, backfill, phần vĩnh viễn không có tag, và cách chia một chi phí dùng chung.'), build: tagTimelineScenario },
      ],
    },
    'cloud.cost-observatory.commit-to-the-baseline': { kind: 'lab', lab: commitmentLab },
    'cloud.cost-observatory.nat-surcharge': { kind: 'challenge', challenge: natSurchargeChallenge },
  },
};
