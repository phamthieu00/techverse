import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { averages, axes, time } from './scenarios';
import { twoDashboardsChallenge } from './two-dashboards-challenge';
import { weeklyReviewLab } from './weekly-review-lab';

export const content: BuildingContent = {
  units: {
    'data.viz-pavilion.chart-primer': theoryUnit({
      en: () => import('./lessons/chart-primer.en'),
      vi: () => import('./lessons/chart-primer.vi'),
    }),
    'data.viz-pavilion.same-data-twice': {
      kind: 'visualization',
      view: 'topology',
      intro: L(
        'Every query in these three stories is correct. What misleads is the last step: how the numbers are cut, summarised and drawn. The charts are made of text, one row per bar or per week, and every bar is computed from the data. Watch what the **reader** concludes each time, then see the same rows drawn so that the conclusion is true.',
        'Mọi câu query trong ba câu chuyện này đều đúng. Thứ gây hiểu lầm là bước cuối cùng: các con số được cắt, tóm tắt và vẽ ra như thế nào. Biểu đồ ở đây làm bằng chữ, mỗi cột hoặc mỗi tuần một dòng, và cột nào cũng được tính từ dữ liệu. Hãy xem **người đọc** kết luận điều gì ở mỗi lần, rồi xem chính những dòng đó được vẽ lại sao cho kết luận trở nên đúng.',
      ),
      scenarios: [
        { id: 'axes', label: L('Axes', 'Trục'), description: L('A cropped axis, an icon that grows in two dimensions, and two axes on one plot.', 'Một trục bị cắt, một biểu tượng phình ra theo hai chiều, và hai trục trên cùng một hình.'), build: axes },
        { id: 'time', label: L('Time', 'Thời gian'), description: L('An unfinished month, a running total and buckets of different lengths.', 'Một tháng chưa xong, một tổng luỹ kế và những khoảng thời gian dài ngắn khác nhau.'), build: time },
        { id: 'averages', label: L('Averages', 'Trung bình'), description: L('A mean that fits nobody, and a total that falls while every group rises.', 'Một giá trị trung bình không đúng với ai, và một con số tổng giảm trong khi nhóm nào cũng tăng.'), build: averages },
      ],
    },
    'data.viz-pavilion.weekly-review-chart': { kind: 'lab', lab: weeklyReviewLab },
    'data.viz-pavilion.two-dashboards': { kind: 'challenge', challenge: twoDashboardsChallenge },
  },
};
