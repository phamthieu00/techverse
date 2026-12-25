import { L, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { terminal } from './kernel';
import { cpuWait, iostatLines, mpstatLines, readers, type CpuCase, type Volume } from './pressure';

/**
 * Two numbers that mislead. "%util 100" on a device that has hardly begun,
 * and "the CPU is slow" with three causes, of which more vCPUs cure one.
 */

const NVME: Volume = { name: 'nvme1n1', maxIops: 400_000, serviceMs: 0.08 };
const NETWORK: Volume = { name: 'nvme0n1', maxIops: 3000, serviceMs: 0.8 };
const KIB = 4;
const count = (value: number) => Math.round(value).toLocaleString('en-US');
const countVi = (value: number) => Math.round(value).toLocaleString('vi-VN');
const ms = (value: number) => (value < 1 ? value.toFixed(2) : value.toFixed(1));
const msVi = (value: number) => ms(value).replace('.', ',');

export function utilScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'fio', kind: 'process', label: L('Readers', 'Các tiến trình đọc'), caption: L('synchronous 4 KiB reads', 'đọc đồng bộ 4 KiB'), position: { x: 0, y: 160 } },
    { id: 'nvme', kind: 'storage', label: L('Local NVMe', 'NVMe gắn trong máy'), caption: '80 µs, 400k IOPS', position: { x: 360, y: 60 } },
    { id: 'volume', kind: 'storage', label: L('Network volume', 'Volume qua mạng'), caption: '0.8 ms, 3,000 IOPS', position: { x: 360, y: 260 } },
  ];
  const links: TraceLink[] = [
    { id: 'fio-nvme', a: 'fio', b: 'nvme', label: 'io' },
    { id: 'fio-volume', a: 'fio', b: 'volume', label: 'io' },
  ];
  const t = traceBuilder({ id: 'linux-util-lies', title: L('100% busy, twice', 'Bận 100%, hai lần'), nodes, links, lanes: ['fio', 'nvme', 'volume'] });
  const run = (target: 'nvme' | 'volume', jobs: number, title: LocalizedText, detail: LocalizedText, status: 'info' | 'success' | 'error') => {
    const volume = target === 'nvme' ? NVME : NETWORK;
    const load = readers(volume, jobs);
    t.hop('fio', target, { status, duration: 10, title, detail, state: [terminal('iostat', target, 'iostat -dxs 5', iostatLines(volume, load.iops, load.awaitMs, KIB))] });
    return load;
  };
  const text = (volume: Volume, jobs: number) => {
    const load = readers(volume, jobs);
    return L(`${jobs} readers: ${count(load.iops)} IOPS, ${ms(load.awaitMs)} ms each`, `${jobs} tiến trình đọc: ${countVi(load.iops)} IOPS, mỗi lần ${msVi(load.awaitMs)} ms`);
  };

  t.phase(L('Local NVMe', 'NVMe gắn trong máy'));
  run('nvme', 1, L('One reader: %util is already 100', 'Một tiến trình đọc: %util đã là 100'), L('The device always has one request, so it is "busy" all the time. iostat measures time with at least one request in flight. It does not know how many the device could take at once.', 'Thiết bị lúc nào cũng có một yêu cầu, nên nó luôn "bận". iostat đo khoảng thời gian có ít nhất một yêu cầu đang xử lý. Nó không biết thiết bị nhận được bao nhiêu yêu cầu cùng lúc.'), 'info');
  run('nvme', 8, text(NVME, 8), L('Eight times the work, the same time per request, the same 100%. The device has many queues and works on requests in parallel.', 'Gấp tám lần công việc, thời gian mỗi yêu cầu vẫn thế, vẫn 100%. Thiết bị có nhiều hàng đợi và xử lý các yêu cầu song song.'), 'success');
  run('nvme', 32, text(NVME, 32), L('This is the limit: from here on more readers only wait longer.', 'Đây là giới hạn: từ đây trở đi thêm tiến trình đọc chỉ làm mỗi lần chờ lâu hơn.'), 'success');
  run('nvme', 128, text(NVME, 128), L('Now the device is saturated, and the sign is not %util. await has grown to four times its base value while tps stands still.', 'Giờ thiết bị mới bão hoà, và dấu hiệu không nằm ở %util. await đã tăng gấp bốn lần giá trị gốc trong khi tps đứng yên.'), 'error');
  t.phase(L('Network volume', 'Volume qua mạng'));
  run('volume', 1, text(NETWORK, 1), L('The same command, the same 100%. The volume can do more than twice as much.', 'Cùng một lệnh, cùng 100%. Volume này còn làm được hơn gấp đôi.'), 'info');
  const last = run('volume', 32, text(NETWORK, 32), L('The volume type allows 3,000 operations a second. The rest waits, and iostat shows it in await and aqu-sz. No setting on the host changes that limit.', 'Loại volume này cho phép 3.000 thao tác mỗi giây. Phần còn lại phải chờ, và iostat cho thấy điều đó ở await và aqu-sz. Không thiết lập nào trên máy đổi được giới hạn này.'), 'error');
  t.local('fio', { status: 'success', title: L('Read await and aqu-sz, and know the limit', 'Hãy đọc await và aqu-sz, và biết trước giới hạn'), detail: L('Six reports, %util 100 in all of them. Compare await with the value of the idle device, and tps with the documented limit of the volume.', 'Sáu bản báo cáo, bản nào %util cũng là 100. Hãy so await với giá trị khi thiết bị rảnh, và so tps với giới hạn ghi trong tài liệu của volume.') });
  return t.build({ ok: true, code: 'await-tells', summary: L('%util was 100 every time. Only await and the known limit separated an idle device from a saturated one.', '%util lần nào cũng là 100. Chỉ có await và giới hạn đã biết mới phân biệt được thiết bị rảnh với thiết bị bão hoà.') }, { singleUtil: readers(NVME, 1).util, saturatedAwaitMs: last.awaitMs });
}

