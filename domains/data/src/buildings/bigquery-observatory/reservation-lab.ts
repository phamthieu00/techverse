import { L, same } from '@techverse/i18n';
import { traceBuilder, type Label, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';

/**
 * One morning, 07:00 to 10:00, minute by minute. Three projects ask for slots:
 * the nightly build, the dashboards and the analysts, one of whom has written
 * a join that never ends. Slots are shared fairly between the projects of a
 * reservation, and the autoscaler adds capacity in steps of 50.
 */
type Project = 'etl' | 'dashboards' | 'analysts';

interface Settings {
  separate: boolean;
  maxSlots: number;
  baseline: number;
  analystMax: number;
  aggregateFirst: boolean;
}

const START = 7 * 60;
const END = 10 * 60;
const DASHBOARDS_FROM = 8 * 60;
const MEETING = [9 * 60, 9 * 60 + 10];
const RUNAWAY_FROM = 7 * 60 + 30;
const DEADLINE = 8 * 60;
/** Enterprise edition, pay as you go, US list price. */
const USD_PER_SLOT_HOUR = 0.06;
const AUTOSCALE_STEP = 50;
const BUDGET = 100;
const MAX_LATENCY = 4;
/** A dashboard query that gets all the slots it wants. */
const IDLE_LATENCY = 2;
const DASHBOARD_MAX = 600;

/** The build in slot-minutes, how many slots it can use at once, and the one task at its end that cannot be shared. */
const buildOf = (settings: Settings) => (settings.aggregateFirst ? { work: 27_000, parallel: 1200, lastTask: 2 } : { work: 54_000, parallel: 1200, lastTask: 25 });

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`;

/** Splits capacity evenly; what one project does not need goes to the others. */
export function fairShare(capacity: number, demands: number[]): number[] {
  const shares = demands.map(() => 0);
  let left = capacity;
  let open = demands.map((_, index) => index).filter((index) => demands[index] > 0);
  while (left > 0.001 && open.length > 0) {
    const each = left / open.length;
    for (const index of open) {
      const given = Math.min(each, demands[index] - shares[index]);
      shares[index] += given;
      left -= given;
    }
    open = open.filter((index) => demands[index] - shares[index] > 0.001);
  }
  return shares;
}

interface Reservation {
  name: string;
  projects: Project[];
  baseline: number;
  max: number;
}

function reservationsOf(settings: Settings): Reservation[] {
  if (!settings.separate) return [{ name: 'main', projects: ['etl', 'dashboards', 'analysts'], baseline: settings.baseline, max: settings.maxSlots }];
  return [
    { name: 'etl', projects: ['etl'], baseline: 0, max: settings.maxSlots },
    { name: 'dashboards', projects: ['dashboards'], baseline: settings.baseline, max: DASHBOARD_MAX },
    { name: 'analysts', projects: ['analysts'], baseline: 0, max: settings.analystMax },
  ];
}

interface Morning {
  timeline: { at: number; got: Record<Project, number>; latency: number }[];
  buildDone?: number;
  worstLatency: number;
  worstAt: number;
  usd: Record<string, number>;
  baselineUsd: number;
}

export function runMorning(settings: Settings): Morning {
  const reservations = reservationsOf(settings);
  const build = buildOf(settings);
  let work = build.work;
  let lastTask = build.lastTask;
  let buildDone: number | undefined;
  const timeline: Morning['timeline'] = [];
  const slotMinutes: Record<string, number> = Object.fromEntries(reservations.map((entry) => [entry.name, 0]));
  for (let at = START; at < END; at += 1) {
    const demand: Record<Project, number> = {
      etl: work > 0 ? Math.min(build.parallel, work) : lastTask > 0 ? 1 : 0,
      dashboards: at < DASHBOARDS_FROM ? 0 : at >= MEETING[0] && at < MEETING[1] ? 500 : 250,
      analysts: at < RUNAWAY_FROM ? 0 : 2000,
    };
    const got: Record<Project, number> = { etl: 0, dashboards: 0, analysts: 0 };
    for (const reservation of reservations) {
      const wanted = reservation.projects.map((project) => demand[project]);
      const total = wanted.reduce((sum, value) => sum + value, 0);
      const scaled = Math.min(Math.max(0, reservation.max - reservation.baseline), Math.ceil(Math.max(0, total - reservation.baseline) / AUTOSCALE_STEP) * AUTOSCALE_STEP);
      slotMinutes[reservation.name] += scaled;
      const shares = fairShare(Math.max(reservation.baseline, 0) + scaled, wanted);
      reservation.projects.forEach((project, index) => {
        got[project] = shares[index];
      });
    }
    if (work > 0) work = Math.max(0, work - got.etl);
    else if (lastTask > 0) lastTask -= 1;
    if (work <= 0 && lastTask <= 0 && buildDone === undefined) buildDone = at + 1;
    timeline.push({ at, got, latency: demand.dashboards === 0 ? 0 : IDLE_LATENCY * Math.max(1, demand.dashboards / Math.max(1, got.dashboards)) });
  }
  const worst = timeline.reduce((a, b) => (b.latency > a.latency ? b : a));
  return {
    timeline,
    ...(buildDone === undefined ? {} : { buildDone }),
    worstLatency: worst.latency,
    worstAt: worst.at,
    usd: Object.fromEntries(Object.entries(slotMinutes).map(([name, value]) => [name, (value / 60) * USD_PER_SLOT_HOUR])),
    baselineUsd: reservations.reduce((sum, entry) => sum + entry.baseline, 0) * 24 * USD_PER_SLOT_HOUR,
  };
}

const NODES: TraceNode[] = [
  { id: 'etl', kind: 'process', label: L('Nightly build', 'Lượt dựng đêm'), caption: L('due at 08:00', 'phải xong lúc 08:00'), position: { x: 0, y: 0 } },
  { id: 'dashboards', kind: 'client', label: L('Dashboards', 'Dashboard'), caption: L('from 08:00', 'từ 08:00'), position: { x: 0, y: 170 } },
  { id: 'analysts', kind: 'user', label: L('Analysts', 'Nhóm phân tích'), caption: L('ad-hoc queries', 'query tuỳ hứng'), position: { x: 0, y: 340 } },
  { id: 'capacity', kind: 'server', label: L('Reservations', 'Reservation'), caption: L('Enterprise edition', 'edition Enterprise'), position: { x: 480, y: 170 } },
];
const LINKS: TraceLink[] = ['etl', 'dashboards', 'analysts'].map((id) => ({ id: `${id}-capacity`, a: id, b: 'capacity', label: L('wants slots', 'cần slot') }));

function configLines(settings: Settings): string[] {
  return reservationsOf(settings).flatMap((entry) => [`CREATE RESERVATION \`admin.region-us.${entry.name}\``, `OPTIONS (edition = 'ENTERPRISE', slot_capacity = ${entry.baseline}, autoscale_max_slots = ${Math.max(0, entry.max - entry.baseline)});`]);
}

