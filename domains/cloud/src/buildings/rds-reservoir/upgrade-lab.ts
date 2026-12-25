import { L, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage } from '../cost-observatory/observatory';
import { TIMES, upgradeDay, type Analyze, type Blocker, type GreenTest, type Hour, type Method, type UpgradePlan } from './upgrades';

/**
 * Lab: plan a major upgrade from PostgreSQL 14 to 17. The simulation plays the
 * week before it, the switch and the first hour after it.
 */

export const LIMITS = { outage: 120, slow: 300 } as const;

function read(config: LabConfig): UpgradePlan {
  const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
  return {
    method: pick<Method>(config.method, ['in-place', 'blue-green'], 'in-place'),
    hour: pick<Hour>(config.hour, ['evening', 'night'], 'evening'),
    freeze: config.freeze === true,
    keys: config.keys === true,
    greenTest: pick<GreenTest>(config.greenTest, ['none', 'reads', 'writes'], 'none'),
    analyze: pick<Analyze>(config.analyze, ['never', 'after', 'before'], 'never'),
  };
}

const BLOCKED: Record<Blocker, [title: LocalizedText, detail: LocalizedText]> = {
  ddl: [L('A migration on Tuesday stops the plan', 'Một migration hôm thứ ba chặn đứng kế hoạch'), L('The pipeline added a column to the blue side. DDL is not replicated, the state is Replication degraded, and switchover is blocked.', 'Pipeline đã thêm một cột ở phía blue. DDL không được sao chép, trạng thái là Replication degraded, và switchover bị chặn.')],
  'no-key': [L('One table cannot be replicated', 'Một bảng không sao chép được'), L('`audit_flags` has no primary key, so logical replication cannot carry its UPDATE and DELETE statements.', '`audit_flags` không có khoá chính, nên logical replication không chuyển được các lệnh UPDATE và DELETE của nó.')],
  conflict: [L('The test wrote to the green side', 'Bài kiểm thử đã ghi vào phía green'), L('Test orders took the same keys as real ones. The replicated rows collide with them, and the copy can no longer be trusted.', 'Các đơn thử chiếm đúng những khoá của đơn thật. Các dòng được sao chép va chạm với chúng, và bản sao không còn tin được nữa.')],
  timeout: [L('Switchover rolled back', 'Switchover bị rollback'), say('Writes stopped while green caught up with {l} seconds of changes. After {t} seconds, the default timeout, RDS gave up and returned to blue.', 'Việc ghi dừng lại trong khi green đuổi theo {l} giây thay đổi. Sau {t} giây, đúng bằng timeout mặc định, RDS bỏ cuộc và quay về blue.', { l: TIMES.lag.evening, t: TIMES.timeout })],
};

const seconds = (value: number): LocalizedText => (Number.isFinite(value) ? (value < 120 ? say('{n} s', '{n} giây', { n: value }) : say('{n} min', '{n} phút', { n: Math.round(value / 60) })) : L('no end in sight', 'chưa biết tới khi nào'));

