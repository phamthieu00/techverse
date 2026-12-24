import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { fanOutChallenge } from './fan-out-challenge';
import { leftJoinLab } from './left-join-lab';
import { leftJoin, logicalOrder } from './scenarios';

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
  },
};
