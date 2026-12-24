import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { incrementalLab } from './incremental-lab';
import { healthyRun, schemaDriftRun } from './scenarios';
import { timezoneChallenge } from './timezone-challenge';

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
  },
};