function simulate(settings: Settings): Trace {
  const morning = runMorning(settings);
  const t = traceBuilder({ id: 'bigquery-reservation-lab', title: L('One morning, three projects', 'Một buổi sáng, ba project'), nodes: NODES, links: LINKS, lanes: ['etl', 'dashboards', 'analysts', 'capacity'] });
  const moment = (at: number) => morning.timeline.find((entry) => entry.at === at) ?? morning.timeline[0];
  const slots = (value: number) => String(Math.round(value));
  const total = morning.baselineUsd + Object.values(morning.usd).reduce((sum, value) => sum + value, 0);
  const usd = (value: number) => `$${value.toFixed(2)}`;
  const onTime = morning.buildDone !== undefined && morning.buildDone <= DEADLINE;
  const quick = morning.worstLatency <= MAX_LATENCY;
  const cheap = total <= BUDGET;
  const done = morning.buildDone === undefined ? L('not finished by 10:00', 'tới 10:00 vẫn chưa xong') : same(clock(morning.buildDone));

  t.phase(L('Capacity', 'Năng lực'));
  t.local('capacity', { title: L('What you reserve', 'Những gì bạn đặt trước'), detail: L('`slot_capacity` is the baseline, paid all day. Autoscaled slots come on top and are paid only while they are up.', '`slot_capacity` là baseline, trả tiền cả ngày. Slot autoscale cộng thêm vào và chỉ trả tiền khi đang được bật.'), state: [{ id: 'config', nodeId: 'capacity', title: L('Reservations', 'Reservation'), columns: ['SQL'], rows: configLines(settings).map((line): Label[] => [line]) }] });
  t.phase(L('07:00, the build', '07:00, lượt dựng'));
  t.hop('etl', 'capacity', { title: L(`The build gets ${slots(moment(START).got.etl)} slots`, `Lượt dựng được ${slots(moment(START).got.etl)} slot`), detail: L(`It could use ${buildOf(settings).parallel}. Its work is ${Math.round(buildOf(settings).work / 60)} slot-hours, however many slots share it.`, `Nó dùng được tới ${buildOf(settings).parallel}. Khối lượng việc là ${Math.round(buildOf(settings).work / 60)} giờ-slot, dù bao nhiêu slot cùng chia nhau.`) });
  t.hop('analysts', 'capacity', { status: 'error', title: L(`07:30: a join without an end gets ${slots(moment(RUNAWAY_FROM).got.analysts)} slots`, `07:30: một phép join không có hồi kết được ${slots(moment(RUNAWAY_FROM).got.analysts)} slot`), detail: L('It would take 2,000 if it could. The limit for a query is six hours.', 'Nếu được, nó sẽ lấy 2.000. Giới hạn cho một query là sáu giờ.') });
  t.hop('capacity', 'etl', { status: onTime ? 'success' : 'error', title: L(`Build finished: ${done.en}`, `Lượt dựng xong: ${done.vi}`), detail: settings.aggregateFirst ? L('Rows are aggregated before the join, so there is half as much to do and no single long task at the end.', 'Các dòng được gom nhóm trước khi join, nên khối lượng còn một nửa và không có task dài đơn độc ở cuối.') : L('The last 25 minutes are one task: a hot key in a join. No number of slots makes it shorter.', '25 phút cuối là một task duy nhất: một khoá nóng trong phép join. Bao nhiêu slot cũng không làm nó ngắn đi.') });
  t.phase(L('08:00, the dashboards', '08:00, các dashboard'));
  t.hop('dashboards', 'capacity', { title: L(`08:00: ${slots(moment(DASHBOARDS_FROM).got.dashboards)} of 250 slots`, `08:00: ${slots(moment(DASHBOARDS_FROM).got.dashboards)} trên 250 slot`), detail: L('A query that gets all its slots answers in two seconds.', 'Một query được đủ slot sẽ trả lời trong hai giây.') });
  t.hop('capacity', 'dashboards', {
    status: quick ? 'success' : 'error',
    title: L(`Slowest moment, ${clock(morning.worstAt)}: ${morning.worstLatency.toFixed(1)} s per query`, `Lúc chậm nhất, ${clock(morning.worstAt)}: ${morning.worstLatency.toFixed(1)} giây mỗi query`),
    detail: L('At 09:00 the weekly meeting opens every dashboard, and they want 500 slots.', 'Lúc 09:00 cuộc họp tuần mở mọi dashboard, và chúng cần 500 slot.'),
    state: [{ id: 'timeline', nodeId: 'capacity', title: L('Slots in use', 'Slot đang dùng'), columns: [L('time', 'giờ'), L('build', 'lượt dựng'), 'dashboards', L('analysts', 'phân tích'), L('dashboard query', 'query dashboard')], rows: [START, RUNAWAY_FROM, DEADLINE - 10, DEADLINE, 8 * 60 + 30, MEETING[0], 9 * 60 + 30].map((at): Label[] => { const entry = moment(at); return [clock(at), slots(entry.got.etl), slots(entry.got.dashboards), slots(entry.got.analysts), entry.latency === 0 ? '-' : `${entry.latency.toFixed(1)} s`]; }) }],
  });
  t.phase(L('The bill', 'Hoá đơn'));
  t.local('capacity', { status: cheap ? 'success' : 'error', title: L(`${usd(total)} for the day`, `${usd(total)} cho cả ngày`), detail: L(`At ${usd(USD_PER_SLOT_HOUR)} per slot-hour, the list price of the Enterprise edition in the US at the time of writing.`, `Với giá ${usd(USD_PER_SLOT_HOUR)} mỗi giờ-slot, giá niêm yết của edition Enterprise tại Mỹ ở thời điểm viết bài.`), state: [{ id: 'bill', nodeId: 'capacity', title: L('Cost', 'Chi phí'), rows: [{ label: L('baseline, 24 hours', 'baseline, 24 giờ'), value: usd(morning.baselineUsd) }, ...Object.entries(morning.usd).map(([name, value]) => ({ label: L(`autoscaling, ${name}`, `autoscale, ${name}`), value: usd(value) }))] }] });
  t.phase(undefined);
  const ok = onTime && quick && cheap;
  return t.build(
    { ok, code: ok ? 'balanced' : !onTime ? 'build-late' : !quick ? 'dashboards-slow' : 'too-expensive', summary: ok ? L('The build is early, the dashboards are quick, and the runaway query is alone in its corner.', 'Lượt dựng xong sớm, dashboard nhanh, và query chạy loạn chỉ quậy trong góc của nó.') : !onTime ? L('The build is late.', 'Lượt dựng trễ giờ.') : !quick ? L('The dashboards have to share with a query that never ends.', 'Dashboard phải chia slot với một query không bao giờ xong.') : L('Everything is quick, and the bill shows it.', 'Mọi thứ đều nhanh, và hoá đơn cũng cho thấy điều đó.') },
    { buildDone: morning.buildDone ?? -1, latency: Number(morning.worstLatency.toFixed(1)), usd: Number(total.toFixed(2)) },
  );
}

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;

