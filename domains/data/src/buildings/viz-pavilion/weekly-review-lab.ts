import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace } from '@techverse/lab-engine';
import { sqlPacket } from '../warehouse-row/warehouse';
import {
  barChart,
  barLieFactor,
  branchLegend,
  chartPanel,
  croppedMin,
  factorText,
  honest,
  LANES,
  lineChart,
  LINKS,
  NODES,
  pieAngles,
  signed,
  stackedChart,
} from './chart';
import { inspectPalette, MIN_CONTRAST, MIN_DISTANCE, PALETTES, type PaletteName } from './color';
import { BRANCHES, growth, growthOfTotal, LETTER, meanOfGrowths, series, SERIES_SQL, type Branch, type Bucket, type Bucketing } from './sales';

/**
 * The learner builds the one chart of the weekly sales review. What the reader
 * will conclude is derived from the drawn values, and compared with the truth:
 * the last two complete weeks in the table.
 */

export type Mark = 'pie' | 'stacked' | 'grouped' | 'line';
export type Baseline = 'cropped' | 'zero';
export type Headline = 'mean' | 'total';
export type Identity = 'traffic-legend' | 'safe-legend' | 'pastel-direct' | 'safe-direct';

export interface ChartConfig {
  bucketing: Bucketing;
  mark: Mark;
  baseline: Baseline;
  headline: Headline;
  identity: Identity;
}

const BUCKETINGS: Bucketing[] = ['month', 'week', 'complete-weeks', 'cumulative'];
const MARKS: Mark[] = ['pie', 'stacked', 'grouped', 'line'];
const BASELINES: Baseline[] = ['cropped', 'zero'];
const HEADLINES: Headline[] = ['mean', 'total'];
const IDENTITIES: Identity[] = ['traffic-legend', 'safe-legend', 'pastel-direct', 'safe-direct'];
const pick = <T extends string>(value: unknown, options: T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);

export function configFrom(config: LabConfig): ChartConfig {
  return {
    bucketing: pick(config.bucketing, BUCKETINGS, 'week'),
    mark: pick(config.mark, MARKS, 'stacked'),
    baseline: pick(config.baseline, BASELINES, 'cropped'),
    headline: pick(config.headline, HEADLINES, 'mean'),
    identity: pick(config.identity, IDENTITIES, 'traffic-legend'),
  };
}

const paletteOf = (identity: Identity): PaletteName => (identity === 'traffic-legend' ? 'traffic' : identity === 'pastel-direct' ? 'pastel' : 'safe');
const direct = (identity: Identity) => identity.endsWith('-direct');

// --- What the chart shows --------------------------------------------------------------------

type Direction = 'up' | 'down' | 'flat';
const directionOf = (change: number): Direction => (change > 0 ? 'up' : change < 0 ? 'down' : 'flat');
const WORD: Record<Direction, LocalizedText> = { up: L('up', 'tăng'), down: L('down', 'giảm'), flat: L('flat', 'đi ngang') };

/** The last step of every branch, as drawn. A pie draws shares, everything else draws amounts. */
function lastSteps(buckets: Bucket[], mark: Mark): Record<Branch, Direction> {
  const [previous, last] = buckets.slice(-2);
  const drawn = (bucket: Bucket, branch: Branch) => (mark === 'pie' ? bucket.values[branch] / bucket.total : bucket.values[branch]);
  const step = (branch: Branch) => directionOf(growth(drawn(previous, branch), drawn(last, branch)));
  return { 'Hà Nội': step('Hà Nội'), 'Đà Nẵng': step('Đà Nẵng'), 'TP.HCM': step('TP.HCM') };
}

const TRUTH = series('complete-weeks');
const TRUE_STEPS = lastSteps(TRUTH, 'line');
const TRUE_GROWTH = growthOfTotal(TRUTH);

const stepsText = (steps: Record<Branch, Direction>): LocalizedText => ({
  en: BRANCHES.map((branch) => `${branch} ${WORD[steps[branch]].en}`).join(', '),
  vi: BRANCHES.map((branch) => `${branch} ${WORD[steps[branch]].vi}`).join(', '),
});

