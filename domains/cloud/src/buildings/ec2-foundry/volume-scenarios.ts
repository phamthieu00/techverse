import { L, type LocalizedText } from '@techverse/i18n';
import type { Label, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, terminal } from '../cost-observatory/observatory';
import { BURST_MINUTES, count, deliver, LIMIT_NAME, minutesToRead, readyAfter, volumeStage, whole, type Delivered, type InstanceName, type Load, type Volume } from './volumes';

/**
 * Visualization: three request sizes on one volume, a volume that is faster
 * than its instance, and a restored volume whose blocks are still in S3.
 */

const TITLE: Record<'result' | 'metrics', LocalizedText> = { result: L('What the load gets', 'Tải nhận được gì'), metrics: L('CloudWatch, one minute', 'CloudWatch, một phút') };

function resultPanel(load: Load, got: Delivered): StatePanel {
  return {
    id: 'result',
    nodeId: 'instance',
    title: TITLE.result,
    rows: [
      { label: L('Size of one request', 'Kích thước một request'), value: `${load.ioKiB} KiB` },
      { label: 'IOPS', value: whole(got.iops), changed: true },
      { label: L('Throughput', 'Throughput'), value: `${whole(got.mibps)} MiB/s`, changed: true },
      { label: L('Held back by', 'Bị giới hạn bởi'), value: LIMIT_NAME[got.limit] },
    ],
  };
}

/** The raw sums CloudWatch keeps for a minute, and the two values you derive from them. */
function metricsPanel(load: Load, got: Delivered): StatePanel {
  const counted = got.iops * Math.max(1, load.ioKiB / 256);
  return {
    id: 'metrics',
    nodeId: 'volume',
    title: TITLE.metrics,
    rows: [
      { label: 'VolumeReadOps (Sum)', value: whole(counted * 60) },
      { label: 'VolumeReadBytes (Sum)', value: whole(got.mibps * 60 * 1_048_576) },
      { label: L('Sum of operations / 60 s', 'Tổng thao tác / 60 s'), value: `${whole(counted)} IOPS` },
      { label: L('Bytes / operations', 'Byte / thao tác'), value: `${whole((got.mibps * 1024) / counted)} KiB` },
    ],
  };
}

export const PLAIN: Volume = { type: 'gp3', sizeGiB: 500, iops: 3000, mibps: 125 };
export const FULL_SPEED = Number.POSITIVE_INFINITY;

