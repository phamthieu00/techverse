import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from '../kernel-keep/kernel';
import { mdstat, rebuildHours, REPLACEMENT_HOURS, SECOND_FAILURE_HOURS, usable, weekend, writeRate, type ArrayPlan, type Level } from './raid';

/**
 * Lab: order the disks for a photo archive, then live through a weekend with
 * two dead disks and a Monday with a careless rm.
 */

const LEVELS: Level[] = [0, 1, 5, 6, 10];
/** The quote of the supplier in this scenario, in EUR per disk. */
const PRICE: Record<number, number> = { 4: 110, 8: 190, 12: 290 };
export const LIMITS = { terabytes: 24, writes: 170, bays: 8, budget: 1500 };

const NODES: TraceNode[] = [
  { id: 'users', kind: 'client', label: L('Photographers', 'Nhiếp ảnh gia'), position: { x: 0, y: 160 } },
  { id: 'md0', kind: 'server', label: same('/dev/md0'), caption: same('mdadm'), position: { x: 320, y: 160 } },
  { id: 'disks', kind: 'storage', label: L('Disks', 'Các đĩa'), caption: L('one batch', 'cùng một lô'), position: { x: 640, y: 60 } },
  { id: 'backup', kind: 'storage', label: L('Backup', 'Backup'), caption: L('another site', 'một địa điểm khác'), position: { x: 640, y: 260 } },
];
const LINKS: TraceLink[] = [
  { id: 'users-md0', a: 'users', b: 'md0' },
  { id: 'md0-disks', a: 'md0', b: 'disks' },
  { id: 'md0-backup', a: 'md0', b: 'backup' },
];

export function planFrom(config: LabConfig): ArrayPlan {
  const level = LEVELS.find((item) => String(item) === config.level) ?? 5;
  const disks = Math.min(8, Math.max(4, Math.round(Number(config.disks) || 4)));
  const terabytes = [4, 8, 12].find((size) => String(size) === config.size) ?? 12;
  return { level, disks, terabytes, spare: config.spare === true, scrub: config.scrub === true };
}

const hours = (value: number) => Math.round(value);