/** The values whose bar lengths a reader compares. */
const barValues = (buckets: Bucket[], mark: Mark) => (mark === 'stacked' ? buckets.map((bucket) => bucket.total) : buckets.flatMap((bucket) => BRANCHES.map((branch) => bucket.values[branch])));

function outcomeOf(config: ChartConfig) {
  const buckets = series(config.bucketing);
  const steps = lastSteps(buckets, config.mark);
  const values = barValues(buckets, config.mark);
  const min = config.baseline === 'cropped' && config.mark !== 'pie' ? croppedMin(values) : 0;
  const [previous, last] = buckets.slice(-2);
  const pairs: [number, number][] = config.mark === 'stacked' ? [[previous.total, last.total]] : BRANCHES.map((branch) => [previous.values[branch], last.values[branch]]);
  // Lines and pies have no bar length to distort.
  const lie = config.mark === 'stacked' || config.mark === 'grouped' ? Math.max(...pairs.map(([from, to]) => barLieFactor(from, to, min))) : null;
  const headline = config.headline === 'total' ? growthOfTotal(buckets) : meanOfGrowths(buckets);
  const palette = inspectPalette(paletteOf(config.identity));
  return {
    buckets,
    steps,
    trendRight: BRANCHES.every((branch) => steps[branch] === TRUE_STEPS[branch]),
    min,
    max: Math.max(...values),
    lie,
    commonScale: config.mark === 'grouped' || config.mark === 'line',
    headline,
    headlineRight: Math.abs(headline - TRUE_GROWTH) < 0.0005,
    palette,
  };
}

type Result = ReturnType<typeof outcomeOf>;

function evaluateConfig(config: ChartConfig): LabCheckResult[] {
  const { steps, trendRight, lie, commonScale, headline, headlineRight, palette, min } = outcomeOf(config);
  const truth = stepsText(TRUE_STEPS);
  return [
    {
      id: 'trend',
      label: { en: `The last step points the right way: ${truth.en}`, vi: `Bước cuối cùng đi đúng hướng: ${truth.vi}` },
      passed: trendRight,
      detail: { en: `the chart shows ${stepsText(steps).en}`, vi: `biểu đồ cho thấy ${stepsText(steps).vi}` },
    },
    {
      id: 'lengths',
      label: L('Lengths are proportional to the values (lie factor 0.95 to 1.05)', 'Độ dài tỉ lệ với giá trị (lie factor từ 0.95 đến 1.05)'),
      passed: lie === null || honest(lie),
      detail:
        lie !== null
          ? { en: `lie factor ${factorText(lie)}, axis from ${min}`, vi: `lie factor ${factorText(lie)}, trục từ ${min}` }
          : config.mark === 'line'
            ? L('a line is read by position, not by length', 'đường được đọc theo vị trí, không theo độ dài')
            : L('a pie has no axis to crop', 'pie không có trục để cắt'),
    },
    {
      id: 'common-scale',
      label: L('Every branch is read by position on a common scale', 'Chi nhánh nào cũng được đọc theo vị trí trên một thang chung'),
      passed: commonScale,
      detail:
        config.mark === 'pie'
          ? L('a pie is read by angle and area', 'pie được đọc theo góc và diện tích')
          : config.mark === 'stacked'
            ? L('only the bottom segment starts at the axis; the others are floating lengths', 'chỉ đoạn dưới cùng bắt đầu từ trục; các đoạn khác là những độ dài lơ lửng')
            : L('all branches share one axis', 'mọi chi nhánh dùng chung một trục'),
    },
    {
      id: 'headline',
      label: { en: `The headline is the growth of total weekly revenue: ${signed(TRUE_GROWTH)}`, vi: `Tiêu đề là mức tăng của tổng doanh thu tuần: ${signed(TRUE_GROWTH)}` },
      passed: headlineRight,
      detail: { en: `the headline says ${signed(headline)}`, vi: `tiêu đề ghi ${signed(headline)}` },
    },
    {
      id: 'contrast',
      label: { en: `Every colour has a contrast of at least ${MIN_CONTRAST}:1 with the white background`, vi: `Màu nào cũng có độ tương phản tối thiểu ${MIN_CONTRAST}:1 với nền trắng` },
      passed: palette.minContrast >= MIN_CONTRAST,
      detail: { en: `the weakest is ${palette.minContrast.toFixed(2)}:1`, vi: `màu yếu nhất là ${palette.minContrast.toFixed(2)}:1` },
    },
    {
      id: 'not-colour-alone',
      label: L('The branches can be told apart without colour', 'Phân biệt được các chi nhánh mà không cần màu'),
      passed: direct(config.identity),
      detail: direct(config.identity)
        ? L('each series carries its name', 'mỗi chuỗi số mang tên của nó')
        : L('the legend is matched by colour only', 'chú giải chỉ đối chiếu được bằng màu'),
    },
  ];
}

