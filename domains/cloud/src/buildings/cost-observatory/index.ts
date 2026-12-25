import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { allocationLab } from './allocation-lab';
import { countedTwiceScenario, oneHourScenario, threeMonthsScenario } from './bill-scenarios';
import { commitmentLab } from './commitment-lab';
import { natSurchargeChallenge } from './nat-surcharge-challenge';
import { commitmentDayScenario, runawayScenario, tagTimelineScenario } from './scenarios';
import { twoTotalsChallenge } from './two-totals-challenge';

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
    'cloud.cost-observatory.reading-the-bill': theoryUnit({
      en: () => import('./lessons/reading-the-bill.en'),
      vi: () => import('./lessons/reading-the-bill.vi'),
    }),
    'cloud.cost-observatory.unblended-and-amortized': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'The Cost and Usage Report, line by line. First, **one hour** of a Savings Plan as the four kinds of line it leaves behind. Then **three months** of a shop: the unblended column shows a spike that is no problem, the amortized column shows a problem that is no spike. Finally, a query that is almost right and **counts the same money twice**.',
        'Cost and Usage Report, từng dòng một. Đầu tiên là **một giờ** của Savings Plan với bốn loại dòng mà nó để lại. Tiếp theo là **ba tháng** của một cửa hàng: cột unblended cho thấy một cú vọt không phải là vấn đề, cột amortized cho thấy một vấn đề không có cú vọt. Cuối cùng là một câu truy vấn gần đúng, nhưng **đếm cùng một món tiền hai lần**.',
      ),
      scenarios: [
        { id: 'one-hour', label: L('One hour of a Savings Plan', 'Một giờ của Savings Plan'), description: L('Covered usage, negation, fee and overflow, with the running sum of both cost columns.', 'Phần được phủ, negation, phí và phần vượt, kèm tổng cộng dồn của cả hai cột chi phí.'), build: oneHourScenario },
        { id: 'three-months', label: L('A spike and a real problem', 'Một cú vọt và một vấn đề thật'), description: L('September to November per 1,000 orders, first unblended, then amortized.', 'Tháng 9 tới tháng 11 trên mỗi 1.000 đơn, trước là unblended, sau là amortized.'), build: threeMonthsScenario },
        { id: 'counted-twice', label: L('The plan counted twice', 'Plan bị đếm hai lần'), description: L('A plausible total that does not reconcile, and where the difference comes from.', 'Một tổng nghe hợp lý nhưng không khớp khi đối chiếu, và phần chênh từ đâu ra.'), build: countedTwiceScenario },
      ],
    },
    'cloud.cost-observatory.cost-allocation-query': { kind: 'lab', lab: allocationLab },
    'cloud.cost-observatory.two-totals': { kind: 'challenge', challenge: twoTotalsChallenge },
  },
};
