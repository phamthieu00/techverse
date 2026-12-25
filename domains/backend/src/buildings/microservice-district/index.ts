import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { breakerScenario, deadlineScenario, noDeadlineScenario } from './deadline-budget';
import { loyaltyBrownout } from './loyalty-brownout';
import { refundedAndShipped } from './refunded-and-shipped';
import { retryStormLab } from './retry-storm';
import { sagaLab } from './saga-lab';
import { askedAgain, assumedFailure, refusedParcel } from './saga-scenarios';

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
    'backend.microservice-district.saga-primer': theoryUnit({
      en: () => import('./lessons/saga-primer.en'),
      vi: () => import('./lessons/saga-primer.vi'),
    }),
    'backend.microservice-district.order-saga': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'One order, four databases, and no transaction around them. Keep an eye on the panel: it shows what each service has committed at that moment. First the carrier refuses, and the saga undoes two finished steps. Then a slow bank answers after the order service has stopped waiting, and the order service draws the wrong conclusion. Last, the same slow bank, but the question is asked again with the same id.',
        'Một đơn hàng, bốn cơ sở dữ liệu, và không có transaction nào bao quanh chúng. Hãy để mắt tới bảng trạng thái: nó cho thấy mỗi dịch vụ đã commit những gì vào lúc đó. Đầu tiên, đơn vị vận chuyển từ chối và saga hoàn tác hai bước đã xong. Sau đó, một ngân hàng chậm trả lời khi dịch vụ đơn hàng đã thôi chờ, và dịch vụ đơn hàng kết luận sai. Cuối cùng, vẫn ngân hàng chậm đó, nhưng câu hỏi được gửi lại với cùng một mã.',
      ),
      scenarios: [
        { id: 'refused', label: L('A refusal is compensated', 'Bị từ chối và bù trừ'), description: L('Hold on the card dropped, stock released: two new steps, not a rollback.', 'Bỏ lệnh giữ tiền, nhả hàng: hai bước mới, không phải rollback.'), build: refusedParcel },
        { id: 'assumed-failure', label: L('A timeout taken for a failure', 'Timeout bị coi là thất bại'), description: L('The payment goes through two seconds after the order was given up.', 'Khoản thanh toán thành công hai giây sau khi đơn hàng đã bị bỏ.'), build: assumedFailure },
        { id: 'asked-again', label: L('The question is asked again', 'Câu hỏi được gửi lại'), description: L('Same id, same bank, one payment and one parcel.', 'Cùng mã, cùng ngân hàng, một khoản thanh toán và một kiện hàng.'), build: askedAgain },
      ],
    },
    'backend.microservice-district.design-a-saga': { kind: 'lab', lab: sagaLab },
    'backend.microservice-district.refunded-and-shipped': { kind: 'challenge', challenge: refundedAndShipped },
  },
};
