import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, usd } from '../cost-observatory/observatory';
import { count, deliver, EBS_LIMITS, IDLE_LATENCY_MS, latencyMs, volumeCost, volumeStage, whole, type InstanceName, type Load, type Volume } from './volumes';

/**
 * Challenge: a volume was grown to four times its size to make it faster, as
 * worked with gp2. On gp3 the size buys space only.
 */

type FixId = 'grow-again' | 'grow-filesystem' | 'larger-instance' | 'io2-same-iops' | 'more-iops';

interface Setup {
  volume: Volume;
  instance: InstanceName;
}

const VOLUME_ID = 'vol-0d4e7a19c2b85f360';
const BEFORE: Volume = { type: 'gp3', sizeGiB: 500, iops: 3000, mibps: 125 };
const NOW: Setup = { volume: { ...BEFORE, sizeGiB: 2000 }, instance: 'm7g.2xlarge' };
const LOAD: Load = { iops: 7000, ioKiB: 16 };
/** Requests the busy database keeps waiting at the volume. */
const OUTSTANDING = 48;
/** Blocks one order page reads, one after the other. */
const READS_PER_PAGE = 25;
const TARGET_MS = 100;

const CHANGE: Record<FixId, Setup> = {
  'grow-again': { ...NOW, volume: { ...NOW.volume, sizeGiB: 4000 } },
  // The file system already fills the partition: nothing to grow.
  'grow-filesystem': NOW,
  'larger-instance': { ...NOW, instance: 'm7g.4xlarge' },
  'io2-same-iops': { ...NOW, volume: { ...NOW.volume, type: 'io2' } },
  'more-iops': { ...NOW, volume: { ...NOW.volume, iops: 8000 } },
};

function measure({ volume, instance }: Setup) {
  const got = deliver(volume, instance, LOAD, false);
  const latency = got.limit === 'nothing' ? IDLE_LATENCY_MS : latencyMs(OUTSTANDING, got.iops);
  return { got, latency, page: latency * READS_PER_PAGE };
}

