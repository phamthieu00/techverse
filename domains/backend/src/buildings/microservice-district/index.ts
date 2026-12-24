import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { breakerScenario, deadlineScenario, noDeadlineScenario } from './deadline-budget';
import { loyaltyBrownout } from './loyalty-brownout';
import { retryStormLab } from './retry-storm';

export const content: BuildingContent = {
  units: {
    'backend.microservice-district.resilience-primer': theoryUnit({
      en: () => import('./lessons/resilience-primer.en'),
      vi: () => import('./lessons/resilience-primer.vi'),
    }),
    'backend.microservice-district.deadline-budget': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One product page, one 3 s route timeout at `edge-envoy`. `product-api` needs a price from `pricing` and would like related items from `recommendations`, whose feature store is slow today. The three runs differ only in how the optional call is made: without a deadline, with a deadline derived from the edge, and behind a circuit breaker once the feature store is down. Follow the `traceparent` header: the trace id stays the same on every hop while the parent id changes.',
        'Một trang sản phẩm, một route timeout 3 giây ở `edge-envoy`. `product-api` cần giá từ `pricing` và muốn có sản phẩm liên quan từ `recommendations`, nơi feature store hôm nay đang chậm. Ba lần chạy chỉ khác nhau ở cách thực hiện lời gọi không bắt buộc: không có deadline, có deadline suy ra từ biên mạng, và đi sau một circuit breaker khi feature store đã sập. Hãy theo dõi header `traceparent`: trace id giữ nguyên qua mọi chặng còn parent id thì thay đổi.',
      ),
      scenarios: [
        {
          id: 'no-deadline',
          label: L('No deadline', 'Không có deadline'),
          description: L('The user gets a 504 at 3 s while two services keep working for six more seconds.', 'Người dùng nhận 504 ở giây thứ 3 trong khi hai dịch vụ vẫn làm việc thêm sáu giây.'),
          build: noDeadlineScenario,
        },
        {
          id: 'deadline',
          label: L('Deadline budget and fallback', 'Ngân sách deadline và fallback'),
          description: L('The deadline flows down in `grpc-timeout`; the optional call gets 250 ms and the page degrades.', 'Deadline chảy xuống qua `grpc-timeout`; lời gọi không bắt buộc nhận 250 ms và trang được suy giảm.'),
          build: deadlineScenario,
        },
        {
          id: 'breaker',
          label: L('Circuit breaker', 'Circuit breaker'),
          description: L('Open fails fast, half-open lets one probe through, success closes it.', 'Open thì thất bại nhanh, half-open cho một lời thăm dò đi qua, thành công thì đóng lại.'),
          build: breakerScenario,
        },
      ],
    },
    'backend.microservice-district.retry-storm': { kind: 'lab', lab: retryStormLab },
    'backend.microservice-district.loyalty-brownout': { kind: 'challenge', challenge: loyaltyBrownout },
  },
};
