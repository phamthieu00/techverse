import { L } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { groupBy, rowsPanel, sum } from '../sql-academy/engine';
import { sqlPacket } from '../warehouse-row/warehouse';
import {
  barChart,
  barLieFactor,
  branchLegend,
  chartPanel,
  excelAutoMin,
  factorText,
  LANES,
  lieFactor,
  lineChart,
  LINKS,
  NODES,
  percent,
  position,
  signed,
  type Axis,
} from './chart';
import {
  AD_SPEND,
  adjustedConversion,
  between,
  BRANCHES,
  CHECKOUT,
  conversion,
  CURRENT_WEEK,
  DELIVERY_DAYS,
  deliveryStats,
  growth,
  growthOfTotal,
  LETTER,
  mobileShare,
  overallConversion,
  QUARTERS,
  series,
  SERIES_SQL,
  weekendDays,
  type Device,
  type Period,
} from './sales';

// --- Scenario 1: axes ----------------------------------------------------------------------

/** Major unit of the quarter chart's axis, million VND. */
const MAJOR_UNIT = 20;
const QUARTER_MAX = 2700;

export function quarterFigures() {
  const [first, second] = QUARTERS;
  const min = excelAutoMin(QUARTERS.map((quarter) => quarter.value), MAJOR_UNIT);
  return {
    min,
    data: growth(first.value, second.value),
    shown: growth(first.value - min, second.value - min),
    ratio: (second.value - min) / (first.value - min),
    lie: barLieFactor(first.value, second.value, min),
    cropped: barChart(QUARTERS, { min, max: QUARTER_MAX }),
    honest: barChart(QUARTERS, { min: 0, max: QUARTER_MAX }),
  };
}

/** A square of blocks. A character is about twice as tall as it is wide. */
const square = (side: number) => Array.from({ length: side }, () => '█'.repeat(side * 2));

const MILLIONS_FROM_ZERO = L('M VND, axis from 0', 'triệu VND, trục từ 0');

const REVENUE_AXIS: Axis = { min: 200, max: 230 };

/** Revenue on the left axis, advertising on the right one. Only the right axis changes. */
function dualAxis(right: Axis) {
  const weeks = series('complete-weeks');
  const lines = lineChart(
    weeks.map((week, index) => ({
      label: week.label,
      values: [
        { mark: 'R', value: week.total, axis: REVENUE_AXIS },
        { mark: 'A', value: AD_SPEND[index], axis: right },
      ],
    })),
  );
  const ahead = weeks.filter((week, index) => position(AD_SPEND[index], right) > position(week.total, REVENUE_AXIS)).length;
  const scales = `R: ${REVENUE_AXIS.min}..${REVENUE_AXIS.max}   A: ${right.min}..${right.max}`;
  return { lines, ahead, weeks: weeks.length, caption: L(`${scales}   (M VND)`, `${scales}   (triệu VND)`) };
}

