import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { buildInOrder, lateRow, slimCi } from './dbt-scenarios';
import { incrementalLab } from './incremental-lab';
import { lateCustomerChallenge } from './late-customer-challenge';
import { pointInTimeLab } from './point-in-time-lab';
import { refundDriftChallenge } from './refund-drift-challenge';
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
    'data.warehouse-row.dbt-primer': theoryUnit({
      en: () => import('./lessons/dbt-primer.en'),
      vi: () => import('./lessons/dbt-primer.vi'),
    }),
    'data.warehouse-row.build-the-graph': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A dbt project with seven models, seen from three sides. First `dbt build` runs it in order, and one failed test protects the dashboard. Then an incremental model meets a row that arrives behind its high-water mark. Finally a pull request builds two of the seven models and defers the rest to production, which is fast and leaves one gap.',
        'Một dự án dbt có bảy model, nhìn từ ba phía. Đầu tiên `dbt build` chạy nó theo thứ tự, và một test thất bại đã bảo vệ dashboard. Tiếp theo, một model incremental gặp một dòng tới sau lưng vạch nước cao của nó. Cuối cùng, một pull request dựng hai trong bảy model và defer phần còn lại sang production, vừa nhanh vừa để lại một khe hở.',
      ),
      scenarios: [
        { id: 'build', label: L('Build in order', 'Dựng theo thứ tự'), description: L('The graph, the tests, and what a failure stops.', 'Đồ thị, các test, và một lỗi chặn được những gì.'), build: buildInOrder },
        { id: 'late-row', label: L('A late row', 'Một dòng tới muộn'), description: L('Merge, lookback, and the order nobody sees again.', 'Merge, lookback, và đơn hàng không ai nhìn thấy nữa.'), build: lateRow },
        { id: 'slim-ci', label: L('Slim CI', 'Slim CI'), description: L('state:modified+, --defer, and the code CI did not run.', 'state:modified+, --defer, và đoạn mã CI đã không chạy.'), build: slimCi },
      ],
    },
    'data.warehouse-row.fourteen-nights': { kind: 'lab', lab: incrementalLab },
    'data.warehouse-row.slowly-drifting': { kind: 'challenge', challenge: refundDriftChallenge },
  },
};
