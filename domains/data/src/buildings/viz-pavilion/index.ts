import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { dailyLooks, errorBars, sizeMatters } from './experiment-scenarios';
import { lostVisitorsChallenge } from './lost-visitors-challenge';
import { planLab } from './plan-lab';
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
    'data.viz-pavilion.experiment-primer': theoryUnit({
      en: () => import('./lessons/experiment-primer.en'),
      vi: () => import('./lessons/experiment-primer.vi'),
    }),
    'data.viz-pavilion.chance-at-work': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three stories about results that are read wrongly. The charts are made of text again: the dot is the measured value, the line is an interval, and the vertical stroke marks zero. In the first story the same data get three kinds of error bar. In the second, two identical pages compete, and somebody looks every day. In the third, a small, a huge and a planned test each need a different sentence.',
        'Ba câu chuyện về những kết quả bị đọc sai. Biểu đồ lại làm bằng chữ: chấm tròn là giá trị đo được, đường ngang là khoảng tin cậy, và vạch đứng đánh dấu số 0. Trong chuyện đầu, cùng một dữ liệu được gắn ba loại thanh sai số. Trong chuyện thứ hai, hai trang giống hệt nhau thi đấu, và ngày nào cũng có người xem. Trong chuyện thứ ba, một thử nghiệm nhỏ, một khổng lồ và một có kế hoạch cần ba câu kết luận khác nhau.',
      ),
      scenarios: [
        { id: 'error-bars', label: L('Error bars', 'Thanh sai số'), description: L('One chart, three lengths, and two intervals that overlap.', 'Một biểu đồ, ba độ dài, và hai khoảng chồng lên nhau.'), build: errorBars },
        { id: 'daily-looks', label: L('Looking every day', 'Ngày nào cũng xem'), description: L('Two equal pages, and a winner on day eight.', 'Hai trang như nhau, và một người thắng ở ngày thứ tám.'), build: dailyLooks },
        { id: 'size', label: L('Too small, too large', 'Quá nhỏ, quá lớn'), description: L('Compare the interval with zero and with what would be worth it.', 'So khoảng tin cậy với số 0 và với mức đáng làm.'), build: sizeMatters },
      ],
    },
    'data.viz-pavilion.plan-the-test': { kind: 'lab', lab: planLab },
    'data.viz-pavilion.the-win-that-was-not': { kind: 'challenge', challenge: lostVisitorsChallenge },
  },
};
