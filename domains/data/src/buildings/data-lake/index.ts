import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { countedTwiceChallenge } from './counted-twice-challenge';
import { layoutLab } from './layout-lab';
import { prunedScan, snapshotCommit, unprunedScan } from './scenarios';

export const content: BuildingContent = {
  units: {
    'data.data-lake.lake-primer': theoryUnit({
      en: () => import('./lessons/lake-primer.en'),
      vi: () => import('./lessons/lake-primer.vi'),
    }),
    'data.data-lake.lake-scan': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A query engine never sees a table, only keys in a bucket. Follow one weekly query through the metastore, the LIST calls and the Parquet footers, then run it again with the filter on the wrong column. Finally, watch a compaction become visible to readers in one atomic commit.',
        'Query engine không bao giờ nhìn thấy một cái bảng, nó chỉ thấy các key trong bucket. Hãy theo một query hằng tuần đi qua metastore, các lệnh LIST và footer của Parquet, rồi chạy lại với điều kiện lọc đặt sai cột. Cuối cùng, xem một lần compaction trở nên hữu hình với bên đọc chỉ qua một commit nguyên tử.',
      ),
      scenarios: [
        { id: 'pruned', label: L('Filter on dt', 'Lọc theo dt'), description: L('7 of 90 partitions are listed; 28 objects are opened.', '7 trên 90 partition được list; 28 object được mở.'), build: prunedScan },
        { id: 'unpruned', label: L('Filter on event_time', 'Lọc theo event_time'), description: L('No partition is pruned; statistics save the bytes but not the requests.', 'Không partition nào bị prune; thống kê tiết kiệm được byte nhưng không tiết kiệm được request.'), build: unprunedScan },
        { id: 'snapshot', label: L('Snapshot commit', 'Commit snapshot'), description: L('288 small files become 4 without any reader seeing both.', '288 file nhỏ thành 4 file mà không bên đọc nào thấy cả hai.'), build: snapshotCommit },
      ],
    },
    'data.data-lake.table-layout': { kind: 'lab', lab: layoutLab },
    'data.data-lake.counted-twice': { kind: 'challenge', challenge: countedTwiceChallenge },
  },
};