// --- Drawing ----------------------------------------------------------------------------------

const TAIL = 4;

function drawn(config: ChartConfig, { buckets, min, max }: Result): StatePanel {
  const axis = { min, max };
  const range = L(`M VND, axis ${min}..${Math.ceil(max)}`, `triệu VND, trục ${min}..${Math.ceil(max)}`);
  const rangeWithLegend = L(`${range.en}   ${branchLegend}`, `${range.vi}   ${branchLegend}`);
  const recent = buckets.slice(-TAIL);
  switch (config.mark) {
    case 'pie':
      return chartPanel(
        'chart',
        L('One pie per period: the angles', 'Mỗi kỳ một pie: các góc'),
        L('degrees of 360', 'số độ trên 360'),
        recent.map((bucket) => {
          const angles = pieAngles(bucket);
          return `${bucket.label}  ${BRANCHES.map((branch) => `${branch} ${String(angles[branch]).padStart(3)}°`).join('  ')}`;
        }),
      );
    case 'stacked':
      return chartPanel('chart', L('Stacked bars', 'Cột chồng'), rangeWithLegend, stackedChart(buckets, axis));
    case 'grouped':
      return chartPanel('chart', L('Bars side by side, last four periods', 'Cột cạnh nhau, bốn kỳ gần nhất'), range, barChart(recent.flatMap((bucket) => BRANCHES.map((branch) => ({ label: `${bucket.label} ${branch}`, value: bucket.values[branch] }))), axis));
    case 'line':
      return chartPanel(
        'chart',
        L('One line per branch (time runs down)', 'Mỗi chi nhánh một đường (thời gian chạy xuống)'),
        rangeWithLegend,
        lineChart(buckets.map((bucket) => ({ label: bucket.label, values: BRANCHES.map((branch) => ({ mark: LETTER[branch], value: bucket.values[branch], axis })) }))),
      );
  }
}

