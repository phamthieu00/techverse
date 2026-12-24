import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { burnLab } from './burn-lab';
import { counterScenario, quantileScenario, trailScenario } from './scenarios';
import { silentPager } from './silent-pager';

export const content: BuildingContent = {
  units: {
    'devops.observability-tower.signals-and-slos': theoryUnit({
      en: () => import('./lessons/signals-and-slos.en'),
      vi: () => import('./lessons/signals-and-slos.vi'),
    }),
    'devops.observability-tower.follow-the-signal': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        '`checkout-api` runs in three pods, exposes `/metrics` for Prometheus and sends spans and logs to an OpenTelemetry Collector. Follow one failed checkout from the page to the log line that explains it. Then watch what a restart does to `rate()` and `sum()`, and why three p95 values do not add up to one.',
        '`checkout-api` chạy trong ba pod, đưa ra `/metrics` cho Prometheus và gửi span cùng log tới một OpenTelemetry Collector. Hãy đi theo một lần thanh toán lỗi, từ lúc có cảnh báo tới dòng log giải thích nó. Sau đó xem một lần khởi động lại làm gì với `rate()` và `sum()`, và vì sao ba giá trị p95 không gộp được thành một.',
      ),
      scenarios: [
        { id: 'trail', label: L('From a page to a log line', 'Từ cảnh báo tới dòng log'), description: L('Metrics, an exemplar, a trace and a log line, and what sampling would have thrown away.', 'Metric, một exemplar, một trace và một dòng log, cùng những gì việc lấy mẫu có thể đã vứt đi.'), build: trailScenario },
        { id: 'counter', label: L('A restart, two graphs', 'Một lần restart, hai biểu đồ'), description: L('rate then sum, sum then rate, and a range that is too short.', 'rate rồi sum, sum rồi rate, và một khoảng thời gian quá ngắn.'), build: counterScenario },
        { id: 'quantile', label: L('The p95 nobody had', 'Con số p95 không ai trải qua'), description: L('Average three percentiles, merge three histograms, and put a boundary at the SLO.', 'Lấy trung bình ba percentile, gộp ba histogram, và đặt một ranh giới ngay tại SLO.'), build: quantileScenario },
      ],
    },
    'devops.observability-tower.burn-rate': { kind: 'lab', lab: burnLab },
    'devops.observability-tower.silent-pager': { kind: 'challenge', challenge: silentPager },
  },
};
