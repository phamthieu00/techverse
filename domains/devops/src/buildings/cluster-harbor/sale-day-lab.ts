import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { clock, recommend, simulate, type HpaSpec, type Pdb, type RunInput, type RunResult, type Tick } from './hpa';
import { HPA_LINKS, HPA_NODES, ticksPanel } from './hpa-scenarios';
import { APP } from './kube';
import { CPU_REQUEST_M } from './story';

/**
 * Lab: 90 minutes with a flash sale that comes in waves, and a node drain
 * once it is over. The nodes are full, so a pod gets its request and no more:
 * whatever room there is has to come from the target, the minimum and time.
 */

const LOST_LIMIT = 0.02;
const BUDGET = 310;
const REVERSAL_LIMIT = 2;
const MINUTES = 90;
const [SALE_START, PEAK_FROM, PEAK_TO, SALE_END, DRAIN_AT] = [5, 8, 25, 27, 60];
const [BEFORE_M, PEAK_M, AFTER_M] = [600, 3600, 1100];
const STARTUP_S = 60;

function load(second: number): number {
  const minute = second / 60;
  if (minute < SALE_START) return BEFORE_M;
  if (minute < PEAK_FROM) return Math.round(BEFORE_M + ((minute - SALE_START) / (PEAK_FROM - SALE_START)) * (PEAK_M - BEFORE_M));
  if (minute < PEAK_TO) return Math.round(PEAK_M * (1 + 0.3 * Math.cos(((minute - PEAK_FROM) / 5) * 2 * Math.PI)));
  if (minute < SALE_END) return Math.round(PEAK_M - ((minute - PEAK_TO) / (SALE_END - PEAK_TO)) * (PEAK_M - AFTER_M));
  return AFTER_M;
}

function read(config: LabConfig): { hpa: HpaSpec; pdb: Pdb } {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const pdbs: Pdb[] = ['none', 'max-unavailable-1', 'min-available-100'];
  const minReplicas = number(config.minReplicas, 1, 1, 30);
  return {
    hpa: { target: number(config.target, 90, 20, 100), minReplicas, maxReplicas: Math.max(minReplicas, number(config.maxReplicas, 10, 1, 40)), stabilizationS: number(config.stabilizationS, 0, 0, 900) },
    pdb: pdbs.find((pdb) => pdb === config.pdb) ?? 'none',
  };
}

function runDay(hpa: HpaSpec, pdb: Pdb): RunResult {
  const settled = recommend(1, 0, BEFORE_M, CPU_REQUEST_M, hpa.target).desired;
  const input: RunInput = {
    workload: { requestM: CPU_REQUEST_M, limitM: CPU_REQUEST_M, startupS: STARTUP_S },
    hpa,
    load,
    seconds: MINUTES * 60,
    startReplicas: Math.min(hpa.maxReplicas, Math.max(hpa.minReplicas, settled)),
    drain: { second: DRAIN_AT * 60, pdb },
  };
  return simulate(input);
}

const oneDecimal = (share: number) => (share * 100).toFixed(1);
const shareOf = (ticks: Tick[]) => ticks.reduce((sum, tick) => sum + tick.lostM, 0) / Math.max(1, ticks.reduce((sum, tick) => sum + tick.loadM, 0));