function drawnDetail(config: ChartConfig, { lie, min }: Result): LocalizedText {
  switch (config.mark) {
    case 'pie':
      return L(
        'A pie shows shares of one period. To see a trend, the reader has to compare angles between pies, which people do poorly, and the size of the total is not on the chart at all.',
        'Pie cho thấy tỉ trọng trong một kỳ. Muốn thấy xu hướng, người đọc phải so góc giữa các pie, việc mà con người làm rất kém, còn tổng lớn hay nhỏ thì không hề có trên biểu đồ.',
      );
    case 'stacked':
      return min > 0
        ? { en: `The axis starts at ${min}, so the lower segments are cut away and the last change is drawn ${factorText(lie ?? 1)} times too large. A stacked bar must start at zero.`, vi: `Trục bắt đầu từ ${min}, nên các đoạn bên dưới bị cắt mất và thay đổi cuối cùng bị vẽ lớn gấp ${factorText(lie ?? 1)} lần. Cột chồng bắt buộc phải bắt đầu từ 0.` }
        : L('Good for the total and for the bottom segment. The other two start at a different height in every bar, so their trend has to be guessed from floating lengths.', 'Tốt để xem tổng và đoạn dưới cùng. Hai đoạn còn lại bắt đầu ở độ cao khác nhau trong từng cột, nên phải đoán xu hướng của chúng từ những độ dài lơ lửng.');
    case 'grouped':
      return min > 0
        ? { en: `Every branch can be compared, but the axis starts at ${min}: the last step of the smallest branch looks ${factorText(lie ?? 1)} times as large as it is.`, vi: `Chi nhánh nào cũng so sánh được, nhưng trục bắt đầu từ ${min}: bước cuối của chi nhánh nhỏ nhất trông lớn gấp ${factorText(lie ?? 1)} lần thực tế.` }
        : L('Lengths are true and every bar starts at the axis. With three branches and many weeks it gets crowded, which is where lines do better.', 'Độ dài đúng và cột nào cũng bắt đầu từ trục. Với ba chi nhánh và nhiều tuần, hình trở nên chật chội, và đó là lúc đường làm tốt hơn.');
    case 'line':
      return min > 0
        ? { en: `The axis starts at ${min}. For a line that is acceptable: the reader compares positions and slopes against a labelled axis, not lengths from zero. Say so on the axis. (\`*\` marks two branches on the same spot.)`, vi: `Trục bắt đầu từ ${min}. Với đường thì chấp nhận được: người đọc so vị trí và độ dốc theo một trục có ghi số, không so độ dài từ 0. Hãy ghi rõ điều đó trên trục. (\`*\` là chỗ hai chi nhánh trùng nhau.)` }
        : L('One shared axis, and the slope shows the change. Follow each letter down the weeks; `*` marks two branches on the same spot.', 'Một trục chung, và độ dốc cho thấy thay đổi. Hãy theo từng chữ cái xuống qua các tuần; `*` là chỗ hai chi nhánh trùng nhau.');
  }
}

const BUCKET_DETAIL: Record<Bucketing, LocalizedText> = {
  month: L('June has 30 days, July 31, and August so far 11.', 'Tháng 6 có 30 ngày, tháng 7 có 31, còn tháng 8 mới được 11 ngày.'),
  week: L('The last row is this week. It holds Monday and Tuesday, and nothing in the result says so.', 'Dòng cuối là tuần này. Nó chỉ có thứ Hai và thứ Ba, và không có gì trong kết quả cho biết điều đó.'),
  'complete-weeks': L('Ten rows per branch, each covering seven days, Monday to Sunday.', 'Mỗi chi nhánh mười dòng, dòng nào cũng đủ bảy ngày, từ thứ Hai tới Chủ nhật.'),
  cumulative: L('Each row adds the week to everything since 1 June, so no branch can ever go down.', 'Mỗi dòng cộng tuần đó vào toàn bộ doanh thu từ ngày 1/6, nên không chi nhánh nào có thể đi xuống.'),
};