export function requestSizeScenario(): Trace {
  const instance: InstanceName = 'm7g.2xlarge';
  const stage = volumeStage('cloud-ec2-request-size', L('One volume, three request sizes', 'Một volume, ba kích thước request'), instance, PLAIN);
  const small = deliver(PLAIN, instance, { iops: FULL_SPEED, ioKiB: 16 }, false);
  const large = deliver(PLAIN, instance, { iops: FULL_SPEED, ioKiB: 256 }, false);
  const huge = deliver(PLAIN, instance, { iops: FULL_SPEED, ioKiB: 1024 }, false);

  stage.t.phase(L('16 KiB, random', '16 KiB, ngẫu nhiên'));
  stage.hop('app', 'instance', { title: L('Look up orders by key', 'Tra đơn hàng theo khoá'), detail: L('Each lookup reads one small block from a different place. The volume cannot merge them.', 'Mỗi lần tra đọc một block nhỏ ở một chỗ khác nhau. Volume không gộp được chúng.') });
  stage.hop('instance', 'volume', { title: say('{n} operations a second', '{n} thao tác mỗi giây', { n: count(small.iops) }), detail: say('The volume is at its IOPS limit and moves only {m} MiB/s. A graph that shows throughput alone would call it half idle.', 'Volume chạm trần IOPS mà chỉ chuyển {m} MiB/s. Một biểu đồ chỉ vẽ throughput sẽ bảo nó đang rảnh một nửa.', { m: whole(small.mibps) }), state: [resultPanel({ iops: FULL_SPEED, ioKiB: 16 }, small), metricsPanel({ iops: 0, ioKiB: 16 }, small)] });
  stage.t.phase(L('256 KiB, in order', '256 KiB, tuần tự'));
  stage.hop('app', 'instance', { title: L('Scan the whole table', 'Quét cả bảng'), detail: L('Neighbouring blocks arrive in one large request.', 'Các block nằm cạnh nhau đi chung trong một request lớn.') });
  stage.hop('instance', 'volume', { title: say('{m} MiB/s', '{m} MiB/s', { m: whole(large.mibps) }), detail: say('Now throughput is the limit, reached with only {n} operations a second. More IOPS would not make this scan any faster.', 'Giờ giới hạn là throughput, đạt tới chỉ với {n} thao tác mỗi giây. Thêm IOPS không làm lần quét này nhanh hơn.', { n: count(large.iops) }), state: [resultPanel({ iops: FULL_SPEED, ioKiB: 256 }, large), metricsPanel({ iops: 0, ioKiB: 256 }, large)] });
  stage.t.phase(L('1 MiB, in order', '1 MiB, tuần tự'));
  stage.hop('app', 'instance', { title: L('A backup tool with 1 MiB reads', 'Một công cụ sao lưu đọc 1 MiB'), detail: L('SSD volumes count at most 256 KiB as one operation, so each of these reads counts as four.', 'Volume SSD tính tối đa 256 KiB là một thao tác, nên mỗi lần đọc này được đếm là bốn.') });
  stage.hop('instance', 'volume', { title: say('Still {m} MiB/s', 'Vẫn {m} MiB/s', { m: whole(huge.mibps) }), detail: say('The tool reports {n} reads a second, CloudWatch four times as many. Both are right about their own unit.', 'Công cụ báo {n} lần đọc mỗi giây, CloudWatch báo gấp bốn. Cả hai đều đúng theo đơn vị của mình.', { n: count(huge.iops) }), state: [resultPanel({ iops: FULL_SPEED, ioKiB: 1024 }, huge), metricsPanel({ iops: 0, ioKiB: 1024 }, huge)] });
  stage.local('volume', { status: 'success', title: L('Two limits, whichever comes first', 'Hai giới hạn, cái nào tới trước thì tính'), detail: L('Divide bytes by operations first. The average request size tells you which of the two numbers is worth buying.', 'Hãy lấy số byte chia cho số thao tác trước đã. Kích thước request trung bình cho biết nên mua thêm con số nào.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'two-limits', summary: L('Small random requests run out of IOPS, large sequential ones run out of throughput.', 'Request nhỏ ngẫu nhiên hết IOPS trước, request lớn tuần tự hết throughput trước.') }, { smallMibps: small.mibps, largeIops: large.iops, hugeMibps: huge.mibps });
}

export const FAST: Volume = { type: 'gp3', sizeGiB: 1000, iops: 6000, mibps: 500 };
const SCAN_GIB = 1200;

export function instanceLimitScenario(): Trace {
  const instance: InstanceName = 'm7g.xlarge';
  const load: Load = { iops: FULL_SPEED, ioKiB: 256 };
  const burst = deliver(FAST, instance, load, true);
  const after = deliver(FAST, instance, load, false);
  const total = minutesToRead(FAST, instance, SCAN_GIB, 256);
  const hoped = (SCAN_GIB * 1024) / FAST.mibps / 60;
  const readByBurst = (burst.mibps * 60 * BURST_MINUTES) / 1024;
  const stage = volumeStage('cloud-ec2-instance-limit', L('A volume faster than its instance', 'Volume nhanh hơn instance của nó'), instance, FAST);
  const checks = (exceeded: boolean): StatePanel => ({
    id: 'checks',
    nodeId: 'instance',
    title: TITLE.metrics,
    rows: [
      { label: 'VolumeThroughputExceededCheck', value: exceeded ? '0' : '1', changed: exceeded },
      { label: 'InstanceEBSThroughputExceededCheck', value: exceeded ? '1' : '0', changed: exceeded },
    ],
  });
  stage.t.phase(L('First half hour', 'Nửa giờ đầu'));
  stage.hop('app', 'instance', { title: say('Export {g} GiB', 'Xuất {g} GiB', { g: count(SCAN_GIB) }), detail: say('The team bought {m} MiB/s for this nightly job and expects it to take {h} minutes.', 'Đội đã mua {m} MiB/s cho job hằng đêm này và chờ đợi nó mất {h} phút.', { m: FAST.mibps, h: Math.round(hoped) }) });
  stage.hop('instance', 'volume', { title: say('{m} MiB/s', '{m} MiB/s', { m: whole(burst.mibps) }), detail: say('An m7g.xlarge may use up to 10,000 Mbps towards EBS, but it can hold that only for {b} minutes at a time.', 'Một m7g.xlarge được dùng tới 10.000 Mbps về phía EBS, nhưng chỉ giữ được mức đó {b} phút mỗi đợt.', { b: BURST_MINUTES }), state: [resultPanel(load, burst), checks(false)] });
  stage.local('app', { title: say('{g} GiB read', 'Đã đọc {g} GiB', { g: count(readByBurst) }), detail: L('Everything looks as planned. A short load test would stop here and report success.', 'Mọi thứ đúng kế hoạch. Một bài load test ngắn sẽ dừng ở đây và báo thành công.'), duration: 1200 });
  stage.t.phase(L('After the burst', 'Sau khi hết burst'));
  stage.local('instance', { status: 'info', title: L('Back to the baseline', 'Trở về baseline'), detail: L('The baseline of this size is 1,250 Mbps, about 149 MiB/s, for all of its volumes together.', 'Baseline của kích cỡ này là 1.250 Mbps, khoảng 149 MiB/s, cho tất cả volume của nó cộng lại.') });
  stage.hop('instance', 'volume', { status: 'error', title: say('{m} MiB/s', '{m} MiB/s', { m: whole(after.mibps) }), detail: L('The volume could still deliver 500. The metric on the **instance** says who is in the way; the metric on the volume says nothing is wrong.', 'Volume vẫn cấp được 500. Metric ở phía **instance** cho biết ai đang cản đường; metric ở volume thì bảo không có gì sai.'), state: [resultPanel(load, after), checks(true)] });
  stage.local('app', { status: 'error', title: say('Done after {t} minutes, not {h}', 'Xong sau {t} phút, không phải {h}', { t: Math.round(total), h: Math.round(hoped) }), detail: L('More throughput on the volume would change nothing. Either the instance grows, or the job reads less, or somebody accepts the time.', 'Mua thêm throughput cho volume cũng không đổi gì. Hoặc instance phải lớn hơn, hoặc job đọc ít đi, hoặc có người chấp nhận thời gian đó.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'instance-throughput', summary: say('The job needs {t} minutes. The volume was paid to do it in {h}.', 'Job cần {t} phút. Volume được trả tiền để làm xong trong {h}.', { t: Math.round(total), h: Math.round(hoped) }) }, { total, hoped, burst: burst.mibps, after: after.mibps });
}

const DATA_GIB = 600;

export function lazyRestoreScenario(): Trace {
  const stage = volumeStage('cloud-ec2-lazy-restore', L('A restored volume is not there yet', 'Volume vừa khôi phục chưa thật sự có mặt'), 'm7g.xlarge', { ...PLAIN, sizeGiB: 800, iops: 6000 });
  const chain = (rows: Label[][]): StatePanel => ({ id: 'chain', nodeId: 'snapshot', title: L('Snapshots of the volume', 'Các snapshot của volume'), columns: ['Snapshot', L('Stored', 'Lưu thêm'), L('Restores', 'Khôi phục được')], rows });
  const sunday: Label[] = ['snap-0a11', '590 GiB', '590 GiB'];
  const monday: Label[] = ['snap-0b22', '14 GiB', '596 GiB'];
  const tuesday: Label[] = ['snap-0c33', '11 GiB', '600 GiB'];
  const minutes = readyAfter('rate-300', DATA_GIB) ?? 0;

  stage.t.phase(L('Backups', 'Sao lưu'));
  stage.local('snapshot', { title: L('The first snapshot copies all written blocks', 'Snapshot đầu tiên chép mọi block đã ghi'), detail: L('Blocks that were never written are not stored, whatever the size of the volume.', 'Block chưa từng được ghi thì không được lưu, dù volume lớn cỡ nào.'), state: [chain([sunday])] });
  stage.local('snapshot', { title: L('The next ones copy what changed', 'Các snapshot sau chỉ chép phần thay đổi'), detail: L('Each snapshot can still restore the complete volume, because it refers to the blocks the earlier ones hold. Delete an old snapshot and AWS keeps every block a newer one needs.', 'Snapshot nào cũng vẫn khôi phục được trọn volume, vì nó trỏ tới các block mà những cái trước đang giữ. Xoá một snapshot cũ thì AWS vẫn giữ mọi block mà cái mới hơn cần.'), state: [chain([sunday, monday, tuesday])] });
  stage.t.phase(L('Restore', 'Khôi phục'));
  stage.hop('snapshot', 'volume', { title: L('create-volume --snapshot-id snap-0c33', 'create-volume --snapshot-id snap-0c33'), detail: L('The volume is `available` quickly and can be attached at once. Its data is still in S3.', 'Volume chuyển sang `available` rất nhanh và gắn được ngay. Dữ liệu của nó thì còn nằm trong S3.'), state: [terminal('state', 'volume', 'aws ec2 describe-volumes --query "Volumes[].State"', ['["available"]'])] });
  stage.hop('app', 'instance', { title: L('The database starts', 'Cơ sở dữ liệu khởi động'), detail: L('It opens its files without an error. The health check is green.', 'Nó mở được các file mà không báo lỗi. Health check màu xanh.') });
  stage.hop('instance', 'volume', { status: 'info', title: L('First read of a block', 'Lần đọc đầu tiên của một block'), detail: L('The block is not on the volume yet, so this read waits for S3.', 'Block này chưa có trên volume, nên lần đọc phải chờ S3.') });
  stage.hop('snapshot', 'volume', { status: 'error', title: L('One block at a time', 'Từng block một'), detail: L('Every block pays this once. An index scan that touches thousands of new blocks turns from milliseconds into a queue of downloads.', 'Block nào cũng phải trả giá này một lần. Một lần quét index chạm vào hàng nghìn block mới sẽ từ vài mili giây biến thành một hàng dài chờ tải xuống.') });
  stage.local('app', { status: 'error', title: L('Up, and too slow for customers', 'Đã chạy, nhưng quá chậm với khách hàng'), detail: say('No date for full speed exists, because nobody reads the rest on purpose. With an initialization rate of 300 MiB/s it would have been {m} minutes.', 'Không có mốc nào cho lúc đạt đủ tốc độ, vì không ai chủ động đọc phần còn lại. Với initialization rate 300 MiB/s thì đã là {m} phút.', { m: Math.round(minutes) }) });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'lazy-loading', summary: L('The restore succeeded within minutes and the recovery did not. Test the time until the application is fast again, not until the volume exists.', 'Việc restore xong trong vài phút, còn việc phục hồi thì chưa. Hãy đo thời gian tới khi ứng dụng nhanh trở lại, không phải tới khi volume tồn tại.') }, { initializedAfter: minutes });
}
