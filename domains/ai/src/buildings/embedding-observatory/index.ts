import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { indexTuningLab } from './index-lab';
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
  },
};