function simulate(config: ChartConfig): Trace {
  const result = outcomeOf(config);
  const { buckets, palette, headline, steps } = result;
  const checks = evaluateConfig(config);
  const passed = (id: string) => checks.find((check) => check.id === id)?.passed === true;
  const ok = checks.every((check) => check.passed);
  const t = traceBuilder({
    id: `weekly-review-${config.bucketing}-${config.mark}-${config.baseline}-${config.headline}-${config.identity}`,
    title: L('The weekly review’s chart, from table to reader', 'Biểu đồ của buổi họp tuần, từ bảng tới người đọc'),
    nodes: NODES,
    links: LINKS,
    lanes: LANES,
  });

  t.phase(L('Aggregate', 'Tổng hợp'));
  t.hop('mart', 'metric', {
    duration: 40,
    title: { en: `${buckets.length} periods per branch`, vi: `${buckets.length} kỳ cho mỗi chi nhánh` },
    detail: BUCKET_DETAIL[config.bucketing],
    packet: sqlPacket('series', SERIES_SQL[config.bucketing]),
    state: [
      {
        id: 'series',
        nodeId: 'metric',
        title: L('Revenue, last four periods', 'Doanh thu, bốn kỳ gần nhất'),
        columns: [L('period', 'kỳ'), L('days', 'số ngày'), ...BRANCHES, L('total', 'tổng')],
        rows: buckets.slice(-TAIL).map((bucket) => [bucket.label, String(bucket.days), ...BRANCHES.map((branch) => bucket.values[branch].toFixed(1)), bucket.total.toFixed(1)]),
      },
    ],
  });
  const [previous, last] = buckets.slice(-2);
  t.local('metric', {
    duration: 20,
    status: passed('headline') ? 'success' : 'error',
    title: { en: `Headline: ${signed(headline)}`, vi: `Tiêu đề: ${signed(headline)}` },
    detail:
      config.headline === 'total'
        ? {
            en: `Recomputed for the whole company: ${last.total.toFixed(1)} against ${previous.total.toFixed(1)}.${passed('headline') ? '' : ' The arithmetic is right; the two periods are not comparable.'}`,
            vi: `Tính lại cho toàn công ty: ${last.total.toFixed(1)} so với ${previous.total.toFixed(1)}.${passed('headline') ? '' : ' Phép tính đúng; chỉ là hai kỳ không so với nhau được.'}`,
          }
        : {
            en: `The mean of ${BRANCHES.map((branch) => signed(growth(previous.values[branch], last.values[branch]))).join(', ')}. It gives Đà Nẵng, the smallest branch, as much weight as Hà Nội. The total itself moved by ${signed(growthOfTotal(buckets))}.`,
            vi: `Trung bình cộng của ${BRANCHES.map((branch) => signed(growth(previous.values[branch], last.values[branch]))).join(', ')}. Cách này cho Đà Nẵng, chi nhánh nhỏ nhất, nặng ngang Hà Nội. Bản thân con số tổng thay đổi ${signed(growthOfTotal(buckets))}.`,
          },
  });

  t.phase(L('Draw', 'Vẽ'));
  t.hop('metric', 'chart', {
    duration: 40,
    status: passed('lengths') && passed('common-scale') ? 'success' : 'error',
    title: { pie: L('Pies', 'Các pie'), stacked: L('Stacked bars', 'Cột chồng'), grouped: L('Bars side by side', 'Cột cạnh nhau'), line: L('Lines', 'Các đường') }[config.mark],
    detail: drawnDetail(config, result),
    state: [drawn(config, result)],
  });
  const apart = palette.closestDeuteranope >= MIN_DISTANCE;
  t.local('chart', {
    duration: 20,
    status: passed('contrast') && passed('not-colour-alone') ? 'success' : 'error',
    title: direct(config.identity) ? L('Names next to the data', 'Tên nằm ngay cạnh dữ liệu') : L('A colour legend', 'Chú giải bằng màu'),
    detail: {
      en: `Weakest contrast ${palette.minContrast.toFixed(2)}:1. With simulated deuteranopia, the two closest colours are ${palette.closestDeuteranope.toFixed(0)} apart (${palette.closest.toFixed(0)} with full colour vision), ${apart ? 'still easy to tell apart' : 'easily confused'}. ${direct(config.identity) ? 'The names make the colours optional.' : 'And on a black-and-white print, the legend is useless.'}`,
      vi: `Độ tương phản thấp nhất ${palette.minContrast.toFixed(2)}:1. Khi mô phỏng deuteranopia (mù màu lục), hai màu gần nhau nhất cách nhau ${palette.closestDeuteranope.toFixed(0)} (${palette.closest.toFixed(0)} với người nhìn màu bình thường), ${apart ? 'vẫn dễ phân biệt' : 'rất dễ nhầm'}. ${direct(config.identity) ? 'Đã có tên thì màu chỉ còn là phần phụ.' : 'Và khi in đen trắng, chú giải trở nên vô dụng.'}`,
    },
    state: [
      {
        id: 'colours',
        nodeId: 'chart',
        title: L('Colours on white', 'Màu trên nền trắng'),
        columns: [L('branch', 'chi nhánh'), L('colour', 'màu'), L('contrast', 'độ tương phản'), 'deuteranopia'],
        rows: BRANCHES.map((branch, index) => [branch, PALETTES[paletteOf(config.identity)][index], `${palette.colours[index].contrast.toFixed(2)}:1`, palette.colours[index].deuteranope]),
      },
    ],
  });

  t.phase(L('Read', 'Đọc'));
  const conclusion = stepsText(steps);
  t.hop('chart', 'reader', {
    duration: 40,
    status: passed('trend') ? (ok ? 'success' : 'info') : 'error',
    title: { en: `Reads: ${conclusion.en}`, vi: `Đọc ra: ${conclusion.vi}` },
    detail: passed('trend')
      ? ok
        ? L('TP.HCM has fallen four weeks in a row while the other two branches grow. The meeting talks about TP.HCM, which is what the chart is for.', 'TP.HCM đã giảm bốn tuần liên tiếp trong khi hai chi nhánh kia tăng. Buổi họp bàn về TP.HCM, và biểu đồ sinh ra chính là để như vậy.')
        : L('The directions are right, but something else in this chart still misleads or shuts a reader out. See the checks.', 'Các hướng đều đúng, nhưng vẫn còn điều gì đó trong biểu đồ này gây hiểu lầm hoặc khiến có người không đọc được. Hãy xem các mục kiểm tra.')
      : config.bucketing === 'cumulative'
        ? L('Everything rises, so the meeting moves on. The four weeks of decline in TP.HCM are in the chart, as a slope that is slightly less steep.', 'Mọi thứ đều tăng, nên buổi họp chuyển sang việc khác. Bốn tuần đi xuống của TP.HCM vẫn nằm trong biểu đồ, dưới dạng một độ dốc thoải hơn đôi chút.')
        : L('Everything collapses at once, because the last period is not finished. The meeting spends its time on a fall that will be gone by Sunday or by the end of the month, and TP.HCM’s real decline is lost in it.', 'Mọi thứ sụp cùng lúc, chỉ vì kỳ cuối chưa kết thúc. Buổi họp mất thời gian vào một cú giảm sẽ tự biến mất khi hết tuần hoặc hết tháng, còn đà giảm thật của TP.HCM thì chìm nghỉm trong đó.'),
  });
  return t.build(
    {
      ok,
      code: ok ? 'honest-chart' : (checks.find((check) => !check.passed)?.id ?? 'misleading'),
      summary: ok
        ? { en: `Total ${signed(headline)}; ${conclusion.en}. Every reader can see it.`, vi: `Tổng ${signed(headline)}; ${conclusion.vi}. Ai cũng đọc được.` }
        : { en: `${checks.filter((check) => !check.passed).length} of ${checks.length} checks fail. The reader concludes: ${signed(headline)}; ${conclusion.en}.`, vi: `${checks.filter((check) => !check.passed).length} trên ${checks.length} mục kiểm tra không đạt. Người đọc kết luận: ${signed(headline)}; ${conclusion.vi}.` },
    },
    {
      headline: Number((100 * headline).toFixed(1)),
      lieFactor: result.lie === null ? 'n/a' : Number(result.lie.toFixed(2)),
      axisMin: result.min,
      lastPeriodDays: last.days,
      trendRight: result.trendRight,
      minContrast: Number(palette.minContrast.toFixed(2)),
    },
  );
}

