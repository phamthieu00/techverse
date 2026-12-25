import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { compressionLab } from './compression-lab';
import { freshArticlesChallenge } from './fresh-articles';
import { indexTuningLab } from './index-lab';
import { compressAndRescore, forgottenWrites, safeMigration } from './lifecycle-scenarios';
import { duplicateCrowding, exactVersusIvf, threeMetrics } from './scenarios';
import { tenantSearchChallenge } from './tenant-search';

export const content: BuildingContent = {
  units: {
    'ai.embedding-observatory.vector-primer': theoryUnit({
      en: () => import('./lessons/vector-primer.en'),
      vi: () => import('./lessons/vector-primer.vi'),
    }),
    'ai.embedding-observatory.vector-space': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Start with four texts as vectors and compare them with cosine, dot product and L2, first normalized and then not. Then search 2,000 vectors exactly and with an IVF index at three nprobe settings, and finally watch duplicate chunks take over a top 5.',
        'Bắt đầu với bốn văn bản dưới dạng vector và so sánh chúng bằng cosine, dot product và L2, trước là đã chuẩn hoá rồi tới chưa chuẩn hoá. Sau đó tìm trên 2.000 vector theo cách chính xác và bằng một index IVF với ba mức nprobe, cuối cùng xem các chunk trùng lặp chiếm trọn một top 5.',
      ),
      scenarios: [
        {
          id: 'three-metrics',
          label: L('One query, three metrics', 'Một truy vấn, ba độ đo'),
          description: L('Unit vectors make cosine, dot and L2 agree; unnormalized ones let a long document win the dot product.', 'Vector đơn vị khiến cosine, dot và L2 đồng ý với nhau; vector chưa chuẩn hoá để một tài liệu dài thắng ở dot product.'),
          build: threeMetrics,
        },
        {
          id: 'exact-vs-ivf',
          label: L('Exact search versus IVF', 'Tìm kiếm chính xác và IVF'),
          description: L('Brute force gives the ground truth; nprobe 1, 4 and 8 show what the index misses and what it costs.', 'Brute force cho ground truth; nprobe 1, 4 và 8 cho thấy index bỏ sót gì và tốn bao nhiêu.'),
          build: exactVersusIvf,
        },
        {
          id: 'duplicates',
          label: L('Duplicates crowd the top k', 'Bản trùng lặp chiếm chỗ trong top k'),
          description: L('Four copies of one FAQ fill a top 5 until ingest merges them.', 'Bốn bản sao của một câu FAQ lấp đầy top 5 cho tới khi bước nạp gộp chúng lại.'),
          build: duplicateCrowding,
        },
      ],
    },
    'ai.embedding-observatory.index-tuning': { kind: 'lab', lab: indexTuningLab },
    'ai.embedding-observatory.tenant-search': { kind: 'challenge', challenge: tenantSearchChallenge },
    'ai.embedding-observatory.embedding-lifecycle': theoryUnit({
      en: () => import('./lessons/embedding-lifecycle.en'),
      vi: () => import('./lessons/embedding-lifecycle.vi'),
    }),
    'ai.embedding-observatory.migrate-and-compress': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Move a corpus that never stands still to another embedding model. Do it once with writes going to both indexes, and once without. Then shrink 20 million vectors step by step and watch which neighbours get lost, and how a second pass brings them back.',
        'Chuyển một kho tài liệu không bao giờ đứng yên sang mô hình embedding khác. Làm một lần với việc ghi vào cả hai index, và một lần không. Sau đó thu nhỏ 20 triệu vector từng bước, xem láng giềng nào bị mất và lượt thứ hai đưa chúng trở lại ra sao.',
      ),
      scenarios: [
        {
          id: 'safe-migration',
          label: L('Dual index and a switch', 'Hai index song song và một lần chuyển'),
          description: L('Dual writes, backfill, reconcile, shadow queries, then one switch.', 'Ghi song song, backfill, đối soát, truy vấn bóng, rồi một lần chuyển.'),
          build: safeMigration,
        },
        {
          id: 'forgotten-writes',
          label: L('Backfill without dual writes', 'Backfill mà không ghi song song'),
          description: L('The script reports 100% and the new index is already out of date.', 'Script báo 100% và index mới thì đã lỗi thời.'),
          build: forgottenWrites,
        },
        {
          id: 'compress-and-rescore',
          label: L('Cut, quantize, rescore', 'Cắt ngắn, lượng tử hoá, chấm lại'),
          description: L('Memory and recall after each step, with the true top 10 of one query.', 'Bộ nhớ và recall sau mỗi bước, kèm top 10 thật của một truy vấn.'),
          build: compressAndRescore,
        },
      ],
    },
    'ai.embedding-observatory.compression-budget': { kind: 'lab', lab: compressionLab },
    'ai.embedding-observatory.fresh-articles': { kind: 'challenge', challenge: freshArticlesChallenge },
  },
};
