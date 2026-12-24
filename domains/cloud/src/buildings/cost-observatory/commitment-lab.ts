import { L, same, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage, percent, REGION, terminal, usd } from './observatory';
import { chargeHour, COMMITTED, HOURS_PER_MONTH, INSTANCES, planBill, SPOT_M7G_LARGE, type PlanBill } from './prices';

/**
 * Lab: bring down the compute bill of a shop with one Savings Plan, Spot and a
 * schedule. The plan is bought in January for m7g instances and still has to
 * pay off in April, after the fleet has moved to m8g. Usage repeats every week;
 * the bill of each month is computed hour by hour from it.
 */

export const TARGET = 1330;
export const MIN_UTILISATION = 0.95;

type Plan = 'none' | 'compute' | 'instance';
type Spot = 'none' | 'batch' | 'batch-web';
type Staging = 'always' | 'office';
type Family = 'm7g' | 'm8g';

interface Setup {
  plan: Plan;
  /** USD per hour. */
  commitment: number;
  spot: Spot;
  staging: Staging;
}

const WEB_PEAK = 26;
const STAGING = 8;
const BATCH = 12;

/** Instances of the web fleet at each hour of any day. */
const web = (hour: number) => (hour < 7 ? 10 : hour < 9 ? 14 : hour < 17 ? 18 : hour < 22 ? WEB_PEAK : 14);

interface WeekHour {
  hour: number;
  weekday: boolean;
  web: number;
  staging: number;
  batch: number;
}

function week(staging: Staging): WeekHour[] {
  return Array.from({ length: 168 }, (_, index) => {
    const hour = index % 24;
    const weekday = index < 120;
    const on = staging === 'always' || (weekday && hour >= 8 && hour < 20);
    return { hour, weekday, web: web(hour), staging: on ? STAGING : 0, batch: hour >= 1 && hour < 5 ? BATCH : 0 };
  });
}

const onSpot = (setup: Setup, entry: WeekHour) => (setup.spot === 'none' ? 0 : entry.batch + (setup.spot === 'batch-web' ? entry.web : 0));
const eligible = (setup: Setup, entry: WeekHour) => entry.web + entry.staging + entry.batch - onSpot(setup, entry);

const onDemandOf = (family: Family) => INSTANCES[`${family}.large`].onDemand;

/** What one instance-hour costs under the plan. An EC2 Instance Savings Plan bought for m7g has no rate for m8g. */
function rateOf(plan: Plan, family: Family): number {
  if (plan === 'compute') return COMMITTED[`${family}.large`].computeSp;
  if (plan === 'instance' && family === 'm7g') return COMMITTED['m7g.large'].instanceSp;
  return 0;
}

interface Month {
  bill: PlanBill;
  spot: number;
  total: number;
  /** What the plan saved against running the same hours On-Demand. */
  saved: number;
}

function month(setup: Setup, family: Family): Month {
  const hours = week(setup.staging);
  const bill = planBill(hours.map((entry) => eligible(setup, entry)), setup.commitment, rateOf(setup.plan, family), onDemandOf(family));
  const spot = (hours.reduce((sum, entry) => sum + onSpot(setup, entry), 0) * SPOT_M7G_LARGE * HOURS_PER_MONTH) / hours.length;
  return { bill, spot, total: bill.total + spot, saved: bill.onDemandEquivalent - bill.total };
}

function read(config: LabConfig): Setup {
  const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
  const commitment = typeof config.commitment === 'number' && Number.isFinite(config.commitment) ? Math.min(3, Math.max(0, Math.round(config.commitment * 1000) / 1000)) : 0;
  const plan = pick<Plan>(config.plan, ['none', 'compute', 'instance'], 'none');
  return {
    // A plan without a commitment is not a plan: the API rejects zero.
    plan: commitment > 0 ? plan : 'none',
    commitment: plan === 'none' ? 0 : commitment,
    spot: pick<Spot>(config.spot, ['none', 'batch', 'batch-web'], 'none'),
    staging: pick<Staging>(config.staging, ['always', 'office'], 'always'),
  };
}