export const weeklyReviewLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Build one chart that lets the weekly sales review see, correctly and at a glance, how total revenue moved in the last complete week and which branch needs attention.',
    'Dựng một biểu đồ giúp buổi họp doanh thu hằng tuần thấy đúng, chỉ trong một cái nhìn, tổng doanh thu thay đổi ra sao trong tuần trọn vẹn gần nhất và chi nhánh nào cần chú ý.',
  ),
  brief: L(
    'It is Wednesday 12 August 2026. `mart.daily_revenue` holds the revenue of three branches from Monday 1 June up to yesterday. The current chart alarms people every Wednesday: it draws all weeks, including this one, as stacked bars on an axis fitted to the data, with a traffic-light legend, and its headline averages the branches’ growth rates. Change the five settings, then compare what the reader concludes with what the table says. Judge the colours as printed on white.',
    'Hôm nay là thứ Tư, 12/8/2026. `mart.daily_revenue` có doanh thu của ba chi nhánh từ thứ Hai 1/6 tới hết hôm qua. Biểu đồ hiện tại cứ thứ Tư là làm mọi người hốt hoảng: nó vẽ mọi tuần, kể cả tuần này, thành cột chồng trên một trục ôm sát dữ liệu, chú giải theo màu đèn giao thông, còn tiêu đề thì lấy trung bình các mức tăng trưởng của từng chi nhánh. Hãy thay đổi năm thiết lập, rồi so điều người đọc kết luận với điều bảng dữ liệu nói. Màu sắc được đánh giá trên nền trắng.',
  ),
  params: [
    {
      id: 'bucketing',
      kind: 'select',
      label: L('Time periods', 'Các kỳ thời gian'),
      options: [
        { value: 'month', label: L('Months since June', 'Các tháng từ tháng 6') },
        { value: 'week', label: L('Weeks, including this one', 'Các tuần, kể cả tuần này') },
        { value: 'complete-weeks', label: L('Complete weeks only', 'Chỉ các tuần trọn vẹn') },
        { value: 'cumulative', label: L('Running total since 1 June, by week', 'Tổng luỹ kế từ 1/6, theo tuần') },
      ],
      default: 'week',
    },
    {
      id: 'mark',
      kind: 'select',
      label: L('Chart', 'Loại biểu đồ'),
      options: [
        { value: 'pie', label: L('One pie per period', 'Mỗi kỳ một pie') },
        { value: 'stacked', label: L('Stacked bars', 'Cột chồng') },
        { value: 'grouped', label: L('Bars side by side', 'Cột cạnh nhau') },
        { value: 'line', label: L('One line per branch', 'Mỗi chi nhánh một đường') },
      ],
      default: 'stacked',
    },
    {
      id: 'baseline',
      kind: 'select',
      label: L('Value axis', 'Trục giá trị'),
      options: [
        { value: 'cropped', label: L('Fitted to the data', 'Ôm sát dữ liệu') },
        { value: 'zero', label: L('From zero', 'Bắt đầu từ 0') },
      ],
      default: 'cropped',
    },
    {
      id: 'headline',
      kind: 'select',
      label: L('Headline: change since the previous period', 'Tiêu đề: thay đổi so với kỳ trước'),
      options: [
        { value: 'mean', label: L('Average of the branches’ growth rates', 'Trung bình các mức tăng của từng chi nhánh') },
        { value: 'total', label: L('Growth of the total', 'Mức tăng của con số tổng') },
      ],
      default: 'mean',
    },
    {
      id: 'identity',
      kind: 'select',
      label: L('Telling the branches apart', 'Cách phân biệt các chi nhánh'),
      options: [
        { value: 'traffic-legend', label: L('Green, amber, red, with a legend', 'Lục, vàng, đỏ, kèm chú giải') },
        { value: 'safe-legend', label: L('Blue, bluish green, vermillion, with a legend', 'Xanh dương, lục lam, đỏ cam, kèm chú giải') },
        { value: 'pastel-direct', label: L('Brand pastels, names next to the data', 'Màu pastel thương hiệu, tên nằm cạnh dữ liệu') },
        { value: 'safe-direct', label: L('Blue, bluish green, vermillion, names next to the data', 'Xanh dương, lục lam, đỏ cam, tên nằm cạnh dữ liệu') },
      ],
      default: 'traffic-legend',
    },
  ],
  simulate: (config) => simulate(configFrom(config)),
  evaluate: (_trace, config) => evaluateConfig(configFrom(config)),
};
