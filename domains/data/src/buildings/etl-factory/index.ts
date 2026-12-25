import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { logCapture, pollingMisses, replayAfterCrash } from './cdc-scenarios';
import { incrementalLab } from './incremental-lab';
import { replicaLab } from './replica-lab';
import { healthyRun, schemaDriftRun } from './scenarios';
import { timezoneChallenge } from './timezone-challenge';
import { walDiskChallenge } from './wal-disk-challenge';

export const content: BuildingContent = {
  units: {
    'data.etl-factory.etl-primer': theoryUnit({
      en: () => import('./lessons/etl-primer.en'),
      vi: () => import('./lessons/etl-primer.vi'),
    }),
    'data.etl-factory.etl-run': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Every night one batch of order changes travels from the application database to the table behind the revenue dashboard. Follow a healthy run stage by stage and watch the row counts, then see what happens when a column is renamed upstream without warning.',
        'Mỗi đêm, một batch thay đổi đơn hàng đi từ cơ sở dữ liệu của ứng dụng đến bảng đứng sau dashboard doanh thu. Hãy theo một lượt chạy khoẻ mạnh qua từng bước và quan sát số dòng, rồi xem chuyện gì xảy ra khi một cột bị đổi tên ở upstream mà không ai báo trước.',
      ),
      scenarios: [
        {
          id: 'healthy-run',
          label: L('Healthy run', 'Lượt chạy khoẻ mạnh'),
          description: L('The batch passes every check and the dashboard gains a new day.', 'Batch vượt qua mọi bước kiểm tra và dashboard có thêm một ngày mới.'),
          build: healthyRun,
        },
        {
          id: 'schema-drift',
          label: L('Column renamed upstream', 'Cột bị đổi tên ở upstream'),
          description: L('A renamed column empties every amount; the quality gate stops the load and the batch is quarantined.', 'Một cột bị đổi tên làm trống mọi giá trị amount; cổng chất lượng chặn bước load và batch bị cách ly.'),
          build: schemaDriftRun,
        },
      ],
    },
    'data.etl-factory.incremental-load': { kind: 'lab', lab: incrementalLab },
    'data.etl-factory.midnight-in-hanoi': { kind: 'challenge', challenge: timezoneChallenge },
    'data.etl-factory.cdc-primer': theoryUnit({
      en: () => import('./lessons/cdc-primer.en'),
      vi: () => import('./lessons/cdc-primer.vi'),
    }),
    'data.etl-factory.capture-changes': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'The same ten changes to an orders table, captured in three ways. A polling job never fails and still loses a row and keeps two that were deleted. A log reader takes a snapshot and then receives every change in commit order. Finally the log reader crashes and repeats itself, and the way the changes are applied decides whether the replica travels back in time.',
        'Cùng mười thay đổi trên một bảng orders, được bắt theo ba cách. Một job polling không bao giờ lỗi mà vẫn mất một dòng và giữ lại hai dòng đã bị xoá. Một trình đọc log chụp snapshot rồi nhận mọi thay đổi theo thứ tự commit. Cuối cùng, trình đọc log bị sập và lặp lại chính nó, và cách áp dụng các thay đổi quyết định bản sao có đi ngược thời gian hay không.',
      ),
      scenarios: [
        { id: 'polling', label: L('Polling updated_at', 'Polling updated_at'), description: L('Two hard deletes and a transaction that commits late.', 'Hai lệnh xoá thật và một transaction commit muộn.'), build: pollingMisses },
        { id: 'log', label: L('Reading the log', 'Đọc log'), description: L('Slot, snapshot, ordered changes and tombstones.', 'Slot, snapshot, thay đổi có thứ tự và tombstone.'), build: logCapture },
        { id: 'replay', label: L('A crash and a replay', 'Một lần sập và phát lại'), description: L('At-least-once delivery against a guarded MERGE.', 'Giao ít nhất một lần, đối đầu với một MERGE có điều kiện.'), build: replayAfterCrash },
      ],
    },
    'data.etl-factory.faithful-replica': { kind: 'lab', lab: replicaLab },
    'data.etl-factory.disk-full-of-wal': { kind: 'challenge', challenge: walDiskChallenge },
  },
};