function monthPanel(id: string, title: LocalizedText, value: Month): StatePanel {
  return {
    id,
    nodeId: 'billing',
    title,
    columns: [L('Line item', 'Khoản mục'), L('USD / month', 'USD / tháng')],
    rows: [
      [L('Savings Plan commitment', 'Cam kết Savings Plan'), usd(value.bill.commitment)],
      [L('On-Demand above the plan', 'On-Demand vượt quá plan'), usd(value.bill.overflow)],
      ['Spot', usd(value.spot)],
      [L('Total', 'Tổng'), usd(value.total)],
      ['Utilisation', value.bill.commitment > 0 ? percent(value.bill.utilisation) : '-'],
      ['Coverage', percent(value.bill.coverage)],
    ],
  };
}

const m7 = COMMITTED['m7g.large'];
const m8 = COMMITTED['m8g.large'];

export const commitmentLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say(
    'In April, after the move to m8g, compute costs at most {t} a month. The plan is at least {u} used in both months and saves money in both, and checkout never depends on instances that EC2 can take back.',
    'Vào tháng 4, sau khi chuyển sang m8g, compute tốn tối đa {t} mỗi tháng. Plan được dùng ít nhất {u} ở cả hai tháng và đều tiết kiệm tiền, còn việc thanh toán không bao giờ phụ thuộc vào các instance mà EC2 có thể đòi lại.',
    { t: usd(TARGET), u: percent(MIN_UTILISATION, 0) },
  ),
  brief: say(
    'The shop runs everything on `m7g.large` in {region}, all On-Demand. The **web fleet** follows its customers every day of the week: 10 instances until 07:00, 14 until 09:00, 18 until 17:00, 26 until 22:00, then 14. **Staging** is {s} instances that never stop. A **nightly batch** renders invoices on {b} instances from 01:00 to 05:00; it saves its progress to S3 and can resume. In March everything moves one for one to `m8g.large`, for faster checkouts. Finance signs one-year, No Upfront commitments only. An hour of `m7g.large` costs ${od7} On-Demand, ${c7} under a **Compute Savings Plan** and ${i7} under an **EC2 Instance Savings Plan** for m7g. For `m8g.large` the prices are ${od8} and ${c8}. Spot is ${sp} in both months, because the batch takes whichever generation is cheaper, and a Savings Plan never applies to it. Choose a plan and its hourly commitment, then decide what runs on Spot and when staging runs. Each run shows January, before the move, and April, after it. Prices are list prices of 24 December 2026.',
    'Cửa hàng chạy mọi thứ trên `m7g.large` ở {region}, toàn bộ là On-Demand. **Đội máy web** đi theo khách hàng, ngày nào trong tuần cũng vậy: 10 instance tới 07:00, 14 tới 09:00, 18 tới 17:00, 26 tới 22:00, rồi 14. **Staging** là {s} instance không bao giờ dừng. Một **batch hằng đêm** dựng hoá đơn trên {b} instance từ 01:00 tới 05:00; nó lưu tiến độ vào S3 và chạy tiếp được. Tháng 3, mọi thứ chuyển một đổi một sang `m8g.large` để thanh toán nhanh hơn. Bộ phận tài chính chỉ ký cam kết một năm, No Upfront. Một giờ `m7g.large` tốn ${od7} theo On-Demand, ${c7} theo **Compute Savings Plan** và ${i7} theo **EC2 Instance Savings Plan** cho m7g. Với `m8g.large`, giá là ${od8} và ${c8}. Spot là ${sp} ở cả hai tháng, vì batch nhận thế hệ nào rẻ hơn, và Savings Plan không bao giờ áp dụng cho nó. Hãy chọn một plan và mức cam kết mỗi giờ, rồi quyết định thứ gì chạy trên Spot và staging chạy lúc nào. Mỗi lần chạy cho xem tháng 1, trước khi chuyển, và tháng 4, sau khi chuyển. Giá là giá niêm yết ngày 24/12/2026.',
    { region: REGION, s: STAGING, b: BATCH, od7: onDemandOf('m7g'), c7: m7.computeSp, i7: m7.instanceSp, od8: onDemandOf('m8g'), c8: m8.computeSp, sp: SPOT_M7G_LARGE },
  ),
  params: [
    {
      id: 'plan',
      kind: 'select',
      label: L('Savings Plan, 1 year, No Upfront', 'Savings Plan, 1 năm, No Upfront'),
      options: [
        { value: 'none', label: L('none: stay On-Demand', 'không mua: ở lại On-Demand') },
        { value: 'compute', label: L('Compute: any instance family, any region, Fargate and Lambda', 'Compute: mọi họ instance, mọi region, cả Fargate và Lambda') },
        { value: 'instance', label: L('EC2 Instance: family m7g in eu-west-1 only', 'EC2 Instance: chỉ họ m7g ở eu-west-1') },
      ],
      default: 'none',
    },
    { id: 'commitment', kind: 'number', label: L('Hourly commitment', 'Cam kết mỗi giờ'), min: 0, max: 3, step: 0.01, unit: 'USD/h', default: 0 },
    {
      id: 'spot',
      kind: 'select',
      label: L('Run on Spot', 'Chạy trên Spot'),
      options: [
        { value: 'none', label: L('nothing', 'không gì cả') },
        { value: 'batch', label: L('the nightly batch', 'batch hằng đêm') },
        { value: 'batch-web', label: L('the nightly batch and the web fleet', 'batch hằng đêm và đội máy web') },
      ],
      default: 'none',
    },
    {
      id: 'staging',
      kind: 'select',
      label: L('Staging runs', 'Staging chạy'),
      options: [
        { value: 'always', label: L('all the time: 168 hours a week', 'suốt: 168 giờ mỗi tuần') },
        { value: 'office', label: L('weekdays 08:00 to 20:00: 60 hours a week', 'ngày làm việc 08:00 tới 20:00: 60 giờ mỗi tuần') },
      ],
      default: 'always',
    },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const { commitment } = setup;
    const january = month(setup, 'm7g');
    const april = month(setup, 'm8g');
    const stage = observatoryStage({
      id: 'cloud-cost-commitment-lab',
      title: L('One plan, two months', 'Một plan, hai tháng'),
      nodes: [
        node('finance', 'user', L('Finance', 'Tài chính'), 'management account', 0, 20),
        node('fleet', 'server', L('Web and staging', 'Web và staging'), L('m7g.large, later m8g.large', 'm7g.large, sau đó m8g.large'), 0, 160),
        node('batch', 'process', L('Nightly batch', 'Batch hằng đêm'), L(`${BATCH} instances, 01:00-05:00`, `${BATCH} instance, 01:00-05:00`), 0, 300),
        node('plan', 'service', same(setup.plan === 'instance' ? 'EC2 Instance Savings Plan' : 'Compute Savings Plan'), setup.plan === 'none' ? L('not bought', 'không mua') : L(`$${commitment} per hour`, `$${commitment} mỗi giờ`), 380, 60),
        node('billing', 'service', L('Billing', 'Billing'), REGION, 740, 160),
      ],
      links: [
        link('finance', 'plan', L('purchase', 'mua')),
        link('fleet', 'plan', L('eligible usage', 'phần sử dụng đủ điều kiện')),
        link('plan', 'billing', L('commitment', 'cam kết')),
        link('fleet', 'billing', 'On-Demand'),
        link('batch', 'billing', L('usage', 'lượng sử dụng')),
      ],
    });

    stage.t.phase(L('January: buy', 'Tháng 1: mua'));
    if (setup.plan === 'none') {
      stage.local('finance', { title: L('No commitment', 'Không cam kết'), detail: L('Everything that does not run on Spot is billed at On-Demand prices.', 'Mọi thứ không chạy trên Spot đều bị tính theo giá On-Demand.') });
    } else {
      stage.hop('finance', 'plan', {
        title: say('Commit to ${c} an hour', 'Cam kết ${c} mỗi giờ', { c: commitment }),
        detail: say('That is {m} a month for a year, whatever runs. At today\'s rate it covers {n} `m7g.large`.', 'Tức là {m} mỗi tháng trong một năm, dù có gì chạy hay không. Theo giá hôm nay, nó phủ được {n} `m7g.large`.', { m: usd(january.bill.commitment), n: (commitment / rateOf(setup.plan, 'm7g')).toFixed(1) }),
        state: [terminal('buy', 'plan', `aws savingsplans create-savings-plan --savings-plan-offering-id "$OFFERING_ID" --commitment ${commitment}`, ['{', '    "savingsPlanId": "sp-9b3e6d10-5c7a-4f82-a1d4-7e20c6f8b915"', '}'])],
      });
    }

    stage.t.phase(L('A Tuesday in January', 'Một thứ Ba của tháng 1'));
    const rate = rateOf(setup.plan, 'm7g');
    const tuesday = week(setup.staging).slice(24, 48);
    for (const hour of [3, 6, 12, 20]) {
      const entry = tuesday[hour];
      if (!entry) continue;
      const count = eligible(setup, entry);
      const charge = chargeHour(count, commitment, rate, onDemandOf('m7g'));
      const clockText = `${String(hour).padStart(2, '0')}:00`;
      const spotCount = onSpot(setup, entry);
      if (hour === 3) {
        stage.hop('batch', 'billing', {
          title: spotCount > 0 ? say('{t}: batch on Spot', '{t}: batch trên Spot', { t: clockText }) : say('{t}: batch On-Demand', '{t}: batch On-Demand', { t: clockText }),
          detail:
            spotCount > 0
              ? L('If EC2 takes an instance back, the batch gets two minutes, saves its progress and resumes on another one. Spot usage neither needs nor uses the plan.', 'Nếu EC2 đòi lại một instance, batch có hai phút, lưu tiến độ rồi chạy tiếp trên máy khác. Phần chạy trên Spot không cần và cũng không dùng tới plan.')
              : L('Work that can stop and resume pays the full price of work that cannot.', 'Việc có thể dừng rồi chạy tiếp lại trả nguyên giá của việc không thể dừng.'),
        });
      }
      const wasted = charge.unused > 0.0005;
      stage.hop('fleet', commitment > 0 ? 'plan' : 'billing', {
        status: wasted ? 'error' : 'delivered',
        title: say('{t}: {n} eligible instances', '{t}: {n} instance đủ điều kiện', { t: clockText, n: count }),
        detail:
          commitment === 0
            ? say('Billed On-Demand: ${x} for this hour.', 'Tính theo On-Demand: ${x} cho giờ này.', { x: charge.overflow.toFixed(3) })
            : wasted
              ? say('They use ${u} of the commitment. ${w} expires unused.', 'Chúng dùng ${u} của cam kết. ${w} hết hạn mà không được dùng.', { u: charge.used.toFixed(3), w: charge.unused.toFixed(3) })
              : say('The commitment is used up; ${x} of usage goes On-Demand.', 'Cam kết được dùng hết; ${x} phần sử dụng chuyển sang On-Demand.', { x: charge.overflow.toFixed(3) }),
      });
    }

    stage.t.phase(L('January: the bill', 'Tháng 1: hoá đơn'));
    const lead = commitment > 0 ? 'plan' : 'fleet';
    stage.hop(lead, 'billing', {
      title: usdText(january.total),
      detail: planText(setup, january),
      state: [monthPanel('january', L('January, m7g.large', 'Tháng 1, m7g.large'), january)],
    });

    stage.t.phase(L('March: move to m8g', 'Tháng 3: chuyển sang m8g'));
    stage.local('fleet', {
      status: setup.plan === 'instance' ? 'error' : 'info',
      title: same('m7g.large → m8g.large'),
      detail:
        setup.plan === 'instance'
          ? L('An EC2 Instance Savings Plan is tied to one instance family in one region. It has nothing left to cover, and nine months left to run. Savings Plans cannot be cancelled, only returned within seven days of the purchase and in the same calendar month.', 'EC2 Instance Savings Plan gắn với một họ instance ở một region. Nó không còn gì để phủ, mà vẫn còn chín tháng phải trả. Savings Plan không huỷ được, chỉ trả lại được trong vòng bảy ngày sau khi mua và trong cùng tháng dương lịch.')
          : setup.plan === 'compute'
            ? L('A Compute Savings Plan follows the usage to the new family, at the new family\'s rate.', 'Compute Savings Plan đi theo phần sử dụng sang họ mới, với mức giá của họ mới.')
            : L('Without a plan there is nothing to carry over.', 'Không có plan thì cũng không có gì phải mang theo.'),
    });

    stage.t.phase(L('April: the bill', 'Tháng 4: hoá đơn'));
    const steadyAtPeak = setup.spot === 'batch-web' ? 0 : WEB_PEAK;
    const used = Math.min(january.bill.utilisation, april.bill.utilisation) >= MIN_UTILISATION;
    const saves = january.saved > 0 && april.saved > 0;
    const ok = april.total <= TARGET && used && saves && steadyAtPeak === WEB_PEAK;
    stage.hop(lead, 'billing', {
      status: april.total <= TARGET ? 'success' : 'error',
      title: usdText(april.total),
      detail: planText(setup, april),
      state: [monthPanel('april', L('April, m8g.large', 'Tháng 4, m8g.large'), april)],
    });
    stage.t.phase(undefined);
    return finish(
      stage,
      {
        ok,
        code: ok ? 'on-target' : april.total <= TARGET ? 'fragile' : 'over-target',
        summary: ok
          ? say('Compute settles at {a} in April, and the plan pays for itself in both months.', 'Compute ổn định ở {a} vào tháng 4, và plan có lời ở cả hai tháng.', { a: usd(april.total) })
          : say('January costs {j}, April {a}. Check which requirement is not met.', 'Tháng 1 tốn {j}, tháng 4 tốn {a}. Hãy xem yêu cầu nào chưa đạt.', { j: usd(january.total), a: usd(april.total) }),
      },
      {
        committed: commitment,
        january: Math.round(january.total * 100) / 100,
        april: Math.round(april.total * 100) / 100,
        januaryUtilisation: january.bill.utilisation,
        aprilUtilisation: april.bill.utilisation,
        januarySaved: Math.round(january.saved * 100) / 100,
        aprilSaved: Math.round(april.saved * 100) / 100,
        steadyAtPeak,
      },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const fact = (name: string) => Number(trace.facts?.[name] ?? 0);
    const committed = fact('committed') > 0;
    const utilisation = (id: string, name: string, label: LocalizedText): LabCheckResult => ({
      id,
      label,
      passed: fact(name) >= MIN_UTILISATION,
      detail: committed ? say('{u} used', 'dùng {u}', { u: percent(fact(name)) }) : L('no commitment to waste', 'không có cam kết nào để lãng phí'),
    });
    return [
      {
        id: 'checkout-capacity',
        label: say('At the evening peak, {n} web instances run that EC2 cannot reclaim', 'Lúc cao điểm buổi tối, có {n} instance web mà EC2 không đòi lại được', { n: WEB_PEAK }),
        passed: fact('steadyAtPeak') >= WEB_PEAK,
        detail: say('{n} of {all}', '{n} trên {all}', { n: fact('steadyAtPeak'), all: WEB_PEAK }),
      },
      utilisation('used-january', 'januaryUtilisation', say('January: at least {u} of the commitment is used', 'Tháng 1: ít nhất {u} cam kết được dùng', { u: percent(MIN_UTILISATION, 0) })),
      utilisation('used-april', 'aprilUtilisation', say('April, after the move: at least {u} of the commitment is used', 'Tháng 4, sau khi chuyển: ít nhất {u} cam kết được dùng', { u: percent(MIN_UTILISATION, 0) })),
      {
        id: 'saves',
        label: L('The plan is cheaper than On-Demand in both months', 'Plan rẻ hơn On-Demand ở cả hai tháng'),
        passed: fact('januarySaved') > 0 && fact('aprilSaved') > 0,
        detail: say('January {j}, April {a}', 'tháng 1 {j}, tháng 4 {a}', { j: signed(fact('januarySaved')), a: signed(fact('aprilSaved')) }),
      },
      { id: 'target', label: say('April\'s compute bill is at most {t}', 'Hoá đơn compute tháng 4 tối đa {t}', { t: usd(TARGET) }), passed: fact('april') <= TARGET, detail: same(usd(fact('april'))) },
    ];
  },
};

function usdText(total: number): LocalizedText {
  return say('{x} this month', '{x} tháng này', { x: usd(total) });
}

/** Savings as "+$160.35", losses as "-$555.33". */
function signed(amount: number): string {
  return `${amount < 0 ? '-' : '+'}${usd(Math.abs(amount))}`;
}

function planText(setup: Setup, value: Month): LocalizedText {
  if (setup.plan === 'none') return L('All of it at On-Demand and Spot prices.', 'Tất cả theo giá On-Demand và Spot.');
  return value.saved >= 0
    ? say('Against On-Demand the plan saves {s}. It is {u} used and covers {c} of the eligible usage.', 'So với On-Demand, plan tiết kiệm {s}. Nó được dùng {u} và phủ {c} phần sử dụng đủ điều kiện.', { s: usd(value.saved), u: percent(value.bill.utilisation), c: percent(value.bill.coverage) })
    : say('The plan costs {s} more than On-Demand would. It is only {u} used.', 'Plan tốn hơn On-Demand {s}. Nó chỉ được dùng {u}.', { s: usd(-value.saved), u: percent(value.bill.utilisation) });
}
