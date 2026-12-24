import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { coldCache, staleAfterWrite, warmCache } from './scenarios';
import { noonStampede } from './stampede';
import { ttlLab } from './ttl-lab';

export const content: BuildingContent = {
  units: {
    'backend.api-exchange.caching-primer': theoryUnit({
      en: () => import('./lessons/caching-primer.en'),
      vi: () => import('./lessons/caching-primer.vi'),
    }),
    'backend.api-exchange.cache-aside': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'One endpoint, GET /products/42, served by an API that keeps a copy of each product in Redis. Run it against a cold cache, a warm cache and a cache that a write has just invalidated, and watch where the time goes.',
        'Một endpoint, GET /products/42, do một API phục vụ và giữ bản sao của từng sản phẩm trong Redis. Hãy chạy nó với cache nguội, cache ấm và cache vừa bị một lượt ghi huỷ, rồi xem thời gian đi đâu.',
      ),
      scenarios: [
        {
          id: 'cold-cache',
          label: L('Cold cache', 'Cache nguội'),
          description: L('Redis has no entry yet: the API reads PostgreSQL and fills the cache.', 'Redis chưa có entry: API đọc PostgreSQL rồi nạp cache.'),
          build: coldCache,
        },
        {
          id: 'warm-cache',
          label: L('Warm cache', 'Cache ấm'),
          description: L('The entry is still alive: Redis answers and PostgreSQL is never asked.', 'Entry vẫn còn sống: Redis trả lời và PostgreSQL không hề bị hỏi.'),
          build: warmCache,
        },
        {
          id: 'stale-after-write',
          label: L('Stale after write', 'Dữ liệu cũ sau khi ghi'),
          description: L('A price update deletes the key, so the next read misses and refills with the new value.', 'Một lượt cập nhật giá xoá key, nên lượt đọc kế tiếp bị miss và nạp lại giá trị mới.'),
          build: staleAfterWrite,
        },
      ],
    },
    'backend.api-exchange.ttl-tuning': { kind: 'lab', lab: ttlLab },
    'backend.api-exchange.noon-stampede': { kind: 'challenge', challenge: noonStampede },
  },
};