export function axes(): Trace {
  const t = traceBuilder({ id: 'viz-axes', title: L('One set of numbers, several axes', 'Một bộ số liệu, nhiều kiểu trục'), nodes: NODES, links: LINKS, lanes: LANES });
  const [first, second] = QUARTERS;
  const quarter = quarterFigures();

  t.phase(L('The numbers', 'Các con số'));
  t.hop('mart', 'metric', {
    duration: 30,
    title: { en: `Q1 ${first.value}, Q2 ${second.value}`, vi: `Q1 ${first.value}, Q2 ${second.value}` },
    detail: {
      en: `Company revenue in million VND. The question for the slide is: “Did the second quarter beat the first, and by how much?” The answer is yes, by ${percent(quarter.data)}.`,
      vi: `Doanh thu toàn công ty, đơn vị triệu VND. Câu hỏi cho slide là: “Quý hai có hơn quý một không, và hơn bao nhiêu?” Câu trả lời là có, hơn ${percent(quarter.data)}.`,
    },
    state: [rowsPanel('quarters', L('Revenue per quarter', 'Doanh thu theo quý'), ['label', 'value'], QUARTERS.map((row) => ({ ...row })), 'mart')],
  });

  t.phase(L('A cropped axis', 'Trục bị cắt'));
  t.hop('metric', 'chart', {
    duration: 30,
    title: { en: `Axis set automatically: starts at ${quarter.min}`, vi: `Trục đặt tự động: bắt đầu từ ${quarter.min}` },
    detail: {
      en: `Nobody chose this. By the rule Microsoft documented for Excel, an automatic axis no longer starts at zero when the values differ by less than 16.667% of the largest one. These differ by ${percent(1 - first.value / second.value)}, so the axis starts at the first major unit at or below \`min - (max - min) / 2\`.`,
      vi: `Không ai chủ ý chọn như vậy. Theo quy tắc Microsoft đã công bố cho Excel, trục tự động không bắt đầu từ 0 nữa khi các giá trị chênh nhau chưa tới 16.667% giá trị lớn nhất. Ở đây chúng chỉ chênh ${percent(1 - first.value / second.value)}, nên trục bắt đầu từ vạch chia chính đầu tiên không vượt quá \`min - (max - min) / 2\`.`,
    },
    state: [chartPanel('quarter-chart', L('Revenue per quarter', 'Doanh thu theo quý'), L(`M VND, axis from ${quarter.min}`, `triệu VND, trục từ ${quarter.min}`), quarter.cropped)],
  });
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'error',
    title: { en: `“Revenue is ${quarter.ratio.toFixed(1)} times as high”`, vi: `“Doanh thu cao gấp ${quarter.ratio.toFixed(1)} lần”` },
    detail: {
      en: `A bar says its value with its **length**, and this axis removed the first ${quarter.min} from both. The picture shows ${signed(quarter.shown, 0)}, the data ${signed(quarter.data)}. Tufte’s **lie factor** divides the two: ${factorText(quarter.lie)}. An honest graphic is close to 1.`,
      vi: `Cột nói lên giá trị bằng **độ dài**, mà trục này đã cắt mất ${quarter.min} đầu tiên của cả hai cột. Hình vẽ cho thấy ${signed(quarter.shown, 0)}, dữ liệu chỉ có ${signed(quarter.data)}. **Lie factor** của Tufte là thương của hai con số đó: ${factorText(quarter.lie)}. Một hình trung thực có giá trị gần 1.`,
    },
  });
  t.hop('metric', 'chart', {
    duration: 30,
    status: 'success',
    title: L('The same bars from zero', 'Vẫn hai cột đó, bắt đầu từ 0'),
    detail: {
      en: `The lie factor is ${factorText(barLieFactor(first.value, second.value, 0))}, and the bars look almost equal, because ${signed(quarter.data)} **is** a small change. If small changes matter here, plot the change itself, or use a line or dots, which are read by position rather than length.`,
      vi: `Lie factor là ${factorText(barLieFactor(first.value, second.value, 0))}, và hai cột trông gần bằng nhau, vì ${signed(quarter.data)} **đúng là** một thay đổi nhỏ. Nếu ở đây thay đổi nhỏ cũng quan trọng, hãy vẽ chính mức thay đổi, hoặc dùng đường hay chấm, vốn được đọc theo vị trí chứ không theo độ dài.`,
    },
    state: [chartPanel('quarter-chart', L('Revenue per quarter', 'Doanh thu theo quý'), MILLIONS_FROM_ZERO, quarter.honest)],
  });

  t.phase(L('Area and depth', 'Diện tích và chiều sâu'));
  const sizes = [
    [L('height', 'chiều cao'), 2],
    [L('area', 'diện tích'), 4],
    [L('volume', 'thể tích'), 8],
  ] as const;
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'error',
    title: L('Twice the orders, four times the ink', 'Đơn gấp đôi, mực in gấp bốn'),
    detail: {
      en: `App orders doubled from 40 to 80 thousand, and the designer doubled an icon’s height. Its width doubled with it, so its area is four times as large: lie factor ${factorText(lieFactor([40, 80], [1, 4]))}. Drawn as a solid 3D object it seems to hold eight times as much. Tilted 3D columns and pies add perspective on top: whatever is nearer looks larger.`,
      vi: `Đơn đặt qua ứng dụng tăng gấp đôi, từ 40 lên 80 nghìn, và người thiết kế tăng gấp đôi chiều cao của biểu tượng. Chiều rộng cũng tăng gấp đôi theo, nên diện tích lớn gấp bốn: lie factor ${factorText(lieFactor([40, 80], [1, 4]))}. Vẽ thành vật thể 3D đặc thì trông như chứa được gấp tám. Cột và pie 3D nằm nghiêng còn thêm phối cảnh: phần nào ở gần thì trông to hơn.`,
    },
    state: [
      chartPanel('icons', L('Orders from the app', 'Đơn đặt qua ứng dụng'), L('thousand orders', 'nghìn đơn'), ['40', ...square(2), '', '80', ...square(4)]),
      {
        id: 'dimensions',
        nodeId: 'chart',
        title: L('Data ×2, drawn in one, two and three dimensions', 'Dữ liệu ×2, vẽ theo một, hai và ba chiều'),
        columns: [L('size read as', 'đọc độ lớn theo'), L('drawn', 'vẽ thành'), 'lie factor'],
        rows: sizes.map(([name, times]) => [name, `x${times}`, factorText(lieFactor([40, 80], [1, times]))]),
      },
    ],
  });

  t.phase(L('Two axes', 'Hai trục'));
  const overtakes = dualAxis({ min: 0, max: 20 });
  const outpaced = dualAxis({ min: 8, max: 60 });
  t.hop('metric', 'chart', {
    duration: 30,
    title: { en: `Advertising above revenue in ${overtakes.ahead} of ${overtakes.weeks} weeks`, vi: `Quảng cáo nằm trên doanh thu ở ${overtakes.ahead} trên ${overtakes.weeks} tuần` },
    detail: L(
      'Weekly revenue (R, left axis) and advertising spend (A, right axis) share one plot. The chart is turned on its side: time runs down, values run right, and `*` marks a shared spot. The lines cross, and a crossing looks like an event.',
      'Doanh thu tuần (R, trục trái) và chi phí quảng cáo (A, trục phải) nằm chung một hình. Biểu đồ được xoay ngang: thời gian chạy xuống, giá trị chạy sang phải, và `*` là chỗ hai đường trùng nhau. Hai đường cắt nhau, và một điểm cắt trông như một sự kiện.',
    ),
    state: [chartPanel('dual', L('Revenue and advertising', 'Doanh thu và quảng cáo'), overtakes.caption, overtakes.lines)],
  });
  t.hop('metric', 'chart', {
    duration: 30,
    status: 'error',
    title: { en: `Same data, other right axis: ${outpaced.ahead} of ${outpaced.weeks}`, vi: `Cùng dữ liệu, trục phải khác: ${outpaced.ahead} trên ${outpaced.weeks}` },
    detail: L(
      'Now revenue leads all the way. Only the limits of the right axis changed. With two axes, whoever sets the scales decides where the lines cross and which one looks steeper, so the crossing means nothing.',
      'Giờ thì doanh thu dẫn đầu từ đầu tới cuối. Thứ duy nhất thay đổi là giới hạn của trục phải. Với hai trục, ai đặt thang đo thì người đó quyết định hai đường cắt nhau ở đâu và đường nào trông dốc hơn, nên điểm cắt chẳng có ý nghĩa gì.',
    ),
    state: [chartPanel('dual', L('Revenue and advertising', 'Doanh thu và quảng cáo'), outpaced.caption, outpaced.lines)],
  });
  const weeks = series('complete-weeks');
  const shares = weeks.map((week, index) => ({ label: week.label, value: (100 * AD_SPEND[index]) / week.total }));
  const [firstShare, lastShare] = [shares[0].value / 100, shares[shares.length - 1].value / 100];
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'success',
    title: { en: `Advertising went from ${percent(firstShare)} to ${percent(lastShare)} of revenue`, vi: `Quảng cáo đi từ ${percent(firstShare)} lên ${percent(lastShare)} doanh thu` },
    detail: L(
      'What did the reader want to know? Here, whether advertising is growing faster than the revenue it should bring. That is one number per week, on one axis, from zero. When both series are needed, stack two charts that share the time axis.',
      'Người đọc thực ra muốn biết điều gì? Ở đây là quảng cáo có tăng nhanh hơn doanh thu mà nó phải mang về hay không. Đó là một con số mỗi tuần, trên một trục, bắt đầu từ 0. Khi cần cả hai chuỗi số, hãy đặt hai biểu đồ chồng lên nhau, chung trục thời gian.',
    ),
    state: [chartPanel('ad-share', L('Advertising as a share of revenue', 'Tỉ lệ quảng cáo trên doanh thu'), L('% of revenue, axis from 0', '% doanh thu, trục từ 0'), barChart(shares, { min: 0, max: 10 }))],
  });
  return t.build(
    {
      ok: true,
      code: 'axes-compared',
      summary: {
        en: `${signed(quarter.data)} drawn as ${signed(quarter.shown, 0)} (lie factor ${factorText(quarter.lie)}), and two lines that cross or not depending on one axis setting.`,
        vi: `${signed(quarter.data)} được vẽ thành ${signed(quarter.shown, 0)} (lie factor ${factorText(quarter.lie)}), và hai đường cắt nhau hay không chỉ tuỳ một thiết lập trục.`,
      },
    },
    { lieFactor: Number(quarter.lie.toFixed(2)), axisMin: quarter.min, aheadNarrow: overtakes.ahead, aheadWide: outpaced.ahead },
  );
}

