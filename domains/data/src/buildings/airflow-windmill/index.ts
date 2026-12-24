import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { backfillChallenge } from './backfill-challenge';
import { backlogLab } from './backlog-lab';
import { catchupRun, dailyRun, sensorTimeout } from './scenarios';

export const content: BuildingContent = {
  units: {
    'data.airflow-windmill.airflow-primer': theoryUnit({
      en: () => import('./lessons/airflow-primer.en'),
      vi: () => import('./lessons/airflow-primer.vi'),
    }),
    'data.airflow-windmill.scheduler-night': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Watch the scheduler, the workers and the metadata database through three nights. First a healthy run for 14 March that starts on 15 March, waits for its export with a reschedule-mode sensor, survives a failed load with a retry and passes a path, not data, through XCom. Then a new DAG unpaused with `catchup=True`, and finally a poke-mode sensor that holds its slot until `AirflowSensorTimeout`.',
        'Hãy theo dõi scheduler, các worker và metadata database qua ba đêm. Đầu tiên là một run khoẻ mạnh cho ngày 14/3 nhưng bắt đầu vào ngày 15/3, chờ export bằng một sensor ở chế độ reschedule, vượt qua một lần load hỏng nhờ retry và chuyển một đường dẫn chứ không phải dữ liệu qua XCom. Tiếp theo là một DAG mới được unpause với `catchup=True`, và cuối cùng là một sensor ở chế độ poke giữ slot cho tới khi gặp `AirflowSensorTimeout`.',
      ),
      scenarios: [
        {
          id: 'daily-run',
          label: L('One healthy night', 'Một đêm suôn sẻ'),
          description: L('Logical date versus run time, a rescheduling sensor, a retry and an XCom.', 'Logical date so với thời điểm chạy, một sensor reschedule, một lần retry và một XCom.'),
          build: dailyRun,
        },
        {
          id: 'catchup',
          label: L('Unpause with catchup', 'Unpause với catchup'),
          description: L('One run per missed interval, two at a time, oldest first.', 'Mỗi interval bị lỡ một run, hai run một lúc, cũ nhất trước.'),
          build: catchupRun,
        },
        {
          id: 'sensor-timeout',
          label: L('The export that never came', 'Export không bao giờ tới'),
          description: L('A poke-mode sensor times out; no retry, upstream_failed, a callback and an SLA miss.', 'Một sensor chế độ poke bị timeout; không retry, upstream_failed, một callback và một SLA miss.'),
          build: sensorTimeout,
        },
      ],
    },
    'data.airflow-windmill.clear-the-backlog': { kind: 'lab', lab: backlogLab },
    'data.airflow-windmill.backfill-wrong-day': { kind: 'challenge', challenge: backfillChallenge },
  },
};