// --- Three ways to wait for a CPU ----------------------------------------------------------------------------

const NEED_MS = 20;
export const CPU_CASES: Record<'queue' | 'steal' | 'quota', CpuCase> = {
  queue: { cpus: 4, threads: 12, steal: 0 },
  steal: { cpus: 4, threads: 4, steal: 0.4 },
  quota: { cpus: 8, threads: 8, steal: 0, quotaCpus: 2 },
};
const doubled = (setup: CpuCase): CpuCase => ({ ...setup, cpus: setup.cpus * 2 });

export function cpuScenario(): Trace {
  const nodes: TraceNode[] = [
    { id: 'request', kind: 'client', label: L('Request', 'Yêu cầu'), caption: L('needs 20 ms of CPU', 'cần 20 ms CPU'), position: { x: 0, y: 180 } },
    { id: 'queue', kind: 'server', label: L('Host A', 'Máy A'), caption: L('4 CPUs, 12 busy threads', '4 CPU, 12 thread bận'), position: { x: 340, y: 20 } },
    { id: 'steal', kind: 'server', label: L('Host B', 'Máy B'), caption: L('4 vCPUs on a crowded hypervisor', '4 vCPU trên hypervisor đông đúc'), position: { x: 340, y: 180 } },
    { id: 'quota', kind: 'server', label: L('Host C', 'Máy C'), caption: L('8 CPUs, CPUQuota=200%', '8 CPU, CPUQuota=200%'), position: { x: 340, y: 340 } },
  ];
  const links: TraceLink[] = (['queue', 'steal', 'quota'] as const).map((id) => ({ id: `request-${id}`, a: 'request', b: id }));
  const t = traceBuilder({ id: 'linux-three-cpu-waits', title: L('Three ways to wait for a CPU', 'Ba cách chờ CPU'), nodes, links, lanes: ['request', 'queue', 'steal', 'quota'] });
  const report = (id: 'queue' | 'steal' | 'quota', setup: CpuCase) => {
    const wait = cpuWait(setup, NEED_MS);
    return terminal('cpu', id, 'mpstat 5 1; cat cpu.pressure cpu.stat', [
      ...mpstatLines({ usr: wait.usr, iowait: 0, steal: wait.stealPct, idle: wait.idle }),
      '',
      `/proc/pressure/cpu       some avg10=${wait.hostSome.toFixed(2)}`,
      `cpu.pressure of the unit some avg10=${wait.groupSome.toFixed(2)}`,
      `cpu.stat                 nr_periods 50  nr_throttled ${wait.throttledPeriods / 2}`,
    ]);
  };
  const story: Record<'queue' | 'steal' | 'quota', { seen: LocalizedText; more: LocalizedText }> = {
    queue: {
      seen: L('No idle time, no steal, no throttling, and pressure at its maximum: threads stand in the run queue. The runqlat tool would draw exactly this waiting time as a histogram.', 'Không có thời gian rảnh, không steal, không throttling, và pressure ở mức tối đa: các thread đang đứng trong run queue. Công cụ runqlat sẽ vẽ đúng thời gian chờ này thành histogram.'),
      more: L('The queue is shorter, so the wait is shorter. This is the one case where more CPUs are the answer. Fewer threads or less work per request would help as well.', 'Hàng đợi ngắn lại nên thời gian chờ cũng ngắn lại. Đây là trường hợp duy nhất mà thêm CPU là câu trả lời. Bớt thread hoặc bớt việc cho mỗi yêu cầu cũng có ích.'),
    },
    steal: {
      seen: L('%steal is time in which the guest wanted to run and the hypervisor ran somebody else. To the guest its threads are on a CPU, so the pressure files stay at zero.', '%steal là thời gian máy ảo muốn chạy mà hypervisor lại chạy máy khác. Với máy ảo, các thread của nó đang ở trên CPU, nên các file pressure vẫn bằng 0.'),
      more: L('More vCPUs on the same crowded hypervisor are stolen from in the same way, and the four threads could not use them anyway. Move to another host or to an instance type with dedicated CPUs. On burstable types, check the CPU credits first.', 'Thêm vCPU trên cùng hypervisor đông đúc thì cũng bị lấy mất y như vậy, mà bốn thread cũng chẳng dùng tới. Hãy chuyển sang máy khác hoặc loại instance có CPU riêng. Với loại burstable, hãy xem CPU credit trước.'),
    },
    quota: {
      seen: L('The host is three quarters idle, and still the threads wait: they have used up the 200 ms of this 100 ms period. Only the files of the cgroup show it.', 'Máy rảnh ba phần tư mà các thread vẫn phải chờ: chúng đã dùng hết 200 ms của chu kỳ 100 ms này. Chỉ các file của cgroup mới cho thấy điều đó.'),
      more: L('Sixteen CPUs, the same quota, the same wait. Raise CPUQuota=, replace it with CPUWeight=, or start fewer threads.', 'Mười sáu CPU, vẫn quota đó, vẫn chờ như thế. Hãy nâng CPUQuota=, thay nó bằng CPUWeight=, hoặc chạy ít thread hơn.'),
    },
  };
  let helped = 0;
  for (const id of ['queue', 'steal', 'quota'] as const) {
    const setup = CPU_CASES[id];
    const before = cpuWait(setup, NEED_MS);
    const after = cpuWait(doubled(setup), NEED_MS);
    const better = after.wallMs < before.wallMs - 0.001;
    if (better) helped += 1;
    t.phase({ queue: L('Host A', 'Máy A'), steal: L('Host B', 'Máy B'), quota: L('Host C', 'Máy C') }[id]);
    t.hop('request', id, { status: 'error', duration: Math.round(before.wallMs), title: L(`20 ms of work take ${before.wallMs.toFixed(0)} ms`, `20 ms công việc mất ${before.wallMs.toFixed(0)} ms`), detail: L('The program is unchanged, and its CPU time per request is 20 ms as always. The rest is waiting.', 'Chương trình không đổi, và thời gian CPU cho mỗi yêu cầu vẫn là 20 ms. Phần còn lại là chờ.') });
    t.local(id, { title: { queue: L('Waiting in the run queue', 'Chờ trong run queue'), steal: L('Waiting for the hypervisor', 'Chờ hypervisor'), quota: L('Waiting for the next period', 'Chờ chu kỳ kế tiếp') }[id], detail: story[id].seen, state: [report(id, setup)] });
    t.local(id, { status: better ? 'success' : 'error', title: L(`Twice the CPUs: ${after.wallMs.toFixed(0)} ms`, `Gấp đôi CPU: ${after.wallMs.toFixed(0)} ms`), detail: story[id].more, state: [report(id, doubled(setup))] });
  }
  return t.build({ ok: helped === 3, code: 'three-causes', summary: L(`Three slow hosts, and doubling the CPUs helped ${helped} of them.`, `Ba máy chậm, và gấp đôi CPU chỉ giúp được ${helped} máy.`) }, { helped });
}

export const PRESSURE_TEXT = {
  util: { label: L('100% busy, twice', 'Bận 100%, hai lần'), description: L('Two devices, both at %util 100. One is bored, the other has reached its limit.', 'Hai thiết bị, cùng %util 100. Một cái đang rảnh rang, cái kia đã chạm giới hạn.') },
  cpu: { label: L('Three ways to wait for a CPU', 'Ba cách chờ CPU'), description: L('Run queue, steal and quota feel the same to a request. Doubling the CPUs helps only one of them.', 'Run queue, steal và quota cho yêu cầu cảm giác như nhau. Gấp đôi CPU chỉ giúp được một trường hợp.') },
};