function simulate(config: LabConfig): Trace {
  const plan = planFrom(config);
  const backup = config.backup === true;
  const bays = plan.disks + (plan.spare ? 1 : 0);
  const cost = bays * PRICE[plan.terabytes];
  const space = usable(plan);
  const writes = writeRate(plan);
  const result = weekend(plan);
  const affordable = bays <= LIMITS.bays && cost <= LIMITS.budget;
  const facts = { usable: space, writes, bays, cost, affordable, arrayLost: result.arrayLost, sectorsLost: result.sectorsLost, restored: backup };
  const t = traceBuilder({ id: 'linux-array-weekend', title: L('Two dead disks and one careless command', 'Hai đĩa chết và một lệnh bất cẩn'), nodes: NODES, links: LINKS, lanes: ['users', 'md0', 'disks', 'backup'] });

  t.phase(L('The order', 'Đơn hàng'));
  t.local('disks', { status: affordable ? 'success' : 'error', title: L(`${bays} disks of ${plan.terabytes} TB, ${cost} EUR`, `${bays} đĩa ${plan.terabytes} TB, ${cost} EUR`), detail: affordable ? L(`Within the ${LIMITS.bays} bays and the budget of ${LIMITS.budget} EUR.`, `Nằm trong ${LIMITS.bays} khay và ngân sách ${LIMITS.budget} EUR.`) : L(`The case has ${LIMITS.bays} bays and the budget is ${LIMITS.budget} EUR. The trace goes on as if you had got the disks anyway.`, `Thùng máy có ${LIMITS.bays} khay và ngân sách là ${LIMITS.budget} EUR. Trace chạy tiếp như thể bạn vẫn mua được số đĩa đó.`) });
  const enough = space >= LIMITS.terabytes;
  const quick = writes >= LIMITS.writes;
  t.hop('users', 'md0', { status: enough && quick ? 'success' : 'error', title: L(`${space} TB usable, about ${writes} random writes a second`, `Dùng được ${space} TB, khoảng ${writes} lượt ghi ngẫu nhiên mỗi giây`), detail: L(`Needed: ${LIMITS.terabytes} TB and ${LIMITS.writes} writes.`, `Cần: ${LIMITS.terabytes} TB và ${LIMITS.writes} lượt ghi.`), state: [terminal('mdstat', 'md0', 'cat /proc/mdstat', mdstat(plan))] });

  t.phase(L('Friday, 18:00', 'Thứ Sáu, 18:00'));
  t.local('disks', { status: 'error', title: L('The first disk dies', 'Đĩa đầu tiên chết'), detail: plan.level === 0 ? L('RAID 0 has no copy of anything.', 'RAID 0 không có bản sao của bất cứ thứ gì.') : L('The array is degraded and keeps serving.', 'Mảng bị suy giảm và vẫn phục vụ.'), ...(plan.level === 0 ? {} : { state: [terminal('mdstat', 'md0', 'cat /proc/mdstat', mdstat(plan, { failed: 1 }))] }) });
  if (plan.level !== 0) {
    t.local('md0', { status: plan.spare ? 'success' : 'info', title: plan.spare ? L('The spare takes over at once', 'Đĩa dự phòng vào thay ngay') : L(`No spare: a new disk comes in ${REPLACEMENT_HOURS} hours`, `Không có đĩa dự phòng: ${REPLACEMENT_HOURS} giờ nữa mới có đĩa mới`), detail: L(`Rebuilding takes ${hours(rebuildHours(plan))} hours. It would be complete ${hours(result.rebuiltAt)} hours after the failure.`, `Dựng lại mất ${hours(rebuildHours(plan))} giờ, tức xong sau sự cố ${hours(result.rebuiltAt)} giờ.`), ...(plan.spare ? { state: [terminal('mdstat', 'md0', 'cat /proc/mdstat', mdstat(plan, { failed: 1, percent: 40 }))] } : {}) });
    t.phase(L('Saturday, 09:00', 'Thứ Bảy, 09:00'));
    t.local('disks', {
      status: result.arrayLost ? 'error' : 'info',
      title: L(`${SECOND_FAILURE_HOURS} hours later the second disk dies`, `${SECOND_FAILURE_HOURS} giờ sau, đĩa thứ hai chết`),
      detail: result.arrayLost
        ? plan.level === 10
          ? L('It is the partner of the first one. Both copies are gone.', 'Nó là đĩa cặp với đĩa đầu tiên. Cả hai bản sao đều mất.')
          : L('One parity cannot replace two disks.', 'Một parity không thay được hai đĩa.')
        : result.overlapped
          ? L('The rebuild was not finished, but there is still enough redundancy.', 'Việc dựng lại chưa xong, nhưng vẫn còn đủ dư thừa.')
          : L('The rebuild was already complete. For the array this is a first failure again.', 'Việc dựng lại đã xong. Với mảng, đây lại là sự cố đầu tiên.'),
    });
    if (!result.arrayLost) t.local('md0', { status: result.sectorsLost ? 'error' : 'success', title: result.sectorsLost ? L('A sector cannot be read, and there is no second source', 'Một sector không đọc được, và không còn nguồn thứ hai') : L('Every sector was found', 'Tìm được mọi sector'), detail: plan.scrub ? L('The monthly check had found and rewritten the bad sectors long before.', 'Lần kiểm tra hằng tháng đã tìm thấy và ghi lại các sector hỏng từ lâu.') : result.sectorsLost ? L('It had been unreadable for months. Nobody had read it, so nobody knew. Files are damaged.', 'Nó đã không đọc được từ nhiều tháng. Không ai đọc nên không ai biết. Một số file bị hỏng.') : L('A bad sector turned up, and another copy or parity replaced it.', 'Có một sector hỏng lộ ra, và một bản sao hoặc parity khác thay được nó.') });
  }
  const alive = !result.arrayLost;

  t.phase(L('Monday', 'Thứ Hai'));
  t.hop('users', 'md0', { status: 'error', title: same('rm -r /srv/photos/2023'), detail: L('Somebody was in the wrong directory. The array deletes the files on all disks, at once and without a fault.', 'Có người đứng nhầm thư mục. Mảng xoá các file trên mọi đĩa, tức thì và không lỗi nào.') });
  t.hop('backup', 'md0', { status: backup ? 'success' : 'error', title: backup ? L('The folder comes back from last night\'s copy', 'Thư mục được lấy lại từ bản sao đêm qua') : L('There is no copy', 'Không có bản sao nào'), detail: backup ? L('A copy with its own history, in another building.', 'Một bản sao có lịch sử riêng, ở một toà nhà khác.') : L('Redundancy protects against dead disks, not against commands.', 'Dư thừa bảo vệ khỏi đĩa chết, không bảo vệ khỏi câu lệnh.') });
  const ok = affordable && enough && quick && alive && !result.sectorsLost && backup;
  return t.build({ ok, code: ok ? 'archive-safe' : !alive ? 'array-lost' : result.sectorsLost ? 'sectors-lost' : !backup ? 'no-backup' : 'wrong-order', summary: ok ? L('The archive survived the disks and the people.', 'Kho ảnh đã sống sót qua cả đĩa hỏng lẫn con người.') : !alive ? L('The array is gone.', 'Mảng đã mất.') : L('Something is missing: read the red steps.', 'Còn thiếu gì đó: hãy đọc các bước màu đỏ.') }, facts);
}

