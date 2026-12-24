import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { closedLoop, knee, openLoop } from './load-tests';
import { slowForSome } from './order-history';
import { poolSizeLab } from './pool-size';

export const content: BuildingContent = {
  units: {
    'backend.performance-lab.performance-primer': theoryUnit({
      en: () => import('./lessons/performance-primer.en'),
      vi: () => import('./lessons/performance-primer.vi'),
    }),
    'backend.performance-lab.load-tests': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'One small service with 8 workers and 10 ms of work per request, so it can finish at most 800 requests a second. The first run raises the traffic step by step; watch how the **p99** reacts compared with the mean. In the other two runs the service freezes for three seconds in the middle of a 30-second test. The traffic is the same 400 requests a second, but one load generator waits for its answers (`hey`) and the other keeps to its schedule (`vegeta`). Compare their reports.',
        'Một service nhỏ với 8 worker và 10 ms công việc mỗi request, nên nó hoàn thành được nhiều nhất 800 request mỗi giây. Lần chạy đầu tăng dần lưu lượng; hãy xem **p99** phản ứng ra sao so với giá trị trung bình. Ở hai lần chạy còn lại, service đứng hình ba giây ngay giữa một bài test 30 giây. Lưu lượng đều là 400 request mỗi giây, nhưng một bộ tạo tải chờ câu trả lời (`hey`) còn bộ kia giữ đúng lịch gửi (`vegeta`). Hãy so sánh hai bản báo cáo.',
      ),
      scenarios: [
        {
          id: 'knee',
          label: L('More and more traffic', 'Lưu lượng tăng dần'),
          description: L('The same service from half busy to overloaded: where latency starts to climb.', 'Cùng một service, từ bận một nửa tới quá tải: độ trễ bắt đầu dựng lên từ đâu.'),
          build: knee,
        },
        {
          id: 'closed-loop',
          label: L('A freeze, tested by a client that waits', 'Đứng hình, đo bằng client biết chờ'),
          description: L('Twenty connections stop sending while the service hangs, and the report looks healthy.', 'Hai mươi kết nối ngừng gửi trong lúc service treo, và báo cáo trông vẫn khoẻ.'),
          build: closedLoop,
        },
        {
          id: 'open-loop',
          label: L('The same freeze, tested on a schedule', 'Cũng lần đứng hình đó, đo theo lịch cố định'),
          description: L('Requests keep arriving, as real users do, and the report shows what they went through.', 'Request vẫn tiếp tục đến như người dùng thật, và báo cáo cho thấy họ đã trải qua những gì.'),
          build: openLoop,
        },
      ],
    },
    'backend.performance-lab.pool-size': { kind: 'lab', lab: poolSizeLab },
    'backend.performance-lab.slow-for-some': { kind: 'challenge', challenge: slowForSome },
  },
};
