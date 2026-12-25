import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, usd } from '../cost-observatory/observatory';
import { count, deliver, EBS_LIMITS, instanceCost, LIMIT_NAME, minutesToRead, needsBurst, readyAfter, recoveryCost, volumeCost, volumeError, volumeStage, whole, type InstanceName, type Load, type Recovery, type Volume, type VolumeType } from './volumes';

/**
 * Lab: size the disk and the instance of a database for its day, its night and
 * its worst day, within a budget. The five needs pull in different directions.
 */

export const NEEDS = { dataGiB: 600, maxFill: 0.8, dayIops: 6000, dayKiB: 16, dayHours: 4, nightMinutes: 60, recoverMinutes: 60, budget: 260 } as const;

const DAY: Load = { iops: NEEDS.dayIops, ioKiB: NEEDS.dayKiB };

interface Choice {
  volume: Volume;
  instance: InstanceName;
  recovery: Recovery;
}

function read(config: LabConfig): Choice {
  const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
  return {
    volume: { type: pick<VolumeType>(config.type, ['gp3', 'io2', 'st1'], 'gp3'), sizeGiB: Number(config.size), iops: Number(config.iops), mibps: Number(config.throughput) },
    instance: pick<InstanceName>(config.instance, ['m7g.large', 'm7g.xlarge', 'm7g.2xlarge'], 'm7g.large'),
    recovery: pick<Recovery>(config.recovery, ['lazy', 'rate-100', 'rate-300', 'fast-restore'], 'lazy'),
  };
}

