import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { clockTime, DAY, simulateDay, type Checks, type DayReport, type Gate, type Method, type Policy, type WaveReport } from './team';

/**
 * Lab: write the merge policy of a team that lands 2,400 changed lines a day.
 * The day contains two semantic conflicts; the policy decides whether they
 * stop at the gate or on main, how long approved work waits, and what the
 * runners cost.
 */

const SLICES: Record<string, number> = { '100': 1, '200': 2, '800': 8 };

function read(config: LabConfig): Policy {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => allowed.find((item) => item === value) ?? fallback;
  const concurrency = typeof config.concurrency === 'number' && Number.isFinite(config.concurrency) ? Math.min(10, Math.max(1, Math.round(config.concurrency))) : 1;
  return {
    gate: pick<Gate>(config.gate, ['none', 'up-to-date', 'queue'], 'none'),
    checks: pick<Checks>(config.checks, ['quick', 'split', 'full'], 'quick'),
    method: pick<Method>(config.method, ['merge', 'squash', 'rebase'], 'rebase'),
    slices: SLICES[String(config.size)] ?? 1,
    concurrency,
  };
}

const NODES: TraceNode[] = [
  { id: 'team', kind: 'user', label: L('The team', 'Cả đội'), caption: L('2,400 lines a day', '2.400 dòng mỗi ngày'), position: { x: 0, y: 0 } },
  { id: 'gate', kind: 'firewall', label: L('Merge gate', 'Cổng merge'), caption: L('branch protection', 'bảo vệ nhánh'), position: { x: 260, y: 0 } },
  { id: 'main', kind: 'server', label: same('main'), caption: L('deploys on every commit', 'deploy sau mỗi commit'), position: { x: 520, y: 0 } },
];
const LINKS: TraceLink[] = [
  { id: 'team-gate', a: 'team', b: 'gate', label: L('approved pull requests', 'pull request đã duyệt') },
  { id: 'gate-main', a: 'gate', b: 'main', label: 'merge' },
];

const GATES: Record<Gate, LocalizedText> = {
  none: L('A green check from any time in the past is enough.', 'Một check xanh ở bất kỳ thời điểm nào trong quá khứ là đủ.'),
  'up-to-date': L('One at a time: update the branch, run its checks again, merge.', 'Từng cái một: cập nhật nhánh, chạy lại check của nó, rồi merge.'),
  queue: L('The queue tests each pull request on top of main and of everything ahead of it.', 'Hàng đợi test từng pull request trên nền main cộng mọi thứ xếp trước nó.'),
};

function landingPanel(wave: WaveReport): StatePanel {
  const events = [
    ...wave.landed.map((item) => ({ at: item.at, row: [clockTime(item.at), `#${item.pr}`, wave.broke.some((broken) => broken.pr === item.pr) ? L('landed, main breaks', 'đã lên, main hỏng') : L('landed', 'đã lên main')] })),
    ...wave.stopped.map((item) => ({ at: item.at, row: [clockTime(item.at), `#${item.pr}`, L('stopped: fails together with main', 'bị chặn: hỏng khi ghép với main')] })),
  ];
  return { id: 'landings', nodeId: 'main', title: L('What reached main', 'Những gì đã lên main'), columns: [L('time', 'giờ'), 'PR', L('result', 'kết quả')], rows: events.sort((a, b) => a.at - b.at).map((event) => event.row) };
}

function reportPanel(report: DayReport): StatePanel {
  return {
    id: 'day',
    nodeId: 'main',
    title: L('The day in numbers', 'Con số của cả ngày'),
    rows: [
      { label: L('main was broken for', 'main hỏng trong'), value: `${report.redMin} min` },
      { label: L('longest wait after approval', 'lần chờ lâu nhất sau khi được duyệt'), value: `${report.worstWait} min` },
      { label: L('runner minutes', 'phút chạy của runner'), value: String(report.runnerMin) },
      { label: L('commits on main that do not build', 'commit trên main không build được'), value: String(report.unbuildable) },
      { label: L('lines behind one bisect result', 'số dòng sau một kết quả bisect'), value: String(report.culpritLines) },
    ],
  };
}

function meets(report: DayReport): boolean {
  return report.redMin === 0 && report.worstWait <= DAY.waitLimit && report.runnerMin <= DAY.runnerBudget && report.unbuildable === 0 && report.culpritLines <= DAY.reviewLines;
}

