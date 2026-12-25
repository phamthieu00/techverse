import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { hotKeyChallenge } from './hot-key-challenge';
import { purchasesPanelLab } from './purchases-panel-lab';
import { quotaChallenge } from './quota-challenge';
import { reservationLab } from './reservation-lab';
import { askAgain, selectStarLimit, twoPrunings } from './scenarios';
import { oneHotKey, sameQueryTwice, twoJoins } from './slot-scenarios';

export const content: BuildingContent = {
  units: {
    'data.bigquery-observatory.bigquery-primer': theoryUnit({
      en: () => import('./lessons/bigquery-primer.en'),
      vi: () => import('./lessons/bigquery-primer.vi'),
    }),
    'data.bigquery-observatory.bytes-scanned': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'On demand, BigQuery charges for the bytes a query reads, not for the rows it returns or the time it takes. Watch `SELECT * … LIMIT 10` read a whole table, then follow one query as partition pruning sets its estimate and block pruning cuts its bill. Finally, ask the same question again and again and see when the results cache answers, and when a materialized view has to.',
        'Với on-demand, BigQuery tính tiền theo số byte một query đọc, không theo số dòng trả về hay thời gian chạy. Hãy xem `SELECT * … LIMIT 10` đọc trọn cả một bảng, rồi theo một query để thấy partition pruning quyết định con số ước tính và block pruning cắt giảm hoá đơn. Cuối cùng, hỏi đi hỏi lại cùng một câu để biết khi nào cache kết quả trả lời thay được, và khi nào phải nhờ đến materialized view.',
      ),
      scenarios: [
        { id: 'select-star', label: L('SELECT * … LIMIT 10', 'SELECT * … LIMIT 10'), description: L('Ten rows for the price of the whole table, and two cheaper ways to look.', 'Mười dòng với giá của cả bảng, và hai cách xem rẻ hơn.'), build: selectStarLimit },
        { id: 'pruning', label: L('Two kinds of pruning', 'Hai kiểu prune'), description: L('Partitions are chosen before the query runs, blocks while it runs.', 'Partition được chọn trước khi query chạy, block được chọn trong lúc chạy.'), build: twoPrunings },
        { id: 'ask-again', label: L('Ask again', 'Hỏi lại lần nữa'), description: L('Cache hit, cache miss, and a materialized view.', 'Cache hit, cache miss và một materialized view.'), build: askAgain },
      ],
    },
    'data.bigquery-observatory.purchases-panel': { kind: 'lab', lab: purchasesPanelLab },
    'data.bigquery-observatory.quota-by-eleven': { kind: 'challenge', challenge: quotaChallenge },
    'data.bigquery-observatory.slots-primer': theoryUnit({
      en: () => import('./lessons/slots-primer.en'),
      vi: () => import('./lessons/slots-primer.vi'),
    }),
    'data.bigquery-observatory.where-the-time-goes': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three queries, taken apart into stages and tasks. First the same join with a small and with a large dimension, once copied to every slot and once shuffled by key. Then a join in which one key has a third of all rows. Finally one query that runs twice with the same work and very different waiting times. In each table of stages, compare the average with the maximum, and the compute time with the wait.',
        'Ba query, được tháo rời thành stage và task. Đầu tiên là cùng một phép join với dimension nhỏ rồi dimension lớn, một lần chép tới mọi slot và một lần shuffle theo khoá. Tiếp theo là một phép join mà một khoá chiếm một phần ba số dòng. Cuối cùng là một query chạy hai lần với cùng khối lượng công việc nhưng thời gian chờ rất khác nhau. Trong mỗi bảng stage, hãy so trung bình với tối đa, và thời gian tính toán với thời gian chờ.',
      ),
      scenarios: [
        { id: 'joins', label: L('Two kinds of join', 'Hai kiểu join'), description: L('Copy the small table, or shuffle both.', 'Chép bảng nhỏ, hoặc shuffle cả hai.'), build: twoJoins },
        { id: 'hot-key', label: L('One hot key', 'Một khoá nóng'), description: L('Four times the slots save two seconds.', 'Gấp bốn lần slot chỉ bớt được hai giây.'), build: oneHotKey },
        { id: 'contention', label: L('The same query twice', 'Cùng query, hai lần'), description: L('Equal slot time, different elapsed time.', 'Slot time bằng nhau, thời gian trôi qua khác nhau.'), build: sameQueryTwice },
      ],
    },
    'data.bigquery-observatory.three-projects': { kind: 'lab', lab: reservationLab },
    'data.bigquery-observatory.one-task-left': { kind: 'challenge', challenge: hotKeyChallenge },
  },
};
