import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { liveCounterLab } from './live-counter-lab';
import { silentPartitionChallenge } from './silent-partition-challenge';
import { crashAndReplay, lateOrders, threeWindows } from './stream-scenarios';

export const content: BuildingContent = {
  units: {
    'data.stream-river.stream-primer': theoryUnit({
      en: () => import('./lessons/stream-primer.en'),
      vi: () => import('./lessons/stream-primer.vi'),
    }),
    'data.stream-river.follow-the-watermark': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three looks at a job that counts orders. In the first, one order arrives from a lift and another from a plane; watch which minute each of them ends up in, and when the job decides that a minute is over. In the second, the same clicks go through three kinds of window. In the third, the job crashes between two checkpoints, and three kinds of sink show what "exactly once" is worth.',
        'Ba góc nhìn vào một job đếm đơn hàng. Ở góc đầu, một đơn tới từ thang máy và một đơn từ máy bay; hãy xem mỗi đơn rơi vào phút nào, và khi nào job quyết định rằng một phút đã hết. Ở góc thứ hai, cùng những cú click đi qua ba kiểu cửa sổ. Ở góc thứ ba, job gặp sự cố giữa hai checkpoint, và ba kiểu sink cho thấy "exactly-once" đáng giá tới đâu.',
      ),
      scenarios: [
        { id: 'late', label: L('Late orders', 'Đơn tới muộn'), description: L('Two clocks, a watermark, and one order that comes too late.', 'Hai chiếc đồng hồ, một watermark, và một đơn tới quá muộn.'), build: lateOrders },
        { id: 'windows', label: L('Three windows', 'Ba kiểu cửa sổ'), description: L('Tumbling, sliding and session over the same clicks.', 'Tumbling, sliding và session trên cùng những cú click.'), build: threeWindows },
        { id: 'crash', label: L('Crash and replay', 'Sự cố và đọc lại'), description: L('The state is restored, the table is not.', 'State được khôi phục, còn bảng thì không.'), build: crashAndReplay },
      ],
    },
    'data.stream-river.live-counter': { kind: 'lab', lab: liveCounterLab },
    'data.stream-river.the-clock-that-stopped': { kind: 'challenge', challenge: silentPartitionChallenge },
  },
};
