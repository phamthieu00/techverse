import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { lateCustomerChallenge } from './late-customer-challenge';
import { pointInTimeLab } from './point-in-time-lab';
import { measures, typeOne, typeTwo } from './scenarios';

export const content: BuildingContent = {
  units: {
    'data.warehouse-row.warehouse-primer': theoryUnit({
      en: () => import('./lessons/warehouse-primer.en'),
      vi: () => import('./lessons/warehouse-primer.vi'),
    }),
    'data.warehouse-row.customer-history': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'One customer, An, moves from Hà Nội to TP.HCM on 21 March and orders again that day. Watch a type 2 dimension close one version and open another, and the fact load pick the version that was valid on each order date. Then watch type 1 overwrite the row and quietly change a February report that was already published. Finally, see why `SUM(on_hand)` over a week is nonsense while `SUM(units_shipped)` is fine.',
        'Một khách hàng, An, chuyển từ Hà Nội tới TP.HCM ngày 21/3 và đặt thêm đơn ngay hôm đó. Hãy xem một dimension type 2 đóng một phiên bản và mở phiên bản khác, và lượt nạp fact chọn đúng phiên bản có hiệu lực vào ngày của từng đơn. Tiếp theo, xem type 1 ghi đè dòng dữ liệu và lặng lẽ thay đổi một báo cáo tháng 2 đã công bố. Cuối cùng, xem vì sao `SUM(on_hand)` cho cả tuần là vô nghĩa trong khi `SUM(units_shipped)` thì không sao.',
      ),
      scenarios: [
        { id: 'scd-type-2', label: L('Type 2: keep the history', 'Type 2: giữ lịch sử'), description: L('Close the version, add a version, look up by order date.', 'Đóng phiên bản cũ, thêm phiên bản mới, tra theo ngày đặt đơn.'), build: typeTwo },
        { id: 'scd-type-1', label: L('Type 1: overwrite', 'Type 1: ghi đè'), description: L('A published February report changes after the fact.', 'Một báo cáo tháng 2 đã công bố bị thay đổi về sau.'), build: typeOne },
        { id: 'measures', label: L('What can be summed', 'Cái gì cộng được'), description: L('Additive, semi-additive and non-additive measures in a daily snapshot.', 'Measure additive, semi-additive và non-additive trong một snapshot hằng ngày.'), build: measures },
      ],
    },
    'data.warehouse-row.point-in-time-lab': { kind: 'lab', lab: pointInTimeLab },
    'data.warehouse-row.late-customers': { kind: 'challenge', challenge: lateCustomerChallenge },
  },
};
