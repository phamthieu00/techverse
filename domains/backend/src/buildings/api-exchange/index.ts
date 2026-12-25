import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { doubleCharge } from './double-charge';
import { retryWhileRunning, retryWithKey, retryWithoutKey } from './idempotency';
import { pagingLab } from './paging-lab';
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
    'backend.api-exchange.contract-primer': theoryUnit({
      en: () => import('./lessons/contract-primer.en'),
      vi: () => import('./lessons/contract-primer.vi'),
    }),
    'backend.api-exchange.lost-answers': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'A phone sends POST /v1/payments and never sees the answer. What should it do? Watch the same payment three times: retried without a key, retried with an idempotency key, and retried while the first attempt is still running. Keep an eye on the table of charges.',
        'Một chiếc điện thoại gửi POST /v1/payments và không bao giờ thấy câu trả lời. Nó nên làm gì? Hãy xem cùng một khoản thanh toán ba lần: gửi lại không có key, gửi lại kèm idempotency key, và gửi lại khi lần đầu còn đang chạy. Hãy để mắt tới bảng các khoản trừ tiền.',
      ),
      scenarios: [
        { id: 'no-key', label: L('Retry without a key', 'Gửi lại không có key'), description: L('The answer is lost, the client tries again, and the card is charged twice.', 'Câu trả lời bị mất, client gửi lại, và thẻ bị trừ tiền hai lần.'), build: retryWithoutKey },
        { id: 'same-key', label: L('Retry with the same key', 'Gửi lại với cùng key'), description: L('The server recognises the repeat and returns the stored answer.', 'Server nhận ra lần gửi lại và trả về câu trả lời đã lưu.'), build: retryWithKey },
        { id: 'too-early', label: L('Retry while the first still runs', 'Gửi lại khi lần đầu còn đang chạy'), description: L('A slow provider, a 504 at the gateway, and a 409 that says: not finished yet.', 'Nhà cung cấp chậm, một 504 ở gateway, và một 409 có nghĩa là: chưa xong.'), build: retryWhileRunning },
      ],
    },
    'backend.api-exchange.paging-contract': { kind: 'lab', lab: pagingLab },
    'backend.api-exchange.double-charge': { kind: 'challenge', challenge: doubleCharge },
  },
};
