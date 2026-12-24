import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { purchasesPanelLab } from './purchases-panel-lab';
import { quotaChallenge } from './quota-challenge';
import { askAgain, selectStarLimit, twoPrunings } from './scenarios';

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
  },
};
