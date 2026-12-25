import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { edgeLab } from './edge-lab';
import { failoverScenario, originErrorScenario, staleAssetScenario } from './edge-scenarios';
import { hotZoneChallenge } from './hot-zone-challenge';
import { listenerLab } from './listener-lab';
import { httpsScenario, keepAliveScenario, scaleInScenario } from './scenarios';
import { wrongPageChallenge } from './wrong-page-challenge';

export const content: BuildingContent = {
  units: {
    'cloud.load-balancer-spire.elb-primer': theoryUnit({
      en: () => import('./lessons/elb-primer.en'),
      vi: () => import('./lessons/elb-primer.vi'),
    }),
    'cloud.load-balancer-spire.through-the-alb': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Follow one customer request into an Application Load Balancer: TLS ends at the HTTPS listener, the rules pick a target group, and a healthy target answers over a reused connection with the customer\'s address in `X-Forwarded-For`. Then watch a reused connection that the target has just closed turn into a 502 no application log will show, and see how a scale-in drains a target before the Auto Scaling group terminates it.',
        'Hãy theo một yêu cầu của khách hàng đi vào Application Load Balancer: TLS kết thúc tại listener HTTPS, các rule chọn target group, và một target healthy trả lời qua một kết nối được dùng lại, kèm địa chỉ của khách trong `X-Forwarded-For`. Sau đó xem một kết nối được dùng lại, vừa bị target đóng, biến thành một lỗi 502 mà không log ứng dụng nào ghi lại, và xem scale-in drain một target ra sao trước khi Auto Scaling group kết thúc nó.',
      ),
      scenarios: [
        { id: 'https-request', label: L('Listener, rules, target', 'Listener, rule, target'), description: L('TLS termination with an ACM certificate, rule priorities, and the headers the target receives.', 'Kết thúc TLS bằng certificate ACM, thứ tự ưu tiên của rule, và các header mà target nhận được.'), build: httpsScenario },
        { id: 'keep-alive-race', label: L('Keep-alive 5 s behind a 60 s idle timeout', 'Keep-alive 5 giây sau idle timeout 60 giây'), description: L('The target closes an idle connection just as the ALB reuses it: RST, then 502.', 'Target đóng một kết nối rảnh đúng lúc ALB dùng lại nó: RST, rồi 502.'), build: keepAliveScenario },
        { id: 'scale-in', label: L('Scale-in with draining', 'Scale-in có draining'), description: L('Deregistration, the draining state, and termination only after the last in-flight request.', 'Deregister, trạng thái draining, và chỉ kết thúc sau yêu cầu dở dang cuối cùng.'), build: scaleInScenario },
      ],
    },
    'cloud.load-balancer-spire.production-listener': { kind: 'lab', lab: listenerLab },
    'cloud.load-balancer-spire.hot-zone': { kind: 'challenge', challenge: hotZoneChallenge },
    'cloud.load-balancer-spire.the-edge': theoryUnit({
      en: () => import('./lessons/the-edge.en'),
      vi: () => import('./lessons/the-edge.vi'),
    }),
    'cloud.load-balancer-spire.cache-and-failover': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'What happens before a request reaches the load balancer. First, a **release that nobody sees**, because the edge still has the old file under the same name. Then an **origin that fails** for a minute: one visitor does not notice, another gets an error that outlives its cause. Finally, a **failover that never happens**, because the health check asks the wrong question.',
        'Chuyện xảy ra trước khi một yêu cầu tới load balancer. Đầu tiên là một **bản phát hành không ai thấy**, vì biên vẫn giữ file cũ dưới cùng một tên. Tiếp theo là một **origin bị lỗi** trong một phút: một khách không nhận ra gì, khách khác nhận một lỗi sống lâu hơn nguyên nhân của nó. Cuối cùng là một **lần failover không bao giờ tới**, vì health check hỏi sai câu.',
      ),
      scenarios: [
        { id: 'stale-asset', label: L('A release under an old name', 'Bản phát hành dưới tên cũ'), description: L('Miss, hit, deployment, and the old file for another day; then the same release with versioned names.', 'Miss, hit, triển khai, và file cũ thêm một ngày nữa; rồi vẫn bản đó với tên có phiên bản.'), build: staleAssetScenario },
        { id: 'origin-errors', label: L('Errors in the cache', 'Lỗi nằm trong cache'), description: L('An expired page saves one visitor, and a cached 503 meets another after the origin has recovered.', 'Một trang hết hạn cứu một vị khách, còn một lỗi 503 trong cache đón vị khách khác khi origin đã hồi phục.'), build: originErrorScenario },
        { id: 'no-failover', label: L('A failover that never happens', 'Lần failover không bao giờ tới'), description: L('The database is gone, the health check asks /ping, and the standby Region stays idle.', 'Cơ sở dữ liệu không còn, health check hỏi /ping, và Region dự phòng ngồi không.'), build: failoverScenario },
      ],
    },
    'cloud.load-balancer-spire.ready-at-the-edge': { kind: 'lab', lab: edgeLab },
    'cloud.load-balancer-spire.wrong-page': { kind: 'challenge', challenge: wrongPageChallenge },
  },
};
