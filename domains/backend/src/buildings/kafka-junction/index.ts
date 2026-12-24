import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { commitAfter, commitFirst, idempotentConsumer } from './commit-order';
import { durableOrdersLab } from './durable-orders';
import { poisonStorm } from './poison-storm';

export const content: BuildingContent = {
  units: {
    'backend.kafka-junction.kafka-primer': theoryUnit({
      en: () => import('./lessons/kafka-primer.en'),
      vi: () => import('./lessons/kafka-primer.vi'),
    }),
    'backend.kafka-junction.commit-order': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A consumer’s committed offset is the only record of how far it got. Watch `worker-a` take three payment events from `payments-3`, write two of them to the ledger and get OOM-killed. `worker-b` takes over from the committed offset. The only thing that changes between the three runs is when the offset is committed and whether the ledger write is idempotent.',
        'Offset đã commit của consumer là bằng chứng duy nhất cho thấy nó đã đi tới đâu. Hãy xem `worker-a` nhận ba sự kiện thanh toán từ `payments-3`, ghi hai sự kiện vào sổ cái rồi bị OOM-kill. `worker-b` tiếp quản từ offset đã commit. Điều duy nhất thay đổi giữa ba lần chạy là thời điểm commit offset và việc lượt ghi sổ cái có idempotent hay không.',
      ),
      scenarios: [
        {
          id: 'commit-first',
          label: L('Commit, then process', 'Commit rồi mới xử lý'),
          description: L('At-most-once: the crash loses the event that was not finished.', 'At-most-once: lần sập làm mất sự kiện chưa xử lý xong.'),
          build: commitFirst,
        },
        {
          id: 'commit-after',
          label: L('Process, then commit', 'Xử lý rồi mới commit'),
          description: L('At-least-once: nothing is lost, but two payments are written twice.', 'At-least-once: không mất gì, nhưng hai khoản thanh toán bị ghi hai lần.'),
          build: commitAfter,
        },
        {
          id: 'idempotent',
          label: L('Process idempotently, then commit', 'Xử lý idempotent rồi commit'),
          description: L('At-least-once delivery, one effect per event: redeliveries hit the primary key.', 'Giao at-least-once, mỗi sự kiện một tác động: lần giao lại đụng khoá chính.'),
          build: idempotentConsumer,
        },
      ],
    },
    'backend.kafka-junction.durable-orders': { kind: 'lab', lab: durableOrdersLab },
    'backend.kafka-junction.poison-storm': { kind: 'challenge', challenge: poisonStorm },
  },
};
