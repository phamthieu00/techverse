import { L } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage } from '../cost-observatory/observatory';
import { COPY_REGION, INVOICES, replicate, survivesAdmin, visibleAfterMassDelete, type Backfill, type KmsSetup, type LockMode, type Protection } from './copies';

/**
 * Lab: a second copy of the invoices that is complete, on time, and survives
 * both a mistake and an attacker, and that can still be deleted one day.
 */

export const RULES = { keepDays: 365, eraseBy: 400, copyMinutes: 15 } as const;

const TOTAL = INVOICES.existing + INVOICES.daily;
const number = (value: number) => L(value.toLocaleString('en-US'), value.toLocaleString('en-US').replaceAll(',', '.'));

function read(config: LabConfig): Protection {
  const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
  return {
    backfill: pick<Backfill>(config.backfill, ['none', 'new-rule', 'batch'], 'none'),
    kms: pick<KmsSetup>(config.kms, ['skip', 'source-key', 'replica-key'], 'skip'),
    deleteMarkers: config.deleteMarkers === true,
    timeControl: config.timeControl === true,
    lock: pick<LockMode>(config.lock, ['none', 'governance', 'compliance'], 'none'),
    lockDays: Number(config.lockDays),
  };
}

export const secondVaultLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: say('All {n} invoices in the second bucket, each new one within {m} minutes, still there after an accident and after an attack, for at least {k} days and erasable by day {e}.', 'Đủ {n} hoá đơn trong bucket thứ hai, mỗi hoá đơn mới tới trong {m} phút, vẫn còn đó sau một tai nạn và sau một vụ tấn công, giữ ít nhất {k} ngày và xoá được vào ngày {e}.', { n: number(TOTAL), m: RULES.copyMinutes, k: RULES.keepDays, e: RULES.eraseBy }),
  brief: say(
    'The invoices of `shop.example` live in one versioned bucket in eu-west-1. You add a live replication rule to a bucket in {r}. The bucket already holds **{x} invoices**. Tomorrow brings **{d}** more, and {k} of those are encrypted with a KMS key. Then two bad things happen: a script deletes every invoice by name in the source, and later somebody with stolen administrator credentials deletes every **version** they can, in both buckets. The auditor wants each invoice kept for {a} days. The privacy team must be able to erase it by day {e}. The counts and the deadlines are invented for this exercise.',
    'Hoá đơn của `shop.example` nằm trong một bucket có versioning ở eu-west-1. Bạn thêm một quy tắc replication trực tiếp sang bucket ở {r}. Bucket đã có sẵn **{x} hoá đơn**. Ngày mai có thêm **{d}**, trong đó {k} cái được mã hoá bằng KMS key. Rồi hai chuyện xấu xảy ra: một script xoá mọi hoá đơn theo tên ở bucket nguồn, và sau đó một kẻ dùng thông tin quản trị viên đánh cắp xoá mọi **version** có thể, ở cả hai bucket. Kiểm toán viên muốn mỗi hoá đơn được giữ {a} ngày. Đội phụ trách quyền riêng tư phải xoá được nó vào ngày {e}. Số lượng và thời hạn được đặt ra cho bài tập.',
    { r: COPY_REGION, x: number(INVOICES.existing), d: number(INVOICES.daily), k: INVOICES.dailyKms, a: RULES.keepDays, e: RULES.eraseBy },
  ),
  params: [
    { id: 'backfill', kind: 'select', label: L('Invoices that already exist', 'Các hoá đơn đã có'), options: [{ value: 'none', label: L('the rule will pick them up', 'quy tắc sẽ tự lo') }, { value: 'new-rule', label: L('delete the rule and create it again', 'xoá quy tắc rồi tạo lại') }, { value: 'batch', label: L('run an S3 Batch Replication job', 'chạy một job S3 Batch Replication') }], default: 'none' },
    { id: 'kms', kind: 'select', label: L('Objects under SSE-KMS', 'Object dùng SSE-KMS'), options: [{ value: 'skip', label: L('no extra setting', 'không cấu hình gì thêm') }, { value: 'source-key', label: L('replicate them, with the ARN of the eu-west-1 key', 'có sao chép, dùng ARN của key ở eu-west-1') }, { value: 'replica-key', label: say('replicate them, with a key in {r} that the role may use', 'có sao chép, dùng một key ở {r} mà role được phép dùng', { r: COPY_REGION }) }], default: 'skip' },
    { id: 'deleteMarkers', kind: 'toggle', label: L('Replicate delete markers', 'Sao chép delete marker'), default: true },
    { id: 'timeControl', kind: 'toggle', label: L('Replication Time Control', 'Replication Time Control'), default: false },
    { id: 'lock', kind: 'select', label: L('Object Lock default on the copy', 'Object Lock mặc định ở bản sao'), options: [{ value: 'none', label: L('off', 'tắt') }, { value: 'governance', label: L('governance mode', 'chế độ governance') }, { value: 'compliance', label: L('compliance mode', 'chế độ compliance') }], default: 'none' },
    { id: 'lockDays', kind: 'number', label: L('Default retention', 'Thời hạn giữ mặc định'), min: 5, max: 3650, step: 5, unit: 'days', default: 30 },
  ],
  simulate(config): Trace {
    const setup = read(config);
    const copy = replicate(setup);
    const copied = copy.existing + copy.plain + copy.kms;
    const visible = visibleAfterMassDelete(setup, copy);
    const locked = setup.lock !== 'none';
    const survives = survivesAdmin(setup);
    const keptDays = survives ? setup.lockDays : 0;
    const good = { complete: copied === TOTAL, onTime: setup.timeControl, accident: visible > 0 && visible === copied, attack: survives, kept: keptDays >= RULES.keepDays, erasable: !locked || setup.lockDays <= RULES.eraseBy };
    const ok = Object.values(good).every(Boolean);
    const stage = observatoryStage({
      id: 'cloud-s3-second-vault',
      title: L('A second vault', 'Hầm chứa thứ hai'),
      nodes: [
        node('actor', 'user', L('Who is calling', 'Ai đang gọi'), L('app, script, attacker', 'ứng dụng, script, kẻ tấn công'), 0, 160),
        node('source', 'storage', L('Invoices', 'Hoá đơn'), 'eu-west-1', 360, 160),
        node('copy', 'storage', L('Second copy', 'Bản sao thứ hai'), COPY_REGION, 740, 160),
      ],
      links: [link('actor', 'source', 'S3 API'), link('source', 'copy', L('replication rule', 'quy tắc replication')), link('actor', 'copy', 'S3 API')],
    });
    const panel = { id: 'copy', nodeId: 'copy', title: L('In the copy', 'Trong bản sao'), columns: [L('Invoices', 'Hoá đơn'), L('Expected', 'Cần có'), L('Copied', 'Đã chép')], rows: [[L('from before the rule', 'có trước quy tắc'), String(INVOICES.existing), String(copy.existing)], [L('new', 'mới'), String(INVOICES.daily - INVOICES.dailyKms), String(copy.plain)], [L('new, SSE-KMS', 'mới, SSE-KMS'), String(INVOICES.dailyKms), String(copy.kms)]] };

    stage.t.phase(L('Copy', 'Sao chép'));
    stage.hop('actor', 'source', { title: say('{d} new invoices', '{d} hoá đơn mới', { d: number(INVOICES.daily) }), detail: L('Written by orders-app during the day.', 'Do orders-app ghi trong ngày.') });
    stage.hop('source', 'copy', { status: good.complete ? 'success' : 'error', title: say('{c} of {t} are in the copy', '{c} trên {t} đã có trong bản sao', { c: number(copied), t: number(TOTAL) }), detail: setup.kms === 'source-key' ? L('The encrypted ones fail: a replica needs a key in the Region of its own bucket.', 'Các object mã hoá bị lỗi: bản sao cần một key ở Region của chính bucket chứa nó.') : L('A live rule sees only what is written after it exists, and skips SSE-KMS unless told otherwise.', 'Quy tắc trực tiếp chỉ thấy những gì được ghi sau khi nó tồn tại, và bỏ qua SSE-KMS nếu không được dặn.'), state: [panel] });
    stage.local('copy', { status: good.onTime ? 'success' : 'info', title: good.onTime ? L('Late objects raise an event', 'Object trễ sẽ phát sự kiện') : L('Usually fast, never promised', 'Thường nhanh, không ai hứa'), detail: good.onTime ? L('Replication Time Control comes with a service level of 99.9 % within 15 minutes, and reports what misses it.', 'Replication Time Control đi kèm cam kết dịch vụ 99,9 % trong 15 phút, và báo lại những gì bị trễ.') : L('Without Time Control there is no deadline, and no metric that tells you about a missed one.', 'Không có Time Control thì không có thời hạn, và cũng không có metric nào báo khi trễ hạn.') });
    stage.t.phase(L('An accident', 'Một tai nạn'));
    stage.hop('actor', 'source', { status: 'error', title: L('A script deletes every invoice by name', 'Một script xoá mọi hoá đơn theo tên'), detail: L('Each one gets a delete marker in the source.', 'Mỗi cái nhận một delete marker ở bucket nguồn.') });
    stage.hop('source', 'copy', { status: good.accident ? 'success' : 'error', title: say('{v} still readable in the copy', '{v} vẫn đọc được trong bản sao', { v: number(visible) }), detail: setup.deleteMarkers ? L('The markers were replicated too. The mistake arrived in the backup within minutes.', 'Các marker cũng được sao chép. Sai lầm tới bản sao lưu chỉ sau vài phút.') : L('The markers stayed in the source.', 'Các marker ở lại bucket nguồn.') });
    stage.t.phase(L('An attack', 'Một vụ tấn công'));
    stage.hop('actor', 'copy', { status: survives ? 'success' : 'error', title: survives ? L('403 for every version', '403 cho mọi version') : L('Every version deleted', 'Mọi version bị xoá'), detail: survives ? L('Compliance mode answers an administrator like everybody else.', 'Chế độ compliance trả lời quản trị viên như trả lời mọi người khác.') : setup.lock === 'governance' ? L('An administrator holds `s3:BypassGovernanceRetention`, and the attacker sends the header.', 'Quản trị viên có quyền `s3:BypassGovernanceRetention`, và kẻ tấn công gửi kèm header.') : L('Versioning keeps old versions until somebody names them in a delete.', 'Versioning giữ các version cũ cho tới khi có người gọi đích danh chúng để xoá.') });
    stage.t.phase(say('Day {e}', 'Ngày {e}', { e: RULES.eraseBy }));
    stage.hop('actor', 'copy', { status: good.erasable ? 'success' : 'error', title: good.erasable ? L('The erasure request can be met', 'Đáp ứng được yêu cầu xoá') : say('Locked until day {d}', 'Bị khoá tới ngày {d}', { d: number(setup.lockDays) }), detail: good.erasable ? L('No retention stands in the way any more.', 'Không còn thời hạn giữ nào cản đường.') : L('In compliance mode nobody can shorten this, the root user included. In governance mode every erasure needs a bypass.', 'Ở chế độ compliance, không ai rút ngắn được, kể cả root user. Ở chế độ governance, mỗi lần xoá đều phải dùng quyền vượt khoá.') });
    stage.t.phase(undefined);
    return finish(stage, { ok, code: ok ? 'protected' : !good.complete ? 'incomplete' : !good.accident ? 'accident-replicated' : !good.attack ? 'versions-deleted' : !good.kept ? 'too-short' : !good.erasable ? 'too-long' : 'no-deadline', summary: ok ? L('The copy is complete, on time, and out of reach until its date.', 'Bản sao đầy đủ, đúng hạn, và nằm ngoài tầm với cho tới ngày của nó.') : L('The second copy does not do its whole job yet.', 'Bản sao thứ hai chưa làm trọn việc của mình.') }, { copied, visible, onTime: good.onTime, survives, keptDays, lockedDays: locked ? setup.lockDays : 0 });
  },
  evaluate(trace): LabCheckResult[] {
    const { facts } = trace;
    const value = (name: string) => Number(facts?.[name] ?? 0);
    return [
      { id: 'complete', label: L('Every invoice is in the copy, old, new and encrypted', 'Mọi hoá đơn đều có trong bản sao, cả cũ, mới và mã hoá'), passed: value('copied') === TOTAL, detail: say('{c} of {t}', '{c} trên {t}', { c: number(value('copied')), t: number(TOTAL) }) },
      { id: 'on-time', label: say('Copies have a deadline of {m} minutes, and misses are reported', 'Việc sao chép có thời hạn {m} phút, và trễ thì được báo', { m: RULES.copyMinutes }), passed: facts?.onTime === true },
      { id: 'accident', label: L('A mass delete in the source leaves the copy readable', 'Xoá hàng loạt ở nguồn mà bản sao vẫn đọc được'), passed: value('visible') > 0 && value('visible') === value('copied'), detail: say('{v} readable', 'đọc được {v}', { v: number(value('visible')) }) },
      { id: 'attack', label: L('Stolen administrator credentials cannot delete a version', 'Thông tin quản trị viên bị đánh cắp không xoá được version nào'), passed: facts?.survives === true },
      { id: 'kept', label: say('Every copy is protected for {k} days', 'Mỗi bản sao được bảo vệ {k} ngày', { k: RULES.keepDays }), passed: value('keptDays') >= RULES.keepDays, detail: say('{d} days', '{d} ngày', { d: number(value('keptDays')) }) },
      { id: 'erasable', label: say('It can be erased by day {e}', 'Xoá được vào ngày {e}', { e: RULES.eraseBy }), passed: value('lockedDays') <= RULES.eraseBy },
    ];
  },
};
