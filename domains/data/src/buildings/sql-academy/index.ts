import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { fanOutChallenge } from './fan-out-challenge';
import { giftCardChallenge } from './gift-card-challenge';
import { leftJoinLab } from './left-join-lab';
import { salesBoardLab } from './sales-board-lab';
import { leftJoin, logicalOrder } from './scenarios';
import { islands, runningTotal, topPerGroup } from './window-scenarios';

export const content: BuildingContent = {
  units: {
    'data.sql-academy.sql-primer': theoryUnit({
      en: () => import('./lessons/sql-primer.en'),
      vi: () => import('./lessons/sql-primer.vi'),
    }),
    'data.sql-academy.query-order': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A query is written SELECT first, but it is evaluated FROM first. Follow the sample tables through each clause and watch the row count change at every step. Then run the same LEFT JOIN twice, with the date condition in WHERE and in ON, and see which customers survive.',
        'Câu query được viết với SELECT đứng đầu, nhưng lại được tính từ FROM trước. Hãy theo các bảng mẫu đi qua từng mệnh đề và quan sát số dòng thay đổi ở mỗi bước. Sau đó chạy cùng một LEFT JOIN hai lần, với điều kiện ngày đặt ở WHERE và ở ON, và xem khách hàng nào còn lại.',
      ),
      scenarios: [
        { id: 'logical-order', label: L('Revenue by city', 'Doanh thu theo thành phố'), description: L('JOIN, WHERE, GROUP BY, HAVING, SELECT, ORDER BY.', 'JOIN, WHERE, GROUP BY, HAVING, SELECT, ORDER BY.'), build: logicalOrder },
        { id: 'left-join-where', label: L('LEFT JOIN, filter in WHERE', 'LEFT JOIN, lọc ở WHERE'), description: L('UNKNOWN removes the unmatched customers.', 'UNKNOWN loại bỏ những khách hàng không khớp.'), build: () => leftJoin('where') },
        { id: 'left-join-on', label: L('LEFT JOIN, filter in ON', 'LEFT JOIN, lọc ở ON'), description: L('Every customer is kept.', 'Mọi khách hàng đều được giữ.'), build: () => leftJoin('on') },
      ],
    },
    'data.sql-academy.left-join-lab': { kind: 'lab', lab: leftJoinLab },
    'data.sql-academy.fan-out': { kind: 'challenge', challenge: fanOutChallenge },
    'data.sql-academy.window-primer': theoryUnit({
      en: () => import('./lessons/window-primer.en'),
      vi: () => import('./lessons/window-primer.vi'),
    }),
    'data.sql-academy.window-frames': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A window function gives every row a value computed from its neighbours, and removes no row. Follow a running total row by row and watch the default frame take in a row too many. Then pick the two largest orders of each customer, and find streaks of consecutive days with nothing but a row number and a subtraction.',
        'Window function cho mỗi dòng một giá trị tính từ các dòng lân cận, và không bỏ dòng nào. Hãy theo một tổng luỹ kế qua từng dòng và xem frame mặc định lấy thừa một dòng. Sau đó chọn hai đơn lớn nhất của mỗi khách hàng, rồi tìm các chuỗi ngày liên tiếp chỉ bằng một số thứ tự và một phép trừ.',
      ),
      scenarios: [
        { id: 'running-total', label: L('A running total with peers', 'Tổng luỹ kế có peer'), description: L('Two entries on one day, and the default RANGE frame.', 'Hai bút toán trong một ngày, và frame RANGE mặc định.'), build: runningTotal },
        { id: 'top-per-group', label: L('Top two per customer', 'Hai đơn đầu của mỗi khách'), description: L('PARTITION BY, ROW_NUMBER, and the filter outside.', 'PARTITION BY, ROW_NUMBER, và điều kiện lọc ở bên ngoài.'), build: topPerGroup },
        { id: 'islands', label: L('Gaps and islands', 'Khoảng trống và hòn đảo'), description: L('Consecutive days become groups.', 'Những ngày liên tiếp trở thành các nhóm.'), build: islands },
      ],
    },
    'data.sql-academy.sales-board': { kind: 'lab', lab: salesBoardLab },
    'data.sql-academy.gift-card-balance': { kind: 'challenge', challenge: giftCardChallenge },
  },
};
