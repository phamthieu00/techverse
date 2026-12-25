import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { backfillChallenge } from './backfill-challenge';
import { backlogLab } from './backlog-lab';
import { fleetLab } from './fleet-lab';
import { limitsInTurn, silentConsumer, threeWaysToWait } from './fleet-scenarios';
import { catchupRun, dailyRun, sensorTimeout } from './scenarios';
import { sensorJamChallenge } from './sensor-jam-challenge';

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
    'data.airflow-windmill.fleet-primer': theoryUnit({
      en: () => import('./lessons/fleet-primer.en'),
      vi: () => import('./lessons/fleet-primer.vi'),
    }),
    'data.airflow-windmill.sharing-slots': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Many DAGs share one set of worker slots. First see which of four limits holds a task back. Then let eight sensors wait an hour in three different modes, and compare what is left for real work. Last, schedule a DAG on data and watch what happens on the night the data does not come.',
        'Nhiều DAG dùng chung một nhóm slot worker. Trước hết, xem giới hạn nào trong bốn giới hạn đang giữ một task lại. Sau đó cho tám sensor chờ một giờ theo ba chế độ khác nhau, và so xem còn lại bao nhiêu cho công việc thật. Cuối cùng, lên lịch một DAG theo dữ liệu và xem chuyện gì xảy ra vào đêm dữ liệu không tới.',
      ),
      scenarios: [
        { id: 'limits', label: L('Which limit decides', 'Giới hạn nào quyết định'), description: L('Forty ready tasks against max_active_tasks, parallelism and a pool.', 'Bốn mươi task sẵn sàng trước max_active_tasks, parallelism và một pool.'), build: limitsInTurn },
        { id: 'waiting', label: L('Three ways to wait', 'Ba cách chờ'), description: L('Poke, reschedule and deferrable beside twenty reports.', 'Poke, reschedule và deferrable bên cạnh hai mươi báo cáo.'), build: threeWaysToWait },
        { id: 'assets', label: L('Scheduled by data', 'Lên lịch theo dữ liệu'), description: L('Two assets start a mart, until one of them stays away.', 'Hai asset khởi động một mart, cho tới khi một cái vắng mặt.'), build: silentConsumer },
      ],
    },
    'data.airflow-windmill.thirty-four-dags': { kind: 'lab', lab: fleetLab },
    'data.airflow-windmill.everyone-is-waiting': { kind: 'challenge', challenge: sensorJamChallenge },
  },
};