// --- Scenario 2: time ----------------------------------------------------------------------

export function time(): Trace {
  const t = traceBuilder({ id: 'viz-time', title: L('One summer of sales, cut four ways', 'Một mùa hè doanh thu, cắt theo bốn cách'), nodes: NODES, links: LINKS, lanes: LANES });
  const months = series('month');
  const lastMonth = months[months.length - 1];

  t.phase(L('A month that is not over', 'Tháng chưa kết thúc'));
  t.hop('mart', 'metric', {
    duration: 30,
    title: L('Group by month', 'Gom theo tháng'),
    detail: L('It is Wednesday 12 August 2026, and the table holds every day up to yesterday.', 'Hôm nay là thứ Tư, 12/8/2026, và bảng có đủ mọi ngày tới hết hôm qua.'),
    packet: sqlPacket('by-month', SERIES_SQL.month),
  });
  t.hop('metric', 'chart', {
    duration: 30,
    title: { en: `Three bars, the last one covers ${lastMonth.days} days`, vi: `Ba cột, cột cuối chỉ có ${lastMonth.days} ngày` },
    detail: L('`GROUP BY` returns a row for August like for any other month. Nothing in the result says that it is unfinished.', '`GROUP BY` trả về một dòng cho tháng 8 y như mọi tháng khác. Không có gì trong kết quả cho biết tháng này chưa xong.'),
    state: [chartPanel('months', L('Revenue per month', 'Doanh thu theo tháng'), MILLIONS_FROM_ZERO, barChart(months.map((month) => ({ label: month.label, value: month.total })), { min: 0, max: 1000 }))],
  });
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'error',
    title: { en: `“Revenue fell ${percent(-growthOfTotal(months), 0)}”`, vi: `“Doanh thu giảm ${percent(-growthOfTotal(months), 0)}”` },
    detail: L('The axis is honest and the sums are right, but the last bar compares part of a month with a whole one. The same thing happens every morning to a chart of days and every Monday to a chart of weeks.', 'Trục trung thực và các tổng đều đúng, nhưng cột cuối đem một phần của tháng so với cả một tháng. Sáng nào biểu đồ theo ngày cũng bị như vậy, và thứ Hai nào biểu đồ theo tuần cũng thế.'),
  });
  const [july, august] = [between('2026-07-01', '2026-07-11'), between('2026-08-01', '2026-08-11')];
  const [julyWeekend, augustWeekend] = [weekendDays('2026-07-01', '2026-07-11'), weekendDays('2026-08-01', '2026-08-11')];
  t.local('metric', {
    duration: 30,
    title: { en: `1–11 August against 1–11 July: ${signed(growth(july.total, august.total))}`, vi: `1–11/8 so với 1–11/7: ${signed(growth(july.total, august.total))}` },
    detail: {
      en: `Comparing the same dates is much better, though not yet equal: those 11 days hold ${julyWeekend} weekend days in July and ${augustWeekend} in August, and weekends sell more. Whole weeks always hold one of each weekday.`,
      vi: `So cùng các ngày trong tháng thì tốt hơn nhiều, dù vẫn chưa ngang bằng: 11 ngày đó có ${julyWeekend} ngày cuối tuần trong tháng 7 và ${augustWeekend} ngày trong tháng 8, mà cuối tuần bán chạy hơn. Tuần trọn vẹn thì luôn có mỗi thứ đúng một ngày.`,
    },
    state: [
      {
        id: 'same-dates',
        nodeId: 'metric',
        title: L('The same dates', 'Cùng các ngày'),
        columns: [L('range', 'khoảng ngày'), L('days', 'số ngày'), L('weekend days', 'ngày cuối tuần'), L('revenue', 'doanh thu')],
        rows: [
          ['2026-07-01..11', String(july.days), String(julyWeekend), july.total.toFixed(1)],
          ['2026-08-01..11', String(august.days), String(augustWeekend), august.total.toFixed(1)],
        ],
      },
    ],
  });

  t.phase(L('A running total', 'Tổng luỹ kế'));
  const weeks = series('complete-weeks');
  const running = series('cumulative');
  const saigon = weeks.map((week) => week.values['TP.HCM']);
  const falling = saigon.filter((value, index) => index > 0 && value < saigon[index - 1]).length;
  t.hop('metric', 'chart', {
    duration: 30,
    title: L('TP.HCM since 1 June, cumulative', 'TP.HCM từ ngày 1/6, luỹ kế'),
    detail: L('A cumulative chart of revenue can only go up: every week adds something, however little. A decline shows up as a slightly flatter slope, which hardly anyone notices.', 'Biểu đồ luỹ kế của doanh thu chỉ có thể đi lên: tuần nào cũng cộng thêm, dù ít tới đâu. Khi doanh thu giảm, đường chỉ thoải hơn một chút, và hầu như không ai để ý.'),
    state: [chartPanel('running', L('TP.HCM, running total', 'TP.HCM, tổng luỹ kế'), MILLIONS_FROM_ZERO, barChart(running.map((week) => ({ label: week.label, value: week.values['TP.HCM'] })), { min: 0, max: 900 }))],
  });
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'error',
    title: { en: `Week by week: ${falling} falls in a row`, vi: `Theo từng tuần: ${falling} lần giảm liên tiếp` },
    detail: {
      en: `The same rows, not accumulated: TP.HCM peaked at ${Math.max(...saigon)} and is now at ${saigon[saigon.length - 1]}. Use a running total for progress towards a target, such as budget used this year. To ask how things are going, show each period by itself.`,
      vi: `Vẫn những dòng đó, không cộng dồn: TP.HCM lên đỉnh ở ${Math.max(...saigon)} và nay còn ${saigon[saigon.length - 1]}. Hãy dùng tổng luỹ kế cho tiến độ so với mục tiêu, ví dụ ngân sách đã dùng trong năm. Còn để hỏi tình hình đang ra sao, hãy hiển thị riêng từng kỳ.`,
    },
    state: [chartPanel('saigon', L('TP.HCM per week', 'TP.HCM theo tuần'), MILLIONS_FROM_ZERO, barChart(weeks.map((week) => ({ label: week.label, value: week.values['TP.HCM'] })), { min: 0, max: 100 }))],
  });

  t.phase(L('Buckets of different lengths', 'Các khoảng dài ngắn khác nhau'));
  const uneven = [
    { ...months[0], label: 'June' },
    { ...months[1], label: 'July' },
    { ...between('2026-08-03', '2026-08-09'), label: '3-9 Aug' },
  ];
  t.hop('metric', 'chart', {
    duration: 30,
    status: 'error',
    title: L('“June, July, last week” on one axis', '“Tháng 6, tháng 7, tuần trước” trên một trục'),
    detail: L('Three bars at equal distances, for 30, 31 and 7 days. The last bar is short because the bucket is short. A histogram with bins of different widths goes wrong in the same way.', 'Ba cột cách đều nhau, cho 30, 31 và 7 ngày. Cột cuối ngắn vì khoảng thời gian ngắn. Histogram có các khoảng rộng hẹp khác nhau cũng sai y như vậy.'),
    state: [
      chartPanel('uneven', L('Total per bucket', 'Tổng theo từng khoảng'), MILLIONS_FROM_ZERO, barChart(uneven.map((bucket) => ({ label: bucket.label, value: bucket.total })), { min: 0, max: 1000 })),
      chartPanel('per-day', L('The same, per day', 'Vẫn vậy, tính theo ngày'), L('M VND per day, axis from 0', 'triệu VND mỗi ngày, trục từ 0'), barChart(uneven.map((bucket) => ({ label: bucket.label, value: bucket.total / bucket.days })), { min: 0, max: 40 })),
    ],
  });

  t.phase(L('Like with like', 'So những thứ ngang nhau'));
  t.hop('mart', 'metric', {
    duration: 30,
    title: { en: `Complete weeks only: ${CURRENT_WEEK} is left out`, vi: `Chỉ các tuần trọn vẹn: bỏ ${CURRENT_WEEK}` },
    detail: L('`day < date_trunc(\'week\', CURRENT_DATE)` drops the unfinished week. PostgreSQL’s `date_trunc(\'week\', …)` starts weeks on Monday, as ISO 8601 does.', '`day < date_trunc(\'week\', CURRENT_DATE)` bỏ tuần chưa xong. Hàm `date_trunc(\'week\', …)` của PostgreSQL bắt đầu tuần từ thứ Hai, giống ISO 8601.'),
    packet: sqlPacket('complete-weeks', SERIES_SQL['complete-weeks']),
  });
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'success',
    title: L('Hà Nội and Đà Nẵng grow, TP.HCM shrinks', 'Hà Nội và Đà Nẵng tăng, TP.HCM giảm'),
    detail: {
      en: `Ten equal buckets, one line per branch, time running down (\`*\` is H and S on the same spot). The last step of the total is ${signed(growthOfTotal(weeks))}, and now you can see which branch is behind it.`,
      vi: `Mười khoảng bằng nhau, mỗi chi nhánh một đường, thời gian chạy xuống (\`*\` là H và S trùng nhau). Bước cuối của tổng là ${signed(growthOfTotal(weeks))}, và giờ thì thấy được chi nhánh nào đứng sau con số đó.`,
    },
    state: [
      chartPanel(
        'weeks',
        L('Revenue per week and branch', 'Doanh thu theo tuần và chi nhánh'),
        L(`M VND, 20..100   ${branchLegend}`, `triệu VND, 20..100   ${branchLegend}`),
        lineChart(weeks.map((week) => ({ label: week.label, values: BRANCHES.map((branch) => ({ mark: LETTER[branch], value: week.values[branch], axis: { min: 20, max: 100 } })) }))),
      ),
    ],
  });
  return t.build(
    {
      ok: true,
      code: 'like-with-like',
      summary: {
        en: `Unfinished month ${signed(growthOfTotal(months))}, running total always up, complete weeks ${signed(growthOfTotal(weeks))}.`,
        vi: `Tháng chưa xong ${signed(growthOfTotal(months))}, tổng luỹ kế luôn đi lên, tuần trọn vẹn ${signed(growthOfTotal(weeks))}.`,
      },
    },
    { partialMonth: Number((100 * growthOfTotal(months)).toFixed(1)), completeWeeks: Number((100 * growthOfTotal(weeks)).toFixed(1)), falling },
  );
}