export const reservationLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Divide BigQuery capacity between a build, dashboards and analysts so that each gets what it needs for less than $100 a day.', 'Chia năng lực BigQuery giữa lượt dựng, dashboard và nhóm phân tích sao cho ai cũng có đủ phần mình với dưới 100 đô la mỗi ngày.'),
  brief: L(
    `Three projects share BigQuery on the Enterprise edition. The **nightly build** starts at 07:00 and must finish by ${clock(DEADLINE)}. The **dashboards** open at 08:00, and during the weekly meeting at 09:00 they need 500 slots at once; no query may take longer than ${MAX_LATENCY} seconds. The **analysts** are welcome to explore, but today one of them has started a join that never ends and takes every slot it can get. Slots are shared fairly between the projects of one reservation. Autoscaled slots are paid while they are up, a baseline is paid around the clock.`,
    `Ba project dùng chung BigQuery trên edition Enterprise. **Lượt dựng đêm** bắt đầu lúc 07:00 và phải xong trước ${clock(DEADLINE)}. **Dashboard** mở từ 08:00, và trong cuộc họp tuần lúc 09:00 chúng cần 500 slot cùng lúc; không query nào được lâu quá ${MAX_LATENCY} giây. **Nhóm phân tích** cứ thoải mái khám phá, nhưng hôm nay có người khởi chạy một phép join không bao giờ xong, và nó chiếm mọi slot có thể lấy. Slot được chia đều giữa các project trong cùng một reservation. Slot autoscale chỉ trả tiền khi đang bật, còn baseline trả tiền suốt ngày đêm.`,
  ),
  params: [
    { id: 'separate', kind: 'toggle', label: L('One reservation per workload instead of one for all', 'Mỗi loại việc một reservation thay vì dùng chung một cái'), default: false },
    { id: 'maxSlots', kind: 'select', label: L('Maximum size: the build, or the shared reservation', 'Kích thước tối đa: của lượt dựng, hoặc của reservation dùng chung'), options: ['400', '800', '1600'].map((value) => ({ value, label: L(`${value} slots`, `${value} slot`) })), default: '800' },
    { id: 'baseline', kind: 'select', label: L('Baseline: the dashboards, or the shared reservation', 'Baseline: của dashboard, hoặc của reservation dùng chung'), options: ['0', '100', '300'].map((value) => ({ value, label: L(`${value} slots`, `${value} slot`) })), default: '300' },
    { id: 'analystMax', kind: 'select', label: L('Maximum size for the analysts', 'Kích thước tối đa cho nhóm phân tích'), help: L('Only with separate reservations.', 'Chỉ có tác dụng khi tách reservation.'), options: ['100', '400', '1600'].map((value) => ({ value, label: L(`${value} slots`, `${value} slot`) })), default: '400' },
    { id: 'aggregateFirst', kind: 'toggle', label: L('Rewrite the build: aggregate before the join', 'Viết lại lượt dựng: gom nhóm trước khi join'), default: false },
  ],
  simulate(config: LabConfig) {
    return simulate({
      separate: config.separate === true,
      maxSlots: Number(pick(config.maxSlots, ['400', '800', '1600'], '800')),
      baseline: Number(pick(config.baseline, ['0', '100', '300'], '300')),
      analystMax: Number(pick(config.analystMax, ['100', '400', '1600'], '400')),
      aggregateFirst: config.aggregateFirst === true,
    });
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const done = Number(facts.buildDone);
    return [
      { id: 'build', label: L(`The build is finished by ${clock(DEADLINE)}`, `Lượt dựng xong trước ${clock(DEADLINE)}`), passed: done >= 0 && done <= DEADLINE, detail: done < 0 ? L('not finished', 'chưa xong') : same(clock(done)) },
      { id: 'dashboards', label: L(`No dashboard query takes longer than ${MAX_LATENCY} seconds`, `Không query dashboard nào lâu quá ${MAX_LATENCY} giây`), passed: Number(facts.latency) <= MAX_LATENCY, detail: same(`${String(facts.latency)} s`) },
      { id: 'cost', label: L(`The day costs at most $${BUDGET}`, `Cả ngày tốn tối đa $${BUDGET}`), passed: Number(facts.usd) <= BUDGET, detail: same(`$${Number(facts.usd).toFixed(2)}`) },
    ];
  },
};
