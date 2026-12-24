import { L, same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  ACCOUNT,
  costByTag,
  finish,
  link,
  node,
  noticedAt,
  observatoryStage,
  percent,
  REGION,
  RUNAWAY,
  runawayCost,
  splitShared,
  tagReportLines,
  terminal,
  usd,
  visibleSpend,
  type TagReport,
  type Watcher,
} from './observatory';
import { breakEven, chargeHour, COMMITTED, INSTANCES, planBill, SPOT_M7G_LARGE, worthCommitting } from './prices';

/**
 * Visualization: one day of a Savings Plan sized to the average, a forgotten
 * fleet and everyone who is told about it, and a tag that explains only the
 * days on which it existed.
 */

// --- One day of a commitment -------------------------------------------------------------------

/** m7g.large instances of search-api for each hour: 4 at night, 8 by day, 16 in the evening. */
export const SEARCH_DAY = Array.from({ length: 24 }, (_, hour) => (hour < 6 || hour >= 22 ? 4 : hour < 18 ? 8 : 16));

const ON_DEMAND = INSTANCES['m7g.large'].onDemand;
const RATE = COMMITTED['m7g.large'].computeSp;
const AVERAGE = SEARCH_DAY.reduce((sum, count) => sum + count, 0) / SEARCH_DAY.length;

export const searchPlan = (instances: number) => planBill(SEARCH_DAY, instances * RATE, RATE, ON_DEMAND);

function hourPanel(instances: number, commitment: number): StatePanel {
  const hour = chargeHour(instances, commitment, RATE, ON_DEMAND);
  const dollars = (value: number) => `$${value.toFixed(3)}`;
  return {
    id: 'hour',
    nodeId: 'billing',
    title: L('This hour on the bill', 'Giờ này trên hoá đơn'),
    columns: [L('Line', 'Dòng'), 'USD'],
    rows: [
      ['SavingsPlanCoveredUsage', dollars(hour.used)],
      [L('Unused commitment', 'Cam kết không dùng tới'), dollars(hour.unused)],
      ['On-Demand', dollars(hour.overflow)],
      [L('Total', 'Tổng'), dollars(commitment + hour.overflow)],
    ],
  };
}