export const upgradeLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say('PostgreSQL 17 in production, writes interrupted for at most {o} seconds, and queries at their normal speed within {s} minutes.', 'PostgreSQL 17 chạy trên production, việc ghi gián đoạn tối đa {o} giây, và truy vấn trở lại tốc độ bình thường trong {s} phút.', { o: LIMITS.outage, s: LIMITS.slow / 60 }),
  brief: say(
    '`orders-db` runs PostgreSQL 14 on RDS and has to move to 17. The tables are large but ordinary, except `audit_flags`, which has **no primary key** and is updated all day. A deployment pipeline applies schema migrations every Tuesday. Writes are heaviest in the evening. You may change six things about the plan. All durations are invented for this exercise: {i} minutes for an upgrade in place, a replication lag of {e} seconds in the evening and {n} at night, {a} minutes for `ANALYZE`.',
    '`orders-db` chạy PostgreSQL 14 trên RDS và phải chuyển lên 17. Các bảng lớn nhưng bình thường, trừ `audit_flags`, bảng **không có khoá chính** và được cập nhật cả ngày. Một pipeline triển khai chạy các migration schema vào mỗi thứ ba. Việc ghi nặng nhất vào buổi tối. Bạn được thay đổi sáu điều trong kế hoạch. Mọi khoảng thời gian đều được đặt ra cho bài tập: {i} phút cho nâng cấp tại chỗ, độ trễ replication {e} giây vào buổi tối và {n} giây ban đêm, {a} phút cho `ANALYZE`.',
    { i: TIMES.inPlace / 60, e: TIMES.lag.evening, n: TIMES.lag.night, a: TIMES.analyze / 60 },
  ),
  params: [
    { id: 'method', kind: 'select', label: L('Method', 'Cách làm'), options: [{ value: 'in-place', label: L('modify the instance to version 17', 'sửa instance sang phiên bản 17') }, { value: 'blue-green', label: L('blue/green deployment', 'blue/green deployment') }], default: 'in-place' },
    { id: 'hour', kind: 'select', label: L('When', 'Khi nào'), options: [{ value: 'evening', label: L('evening, the whole team is online', 'buổi tối, cả đội đang trực') }, { value: 'night', label: L('at night, few writes', 'ban đêm, ít lệnh ghi') }], default: 'evening' },
    { id: 'keys', kind: 'toggle', label: L('Give audit_flags a primary key first', 'Thêm khoá chính cho audit_flags trước'), default: false },
    { id: 'freeze', kind: 'toggle', label: L('Pause schema migrations until the switch', 'Tạm dừng migration schema cho tới khi chuyển'), default: false },
    { id: 'greenTest', kind: 'select', label: L('Test on the green side', 'Kiểm thử ở phía green'), options: [{ value: 'none', label: L('none, it is a copy', 'không, nó là bản sao mà') }, { value: 'reads', label: L('replay the read queries of production', 'phát lại các truy vấn đọc của production') }, { value: 'writes', label: L('make it writable and place test orders', 'mở quyền ghi và đặt đơn thử') }], default: 'none' },
    { id: 'analyze', kind: 'select', label: L('Run ANALYZE', 'Chạy ANALYZE'), options: [{ value: 'never', label: L('leave it to autovacuum', 'để autovacuum lo') }, { value: 'after', label: L('right after the switch', 'ngay sau khi chuyển') }, { value: 'before', label: L('on green, before the switch', 'trên green, trước khi chuyển') }], default: 'never' },
  ],
  simulate(config): Trace {
    const plan = read(config);
    const day = upgradeDay(plan);
    const blue = plan.method === 'blue-green';
    const good = { upgraded: day.upgraded, outage: day.outage <= LIMITS.outage, slow: day.slow <= LIMITS.slow };
    const ok = good.upgraded && good.outage && good.slow;
    const stage = observatoryStage({
      id: 'cloud-rds-upgrade-lab',
      title: L('From 14 to 17', 'Từ 14 lên 17'),
      nodes: [
        node('app', 'service', L('orders-app', 'orders-app'), L('writes all day', 'ghi cả ngày'), 0, 160),
        node('blue', 'database', blue ? L('Blue: production', 'Blue: production') : L('orders-db', 'orders-db'), 'PostgreSQL 14', 360, 160),
        node('green', 'database', blue ? L('Green: staged copy', 'Green: bản dựng sẵn') : L('orders-db, upgraded', 'orders-db, đã nâng cấp'), 'PostgreSQL 17', 740, 160),
      ],
      links: [link('app', 'blue', 'SQL'), link('blue', 'green', blue ? L('logical replication', 'logical replication') : 'pg_upgrade'), link('app', 'green', L('after the switch', 'sau khi chuyển'))],
    });
    stage.t.phase(L('The week before', 'Tuần trước đó'));
    stage.hop('app', 'blue', { title: L('Orders keep coming', 'Đơn hàng vẫn tới'), detail: L('Production stays on version 14 until the last moment.', 'Production ở lại phiên bản 14 cho tới phút cuối.') });
    if (blue) {
      const stopped = day.blocker && day.blocker !== 'timeout' ? BLOCKED[day.blocker] : undefined;
      stage.hop('blue', 'green', { status: stopped ? 'error' : 'success', title: stopped?.[0] ?? L('Green follows blue', 'Green bám theo blue'), detail: stopped?.[1] ?? L('Every change of a row arrives. Nobody else touches the green side.', 'Mọi thay đổi trên dòng đều tới nơi. Không ai khác động vào phía green.') });
      stage.local('green', { title: plan.analyze === 'before' ? L('ANALYZE has finished', 'ANALYZE đã chạy xong') : L('No statistics yet', 'Chưa có thống kê'), status: plan.analyze === 'before' ? 'success' : 'info', detail: plan.greenTest === 'none' ? L('Nobody has read from this copy, so most of its blocks are still in S3.', 'Chưa ai đọc từ bản sao này, nên phần lớn block của nó còn nằm trong S3.') : L('The replayed queries have loaded the blocks that matter.', 'Các truy vấn được phát lại đã nạp những block cần thiết.') });
    }
    stage.t.phase(plan.hour === 'evening' ? L('Evening', 'Buổi tối') : L('Night', 'Ban đêm'));
    if (!day.upgraded) {
      const [title, detail] = BLOCKED[day.blocker ?? 'timeout'];
      stage.hop('blue', 'app', { status: 'error', title: day.blocker === 'timeout' ? title : L('No switch tonight', 'Tối nay không chuyển'), detail: day.blocker === 'timeout' ? detail : L('The green environment has to be deleted and built again. Production is still on 14.', 'Môi trường green phải xoá đi dựng lại. Production vẫn ở phiên bản 14.') });
    } else {
      stage.hop('blue', 'green', { status: good.outage ? 'success' : 'error', title: say('Writes stop for {o}', 'Ngừng ghi trong {o}', { o: seconds(day.outage) }), detail: blue ? L('Blue becomes read-only, green applies the last changes, then the names and endpoints change hands.', 'Blue chuyển sang chỉ đọc, green áp dụng nốt các thay đổi cuối, rồi tên và endpoint đổi chủ.') : L('The instance shuts down for `pg_upgrade`. A Multi-AZ standby does not help, because it is upgraded at the same time.', 'Instance dừng lại để chạy `pg_upgrade`. Standby Multi-AZ không giúp gì, vì nó cũng được nâng cấp cùng lúc.') });
      stage.hop('app', 'green', { status: good.slow ? 'success' : 'error', title: good.slow ? L('Queries are as fast as yesterday', 'Truy vấn nhanh như hôm qua') : say('Slow queries: {s}', 'Truy vấn chậm: {s}', { s: seconds(day.slow) }), detail: good.slow ? L('Statistics are there and the blocks are loaded.', 'Đã có thống kê và các block đã được nạp.') : plan.analyze === 'before' ? L('The plans are right, but every block is read from S3 for the first time.', 'Các plan đều đúng, nhưng block nào cũng phải đọc từ S3 lần đầu.') : L('The planner works without statistics and chooses full scans.', 'Planner làm việc mà không có thống kê và chọn quét cả bảng.') });
    }
    stage.t.phase(undefined);
    return finish(stage, { ok, code: ok ? 'upgraded' : !day.upgraded ? `blocked-${day.blocker ?? 'unknown'}` : !good.outage ? 'long-outage' : 'slow-start', summary: ok ? L('Customers saw a short pause and nothing else.', 'Khách hàng chỉ thấy một quãng dừng ngắn, không gì khác.') : !day.upgraded ? L('Production is still on version 14.', 'Production vẫn ở phiên bản 14.') : L('The version is right. The way there hurt.', 'Phiên bản thì đúng rồi. Đường tới đó thì đau.') }, { upgraded: day.upgraded, outage: day.outage, slow: Number.isFinite(day.slow) ? day.slow : -1, blocker: day.blocker ?? 'none' });
  },
  evaluate(trace): LabCheckResult[] {
    const { facts } = trace;
    const upgraded = facts?.upgraded === true;
    const outage = Number(facts?.outage ?? 0);
    const slow = Number(facts?.slow ?? -1);
    return [
      { id: 'consistent', label: L('Replication stays healthy until the switch', 'Replication khoẻ mạnh cho tới lúc chuyển'), passed: !['ddl', 'no-key', 'conflict'].includes(String(facts?.blocker)) },
      { id: 'upgraded', label: L('Production runs version 17', 'Production chạy phiên bản 17'), passed: upgraded },
      { id: 'outage', label: say('Writes are interrupted for at most {o} seconds', 'Việc ghi gián đoạn tối đa {o} giây', { o: LIMITS.outage }), passed: upgraded && outage <= LIMITS.outage, detail: upgraded || outage > 0 ? seconds(outage) : L('no switch', 'không chuyển') },
      { id: 'speed', label: say('Queries are at normal speed within {s} minutes', 'Truy vấn đạt tốc độ bình thường trong {s} phút', { s: LIMITS.slow / 60 }), passed: upgraded && slow >= 0 && slow <= LIMITS.slow, detail: upgraded ? seconds(slow < 0 ? Number.POSITIVE_INFINITY : slow) : L('no switch', 'không chuyển') },
    ];
  },
};