export const saleDayLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `At most ${LOST_LIMIT * 100}% of the work is lost, the bill stays within ${BUDGET} core-minutes, the replica count does not swing, and the node drain finishes without losing anything.`,
    `Mất nhiều nhất ${LOST_LIMIT * 100}% công việc, chi phí trong ${BUDGET} phút-core, số replica không dao động qua lại, và lượt drain node hoàn tất mà không mất gì.`,
  ),
  brief: L(
    `**${APP}** goes through ${MINUTES} minutes. Until minute ${SALE_START} it needs ${BEFORE_M}m of CPU. A flash sale takes it to ${PEAK_M}m, up and down by 30% every five minutes. From minute ${SALE_END} on ${AFTER_M}m remain, and at minute ${DRAIN_AT} an administrator drains the node that holds every second pod. A pod requests ${CPU_REQUEST_M}m, needs ${STARTUP_S} seconds to become ready, and on these busy nodes gets no more than its request. You pay for requested CPU by the minute.`,
    `**${APP}** trải qua ${MINUTES} phút. Tới phút ${SALE_START} nó cần ${BEFORE_M}m CPU. Một đợt flash sale đưa mức đó lên ${PEAK_M}m, lên xuống 30% theo chu kỳ năm phút. Từ phút ${SALE_END} còn lại ${AFTER_M}m, và tới phút ${DRAIN_AT} một quản trị viên drain node đang giữ một nửa số pod. Mỗi pod request ${CPU_REQUEST_M}m, cần ${STARTUP_S} giây để sẵn sàng, và trên những node bận rộn này không được nhiều hơn mức đã request. Bạn trả tiền cho CPU đã request theo từng phút.`,
  ),
  params: [
    { id: 'target', kind: 'number', label: L('Target CPU utilization', 'Mục tiêu CPU utilization'), min: 20, max: 100, step: 5, unit: '%', default: 90 },
    { id: 'minReplicas', kind: 'number', label: L('minReplicas', 'minReplicas'), min: 1, max: 30, step: 1, default: 1 },
    { id: 'maxReplicas', kind: 'number', label: L('maxReplicas', 'maxReplicas'), min: 1, max: 40, step: 1, default: 10 },
    { id: 'stabilizationS', kind: 'number', label: L('Scale-down stabilization window', 'Cửa sổ ổn định khi giảm'), min: 0, max: 900, step: 60, unit: 's', default: 0 },
    {
      id: 'pdb',
      kind: 'select',
      label: L('PodDisruptionBudget', 'PodDisruptionBudget'),
      options: [
        { value: 'none', label: L('none', 'không có') },
        { value: 'max-unavailable-1', label: same('maxUnavailable: 1') },
        { value: 'min-available-100', label: same('minAvailable: 100%') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const { hpa, pdb } = read(config);
    const day = runDay(hpa, pdb);
    const between = (from: number, to: number) => day.ticks.filter((tick) => tick.second >= from * 60 && tick.second < to * 60);
    const [before, ramp, peak, after, drain] = [between(0, SALE_START), between(SALE_START, PEAK_FROM + 2), between(PEAK_FROM + 2, PEAK_TO), between(PEAK_TO, DRAIN_AT), between(DRAIN_AT, MINUTES)];
    const drained = day.drainedAt !== undefined;
    const ok = day.lostShare <= LOST_LIMIT && day.coreMinutes <= BUDGET && day.reversals <= REVERSAL_LIMIT && drained && day.lostInDrain === 0;
    const count = (ticks: Tick[]) => [Math.min(...ticks.map((tick) => tick.replicas)), Math.max(...ticks.map((tick) => tick.replicas))].join('-');
    const lossText = (ticks: Tick[]) => L(`${oneDecimal(shareOf(ticks))}% of the work in these minutes found no CPU.`, `${oneDecimal(shareOf(ticks))}% công việc trong những phút này không tìm được CPU.`);
    const status = (ticks: Tick[]) => (shareOf(ticks) > LOST_LIMIT ? 'error' : 'info');

    const t = traceBuilder({ id: 'cluster-sale-day', title: L('Sale day with a node drain', 'Ngày sale kèm một lượt drain node'), nodes: HPA_NODES, links: HPA_LINKS, lanes: ['users', 'pods', 'metrics', 'hpa', 'deploy'] });
    t.phase(L('Before the sale', 'Trước đợt sale'));
    t.hop('users', 'pods', { duration: SALE_START * 60_000, status: status(before), title: L(`${count(before)} pods for ${BEFORE_M}m`, `${count(before)} pod cho ${BEFORE_M}m`), detail: lossText(before) });
    t.phase(L('The sale', 'Đợt sale'));
    t.hop('metrics', 'hpa', { duration: (PEAK_FROM + 2 - SALE_START) * 60_000, status: status(ramp), title: L(`The climb: ${count(ramp)} pods`, `Đoạn leo dốc: ${count(ramp)} pod`), detail: lossText(ramp), state: [ticksPanel(ramp, 14)] });
    t.hop('hpa', 'deploy', { duration: (PEAK_TO - PEAK_FROM - 2) * 60_000, status: status(peak), title: L(`The waves: ${count(peak)} pods`, `Những đợt sóng: ${count(peak)} pod`), detail: lossText(peak), state: [ticksPanel(peak, 16)] });
    t.hop('deploy', 'pods', { duration: (DRAIN_AT - PEAK_TO) * 60_000, status: status(after), title: L(`Winding down: ${count(after)} pods`, `Hạ nhiệt: ${count(after)} pod`), detail: L(`${day.reversals} changes of direction so far and to come.`, `Cả ngày có ${day.reversals} lần đổi chiều.`), state: [ticksPanel(after)] });
    t.phase(L('The node drain', 'Lượt drain node'));
    t.local('pods', {
      duration: (MINUTES - DRAIN_AT) * 60_000,
      status: drained && day.lostInDrain === 0 ? 'success' : 'error',
      title: day.drainedAt === undefined ? L('The drain never finishes', 'Lượt drain không bao giờ xong') : L(`Node empty at ${clock(day.drainedAt)}`, `Node trống lúc ${clock(day.drainedAt)}`),
      detail: pdb === 'none' ? L('Nothing limits the drain: all pods of the node go at once.', 'Không có gì giới hạn lượt drain: mọi pod trên node ra đi cùng lúc.') : pdb === 'max-unavailable-1' ? L('One pod is evicted, its replacement becomes ready, then the next one goes.', 'Một pod bị evict, pod thay thế sẵn sàng, rồi mới tới pod kế tiếp.') : L('Every eviction is refused, because one pod less is already below 100%.', 'Mọi lượt evict đều bị từ chối, vì bớt một pod là đã dưới 100%.'),
      state: [ticksPanel(drain)],
    });
    return t.build(
      { ok, code: ok ? 'day-survived' : 'day-failed', summary: ok ? L('The sale was served, the bill is fair and the node could be taken away.', 'Đợt sale được phục vụ, chi phí hợp lý và node đã có thể rút đi.') : L('The day went wrong somewhere. The checks say where.', 'Có chỗ nào đó trong ngày đã hỏng. Các mục kiểm tra cho biết ở đâu.') },
      { lostShare: day.lostShare, coreMinutes: day.coreMinutes, reversals: day.reversals, peakReplicas: day.peakReplicas, drained, lostInDrain: day.lostInDrain },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const [lost, cost, reversals, lostInDrain] = [Number(facts.lostShare), Number(facts.coreMinutes), Number(facts.reversals), Number(facts.lostInDrain)];
    return [
      { id: 'served', label: L(`At most ${LOST_LIMIT * 100}% of the work is lost`, `Mất nhiều nhất ${LOST_LIMIT * 100}% công việc`), passed: lost <= LOST_LIMIT, detail: L(`${oneDecimal(lost)}% lost, at most ${facts.peakReplicas} pods`, `mất ${oneDecimal(lost)}%, nhiều nhất ${facts.peakReplicas} pod`) },
      { id: 'budget', label: L(`At most ${BUDGET} core-minutes requested`, `Request nhiều nhất ${BUDGET} phút-core`), passed: cost <= BUDGET, detail: L(`${Math.round(cost)} core-minutes`, `${Math.round(cost)} phút-core`) },
      { id: 'steady', label: L(`At most ${REVERSAL_LIMIT} changes of direction`, `Nhiều nhất ${REVERSAL_LIMIT} lần đổi chiều`), passed: reversals <= REVERSAL_LIMIT, detail: L(`${reversals} changes`, `${reversals} lần`) },
      { id: 'drained', label: L('The node drain finishes', 'Lượt drain node hoàn tất'), passed: facts.drained === true },
      { id: 'drain-quiet', label: L('Nothing is lost during the drain', 'Không mất gì trong lúc drain'), passed: lostInDrain === 0, detail: L(`${oneDecimal(lostInDrain)}% lost`, `mất ${oneDecimal(lostInDrain)}%`) },
    ];
  },
};
