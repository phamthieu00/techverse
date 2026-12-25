import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { exportLab } from './export-lab';
import { closedLoop, knee, openLoop } from './load-tests';
import { slowForSome } from './order-history';
import { poolSizeLab } from './pool-size';
import { cpuProfile, heapSnapshots, wallProfile } from './profile-scenarios';
import { wideFrame } from './wide-frame';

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
    'backend.performance-lab.profiling-primer': theoryUnit({
      en: () => import('./lessons/profiling-primer.en'),
      vi: () => import('./lessons/profiling-primer.vi'),
    }),
    'backend.performance-lab.two-profilers': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'A page takes 99 ms and should take 30. The first run looks at it with a CPU profiler and follows its advice. The second run samples the same request by the clock on the wall. The third run is about memory: three heap snapshots of a process that grows. Open the flame graph panels and compare the **widths**.',
        'Một trang mất 99 ms trong khi đáng ra chỉ nên mất 30. Lần chạy đầu nhìn nó bằng CPU profiler và làm theo lời khuyên của công cụ. Lần thứ hai lấy mẫu cùng request đó theo thời gian thực. Lần thứ ba nói về bộ nhớ: ba heap snapshot của một tiến trình cứ phình ra. Hãy mở các bảng flame graph và so **bề rộng**.',
      ),
      scenarios: [
        {
          id: 'cpu',
          label: L('On-CPU samples', 'Mẫu khi chạy trên CPU'),
          description: L('The widest frame gets four times faster, and the page hardly changes.', 'Frame rộng nhất nhanh gấp bốn, còn trang gần như không đổi.'),
          build: cpuProfile,
        },
        {
          id: 'wall',
          label: L('Wall-clock samples', 'Mẫu theo thời gian thực'),
          description: L('Waiting becomes visible, and with it an N+1.', 'Việc chờ hiện ra, và cùng với nó là một N+1.'),
          build: wallProfile,
        },
        {
          id: 'heap',
          label: L('Three heap snapshots', 'Ba heap snapshot'),
          description: L('The largest entry is not the leak. The one that grows every time is.', 'Mục lớn nhất không phải chỗ rò rỉ. Mục lần nào cũng tăng mới phải.'),
          build: heapSnapshots,
        },
      ],
    },
    'backend.performance-lab.cheaper-page': { kind: 'lab', lab: exportLab },
    'backend.performance-lab.wide-frame': { kind: 'challenge', challenge: wideFrame },
  },
};
