import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { hotZoneChallenge } from './hot-zone-challenge';
import { listenerLab } from './listener-lab';
import { httpsScenario, keepAliveScenario, scaleInScenario } from './scenarios';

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
  },
};