function run(fix?: FixId): Trace {
  const setup = fix ? CHANGE[fix] : NOW;
  const { got, latency, page } = measure(setup);
  const ok = page <= TARGET_MS;
  const stage = volumeStage(fix ? `cloud-ec2-slow-volume-${fix}` : 'cloud-ec2-slow-volume', L('Four times the size', 'Lớn gấp bốn lần'), setup.instance, setup.volume);
  stage.t.phase(L('Evening peak', 'Cao điểm buổi tối'));
  stage.hop('app', 'instance', { title: say('Order pages want {n} IOPS', 'Trang đơn hàng cần {n} IOPS', { n: count(LOAD.iops) }), detail: say('Requests of {k} KiB, spread over the whole table. One page reads {r} blocks one after the other.', 'Các request {k} KiB, rải khắp bảng. Mỗi trang đọc lần lượt {r} block.', { k: LOAD.ioKiB, r: READS_PER_PAGE }) });
  stage.hop('instance', 'volume', {
    status: ok ? 'success' : 'error',
    title: say('{n} IOPS delivered', 'Nhận được {n} IOPS', { n: count(got.iops) }),
    detail: ok ? L('The volume keeps up, and no queue builds.', 'Volume theo kịp, và không có hàng đợi nào dồn lại.') : say('{q} requests are waiting on average. Waiting requests divided by requests a second gives the time each one waits.', 'Trung bình có {q} request đang chờ. Lấy số request đang chờ chia cho số request mỗi giây sẽ ra thời gian mỗi request phải chờ.', { q: OUTSTANDING }),
    state: [{ id: 'latency', nodeId: 'volume', title: L('Average read', 'Một lần đọc trung bình'), rows: [{ label: 'IOPS', value: whole(got.iops) }, { label: L('Latency', 'Độ trễ'), value: `${latency.toFixed(1)} ms`, changed: true }] }],
  });
  stage.hop('volume', 'instance', { title: L('Blocks come back', 'Các block quay về'), detail: L('They are correct and complete. Nothing in any log mentions the disk.', 'Chúng đúng và đủ. Không log nào nhắc gì tới ổ đĩa.') });
  stage.hop('instance', 'app', { status: ok ? 'success' : 'error', title: say('One order page: {p} ms on disk', 'Một trang đơn hàng: {p} ms cho ổ đĩa', { p: Math.round(page) }), detail: say('The team allows {t} ms.', 'Đội cho phép {t} ms.', { t: TARGET_MS }) });
  stage.t.phase(undefined);
  return finish(stage, { ok, code: ok ? 'keeps-up' : 'queueing', summary: ok ? say('A page waits {p} ms for the disk.', 'Một trang chờ ổ đĩa {p} ms.', { p: Math.round(page) }) : say('A page waits {p} ms for the disk, exactly as long as before the volume grew.', 'Một trang chờ ổ đĩa {p} ms, đúng bằng trước khi volume được tăng dung lượng.', { p: Math.round(page) }) }, { iops: got.iops, page, limit: got.limit, cost: volumeCost(setup.volume) });
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'grow-again': say('{c} a month for storage now, and the same number of operations. On gp2 every GiB brought 3 IOPS. On gp3 the size sets only the **maximum** you may provision, and that was already far away.', 'Giờ tiền lưu trữ là {c} mỗi tháng, còn số thao tác vẫn vậy. Với gp2, mỗi GiB kèm 3 IOPS. Với gp3, dung lượng chỉ quyết định mức **tối đa** bạn được phép cấp, mà mức đó vốn đã còn rất xa.', { c: usd(volumeCost(CHANGE['grow-again'].volume)) }),
  'grow-filesystem': L('`growpart` answers NOCHANGE and the file system already has the new size. That step is needed to **use** the space, and somebody did it. It never changes the speed.', '`growpart` trả lời NOCHANGE và file system vốn đã có dung lượng mới. Bước đó cần để **dùng được** chỗ trống, và đã có người làm. Nó không bao giờ thay đổi tốc độ.'),
  'larger-instance': say('The instance now has a baseline of {n} IOPS to EBS and the volume still answers {v}. The instance was never the limit: its exceeded check was 0. You would pay double for the server and wait as long.', 'Instance giờ có baseline {n} IOPS tới EBS, còn volume vẫn trả lời {v}. Instance chưa bao giờ là giới hạn: chỉ số exceeded của nó bằng 0. Bạn trả gấp đôi tiền máy chủ mà vẫn chờ lâu như cũ.', { n: count(EBS_LIMITS['m7g.4xlarge'].baselineIops), v: count(NOW.volume.iops) }),
  'io2-same-iops': L('io2 answers a single request faster and more evenly, but it allows exactly the IOPS you provision. With the same 3,000 the queue is as long as before, on a more expensive disk.', 'io2 trả lời từng request nhanh và đều hơn, nhưng nó cho đúng số IOPS bạn cấp. Vẫn 3.000 như cũ thì hàng đợi vẫn dài như trước, chỉ là trên một ổ đĩa đắt hơn.'),
  'more-iops': say('The volume now has more operations a second than the peak needs, the queue is gone, and reads are back to the latency of an idle volume. The extra IOPS cost {c} a month.', 'Volume giờ có nhiều thao tác mỗi giây hơn mức cao điểm cần, hàng đợi biến mất, và các lần đọc trở về độ trễ của một volume rảnh. Phần IOPS thêm tốn {c} mỗi tháng.', { c: usd(volumeCost(CHANGE['more-iops'].volume) - volumeCost(NOW.volume)) }),
};

const metrics = () => measure(NOW).got;
const row = (name: string, value: string) => `${name.padEnd(38)}${value.padStart(14)}`;