function evaluate(trace: Trace): LabCheckResult[] {
  const facts = trace.facts ?? {};
  return [
    { id: 'space', label: L(`At least ${LIMITS.terabytes} TB usable`, `Dùng được ít nhất ${LIMITS.terabytes} TB`), passed: Number(facts.usable) >= LIMITS.terabytes },
    { id: 'writes', label: L(`At least ${LIMITS.writes} random writes a second`, `Ít nhất ${LIMITS.writes} lượt ghi ngẫu nhiên mỗi giây`), passed: Number(facts.writes) >= LIMITS.writes },
    { id: 'order', label: L(`Fits into ${LIMITS.bays} bays and costs no more than ${LIMITS.budget} EUR`, `Vừa ${LIMITS.bays} khay và không quá ${LIMITS.budget} EUR`), passed: facts.affordable === true },
    { id: 'weekend', label: L('The array comes through the weekend without losing a sector', 'Mảng qua được cuối tuần mà không mất sector nào'), passed: facts.arrayLost === false && facts.sectorsLost === false },
    { id: 'monday', label: L('The folder deleted on Monday can be restored', 'Khôi phục được thư mục bị xoá hôm thứ Hai'), passed: facts.restored === true },
  ];
}

export const arrayLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Plan the storage of a photo archive so that it survives two dead disks and one careless command.', 'Lên kế hoạch lưu trữ cho một kho ảnh sao cho nó sống sót qua hai đĩa chết và một câu lệnh bất cẩn.'),
  brief: L(
    `A photo agency needs ${LIMITS.terabytes} TB and about ${LIMITS.writes} small random writes a second. The case holds ${LIMITS.bays} disks, the spare included. The supplier asks 110, 190 and 290 EUR for 4, 8 and 12 TB, and the budget is ${LIMITS.budget} EUR. Each disk manages 150 random writes a second. Rebuilding runs at 180 MB/s for a mirror, and at 60 MB/s with parity, because all disks have to be read while the photographers go on working. The second disk dies ${SECOND_FAILURE_HOURS} hours after the first, and in a RAID 10 it is the worst one possible.`,
    `Một hãng ảnh cần ${LIMITS.terabytes} TB và khoảng ${LIMITS.writes} lượt ghi ngẫu nhiên cỡ nhỏ mỗi giây. Thùng máy chứa ${LIMITS.bays} đĩa, tính cả đĩa dự phòng. Nhà cung cấp báo giá 110, 190 và 290 EUR cho loại 4, 8 và 12 TB, còn ngân sách là ${LIMITS.budget} EUR. Mỗi đĩa ghi ngẫu nhiên được 150 lượt mỗi giây. Dựng lại chạy ở 180 MB/s với mirror, và 60 MB/s khi có parity, vì phải đọc mọi đĩa trong lúc các nhiếp ảnh gia vẫn làm việc. Đĩa thứ hai chết sau đĩa đầu ${SECOND_FAILURE_HOURS} giờ, và trong RAID 10 đó là đĩa tệ nhất có thể.`,
  ),
  params: [
    { id: 'level', kind: 'select', label: L('RAID level', 'Mức RAID'), options: LEVELS.map((level) => ({ value: String(level), label: same(`RAID ${level}`) })), default: '5' },
    { id: 'disks', kind: 'number', label: L('Active disks', 'Số đĩa hoạt động'), min: 4, max: 8, step: 1, default: 4 },
    { id: 'size', kind: 'select', label: L('Size of each disk', 'Dung lượng mỗi đĩa'), options: ['4', '8', '12'].map((value) => ({ value, label: same(`${value} TB`) })), default: '12' },
    { id: 'spare', kind: 'toggle', label: L('One hot spare', 'Một đĩa dự phòng nóng'), default: false },
    { id: 'scrub', kind: 'toggle', label: L('Check all sectors every month', 'Kiểm tra mọi sector hằng tháng'), default: false },
    { id: 'backup', kind: 'toggle', label: L('Nightly copy to another site, with history', 'Sao chép hằng đêm sang nơi khác, có giữ lịch sử'), default: false },
  ],
  simulate,
  evaluate,
};
