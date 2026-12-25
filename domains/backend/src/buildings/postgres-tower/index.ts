import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { lastUnitsLab, twoBuyers } from './checkout';
import { indexBudgetLab } from './index-budget';
import { equalityFirst, notSelective, rangeFirst } from './index-paths';
import { invalidIndex } from './invalid-index';
import { payoutDeadlock } from './payouts';

export const content: BuildingContent = {
  units: {
    'backend.postgres-tower.transactions-primer': theoryUnit({
      en: () => import('./lessons/transactions-primer.en'),
      vi: () => import('./lessons/transactions-primer.vi'),
    }),
    'backend.postgres-tower.lost-update': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Two checkouts buy product 42 one millisecond apart while 3 units are left. Replay the same race three ways and watch the snapshot, the row lock and the value each UPDATE actually writes.',
        'Hai lượt thanh toán mua sản phẩm 42 cách nhau một mili giây khi kho còn 3 chiếc. Hãy phát lại cùng cuộc đua ấy theo ba cách và quan sát snapshot, row lock và giá trị mà mỗi câu UPDATE thật sự ghi.',
      ),
      scenarios: [
        {
          id: 'lost-update',
          label: L('Read, then write back', 'Đọc rồi ghi lại'),
          description: L('Read Committed, new stock computed in code: one sale disappears.', 'Read Committed, tồn kho mới tính trong code: mất một lượt bán.'),
          build: () => twoBuyers('lost-update'),
        },
        {
          id: 'atomic',
          label: L('SET stock = stock − 1', 'SET stock = stock − 1'),
          description: L('Read Committed, the database does the arithmetic after the lock wait.', 'Read Committed, cơ sở dữ liệu tự làm phép tính sau khi chờ lock.'),
          build: () => twoBuyers('atomic'),
        },
        {
          id: 'repeatable-read',
          label: L('Repeatable Read + retry', 'Repeatable Read + retry'),
          description: L('The second writer gets 40001, retries with a new snapshot and succeeds.', 'Bên ghi thứ hai nhận lỗi 40001, chạy lại với snapshot mới và thành công.'),
          build: () => twoBuyers('repeatable-read'),
        },
      ],
    },
    'backend.postgres-tower.last-units': { kind: 'lab', lab: lastUnitsLab },
    'backend.postgres-tower.payout-deadlock': { kind: 'challenge', challenge: payoutDeadlock },
    'backend.postgres-tower.indexes-primer': theoryUnit({
      en: () => import('./lessons/indexes-primer.en'),
      vi: () => import('./lessons/indexes-primer.vi'),
    }),
    'backend.postgres-tower.index-paths': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A table with 12 million orders, one query and one index at a time. Follow the planner as it compares costs, then count the index entries and the table pages that the chosen plan really reads. In the last run the best index is no index.',
        'Một bảng 12 triệu đơn hàng, mỗi lần một câu truy vấn và một index. Hãy theo planner so sánh chi phí, rồi đếm số mục index và số trang của bảng mà plan được chọn thật sự đọc. Ở lần chạy cuối, index tốt nhất là không dùng index.',
      ),
      scenarios: [
        { id: 'equality-first', label: L('(customer_id, created_at)', '(customer_id, created_at)'), description: L('Equality column first: one short stretch of the index.', 'Cột so sánh bằng đứng trước: một đoạn ngắn của index.'), build: equalityFirst },
        { id: 'range-first', label: L('(created_at, customer_id)', '(created_at, customer_id)'), description: L('The same two columns in the other order: 90 days of everybody’s orders.', 'Cùng hai cột nhưng đảo thứ tự: 90 ngày đơn hàng của tất cả mọi người.'), build: rangeFirst },
        { id: 'not-selective', label: L('95 % of the table matches', '95 % bảng khớp điều kiện'), description: L('An index exists, and the planner reads the table instead.', 'Có index, nhưng planner lại đọc cả bảng.'), build: notSelective },
      ],
    },
    'backend.postgres-tower.index-budget': { kind: 'lab', lab: indexBudgetLab },
    'backend.postgres-tower.unused-index': { kind: 'challenge', challenge: invalidIndex },
  },
};