export function commitmentDayScenario(): Trace {
  const commitment = AVERAGE * RATE;
  const stage = observatoryStage({
    id: 'cloud-cost-commitment-day',
    title: L('One day of a Savings Plan', 'Một ngày của một Savings Plan'),
    nodes: [
      node('fleet', 'server', same('search-api'), 'Auto Scaling · m7g.large', 0, 140),
      node('plan', 'service', same('Compute Savings Plan'), L(`$${commitment.toFixed(3)} per hour · 1 year`, `$${commitment.toFixed(3)} mỗi giờ · 1 năm`), 360, 40),
      node('billing', 'service', L('Billing', 'Billing'), REGION, 720, 140),
    ],
    links: [
      link('fleet', 'plan', L('eligible usage', 'phần sử dụng đủ điều kiện')),
      link('plan', 'billing', L('commitment', 'cam kết')),
      link('fleet', 'billing', L('On-Demand usage', 'phần sử dụng On-Demand')),
    ],
  });
  const vars = { n: AVERAGE, c: commitment.toFixed(3), r: RATE, o: ON_DEMAND, be: percent(breakEven(RATE, ON_DEMAND)) };

  stage.t.phase(L('The purchase', 'Lúc mua'));
  stage.local('plan', {
    title: say('Commit to ${c} an hour', 'Cam kết ${c} mỗi giờ', vars),
    detail: say(
      'The fleet runs {n} instances on average, so somebody buys a plan for {n}: {n} × ${r}. A Savings Plan is a promise to spend that much on compute **every hour** for a year. In return an `m7g.large` costs ${r} instead of ${o}.',
      'Đội máy chạy trung bình {n} instance, nên ai đó mua một plan cho {n} instance: {n} × ${r}. Savings Plan là lời hứa chi chừng ấy tiền cho compute **mỗi giờ** trong một năm. Đổi lại, một `m7g.large` tốn ${r} thay vì ${o}.',
      vars,
    ),
    state: [terminal('buy', 'plan', `aws savingsplans create-savings-plan --savings-plan-offering-id "$OFFERING_ID" --commitment ${commitment.toFixed(3)}`, ['{', '    "savingsPlanId": "sp-4f1c7b2e-93d0-4a58-b6e1-0c2d8f7a5e34"', '}'])],
  });

  const hours: { at: string; label: LocalizedText }[] = [
    { at: '02:00', label: L('Night, 02:00', 'Ban đêm, 02:00') },
    { at: '10:00', label: L('Day, 10:00', 'Ban ngày, 10:00') },
    { at: '20:00', label: L('Evening, 20:00', 'Buổi tối, 20:00') },
  ];
  for (const { at, label } of hours) {
    const running = SEARCH_DAY[Number(at.slice(0, 2))] ?? 0;
    const hour = chargeHour(running, commitment, RATE, ON_DEMAND);
    stage.t.phase(label);
    stage.hop('fleet', 'plan', {
      title: say('{n} instances running', '{n} instance đang chạy', { n: running }),
      detail: say('At the plan\'s rate this hour of usage is worth ${u}.', 'Theo giá của plan, một giờ sử dụng này trị giá ${u}.', { u: (running * RATE).toFixed(3) }),
    });
    stage.hop('plan', 'billing', {
      status: hour.unused > 0 ? 'error' : 'success',
      title: hour.unused > 0 ? say('${u} of the commitment is wasted', '${u} trong cam kết bị bỏ phí', { u: hour.unused.toFixed(3) }) : L('The commitment is used up', 'Cam kết được dùng hết'),
      detail:
        hour.unused > 0
          ? L('You pay the full commitment whatever runs. What this hour does not use expires with the hour; it cannot be saved for the evening.', 'Bạn trả đủ cam kết dù có gì chạy hay không. Phần giờ này không dùng sẽ hết hạn cùng với giờ đó; không thể để dành cho buổi tối.')
          : L('Every cent of the commitment pays for something that is running.', 'Từng xu trong cam kết đều trả cho thứ gì đó đang chạy.'),
      state: [hourPanel(running, commitment)],
    });
    if (hour.overflow > 0) {
      stage.hop('fleet', 'billing', {
        title: say('{n} instances at On-Demand prices', '{n} instance theo giá On-Demand', { n: running - hour.covered }),
        detail: L('Usage above the commitment is billed at the normal price. That is not a failure: it is what On-Demand is for.', 'Phần sử dụng vượt cam kết bị tính theo giá thường. Đó không phải là thất bại: On-Demand sinh ra để làm việc này.'),
      });
    }
  }

  const bill = searchPlan(AVERAGE);
  const baseline = worthCommitting(SEARCH_DAY, RATE, ON_DEMAND);
  const best = searchPlan(baseline);
  const none = searchPlan(0);
  stage.t.phase(L('The month', 'Cả tháng'));
  stage.local('billing', {
    title: say('Utilisation {u}, coverage {c}', 'Utilisation {u}, coverage {c}', { u: percent(bill.utilisation), c: percent(bill.coverage) }),
    detail: L(
      '**Utilisation** asks how much of the commitment was used; the rest is paid for and wasted. **Coverage** asks how much of the usage the plan paid for; the rest is On-Demand. A bigger plan raises coverage and lowers utilisation.',
      '**Utilisation** hỏi cam kết được dùng bao nhiêu; phần còn lại vẫn phải trả và bị bỏ phí. **Coverage** hỏi plan trả cho bao nhiêu phần sử dụng; phần còn lại là On-Demand. Plan lớn hơn làm tăng coverage và giảm utilisation.',
    ),
    state: [
      {
        id: 'sizes',
        nodeId: 'billing',
        title: L('The same month with other commitments', 'Cùng tháng đó với các mức cam kết khác'),
        columns: [L('Commitment', 'Cam kết'), 'Utilisation', 'Coverage', L('USD / month', 'USD / tháng')],
        rows: [0, baseline, AVERAGE, 16].map((count) => {
          const row = searchPlan(count);
          return [`${count} × m7g.large`, count === 0 ? '-' : percent(row.utilisation), percent(row.coverage), usd(row.total)];
        }),
      },
    ],
  });
  stage.local('plan', {
    status: 'success',
    title: say('Commit to {n}, not to {avg}', 'Hãy cam kết {n}, đừng cam kết {avg}', { n: baseline, avg: AVERAGE }),
    detail: say(
      'An instance is worth committing to when it runs for more than ${r} ÷ ${o} = {be} of the hours. The first {n} run all day. The next four run 16 hours of 24, or {s}, so they are cheaper On-Demand. The evening peak, four hours a day, is not even close; if it could survive an interruption, Spot would cost ${spot}.',
      'Một instance đáng để cam kết khi nó chạy nhiều hơn ${r} ÷ ${o} = {be} số giờ. {n} instance đầu chạy cả ngày. Bốn instance tiếp theo chạy 16 trên 24 giờ, tức {s}, nên On-Demand rẻ hơn. Đỉnh buổi tối, bốn giờ mỗi ngày, còn kém xa; nếu nó chịu được việc bị gián đoạn thì Spot chỉ tốn ${spot}.',
      { ...vars, n: baseline, s: percent(16 / 24), spot: SPOT_M7G_LARGE },
    ),
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    {
      ok: true,
      code: 'baseline-wins',
      summary: say(
        'A plan sized to the average costs {a} a month; one sized to the baseline costs {b}; no plan at all costs {o}.',
        'Plan theo mức trung bình tốn {a} mỗi tháng; plan theo mức nền tốn {b}; không có plan nào thì tốn {o}.',
        { a: usd(bill.total), b: usd(best.total), o: usd(none.total) },
      ),
    },
    { baseline, average: AVERAGE, utilisation: bill.utilisation, coverage: bill.coverage },
  );
}

// --- A forgotten fleet ----------------------------------------------------------------------------

const DAY_NAMES = [L('Monday', 'Thứ Hai'), L('Tuesday', 'Thứ Ba'), L('Wednesday', 'Thứ Tư'), L('Thursday', 'Thứ Năm'), L('Friday', 'Thứ Sáu')];

const hourOf = (at: number) => `${String(Math.floor((at % 86_400) / 3600)).padStart(2, '0')}:00`;

/** "Dec 22 16:00", the short form for a table cell. */
const dayAndHour = (at: number): LocalizedText => {
  const day = 21 + Math.floor(at / 86_400);
  return L(`Dec ${day} ${hourOf(at)}`, `${day}/12 ${hourOf(at)}`);
};

/** "Tuesday 22 December, 16:00" for a moment on the island's clock. */
export function when(at: number): LocalizedText {
  const day = Math.floor(at / 86_400);
  return say('{name} {d} December, {h}', '{name} {d}/12, {h}', { name: DAY_NAMES[day] ?? L('Later', 'Sau đó'), d: 21 + day, h: hourOf(at) });
}

export function runawayScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-cost-runaway',
    title: L('Forty forgotten instances', 'Bốn mươi instance bị bỏ quên'),
    nodes: [
      node('engineer', 'user', L('Engineer', 'Kỹ sư'), 'role load-test', 0, 60),
      node('ec2', 'server', same('Amazon EC2'), `${RUNAWAY.instances} × ${RUNAWAY.type}`, 260, 60),
      node('billing', 'service', L('Billing data', 'Dữ liệu billing'), L('about 12 h behind', 'trễ khoảng 12 giờ'), 520, 60),
      node('anomaly', 'service', same('Cost Anomaly Detection'), L(`threshold ${usd(RUNAWAY.anomalyThreshold)}`, `ngưỡng ${usd(RUNAWAY.anomalyThreshold)}`), 780, 0),
      node('budgets', 'service', same('AWS Budgets'), L(`${usd(RUNAWAY.budget)} a month`, `${usd(RUNAWAY.budget)} mỗi tháng`), 780, 200),
      node('iam', 'service', same('IAM'), 'budget action', 520, 300),
      node('mailbox', 'queue', L('Shared mailbox', 'Hộp thư chung'), 'cloud-costs', 1040, 0),
      node('oncall', 'user', L('Engineer on call', 'Kỹ sư trực'), 'SNS → pager', 1040, 200),
    ],
    links: [
      link('engineer', 'ec2', 'EC2 API'),
      link('ec2', 'billing', L('usage records', 'bản ghi sử dụng')),
      link('billing', 'anomaly', L('3 × a day', '3 lần mỗi ngày'), true),
      link('billing', 'budgets', L('3 × a day', '3 lần mỗi ngày'), true),
      link('anomaly', 'mailbox', 'email'),
      link('budgets', 'mailbox', 'email'),
      link('budgets', 'oncall', 'SNS'),
      link('budgets', 'iam', 'APPLY_IAM_POLICY'),
      link('iam', 'engineer', 'policy', true),
      link('oncall', 'ec2', 'EC2 API'),
    ],
  });
  const perHour = usd(RUNAWAY.usdPerHour);
  const spent = (at: number) => usd(runawayCost(at));
  const running = () => terminal('running', 'ec2', `aws ec2 describe-instances --filters Name=tag:purpose,Values=load-test Name=instance-state-name,Values=running --query 'length(Reservations[].Instances[])'`, [String(RUNAWAY.instances)]);

  stage.t.phase(when(RUNAWAY.launchedAt));
  stage.hop('engineer', 'ec2', {
    title: same('RunInstances --count 40'),
    detail: say('A load test before the holidays: {n} `{t}` at {h} an hour. The test ends at 19:00. Nobody terminates the instances.', 'Một đợt load test trước kỳ nghỉ: {n} `{t}` với giá {h} mỗi giờ. Bài test kết thúc lúc 19:00. Không ai terminate các instance.', { n: RUNAWAY.instances, t: RUNAWAY.type, h: perHour }),
    state: [terminal('launch', 'ec2', `aws ec2 run-instances --count ${RUNAWAY.instances} --launch-template LaunchTemplateName=load-test --query 'length(Instances)'`, [String(RUNAWAY.instances)])],
  });

  const morning = 33 * 3600;
  stage.t.phase(when(morning));
  stage.hop('ec2', 'billing', {
    title: L('Usage arrives late', 'Usage tới muộn'),
    detail: say(
      'The fleet has already cost {real}, but billing data runs hours behind. Cost Explorer refreshes at least once every 24 hours; in this story it is 12 hours behind and shows {seen} of it.',
      'Đội máy đã tốn {real}, nhưng dữ liệu billing chậm hàng giờ. Cost Explorer làm mới ít nhất 24 giờ một lần; trong câu chuyện này nó chậm 12 giờ và mới cho thấy {seen}.',
      { real: spent(morning), seen: usd(visibleSpend(morning).excess) },
    ),
  });

  const at: Record<Watcher, number> = { anomaly: noticedAt('anomaly'), forecast: noticedAt('forecast'), actual: noticedAt('actual') };

  stage.t.phase(when(at.anomaly));
  stage.hop('billing', 'anomaly', { title: L('Compare with the usual pattern', 'So với quy luật thường ngày'), detail: L('Cost Anomaly Detection learns what each service normally costs, weekends and month ends included. Nobody has to choose a limit in advance, only how much of a deviation is worth an email.', 'Cost Anomaly Detection học xem bình thường mỗi dịch vụ tốn bao nhiêu, kể cả cuối tuần và cuối tháng. Không ai phải chọn trước một giới hạn, chỉ cần chọn mức lệch bao nhiêu thì đáng gửi email.') });
  stage.hop('anomaly', 'mailbox', {
    title: say('Anomaly: {x} above expected', 'Bất thường: cao hơn dự kiến {x}', { x: usd(visibleSpend(at.anomaly).excess) }),
    detail: say('It names the service, the region and the usage type. The first signal, {h} hours after the launch. It goes to a mailbox nobody reads this week.', 'Nó nêu rõ dịch vụ, region và usage type. Tín hiệu đầu tiên, {h} giờ sau khi khởi chạy. Nó tới một hộp thư không ai đọc trong tuần này.', { h: (at.anomaly - RUNAWAY.launchedAt) / 3600 }),
    state: [
      terminal('anomalies', 'mailbox', `aws ce get-anomalies --date-interval StartDate=2026-12-21 --query 'Anomalies[].{Impact: Impact.TotalImpact, Cause: RootCauses[0].[Service,Region,UsageType]}'`, [
        '[',
        '    {',
        `        "Impact": ${visibleSpend(at.anomaly).excess.toFixed(2)},`,
        '        "Cause": [',
        '            "Amazon Elastic Compute Cloud - Compute",',
        `            "${REGION}",`,
        `            "EU-BoxUsage:${RUNAWAY.type}"`,
        '        ]',
        '    }',
        ']',
      ]),
    ],
  });

  stage.t.phase(when(at.forecast));
  stage.hop('billing', 'budgets', { title: say('Forecast: {x}', 'Dự báo: {x}', { x: usd(visibleSpend(at.forecast).forecast) }), detail: say('Month to date is only {m}, but at this rate the month ends above the budget of {b}.', 'Từ đầu tháng tới giờ mới {m}, nhưng với tốc độ này cả tháng sẽ vượt ngân sách {b}.', { m: usd(visibleSpend(at.forecast).monthToDate), b: usd(RUNAWAY.budget) }) });
  stage.hop('budgets', 'mailbox', { title: same('FORECASTED > 100 %'), detail: say('A forecast alert speaks before the money is gone. {x} spent on the fleet so far. It needs about five weeks of history, so a new account does not get one.', 'Cảnh báo dự báo lên tiếng trước khi tiền mất hẳn. Tới giờ đội máy đã tốn {x}. Nó cần khoảng năm tuần dữ liệu lịch sử, nên tài khoản mới sẽ không nhận được.', { x: spent(at.forecast) }) });

  stage.t.phase(when(at.actual));
  stage.hop('billing', 'budgets', { title: say('Actual: {x}', 'Thực tế: {x}', { x: usd(visibleSpend(at.actual).monthToDate) }), detail: L('Now the budget has really been exceeded, with a week of the month to go.', 'Giờ thì ngân sách đã thật sự bị vượt, trong khi tháng còn một tuần.') });
  stage.hop('budgets', 'oncall', { status: 'error', title: same('ACTUAL > 100 %'), detail: say('This alert pages somebody, on the morning of 25 December, {h} hours after the launch.', 'Cảnh báo này gọi được một người, vào sáng 25/12, {h} giờ sau khi khởi chạy.', { h: (at.actual - RUNAWAY.launchedAt) / 3600 }) });
  stage.hop('budgets', 'iam', { title: L('Budget action', 'Budget action'), detail: L('An action configured on the same threshold attaches a policy that denies `ec2:RunInstances` to the role `load-test`.', 'Một action gắn với cùng ngưỡng này đính một policy từ chối `ec2:RunInstances` vào role `load-test`.') });
  stage.local('ec2', { status: 'error', title: L('Still forty running', 'Vẫn bốn mươi instance chạy'), detail: L('A budget alert is a message, and this action only blocks **new** launches. Neither touches what already runs. An action can also stop EC2 or RDS instances you name in advance, but an Auto Scaling group replaces those.', 'Cảnh báo ngân sách chỉ là một tin nhắn, và action này chỉ chặn các lần khởi chạy **mới**. Không thứ nào đụng tới những gì đang chạy. Một action cũng có thể dừng những instance EC2 hay RDS bạn chỉ định trước, nhưng Auto Scaling group sẽ thay máy mới.'), state: [running()] });

  const stoppedAt = at.actual + RUNAWAY.reaction;
  stage.t.phase(when(stoppedAt));
  stage.hop('oncall', 'ec2', { status: 'success', title: same('TerminateInstances'), detail: say('A person ends it. Total: {x}. Acting on the first alert would have cost {y}.', 'Một con người kết thúc chuyện này. Tổng cộng: {x}. Hành động ngay từ cảnh báo đầu tiên thì chỉ tốn {y}.', { x: spent(stoppedAt), y: spent(at.anomaly) }) });
  stage.local('billing', {
    title: L('The bill keeps climbing for a while', 'Hoá đơn còn tăng thêm một lúc'),
    detail: say('{x} of usage that already happened has not reached the billing data yet. Check that the instances are gone in EC2, not in Cost Explorer.', '{x} chi phí đã phát sinh vẫn chưa tới dữ liệu billing. Hãy kiểm tra các instance đã biến mất trong EC2, đừng kiểm tra trong Cost Explorer.', { x: usd(runawayCost(stoppedAt) - visibleSpend(stoppedAt).excess) }),
    state: [
      {
        id: 'signals',
        nodeId: 'billing',
        title: L('Who said what, and when', 'Ai báo gì, lúc nào'),
        columns: [L('Signal', 'Tín hiệu'), 'UTC', L('Fleet cost so far', 'Chi phí đội máy tới lúc đó')],
        rows: [
          ['Anomaly Detection', dayAndHour(at.anomaly), spent(at.anomaly)],
          ['Budgets FORECASTED', dayAndHour(at.forecast), spent(at.forecast)],
          ['Budgets ACTUAL', dayAndHour(at.actual), spent(at.actual)],
          ['TerminateInstances', dayAndHour(stoppedAt), spent(stoppedAt)],
        ],
      },
    ],
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    { ok: false, code: 'stopped-by-hand', summary: say('Three signals, none of which stopped anything. The fleet cost {x} because the first two went where nobody looks.', 'Ba tín hiệu, không tín hiệu nào dừng được gì. Đội máy tốn {x} vì hai tín hiệu đầu tới chỗ không ai nhìn.', { x: spent(stoppedAt) }) },
    { anomalyHours: (at.anomaly - RUNAWAY.launchedAt) / 3600, forecastHours: (at.forecast - RUNAWAY.launchedAt) / 3600, actualHours: (at.actual - RUNAWAY.launchedAt) / 3600, cost: Math.round(runawayCost(stoppedAt) * 100) / 100 },
  );
}

