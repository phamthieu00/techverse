import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { lastUnitsLab, twoBuyers } from './checkout';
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
  },
};