export const volumeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say('All {n} IOPS for four hours a day, the nightly export within {m} minutes, room to grow, full speed within {r} minutes of a restore, for at most {b} a month.', 'Đủ {n} IOPS suốt bốn giờ mỗi ngày, xuất dữ liệu đêm trong {m} phút, còn chỗ để lớn, đạt đủ tốc độ trong {r} phút sau khi khôi phục, với tối đa {b} mỗi tháng.', { n: count(NEEDS.dayIops), m: NEEDS.nightMinutes, r: NEEDS.recoverMinutes, b: usd(NEEDS.budget) }),
  brief: say(
    '`orders-db` is a PostgreSQL server on one EC2 instance. It holds **{d} GiB**. For four hours a day it makes **{n} random reads and writes a second** of 16 KiB. At night an export reads everything once, in order, 256 KiB at a time. If the instance or its volume is lost, you build a new one from the last snapshot. Someone chose the smallest instance and "a really big disk, to be safe". The needs and the budget are invented for this exercise; limits and prices are the published ones for eu-west-1 at the time of writing. The charge for an initialization rate, which is due only when you really restore, is not part of the monthly total.',
    '`orders-db` là một máy chủ PostgreSQL trên một EC2 instance. Nó chứa **{d} GiB**. Bốn giờ mỗi ngày, nó thực hiện **{n} lượt đọc ghi ngẫu nhiên mỗi giây**, mỗi lượt 16 KiB. Ban đêm, một job xuất dữ liệu đọc tất cả một lần, tuần tự, mỗi lần 256 KiB. Nếu mất instance hoặc volume, bạn dựng cái mới từ snapshot gần nhất. Ai đó đã chọn instance nhỏ nhất cùng "một ổ đĩa thật lớn cho chắc". Các yêu cầu và ngân sách được đặt ra cho bài tập; giới hạn và giá là con số công bố cho eu-west-1 tại thời điểm viết. Phí của initialization rate, chỉ phát sinh khi bạn thật sự khôi phục, không nằm trong tổng hằng tháng.',
    { d: NEEDS.dataGiB, n: count(NEEDS.dayIops) },
  ),
  params: [
    { id: 'type', kind: 'select', label: L('Volume type', 'Loại volume'), options: [{ value: 'gp3', label: L('gp3, general purpose SSD', 'gp3, SSD đa dụng') }, { value: 'io2', label: L('io2, provisioned IOPS SSD', 'io2, SSD cấp sẵn IOPS') }, { value: 'st1', label: L('st1, throughput HDD', 'st1, HDD thiên về throughput') }], default: 'gp3' },
    { id: 'size', kind: 'number', label: L('Size', 'Dung lượng'), min: 600, max: 4000, step: 100, unit: 'GiB', default: 2000 },
    { id: 'iops', kind: 'number', label: L('Provisioned IOPS (gp3, io2)', 'IOPS được cấp (gp3, io2)'), min: 3000, max: 20_000, step: 1000, default: 3000 },
    { id: 'throughput', kind: 'number', label: L('Provisioned throughput (gp3)', 'Throughput được cấp (gp3)'), min: 125, max: 2000, step: 125, unit: 'MiB/s', default: 125 },
    { id: 'instance', kind: 'select', label: L('Instance type', 'Loại instance'), options: (['m7g.large', 'm7g.xlarge', 'm7g.2xlarge'] as const).map((name) => ({ value: name, label: say('{n}, baseline {m} Mbps and {i} IOPS to EBS', '{n}, baseline {m} Mbps và {i} IOPS tới EBS', { n: name, m: count(EBS_LIMITS[name].baselineMbps), i: count(EBS_LIMITS[name].baselineIops) }) })), default: 'm7g.large' },
    {
      id: 'recovery',
      kind: 'select',
      label: L('New volume from a snapshot', 'Volume mới từ snapshot'),
      options: [
        { value: 'lazy', label: L('create it and let reads load the blocks', 'cứ tạo, để các lần đọc tự nạp block') },
        { value: 'rate-100', label: L('initialization rate of 100 MiB/s', 'initialization rate 100 MiB/s') },
        { value: 'rate-300', label: L('initialization rate of 300 MiB/s', 'initialization rate 300 MiB/s') },
        { value: 'fast-restore', label: L('fast snapshot restore, always enabled in one AZ', 'fast snapshot restore, luôn bật ở một AZ') },
      ],
      default: 'lazy',
    },
  ],
  simulate(config): Trace {
    const { volume, instance, recovery } = read(config);
    const refused = volumeError(volume);
    const stage = volumeStage('cloud-ec2-volume-lab', L('A day, a night and a bad day', 'Một ngày, một đêm và một ngày xấu trời'), instance, volume);
    if (refused) {
      stage.local('volume', { status: 'error', title: L('EC2 refuses the volume', 'EC2 từ chối volume này'), detail: say('{r}.', '{r}.', { r: refused }) });
      return finish(stage, { ok: false, code: 'refused', summary: refused }, { refused: true });
    }
    const sustained = deliver(volume, instance, DAY, false);
    const dayServed = sustained.iops >= NEEDS.dayIops;
    // A day that already needs the burst leaves none for the night.
    const burst = needsBurst(volume, instance, DAY);
    const night = burst ? (NEEDS.dataGiB * 1024) / deliver(volume, instance, { iops: Number.POSITIVE_INFINITY, ioKiB: 256 }, false).mibps / 60 : minutesToRead(volume, instance, NEEDS.dataGiB, 256);
    const ready = readyAfter(recovery, NEEDS.dataGiB);
    const fill = NEEDS.dataGiB / volume.sizeGiB;
    const cost = volumeCost(volume) + instanceCost(instance) + recoveryCost(recovery);
    const good = { day: dayServed, night: night <= NEEDS.nightMinutes, room: fill <= NEEDS.maxFill, recover: ready !== undefined && ready <= NEEDS.recoverMinutes, cost: cost <= NEEDS.budget };
    const ok = Object.values(good).every(Boolean);

    stage.t.phase(L('Day', 'Ban ngày'));
    stage.hop('app', 'instance', { title: say('{n} requests of 16 KiB a second', '{n} request 16 KiB mỗi giây', { n: count(NEEDS.dayIops) }), detail: L('Checkout is busy for four hours.', 'Checkout bận suốt bốn giờ.') });
    stage.hop('instance', 'volume', {
      status: good.day ? 'success' : 'error',
      title: say('{n} IOPS sustained', 'Duy trì {n} IOPS', { n: count(sustained.iops) }),
      detail: good.day ? L('The whole load fits, without the instance spending its burst.', 'Toàn bộ tải đều lọt, và instance không phải tiêu tới burst.') : say('Held back by {l}. The rest waits in a queue, and latency grows with it.', 'Bị giới hạn bởi {l}. Phần còn lại xếp hàng chờ, và độ trễ tăng theo.', { l: LIMIT_NAME[sustained.limit] }),
      state: [{ id: 'day', nodeId: 'instance', title: L('Peak hours', 'Giờ cao điểm'), rows: [{ label: L('Asked for', 'Yêu cầu'), value: `${whole(NEEDS.dayIops)} IOPS` }, { label: L('Sustained', 'Duy trì được'), value: `${whole(sustained.iops)} IOPS` }, { label: L('Held back by', 'Bị giới hạn bởi'), value: LIMIT_NAME[sustained.limit] }] }],
    });
    stage.t.phase(L('Night', 'Ban đêm'));
    stage.hop('instance', 'volume', { status: good.night ? 'success' : 'error', title: say('Export finished after {m} minutes', 'Xuất xong sau {m} phút', { m: Math.round(night) }), detail: burst ? L('The peak hours already used up the burst of the instance, so the export runs at the baseline.', 'Giờ cao điểm đã tiêu hết burst của instance, nên job chạy ở mức baseline.') : L('The first 30 minutes may use the burst of the instance, the rest runs at its baseline.', '30 phút đầu được dùng burst của instance, phần còn lại chạy ở baseline.') });
    stage.t.phase(L('Restore', 'Khôi phục'));
    stage.hop('snapshot', 'volume', { status: good.recover ? 'success' : 'error', title: ready === undefined ? L('Full speed: nobody can say when', 'Đủ tốc độ: không ai nói được khi nào') : say('Full speed after {m} minutes', 'Đủ tốc độ sau {m} phút', { m: Math.round(ready) }), detail: ready === undefined ? L('Blocks come from S3 only when something reads them. The coldest customer pays for the last one.', 'Block chỉ được lấy từ S3 khi có thứ gì đó đọc tới. Vị khách xui nhất phải chờ block cuối cùng.') : L('After that no read has to wait for S3.', 'Sau mốc đó không lần đọc nào phải chờ S3 nữa.') });
    stage.t.phase(L('Bill', 'Hoá đơn'));
    stage.local('volume', {
      status: good.cost && good.room ? 'success' : 'error',
      title: say('{c} a month', '{c} mỗi tháng', { c: usd(cost) }),
      detail: say('The volume is {f} % full on the first day.', 'Volume đầy {f} % ngay ngày đầu.', { f: Math.round(fill * 100) }),
      state: [{ id: 'bill', nodeId: 'volume', title: L('Monthly list price', 'Giá niêm yết hằng tháng'), columns: [L('Part', 'Phần'), 'USD'], rows: [['Volume', usd(volumeCost(volume))], ['Instance', usd(instanceCost(instance))], ['Fast snapshot restore', usd(recoveryCost(recovery))], [L('Total', 'Tổng'), usd(cost)]] }],
    });
    stage.t.phase(undefined);
    return finish(stage, { ok, code: ok ? 'fits' : !good.day ? 'day-too-slow' : !good.night ? 'night-too-slow' : !good.recover ? 'recovery-too-slow' : !good.room ? 'no-room' : 'too-expensive', summary: ok ? L('Fast enough by day and by night, quick to recover, and within budget.', 'Đủ nhanh cả ngày lẫn đêm, phục hồi nhanh, và trong ngân sách.') : L('At least one of the five needs is not met.', 'Ít nhất một trong năm yêu cầu chưa được đáp ứng.') }, { refused: false, dayIops: sustained.iops, night, ready: ready ?? -1, fill, cost });
  },
  evaluate(trace): LabCheckResult[] {
    const { facts } = trace;
    const accepted = facts?.refused === false;
    const value = (name: string) => Number(facts?.[name] ?? Number.NaN);
    const check = (id: string, label: LabCheckResult['label'], passed: boolean, detail: LabCheckResult['label']): LabCheckResult => ({ id, label, passed: accepted && passed, detail: accepted ? detail : L('EC2 refused the volume', 'EC2 từ chối volume') });
    return [
      check('day', say('{n} IOPS for the whole peak', '{n} IOPS trong cả giờ cao điểm', { n: count(NEEDS.dayIops) }), value('dayIops') >= NEEDS.dayIops, say('{n} sustained', 'duy trì {n}', { n: count(value('dayIops')) })),
      check('night', say('The export takes at most {m} minutes', 'Job xuất mất tối đa {m} phút', { m: NEEDS.nightMinutes }), value('night') <= NEEDS.nightMinutes, say('{m} minutes', '{m} phút', { m: Math.round(value('night')) })),
      check('recover', say('A restored volume is at full speed within {m} minutes', 'Volume khôi phục đạt đủ tốc độ trong {m} phút', { m: NEEDS.recoverMinutes }), value('ready') >= 0 && value('ready') <= NEEDS.recoverMinutes, value('ready') < 0 ? L('no date', 'không có mốc') : say('{m} minutes', '{m} phút', { m: Math.round(value('ready')) })),
      check('room', L('At most 80 % of the volume is used', 'Dùng tối đa 80 % volume'), value('fill') <= NEEDS.maxFill, say('{f} %', '{f} %', { f: Math.round(value('fill') * 100) })),
      check('budget', say('At most {b} a month', 'Tối đa {b} mỗi tháng', { b: usd(NEEDS.budget) }), value('cost') <= NEEDS.budget, L(usd(value('cost')), usd(value('cost')))),
    ];
  },
};