// --- A tag and the days before it ------------------------------------------------------------------

const REPORT_COMMAND = `aws ce get-cost-and-usage --time-period Start=2026-12-01,End=2026-12-21 --granularity MONTHLY --metrics UnblendedCost --group-by Type=TAG,Key=team --query 'ResultsByTime[0].Groups[].[Keys[0],Metrics.UnblendedCost.Amount]' --output text`;

export const TAG_DAYS = { days: 20, taggedFrom: 8, activeFrom: 15 } as const;

export function tagTimelineScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-cost-tag-timeline',
    title: L('A tag does not explain the past', 'Tag không giải thích được quá khứ'),
    nodes: [
      node('engineer', 'user', L('Platform engineer', 'Kỹ sư nền tảng'), 'management account', 0, 140),
      node('resources', 'server', L('Workloads', 'Các workload'), 'checkout · search · platform', 340, 260),
      node('tags', 'service', same('Cost allocation tags'), 'Billing and Cost Management', 340, 20),
      node('explorer', 'service', same('Cost Explorer'), L('group by tag: team', 'nhóm theo tag: team'), 700, 140),
    ],
    links: [link('engineer', 'resources', 'Tagging API'), link('engineer', 'tags', 'Cost Explorer API'), link('engineer', 'explorer', 'Cost Explorer API'), link('resources', 'explorer', L('usage + tags', 'lượng sử dụng + tag')), link('tags', 'explorer', L('active keys', 'key đã kích hoạt'), true)],
  });
  const report = (value: TagReport): StatePanel => terminal('report', 'explorer', REPORT_COMMAND, tagReportLines(value));

  stage.t.phase(L('1 December', 'Ngày 1/12'));
  stage.hop('resources', 'explorer', { title: L('$60 a day, nobody\'s name on it', '$60 mỗi ngày, không ghi tên ai'), detail: L('Two teams and a shared NAT gateway and load balancer start spending. Each usage record is stored with the tags its resource has **at that moment**: none.', 'Hai đội cùng một NAT gateway và load balancer dùng chung bắt đầu tiêu tiền. Mỗi bản ghi usage được lưu cùng những tag mà tài nguyên có **tại thời điểm đó**: không có tag nào.') });

  stage.t.phase(L('8 December', 'Ngày 8/12'));
  stage.hop('engineer', 'resources', {
    title: same('TagResources team=…'),
    detail: L('Every resource gets a `team` tag. What two teams share gets `team=platform`: a cost with an owner is easier to discuss than one without.', 'Tài nguyên nào cũng được gắn tag `team`. Thứ hai đội dùng chung được gắn `team=platform`: chi phí có chủ dễ bàn hơn chi phí vô chủ.'),
    state: [terminal('tag', 'resources', `aws resourcegroupstaggingapi tag-resources --tags team=checkout --resource-arn-list arn:aws:ec2:${REGION}:${ACCOUNT}:instance/i-0d4f6a8c1e3b57902`, ['{', '    "FailedResourcesMap": {}', '}'])],
  });
  stage.hop('engineer', 'explorer', {
    title: L('Cost by team, a few days later', 'Chi phí theo đội, vài ngày sau'),
    detail: L('Everything is still under `team$`, the group for costs without the tag. The tag is on the resources, but the key has not been activated for cost allocation.', 'Mọi thứ vẫn nằm dưới `team$`, nhóm dành cho chi phí không có tag. Tag đã ở trên tài nguyên, nhưng key chưa được kích hoạt cho việc phân bổ chi phí.'),
  });

  stage.t.phase(L('15 December', 'Ngày 15/12'));
  stage.hop('engineer', 'tags', {
    status: 'success',
    title: same('UpdateCostAllocationTagsStatus'),
    detail: L('Only the management account, or a standalone account, can activate a key. A new key can take up to 24 hours to show up in the list, and reports follow at their next refresh.', 'Chỉ management account, hoặc một tài khoản đứng riêng, mới kích hoạt được key. Một key mới có thể mất tới 24 giờ mới hiện trong danh sách, và báo cáo cập nhật ở lần làm mới kế tiếp.'),
    state: [terminal('activate', 'tags', 'aws ce update-cost-allocation-tags-status --cost-allocation-tags-status TagKey=team,Status=Active', ['{', '    "Errors": []', '}'])],
  });

  const before = costByTag(TAG_DAYS);
  const after = costByTag({ ...TAG_DAYS, activeFrom: 1 });
  stage.t.phase(L('21 December', 'Ngày 21/12'));
  stage.hop('explorer', 'engineer', {
    status: 'error',
    title: say('{x} still untagged', '{x} vẫn chưa có tag', { x: usd(before.untagged) }),
    detail: L('The report for 1 to 20 December explains six days. Activation works from now on; it does not reach back by itself.', 'Báo cáo cho ngày 1 tới 20/12 chỉ giải thích được sáu ngày. Việc kích hoạt có tác dụng từ lúc đó trở đi; tự nó không với về quá khứ.'),
    state: [report(before)],
  });
  stage.hop('engineer', 'tags', {
    title: same('StartCostAllocationTagBackfill'),
    detail: L('A backfill applies the key\'s current status to earlier months, up to twelve. One request every 24 hours.', 'Backfill áp trạng thái hiện tại của key cho các tháng trước, tối đa mười hai tháng. Mỗi 24 giờ được một yêu cầu.'),
    state: [terminal('backfill', 'tags', 'aws ce start-cost-allocation-tag-backfill --backfill-from 2026-12-01T00:00:00Z', ['{', '    "BackfillRequest": {', '        "BackfillFrom": "2026-12-01T00:00:00Z",', '        "RequestedAt": "2026-12-21T09:12:40Z",', '        "BackfillStatus": "PROCESSING",', '        "LastUpdatedAt": "2026-12-21T09:12:40Z"', '    }', '}'])],
  });

  stage.t.phase(L('22 December', 'Ngày 22/12'));
  stage.hop('explorer', 'engineer', {
    title: say('{x} stays untagged for good', '{x} vĩnh viễn không có tag', { x: usd(after.untagged) }),
    detail: L('The days from 8 December now have names. The first seven never will: the backfill activates the key for those days, but the resources did not carry the tag then. This is why tags belong in the template that creates a resource.', 'Các ngày từ 8/12 giờ đã có tên. Bảy ngày đầu thì không bao giờ: backfill kích hoạt key cho những ngày đó, nhưng lúc ấy tài nguyên chưa mang tag. Vì thế tag phải nằm trong template tạo ra tài nguyên.'),
    state: [report(after)],
  });
  const split = splitShared(after);
  stage.t.phase(L('Showback', 'Showback'));
  stage.local('explorer', {
    status: 'success',
    title: L('Split what is shared', 'Chia phần dùng chung'),
    detail: L('A cost category with a proportional split charge spreads `platform` over the teams by their own spending. Showing each team its number is **showback**; moving the money between budgets is **chargeback**.', 'Một cost category với split charge theo tỷ lệ chia phần `platform` cho các đội theo mức chi của chính họ. Cho mỗi đội thấy con số của mình là **showback**; chuyển tiền giữa các ngân sách là **chargeback**.'),
    state: [
      {
        id: 'split',
        nodeId: 'explorer',
        title: L('Cost per team, 8 to 20 December', 'Chi phí mỗi đội, từ 8 tới 20/12'),
        columns: [L('team', 'đội'), L('own', 'chi phí riêng'), L('with share of platform', 'cộng cả phần chia của platform')],
        rows: [
          ['checkout', usd(after.byTeam.checkout), usd(split.checkout)],
          ['search', usd(after.byTeam.search), usd(split.search)],
        ],
      },
    ],
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    { ok: true, code: 'explained', summary: say('Activation and a backfill explained all but {x}: the seven days before the resources were tagged.', 'Kích hoạt và backfill giải thích được tất cả trừ {x}: bảy ngày trước khi tài nguyên được gắn tag.', { x: usd(after.untagged) }) },
    { untaggedBefore: before.untagged, untaggedAfter: after.untagged, checkout: split.checkout, search: split.search },
  );
}
