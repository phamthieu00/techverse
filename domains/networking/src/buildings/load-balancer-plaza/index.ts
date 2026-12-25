import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { idleBackends } from './idle-backends';
import { ringLab } from './ring';
import { healthScenario, l4Scenario, l7Scenario } from './scenarios';
import { siteFailoverLab } from './site-failover-lab';
import { anycastScenario, failoverScenario, resolverScenario, SITE_SCENARIO_TEXT } from './site-scenarios';
import { strandedRegion } from './stranded-region';

const SCENARIO_TEXT: Record<'l4' | 'l7' | 'health', { label: LocalizedText; description: LocalizedText }> = {
  l4: { label: L('Layer 4: one connection, one server', 'Tầng 4: một kết nối, một máy chủ'), description: L('Three HTTP/2 requests through `mode tcp` all land on the server that got the connection.', 'Ba yêu cầu HTTP/2 qua `mode tcp` đều rơi vào máy chủ đã nhận kết nối.') },
  l7: { label: L('Layer 7: one request, one decision', 'Tầng 7: mỗi yêu cầu, một quyết định'), description: L('The same three requests through `mode http`, spread over three servers.', 'Cùng ba yêu cầu ấy qua `mode http`, rải lên ba máy chủ.') },
  health: { label: L('Health check, then drain', 'Health check, rồi drain'), description: L('An active check takes a failing server out; a drain retires another without cutting a request.', 'Một lần kiểm tra chủ động đưa máy chủ hỏng ra ngoài; một lần drain cho máy khác nghỉ mà không cắt ngang yêu cầu nào.') },
};

export const content: BuildingContent = {
  units: {
    'networking.load-balancer-plaza.balancing-fundamentals': theoryUnit({
      en: () => import('./lessons/balancing-fundamentals.en'),
      vi: () => import('./lessons/balancing-fundamentals.vi'),
    }),
    'networking.load-balancer-plaza.request-paths': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three trips through HAProxy in front of three servers. First a browser’s HTTP/2 connection through a layer 4 frontend, where the balancer chooses once and every request follows. Then the same requests through a layer 7 frontend, which terminates TLS and chooses per request. Finally an active health check marking a server **DOWN**, and a drain that empties another before a deploy.',
        'Ba chuyến đi qua HAProxy đứng trước ba máy chủ. Đầu tiên là kết nối HTTP/2 của trình duyệt qua một frontend tầng 4, nơi bộ cân bằng tải chọn một lần và mọi yêu cầu đi theo. Sau đó là cùng các yêu cầu ấy qua một frontend tầng 7, nơi TLS được kết thúc và việc chọn diễn ra theo từng yêu cầu. Cuối cùng là một health check chủ động đánh dấu một máy chủ **DOWN**, và một lần drain làm trống máy khác trước khi triển khai.',
      ),
      scenarios: [
        { id: 'l4', ...SCENARIO_TEXT.l4, build: l4Scenario },
        { id: 'l7', ...SCENARIO_TEXT.l7, build: l7Scenario },
        { id: 'health', ...SCENARIO_TEXT.health, build: healthScenario },
      ],
    },
    'networking.load-balancer-plaza.hash-ring-lab': { kind: 'lab', lab: ringLab },
    'networking.load-balancer-plaza.the-idle-backends': { kind: 'challenge', challenge: idleBackends },
    'networking.load-balancer-plaza.steering-between-sites': theoryUnit({
      en: () => import('./lessons/steering-between-sites.en'),
      vi: () => import('./lessons/steering-between-sites.vi'),
    }),
    'networking.load-balancer-plaza.ways-to-a-site': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Three sites on three continents. First they share one **anycast** address: see which site BGP picks, and what happens to an upload when a route changes. Then DNS does the steering, and the position of the resolver matters more than that of the user. Finally a site fails, and you can watch who moves after 90 seconds, who after five minutes, and who not at all.',
        'Ba site trên ba châu lục. Đầu tiên chúng dùng chung một địa chỉ **anycast**: hãy xem BGP chọn site nào, và một lần tải lên gặp chuyện gì khi route thay đổi. Sau đó DNS làm việc điều hướng, và vị trí của resolver quan trọng hơn vị trí của người dùng. Cuối cùng một site hỏng, và bạn xem được ai chuyển đi sau 90 giây, ai sau năm phút, và ai không bao giờ chuyển.',
      ),
      scenarios: [
        { id: 'anycast', ...SITE_SCENARIO_TEXT.anycast, build: anycastScenario },
        { id: 'resolver', ...SITE_SCENARIO_TEXT.resolver, build: resolverScenario },
        { id: 'failover', ...SITE_SCENARIO_TEXT.failover, build: failoverScenario },
      ],
    },
    'networking.load-balancer-plaza.site-failover-lab': { kind: 'lab', lab: siteFailoverLab },
    'networking.load-balancer-plaza.the-stranded-region': { kind: 'challenge', challenge: strandedRegion },
  },
};