export const mergeDayLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `main is never red, every approved change lands within ${DAY.waitLimit} minutes, the runners stay under ${DAY.runnerBudget} minutes, and a later bisect ends at one small commit that builds.`,
    `main không bao giờ đỏ, mọi thay đổi đã duyệt lên main trong vòng ${DAY.waitLimit} phút, runner dùng dưới ${DAY.runnerBudget} phút, và một lần bisect về sau kết thúc ở một commit nhỏ, build được.`,
  ),
  brief: L(
    `Your team changes about 2,400 lines a day in checkout-api. Reviewers approve in three sittings, at ${DAY.waves.map(clockTime).join(', ')}, so pull requests arrive at the gate in bursts. The **quick** suite (types and unit tests) takes ${DAY.quickMin} minutes, the **full** suite (quick plus integration tests) takes ${DAY.fullMin}. Two pairs of changes today merge without a conflict and break together: the quick suite can see one of them, only the full suite sees the other. A pull request that is stopped, or that breaks main, needs ${DAY.repairMin} minutes of repair. Choose the policy, run the day, and read what it cost.`,
    `Đội của bạn thay đổi khoảng 2.400 dòng mỗi ngày trong checkout-api. Người review duyệt thành ba đợt, lúc ${DAY.waves.map(clockTime).join(', ')}, nên pull request dồn tới cổng thành từng cụm. Bộ test **quick** (kiểm tra kiểu và unit test) mất ${DAY.quickMin} phút, bộ **full** (quick cộng integration test) mất ${DAY.fullMin} phút. Hôm nay có hai cặp thay đổi merge không xung đột nhưng hỏng khi đi cùng nhau: bộ quick thấy được một cặp, cặp còn lại chỉ bộ full mới thấy. Một pull request bị chặn, hoặc làm hỏng main, cần ${DAY.repairMin} phút để sửa. Hãy chọn chính sách, chạy cả ngày, và đọc xem nó tốn bao nhiêu.`,
  ),
  params: [
    {
      id: 'size',
      kind: 'select',
      label: L('Size of a pull request', 'Kích thước một pull request'),
      options: [
        { value: '100', label: L('about 100 lines (24 a day)', 'khoảng 100 dòng (24 cái mỗi ngày)') },
        { value: '200', label: L('about 200 lines (12 a day)', 'khoảng 200 dòng (12 cái mỗi ngày)') },
        { value: '800', label: L('about 800 lines (3 a day)', 'khoảng 800 dòng (3 cái mỗi ngày)') },
      ],
      default: '100',
    },
    {
      id: 'checks',
      kind: 'select',
      label: L('Required checks', 'Check bắt buộc'),
      options: [
        { value: 'quick', label: L('quick suite everywhere', 'bộ quick ở mọi nơi') },
        { value: 'split', label: L('quick on the pull request, full in the queue and on main', 'quick trên pull request, full trong hàng đợi và trên main') },
        { value: 'full', label: L('full suite everywhere', 'bộ full ở mọi nơi') },
      ],
      default: 'quick',
    },
    {
      id: 'gate',
      kind: 'select',
      label: L('Before merging', 'Trước khi merge'),
      options: [
        { value: 'none', label: L('checks passed once', 'check từng qua một lần') },
        { value: 'up-to-date', label: L('branch must be up to date with main', 'nhánh phải cập nhật với main') },
        { value: 'queue', label: L('merge queue', 'hàng đợi merge (merge queue)') },
      ],
      default: 'none',
    },
    { id: 'concurrency', kind: 'number', label: L('Queue: groups tested at the same time', 'Hàng đợi: số group được test cùng lúc'), help: L('Only used by the merge queue.', 'Chỉ có tác dụng với merge queue.'), min: 1, max: 10, step: 1, default: 1 },
    {
      id: 'method',
      kind: 'select',
      label: L('Merge method', 'Cách merge'),
      help: L('Each branch holds three commits; the first two are work in progress and do not build.', 'Mỗi nhánh có ba commit; hai commit đầu là việc đang làm dở và không build được.'),
      options: [
        { value: 'merge', label: L('merge commit (bisect with --first-parent)', 'merge commit (bisect với --first-parent)') },
        { value: 'squash', label: L('squash: one commit per pull request', 'squash: mỗi pull request một commit') },
        { value: 'rebase', label: L('rebase: every commit of the branch', 'rebase: mọi commit của nhánh') },
      ],
      default: 'rebase',
    },
  ],
  simulate(config): Trace {
    const policy = read(config);
    const report = simulateDay(policy);
    const t = traceBuilder({ id: 'git-merge-day-lab', title: L('A day of pull requests', 'Một ngày của các pull request'), nodes: NODES, links: LINKS, lanes: ['team', 'gate', 'main'] });
    report.waves.forEach((wave, index) => {
      const red = wave.broke.reduce((sum, item) => sum + item.red, 0);
      const last = Math.max(...wave.landed.map((item) => item.at));
      t.phase(L(`Sitting ${index + 1}, ${clockTime(wave.approvedAt)}`, `Đợt ${index + 1}, ${clockTime(wave.approvedAt)}`));
      t.hop('team', 'gate', { duration: 60_000, title: L(`${wave.prs} approved pull requests`, `${wave.prs} pull request được duyệt`), detail: L('Each one is green on its own branch, tested against the main of this morning.', 'Cái nào cũng xanh trên nhánh của nó, được test với main của sáng nay.') });
      t.local('gate', {
        duration: 60_000,
        status: wave.stopped.length > 0 ? 'dropped' : 'info',
        title: wave.stopped.length > 0 ? L(`${wave.stopped.length} stopped at the gate`, `${wave.stopped.length} cái bị chặn ở cổng`) : L('Nothing stopped', 'Không chặn cái nào'),
        detail:
          wave.wastedRuns > 0
            ? L(`${GATES[policy.gate].en} Groups behind the failure had been tested together with it, so they run again: ${wave.wastedRuns}.`, `${GATES[policy.gate].vi} Các group phía sau cái hỏng đã được test chung với nó nên phải chạy lại: ${wave.wastedRuns}.`)
            : GATES[policy.gate],
      });
      t.hop('gate', 'main', {
        duration: Math.max(1, last - wave.approvedAt) * 60_000,
        status: wave.broke.length > 0 ? 'error' : 'success',
        title: wave.broke.length > 0 ? L(`main is red for ${red} minutes`, `main đỏ trong ${red} phút`) : L(`All landed by ${clockTime(last)}`, `Tất cả đã lên main lúc ${clockTime(last)}`),
        detail: wave.broke.length > 0 ? L('Two changes that were green apart are broken together, and main is where they met.', 'Hai thay đổi riêng lẻ thì xanh, ghép lại thì hỏng, và main là nơi chúng gặp nhau.') : L('main stayed green through this sitting.', 'main luôn xanh trong suốt đợt này.'),
        state: [landingPanel(wave)],
      });
    });
    const ok = meets(report);
    t.phase(L('End of the day', 'Cuối ngày'));
    t.local('main', { duration: 60_000, status: ok ? 'success' : 'info', title: L('The bill', 'Tổng kết'), detail: L(`A regression found next week is traced to one commit of about ${report.culpritLines} lines.`, `Một lỗi phát hiện vào tuần sau sẽ được lần về một commit khoảng ${report.culpritLines} dòng.`), state: [reportPanel(report)] });
    return t.build(
      {
        ok,
        code: ok ? 'healthy' : report.redMin > 0 ? 'main-red' : 'too-costly',
        summary: ok ? L('main stayed green, nobody waited long, and history is easy to search.', 'main luôn xanh, không ai phải chờ lâu, và lịch sử dễ tra cứu.') : L('The policy misses at least one goal. The last panel shows which.', 'Chính sách này còn trượt ít nhất một mục tiêu. Bảng cuối cho biết mục tiêu nào.'),
      },
      { redMin: report.redMin, worstWait: report.worstWait, runnerMin: report.runnerMin, unbuildable: report.unbuildable, culpritLines: report.culpritLines },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const fact = (name: string) => Number(trace.facts?.[name] ?? Number.POSITIVE_INFINITY);
    const minutes = (value: number) => L(`${value} minutes`, `${value} phút`);
    return [
      { id: 'green', label: L('main is never red', 'main không bao giờ đỏ'), passed: fact('redMin') === 0, detail: minutes(fact('redMin')) },
      { id: 'wait', label: L(`Approved work lands within ${DAY.waitLimit} minutes`, `Việc đã duyệt lên main trong vòng ${DAY.waitLimit} phút`), passed: fact('worstWait') <= DAY.waitLimit, detail: minutes(fact('worstWait')) },
      { id: 'budget', label: L(`At most ${DAY.runnerBudget} runner minutes`, `Tối đa ${DAY.runnerBudget} phút runner`), passed: fact('runnerMin') <= DAY.runnerBudget, detail: minutes(fact('runnerMin')) },
      { id: 'bisectable', label: L('Every step of a bisect on main builds', 'Mọi bước bisect trên main đều build được'), passed: fact('unbuildable') === 0, detail: L(`${fact('unbuildable')} commits do not build`, `${fact('unbuildable')} commit không build được`) },
      { id: 'small', label: L(`A bisect ends at ${DAY.reviewLines} changed lines or fewer`, `Bisect kết thúc ở nhiều nhất ${DAY.reviewLines} dòng thay đổi`), passed: fact('culpritLines') <= DAY.reviewLines, detail: L(`${fact('culpritLines')} lines`, `${fact('culpritLines')} dòng`) },
    ];
  },
};