export const slowVolumeChallenge: ChallengeDefinition = {
  brief: say('Order pages of `shop.example` are slow every evening. The database runs on an EC2 instance, and the disk is the suspect. Three days ago the team grew its gp3 volume from {a} to {b} GiB, "because larger EBS volumes are faster". The change went through without an error or a restart. The pages are exactly as slow as before. The load and the latency of an idle volume (1 ms) are assumptions of this exercise.', 'Trang đơn hàng của `shop.example` chậm mỗi tối. Cơ sở dữ liệu chạy trên một EC2 instance, và nghi phạm là ổ đĩa. Ba ngày trước, đội đã tăng volume gp3 của nó từ {a} lên {b} GiB, "vì volume EBS càng lớn càng nhanh". Thay đổi diễn ra suôn sẻ, không lỗi, không phải khởi động lại. Các trang vẫn chậm y như trước. Mức tải và độ trễ của một volume rảnh (1 ms) là giả định của bài tập.', { a: BEFORE.sizeGiB, b: count(NOW.volume.sizeGiB) }),
  objective: say('An order page waits at most {t} ms for the disk at the evening peak.', 'Một trang đơn hàng chờ ổ đĩa tối đa {t} ms vào cao điểm buổi tối.', { t: TARGET_MS }),
  symptom: () => run(),
  diagnostics: [
    {
      id: 'volume',
      label: L('Describe the volume', 'Xem mô tả volume'),
      command: `aws ec2 describe-volumes --volume-ids ${VOLUME_ID} --query 'Volumes[0].[VolumeType,Size,Iops,Throughput]' --output text`,
      run: () => [NOW.volume.type, NOW.volume.sizeGiB, NOW.volume.iops, NOW.volume.mibps].join('\t'),
    },
    {
      id: 'modification',
      label: L('Check the last modification', 'Kiểm tra lần thay đổi gần nhất'),
      command: `aws ec2 describe-volumes-modifications --volume-ids ${VOLUME_ID}`,
      run: () => JSON.stringify({ VolumesModifications: [{ VolumeId: VOLUME_ID, ModificationState: 'completed', Progress: 100, OriginalSize: BEFORE.sizeGiB, TargetSize: NOW.volume.sizeGiB, OriginalIops: BEFORE.iops, TargetIops: NOW.volume.iops, OriginalThroughput: BEFORE.mibps, TargetThroughput: NOW.volume.mibps }] }, null, 2),
    },
    {
      id: 'filesystem',
      label: L('Look at the partition and the file system', 'Xem partition và file system'),
      command: 'lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINT /dev/nvme1n1',
      run: () => ['NAME        SIZE FSTYPE MOUNTPOINT', `nvme1n1     ${(NOW.volume.sizeGiB / 1024).toFixed(1)}T`, `└─nvme1n1p1 ${(NOW.volume.sizeGiB / 1024).toFixed(1)}T xfs    /var/lib/pgsql`].join('\n'),
    },
    {
      id: 'volume-metrics',
      label: L('Read the volume metrics for one minute of the peak', 'Đọc metric của volume trong một phút cao điểm'),
      command: 'cloudwatch: AWS/EBS, period 60',
      run: () => {
        const got = metrics();
        return [row('VolumeAvgIOPS', whole(got.iops)), row('VolumeAvgThroughput (KiB/s)', whole(got.mibps * 1024)), row('VolumeQueueLength', OUTSTANDING.toFixed(1)), row('VolumeAvgReadLatency (ms)', measure(NOW).latency.toFixed(1)), row('VolumeIOPSExceededCheck', got.limit === 'volume-iops' ? '1' : '0'), row('VolumeThroughputExceededCheck', got.limit === 'volume-throughput' ? '1' : '0')].join('\n');
      },
    },
    {
      id: 'instance-metrics',
      label: L('Read the EBS metrics of the instance', 'Đọc metric EBS của instance'),
      command: 'cloudwatch: AWS/EC2, period 60',
      run: () => {
        const { limit } = metrics();
        return [row('InstanceEBSIOPSExceededCheck', limit === 'instance-iops' ? '1' : '0'), row('InstanceEBSThroughputExceededCheck', limit === 'instance-throughput' ? '1' : '0'), '', `${NOW.instance}: baseline ${whole(EBS_LIMITS[NOW.instance].baselineIops)} IOPS, ${whole(EBS_LIMITS[NOW.instance].baselineMbps)} Mbps`].join('\n');
      },
    },
  ],
  fixes: [
    { id: 'grow-again', label: L('Grow the volume once more, to 4,000 GiB', 'Tăng volume thêm lần nữa, lên 4.000 GiB') },
    { id: 'larger-instance', label: L('Move to an m7g.4xlarge, which has more EBS bandwidth', 'Chuyển sang m7g.4xlarge, loại có băng thông EBS lớn hơn') },
    { id: 'more-iops', label: L('Keep the size and run `modify-volume --iops 8000`', 'Giữ nguyên dung lượng và chạy `modify-volume --iops 8000`') },
    { id: 'grow-filesystem', label: L('Run `growpart` and `xfs_growfs`, the forgotten step', 'Chạy `growpart` và `xfs_growfs`, bước bị quên') },
    { id: 'io2-same-iops', label: L('Change the type to io2 and keep 3,000 IOPS', 'Đổi loại sang io2 và giữ 3.000 IOPS') },
  ],
  attempt(fixId) {
    const known = (Object.keys(CHANGE) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Three different things can hold a disk back: its operations, its throughput, and the instance. CloudWatch has one check for each. Which one says 1?', 'Có ba thứ khác nhau có thể kìm một ổ đĩa: số thao tác, throughput, và instance. CloudWatch có một chỉ số kiểm tra cho mỗi thứ. Cái nào bằng 1?'),
    L('Compare the original and the target values of the modification. One pair changed, two pairs did not.', 'So sánh giá trị gốc và giá trị đích của lần thay đổi. Một cặp đã đổi, hai cặp thì không.'),
    L('gp3 separates size from speed. The volume has had the included 3,000 IOPS all along, and the peak asks for more than twice that.', 'gp3 tách dung lượng khỏi tốc độ. Từ đầu tới giờ volume chỉ có 3.000 IOPS kèm sẵn, còn cao điểm cần hơn gấp đôi số đó.'),
  ],
  solution: say(
    'The rule "larger is faster" comes from gp2, which gives 3 IOPS per GiB. gp3 gives every volume 3,000 IOPS and 125 MiB/s, whatever its size, and sells more of each separately. The team bought space, and `TargetIops` still said {i}. Provisioning 8,000 IOPS removes the queue without downtime; the performance change can take from minutes to hours to complete. The new size stays: an EBS volume can grow but not shrink, so the extra {g} GiB are on the bill until the data moves to a new volume. Check which limit is reached before buying any of them.',
    'Quy tắc "càng lớn càng nhanh" là của gp2, loại cho 3 IOPS trên mỗi GiB. gp3 cho mọi volume 3.000 IOPS và 125 MiB/s, dù lớn hay nhỏ, và bán riêng phần thêm của từng thứ. Đội đã mua chỗ chứa, còn `TargetIops` vẫn là {i}. Cấp 8.000 IOPS làm hàng đợi biến mất mà không phải dừng máy; thay đổi về hiệu năng có thể mất từ vài phút tới vài giờ mới xong. Dung lượng mới thì ở lại: EBS volume chỉ tăng được chứ không giảm được, nên {g} GiB thừa còn nằm trên hoá đơn cho tới khi dữ liệu chuyển sang volume mới. Hãy xem giới hạn nào đang bị chạm tới trước khi mua thêm bất cứ thứ gì.',
    { i: count(NOW.volume.iops), g: count(NOW.volume.sizeGiB - BEFORE.sizeGiB) },
  ),
};
