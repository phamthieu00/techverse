import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { interleaved, keysStall, scanBatches } from './event-loop';
import { loginLimiterLab } from './login-limiter';
import { vanishingSessions } from './sessions';

export const content: BuildingContent = {
  units: {
    'backend.redis-depot.redis-primer': theoryUnit({
      en: () => import('./lessons/redis-primer.en'),
      vi: () => import('./lessons/redis-primer.vi'),
    }),
    'backend.redis-depot.one-thread': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Redis executes every command on one main thread, one after another. Watch three API instances share that thread with a reporting job: first with ordinary commands, then while the job runs `KEYS` over 12 million keys, then with the same job rewritten to use `SCAN`.',
        'Redis thực thi mọi lệnh trên một luồng chính, lần lượt từng lệnh. Hãy xem ba instance API dùng chung luồng ấy với một job báo cáo: trước hết với các lệnh thông thường, sau đó khi job chạy `KEYS` trên 12 triệu key, rồi khi chính job ấy được viết lại bằng `SCAN`.',
      ),
      scenarios: [
        {
          id: 'interleaved',
          label: L('Ordinary commands', 'Các lệnh thông thường'),
          description: L('Single-key commands take microseconds, so one thread serves everyone.', 'Lệnh trên một key chỉ mất vài micro giây, nên một luồng phục vụ được tất cả.'),
          build: interleaved,
        },
        {
          id: 'keys-stall',
          label: L('KEYS sess:*', 'KEYS sess:*'),
          description: L('One O(N) command holds the thread for 480 ms and the API clients time out.', 'Một lệnh O(N) giữ luồng suốt 480 ms và các client API bị timeout.'),
          build: keysStall,
        },
        {
          id: 'scan',
          label: L('SCAN … COUNT 1000', 'SCAN … COUNT 1000'),
          description: L('The same walk in 45 µs slices, with API commands in between.', 'Cùng lượt duyệt ấy nhưng chia thành các lát 45 µs, xen giữa là các lệnh API.'),
          build: scanBatches,
        },
      ],
    },
    'backend.redis-depot.login-limiter': { kind: 'lab', lab: loginLimiterLab },
    'backend.redis-depot.vanishing-sessions': { kind: 'challenge', challenge: vanishingSessions },
  },
};