// --- Scenario 3: averages --------------------------------------------------------------------

const DEVICES: Device[] = ['mobile', 'desktop'];
const PERIODS: Period[] = ['before', 'after'];

const CHECKOUT_SQL = `SELECT period, device, SUM(visits) AS visits, SUM(orders) AS orders,
       round(100.0 * SUM(orders) / SUM(visits), 2) AS conversion
FROM mart.checkout_daily
GROUP BY GROUPING SETS ((period, device), (period));`;

const HISTOGRAM_SQL = `SELECT delivered_on - paid_on AS days, COUNT(*) AS orders
FROM mart.deliveries
WHERE paid_on >= '2026-07-01' AND paid_on < '2026-08-01'
GROUP BY 1
ORDER BY 1;`;

export function averages(): Trace {
  const t = traceBuilder({ id: 'viz-averages', title: L('What an average hides', 'Số trung bình che giấu điều gì'), nodes: NODES, links: LINKS, lanes: LANES });
  const stats = deliveryStats();

  t.phase(L('One number for 1,000 deliveries', 'Một con số cho 1.000 lượt giao'));
  t.hop('metric', 'chart', {
    duration: 30,
    title: { en: `Average delivery time: ${stats.mean.toFixed(1)} days`, vi: `Thời gian giao trung bình: ${stats.mean.toFixed(1)} ngày` },
    detail: L('The tile on the operations dashboard shows a single mean. The website promises “about three days”.', 'Ô số trên dashboard vận hành chỉ hiện một giá trị trung bình. Website thì hứa “khoảng ba ngày”.'),
    state: [chartPanel('tile', L('Dashboard tile', 'Ô số trên dashboard'), 'AVG(delivered_on - paid_on)', [`${stats.mean.toFixed(1)} days`])],
  });
  t.hop('mart', 'metric', {
    duration: 30,
    title: L('Count the orders per delivery time', 'Đếm số đơn theo thời gian giao'),
    detail: L('For a question about a distribution, ask for the distribution: one row per value, or per bin.', 'Câu hỏi về phân bố thì phải lấy ra phân bố: mỗi giá trị, hoặc mỗi khoảng giá trị, một dòng.'),
    packet: sqlPacket('histogram', HISTOGRAM_SQL),
  });
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'error',
    title: { en: `${stats.nearMean} of ${stats.orders} orders took three days`, vi: `${stats.nearMean} trên ${stats.orders} đơn mất ba ngày` },
    detail: {
      en: `There are two groups: orders in the same city, and orders sent to other provinces. The mean falls between them and describes neither. Half of the orders arrive within ${stats.median} days (the median), but at least one customer in ten waits ${stats.p90} days or more (the 90th percentile).`,
      vi: `Có hai nhóm: đơn trong cùng thành phố và đơn gửi đi tỉnh khác. Giá trị trung bình rơi vào giữa và không mô tả đúng nhóm nào. Một nửa số đơn tới trong vòng ${stats.median} ngày (trung vị), nhưng cứ mười khách thì có ít nhất một người chờ từ ${stats.p90} ngày trở lên (phân vị 90).`,
    },
    state: [
      chartPanel('histogram', L('Orders by delivery time', 'Số đơn theo thời gian giao'), L('days, orders, axis from 0', 'số ngày, số đơn, trục từ 0'), barChart(DELIVERY_DAYS.map((row) => ({ label: `${row.days}d`, value: row.orders })), { min: 0, max: 450 })),
      {
        id: 'summary',
        nodeId: 'chart',
        title: L('Summary statistics', 'Thống kê tóm tắt'),
        columns: [L('mean', 'trung bình'), L('median', 'trung vị'), 'p90'],
        rows: [[stats.mean.toFixed(2), String(stats.median), String(stats.p90)]],
      },
    ],
  });

  t.phase(L('Simpson’s paradox', 'Nghịch lý Simpson'));
  const totals = groupBy(CHECKOUT, ['period'], { visits: sum('visits'), orders: sum('orders') }).map((row) => ({ ...row, conversion: percent(Number(row.orders) / Number(row.visits), 2) }));
  const [before, after] = [overallConversion('before'), overallConversion('after')];
  t.hop('metric', 'chart', {
    duration: 30,
    title: { en: `Checkout conversion: ${percent(before)} → ${percent(after)}`, vi: `Tỉ lệ chuyển đổi: ${percent(before)} → ${percent(after)}` },
    detail: L('Orders divided by visits, in the four weeks before and after the checkout page was redesigned. It has fallen, and someone asks for a rollback.', 'Số đơn chia cho số lượt truy cập, trong bốn tuần trước và sau khi thiết kế lại trang thanh toán. Tỉ lệ giảm, và có người đòi quay về bản cũ.'),
    packet: sqlPacket('checkout', CHECKOUT_SQL),
    state: [rowsPanel('totals', L('All visits', 'Mọi lượt truy cập'), ['period', 'visits', 'orders', 'conversion'], totals, 'metric')],
  });
  const change = (device: Device) => `${percent(conversion('before', device))} → ${percent(conversion('after', device))}`;
  const byDevice = CHECKOUT.map((row) => ({ ...row, conversion: percent(conversion(row.period as Period, row.device as Device), 2) }));
  t.local('metric', {
    duration: 30,
    status: 'error',
    title: L('Split by device, both went up', 'Tách theo thiết bị, cả hai đều tăng'),
    detail: {
      en: `Mobile ${change('mobile')}, desktop ${change('desktop')}. Every group improved while the total got worse. The mix moved: mobile, which converts less in both periods, grew from ${percent(mobileShare('before'), 0)} to ${percent(mobileShare('after'), 0)} of the visits.`,
      vi: `Mobile ${change('mobile')}, desktop ${change('desktop')}. Nhóm nào cũng tốt lên trong khi tổng thể lại xấu đi. Thứ thay đổi là cơ cấu: mobile, vốn chuyển đổi thấp hơn ở cả hai giai đoạn, tăng từ ${percent(mobileShare('before'), 0)} lên ${percent(mobileShare('after'), 0)} số lượt truy cập.`,
    },
    state: [rowsPanel('by-device', L('Visits by device', 'Lượt truy cập theo thiết bị'), ['period', 'device', 'visits', 'orders', 'conversion'], byDevice, 'metric')],
  });
  const adjusted = adjustedConversion('after');
  const mean = (period: Period) => (conversion(period, 'mobile') + conversion(period, 'desktop')) / 2;
  t.local('metric', {
    duration: 30,
    title: { en: `With the old mix: ${percent(before)} → ${percent(adjusted)}`, vi: `Với cơ cấu cũ: ${percent(before)} → ${percent(adjusted)}` },
    detail: {
      en: `Weight the new rates by the old visits and only the change in the rates is left. Do not take the plain mean of the two rates instead (${percent(mean('before'))} → ${percent(mean('after'))}): it gives a device with few visits the same weight as one with many, and is the conversion of no real group of visitors.`,
      vi: `Lấy trọng số cho các tỉ lệ mới bằng lượt truy cập cũ thì chỉ còn lại phần thay đổi của chính các tỉ lệ. Đừng thay bằng trung bình cộng của hai tỉ lệ (${percent(mean('before'))} → ${percent(mean('after'))}): nó cho thiết bị ít lượt truy cập nặng ngang thiết bị nhiều lượt, và không phải là tỉ lệ chuyển đổi của nhóm khách nào có thật.`,
    },
    state: [
      {
        id: 'three-answers',
        nodeId: 'metric',
        title: L('Three summaries of the same visits', 'Ba cách tóm tắt cùng một dữ liệu'),
        columns: [L('summary', 'cách tóm tắt'), L('before', 'trước'), L('after', 'sau')],
        rows: [
          ['SUM(orders) / SUM(visits)', percent(before, 2), percent(after, 2)],
          [L('mix of "before"', 'cơ cấu của giai đoạn trước'), percent(adjustedConversion('before'), 2), percent(adjusted, 2)],
          [L('AVG of the two rates', 'AVG của hai tỉ lệ'), percent(mean('before'), 2), percent(mean('after'), 2)],
        ],
      },
    ],
  });
  t.hop('chart', 'reader', {
    duration: 40,
    status: 'success',
    title: L('Two questions, two charts', 'Hai câu hỏi, hai biểu đồ'),
    detail: {
      en: `“How many visits become orders?” is answered by the total, ${percent(after)}, and it really is lower. “Did the redesign help?” needs one line per device, and there it looks good. It is still a before-and-after comparison, not proof: for that, run both pages at the same time and assign visitors at random.`,
      vi: `“Bao nhiêu lượt truy cập thành đơn?” thì con số tổng trả lời, ${percent(after)}, và nó thấp hơn thật. “Bản thiết kế mới có giúp gì không?” thì cần mỗi thiết bị một đường, và ở đó kết quả trông tốt. Dù vậy đây vẫn chỉ là so sánh trước và sau, chưa phải bằng chứng: muốn chắc chắn, hãy chạy song song hai phiên bản và chia khách ngẫu nhiên.`,
    },
    state: [
      chartPanel(
        'by-device-chart',
        L('Conversion by device', 'Tỉ lệ chuyển đổi theo thiết bị'),
        L('% of visits, axis from 0', '% lượt truy cập, trục từ 0'),
        barChart(DEVICES.flatMap((device) => PERIODS.map((period) => ({ label: `${device} ${period}`, value: 100 * conversion(period, device) }))), { min: 0, max: 6 }),
      ),
    ],
  });
  return t.build(
    {
      ok: true,
      code: 'distribution-shown',
      summary: {
        en: `A mean of ${stats.mean.toFixed(1)} days, when only ${stats.nearMean} of ${stats.orders} orders took about that long, and a total that falls while both groups rise.`,
        vi: `Trung bình ${stats.mean.toFixed(1)} ngày trong khi chỉ ${stats.nearMean} trên ${stats.orders} đơn mất chừng đó thời gian, và một con số tổng giảm trong khi cả hai nhóm đều tăng.`,
      },
    },
    { mean: stats.mean, median: stats.median, p90: stats.p90, before: Number(before.toFixed(4)), after: Number(after.toFixed(4)), adjusted: Number(adjusted.toFixed(4)) },
  );
}
