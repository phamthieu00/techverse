import { L, same } from '@techverse/i18n';
import type { LabCheckResult, LabConfig, LabDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { CLASSES, finish, gb, lifecycleError, lifecycleJson, lifeOfALog, LOG_BUCKET, monthlyBill, fastReads, terminalPanel, usd, vaultStage, WORKLOAD, type Bill, type LifecycleRule, type StorageClass } from './vault';

/**
 * Lab: write the one lifecycle rule of a versioned log bucket so that logs
 * are kept for a year, stay readable in milliseconds for 90 days, are really
 * gone (versions included) by day 400, leave no abandoned multipart parts
 * behind, and the monthly bill settles under budget.
 */

type Target = Exclude<StorageClass, 'STANDARD'>;
const TARGETS: Target[] = ['STANDARD_IA', 'GLACIER_IR', 'GLACIER', 'DEEP_ARCHIVE'];

function read(config: LabConfig): LifecycleRule {
  const number = (value: unknown, fallback: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.round(value))) : fallback);
  const target = TARGETS.find((id) => id === config.transitionClass);
  return {
    ...(target ? { transitionClass: target } : {}),
    transitionDays: number(config.transitionDays, 30, 730),
    expirationDays: number(config.expirationDays, 0, 730),
    noncurrentDays: number(config.noncurrentDays, 0, 365),
    abortDays: number(config.abortDays, 0, 365),
  };
}

const STEADY_DAY = 730;
const YEAR_DAY = 360;

function billPanel(id: string, month: number, bill: Bill): StatePanel {
  return {
    id,
    nodeId: 'billing',
    title: say('S3 bill for {bucket}, month {m}', 'Hoá đơn S3 của {bucket}, tháng {m}', { bucket: LOG_BUCKET, m: month }),
    columns: [L('Line item', 'Khoản mục'), L('USD / month', 'USD / tháng')],
    rows: [...bill.lines.map((line) => [line.label, usd(line.usd)]), [L('Total', 'Tổng'), usd(bill.total)]],
  };
}

export const lifecycleLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `Logs are kept 365 days, readable with a plain GET for 90, gone with every version by day ${WORKLOAD.purgeBy}, no multipart parts are left behind, and the bill settles under ${usd(WORKLOAD.budget)} a month.`,
    `Log được giữ 365 ngày, đọc được bằng một GET bình thường trong 90 ngày, biến mất cùng mọi version trước ngày ${WORKLOAD.purgeBy}, không còn part multipart nào bị bỏ lại, và hoá đơn ổn định dưới ${usd(WORKLOAD.budget)} mỗi tháng.`,
  ),
  brief: L(
    `The bucket \`${LOG_BUCKET}\` is **versioned** because the audit team asked for it, and has no lifecycle rule. Every day the log shipper writes ${WORKLOAD.gbPerDay} GB under \`logs/\` in ${WORKLOAD.objectsPerDay.toLocaleString('en-US')} objects of about 4 MB. It re-uploads ${WORKLOAD.overwriteGbPerDay} GB of them under the same keys, and each re-upload leaves a noncurrent version behind. When it restarts mid-upload it abandons about ${WORKLOAD.abandonedGbPerDay} GB of multipart parts a day. Dashboards read the last ${WORKLOAD.hotDays} days heavily (${WORKLOAD.hotReadGbPerDay} GB a day); incident reviews read ${WORKLOAD.warmReadGbPerDay} GB a day of logs between ${WORKLOAD.hotDays} and ${WORKLOAD.warmUntil} days old and cannot wait for a restore. Compliance says: keep every log at least ${WORKLOAD.retainDays} days, and make sure it is gone by day ${WORKLOAD.purgeBy}. Write the bucket's single lifecycle rule. A value of 0 days leaves that action out. Each run plays two years of the rule and shows the bill in month 12 and month 24.`,
    `Bucket \`${LOG_BUCKET}\` có **versioning** vì đội audit yêu cầu, và chưa có lifecycle rule nào. Mỗi ngày log shipper ghi ${WORKLOAD.gbPerDay} GB vào \`logs/\` thành ${WORKLOAD.objectsPerDay.toLocaleString('en-US')} object khoảng 4 MB. Nó tải lại ${WORKLOAD.overwriteGbPerDay} GB trong số đó dưới cùng key, và mỗi lần tải lại để lại một version noncurrent. Khi khởi động lại giữa chừng, nó bỏ dở khoảng ${WORKLOAD.abandonedGbPerDay} GB part multipart mỗi ngày. Dashboard đọc nhiều ${WORKLOAD.hotDays} ngày gần nhất (${WORKLOAD.hotReadGbPerDay} GB mỗi ngày); các buổi điều tra sự cố đọc ${WORKLOAD.warmReadGbPerDay} GB mỗi ngày từ log có tuổi ${WORKLOAD.hotDays} tới ${WORKLOAD.warmUntil} ngày và không thể chờ restore. Bộ phận compliance yêu cầu: giữ mọi log ít nhất ${WORKLOAD.retainDays} ngày, và bảo đảm nó biến mất trước ngày ${WORKLOAD.purgeBy}. Hãy viết lifecycle rule duy nhất của bucket. Giá trị 0 ngày nghĩa là bỏ action đó ra. Mỗi lần chạy phát lại hai năm của rule và cho xem hoá đơn ở tháng 12 và tháng 24.`,
  ),
  params: [
    {
      id: 'transitionClass',
      kind: 'select',
      label: L('Transition current versions to', 'Chuyển version hiện hành sang'),
      options: [
        { value: 'none', label: L('no transition: stay in STANDARD', 'không chuyển: ở lại STANDARD') },
        ...TARGETS.map((id) => ({ value: id, label: say('{id}: {price} USD/GB-month, minimum {min} days', '{id}: {price} USD/GB-tháng, tối thiểu {min} ngày', { id, price: CLASSES[id].price, min: CLASSES[id].minDays }) })),
      ],
      default: 'none',
    },
    { id: 'transitionDays', kind: 'number', label: L('Transition after', 'Chuyển lớp sau'), min: 0, max: 730, step: 1, unit: 'days', default: 30 },
    { id: 'expirationDays', kind: 'number', label: L('Expiration: current versions after (0 = off)', 'Expiration: version hiện hành sau (0 = tắt)'), min: 0, max: 730, step: 1, unit: 'days', default: 0 },
    { id: 'noncurrentDays', kind: 'number', label: L('NoncurrentVersionExpiration: NoncurrentDays (0 = off)', 'NoncurrentVersionExpiration: NoncurrentDays (0 = tắt)'), min: 0, max: 365, step: 1, unit: 'days', default: 0 },
    { id: 'abortDays', kind: 'number', label: L('AbortIncompleteMultipartUpload: DaysAfterInitiation (0 = off)', 'AbortIncompleteMultipartUpload: DaysAfterInitiation (0 = tắt)'), min: 0, max: 365, step: 1, unit: 'days', default: 0 },
  ],
  simulate(config): Trace {
    const rule = read(config);
    const stage = vaultStage({ id: 'cloud-s3-lifecycle-lab', title: L('Two years of one lifecycle rule', 'Hai năm của một lifecycle rule'), nodes: ['shipper', 's3', 'lifecycle', 'billing'], bucket: LOG_BUCKET });
    const command = `aws s3api put-bucket-lifecycle-configuration --bucket ${LOG_BUCKET} --lifecycle-configuration file://lifecycle.json`;
    stage.t.phase(L('Configure', 'Cấu hình'));
    const error = lifecycleError(rule);
    stage.hop('shipper', 's3', {
      status: error ? 'error' : 'delivered',
      title: same('PutBucketLifecycleConfiguration'),
      detail: error
        ? L('S3 validates the whole configuration when you put it, and rejects this one. The bucket keeps whatever rule it had before, here none.', 'S3 kiểm tra toàn bộ cấu hình khi bạn đặt nó, và từ chối cấu hình này. Bucket giữ nguyên rule cũ, ở đây là không có rule nào.')
        : L('The rule replaces the bucket\'s whole lifecycle configuration. It applies to objects already in the bucket as well as new ones; S3 evaluates it once a day, asynchronously.', 'Rule này thay thế toàn bộ cấu hình lifecycle của bucket. Nó áp dụng cho cả object đã có lẫn object mới; S3 đánh giá nó mỗi ngày một lần, bất đồng bộ.'),
      state: [terminalPanel('put-lifecycle', 's3', command, error ? [...lifecycleJson(rule), '', error] : lifecycleJson(rule))],
    });
    if (error) {
      const bill = monthlyBill({ transitionDays: 0, expirationDays: 0, noncurrentDays: 0, abortDays: 0 }, STEADY_DAY);
      return finish(stage, { ok: false, code: 'rejected', summary: L('The rule was rejected, so nothing ever expires and the bill keeps growing.', 'Rule bị từ chối, nên không gì hết hạn và hoá đơn cứ tăng mãi.') }, { valid: false, retained: true, fastReads: true, purgedAt: -1, abortDays: 0, earlyDeleteDays: 0, monthOne: 0, steady: bill.total });
    }

    const life = lifeOfALog(rule);
    stage.t.phase(L('One day of logs', 'Một ngày log'));
    stage.hop('shipper', 's3', {
      title: L('PutObject × 25,000', 'PutObject × 25.000'),
      detail: say(
        'Day 0: {gb} GB of new logs in STANDARD. {re} GB are uploaded twice, so the first upload becomes a noncurrent version at once; {parts} GB of multipart parts are never completed.',
        'Ngày 0: {gb} GB log mới ở STANDARD. {re} GB được tải lên hai lần, nên lần tải đầu trở thành version noncurrent ngay lập tức; {parts} GB part multipart không bao giờ được hoàn tất.',
        { gb: WORKLOAD.gbPerDay, re: WORKLOAD.overwriteGbPerDay, parts: WORKLOAD.abandonedGbPerDay },
      ),
    });
    stage.t.phase(L('What the rule does to that day', 'Rule làm gì với ngày đó'));
    // Lifecycle events in the order they happen to one day's objects; what never happens comes last.
    const events: { day: number; emit: () => void }[] = [];
    const never = 1e9;
    if (rule.noncurrentDays > 0) {
      events.push({ day: rule.noncurrentDays, emit: () => stage.hop('lifecycle', 's3', { title: say('Day {d}: noncurrent re-uploads expire', 'Ngày {d}: các bản tải lại noncurrent hết hạn', { d: rule.noncurrentDays }), detail: L('NoncurrentVersionExpiration counts from the day a version became noncurrent, and permanently deletes it.', 'NoncurrentVersionExpiration tính từ ngày một version trở thành noncurrent, và xoá vĩnh viễn nó.') }) });
    } else {
      events.push({ day: never, emit: () => stage.local('s3', { status: 'error', title: L('Re-uploads pile up', 'Bản tải lại chất đống'), detail: say('Without NoncurrentVersionExpiration every overwritten version stays: {gb} GB more a day that no listing of current objects shows.', 'Không có NoncurrentVersionExpiration, mọi version bị ghi đè đều ở lại: thêm {gb} GB mỗi ngày mà không danh sách object hiện hành nào cho thấy.', { gb: WORKLOAD.overwriteGbPerDay }) }) });
    }
    if (rule.abortDays > 0) {
      events.push({ day: rule.abortDays, emit: () => stage.hop('lifecycle', 's3', { title: say('Day {d}: AbortIncompleteMultipartUpload', 'Ngày {d}: AbortIncompleteMultipartUpload', { d: rule.abortDays }), detail: L('Uploads initiated this many days ago and never completed are aborted, and their parts stop being billed.', 'Các upload được khởi tạo từ ngần ấy ngày trước mà chưa hoàn tất bị huỷ, và part của chúng thôi bị tính tiền.') }) });
    } else {
      events.push({ day: never, emit: () => stage.local('s3', { status: 'error', title: L('Parts pile up', 'Part chất đống'), detail: L('Without an abort rule, incomplete uploads stay forever. They are invisible to `aws s3 ls` and billed as STANDARD storage.', 'Không có rule huỷ, upload dang dở nằm đó mãi mãi. Chúng vô hình với `aws s3 ls` và bị tính như lưu trữ STANDARD.') }) });
    }
    const restingClass = life.restingClass;
    if (life.transitionAt !== undefined) {
      const reads = fastReads(rule);
      const fee = CLASSES[restingClass].retrievalPerGB;
      events.push({
        day: life.transitionAt,
        emit: () =>
          stage.hop('lifecycle', 's3', {
            status: reads ? 'delivered' : 'error',
            title: say('Day {d}: transition to {c}', 'Ngày {d}: chuyển sang {c}', { d: life.transitionAt ?? 0, c: restingClass }),
            detail: !reads
              ? say('From now on a GET answers `InvalidObjectState` until someone runs `restore-object` and waits hours. Incident reviews read logs up to {w} days old.', 'Từ giờ GET trả về `InvalidObjectState` cho tới khi ai đó chạy `restore-object` và chờ hàng giờ. Điều tra sự cố đọc log tới {w} ngày tuổi.', { w: WORKLOAD.warmUntil })
              : fee > 0
                ? say('Cheaper storage, but every GB read from {c} now costs {fee} USD in retrieval.', 'Lưu trữ rẻ hơn, nhưng mỗi GB đọc từ {c} giờ tốn thêm {fee} USD phí truy xuất.', { c: restingClass, fee })
                : L('Cheaper storage, still readable with a plain GET.', 'Lưu trữ rẻ hơn, vẫn đọc được bằng GET bình thường.'),
          }),
      });
    } else if (rule.transitionClass) {
      events.push({ day: rule.transitionDays, emit: () => stage.local('lifecycle', { title: L('No transition', 'Không chuyển lớp'), detail: L('The transition is not earlier than the expiration, so it never happens.', 'Mốc chuyển lớp không sớm hơn mốc expiration, nên nó không bao giờ xảy ra.') }) });
    }
    if (life.expiresAt !== undefined) {
      const expiresAt = life.expiresAt;
      events.push({
        day: expiresAt,
        emit: () =>
          stage.hop('lifecycle', 's3', {
            title: say('Day {d}: Expiration', 'Ngày {d}: Expiration', { d: expiresAt }),
            detail: L('The bucket is versioned, so expiring the current version deletes nothing: S3 adds a delete marker and the data becomes a noncurrent version, still billed.', 'Bucket có versioning, nên làm hết hạn version hiện hành không xoá gì cả: S3 thêm một delete marker và dữ liệu trở thành version noncurrent, vẫn bị tính tiền.'),
          }),
      });
    } else {
      events.push({ day: never, emit: () => stage.local('s3', { status: 'error', title: L('Nothing expires', 'Không gì hết hạn'), detail: L('Without an expiration action every log stays, and every day adds 100 GB to the bill.', 'Không có action expiration, mọi log ở lại, và mỗi ngày hoá đơn thêm 100 GB.') }) });
    }
    if (life.purgedAt !== undefined) {
      const purgedAt = life.purgedAt;
      const early = life.earlyDeleteDays;
      events.push({
        day: purgedAt,
        emit: () =>
          stage.hop('lifecycle', 's3', {
            status: early > 0 ? 'error' : 'success',
            title: say('Day {d}: noncurrent version deleted', 'Ngày {d}: version noncurrent bị xoá', { d: purgedAt }),
            detail:
              early > 0
                ? say('Gone, but it left {c} after {stay} days, so the remaining {left} days of its minimum duration are billed anyway.', 'Đã xoá, nhưng nó rời {c} sau {stay} ngày, nên {left} ngày còn lại của thời gian tối thiểu vẫn bị tính tiền.', { c: restingClass, stay: CLASSES[restingClass].minDays - early, left: early })
                : L('Now the data is really gone and stops costing money.', 'Giờ dữ liệu mới thật sự biến mất và thôi tốn tiền.'),
          }),
      });
    } else if (life.expiresAt !== undefined) {
      events.push({ day: never, emit: () => stage.local('s3', { status: 'error', title: L('Kept forever', 'Giữ mãi mãi'), detail: L('With no NoncurrentVersionExpiration, the "expired" logs stay as noncurrent versions for ever.', 'Không có NoncurrentVersionExpiration, các log "đã hết hạn" ở lại dưới dạng version noncurrent mãi mãi.') }) });
    }
    // Array.prototype.sort is stable, so events on the same day keep the order above.
    events.sort((a, b) => a.day - b.day).forEach((event) => event.emit());

    stage.t.phase(L('The bill', 'Hoá đơn'));
    const year = monthlyBill(rule, YEAR_DAY);
    const steady = monthlyBill(rule, STEADY_DAY);
    stage.hop('s3', 'billing', { title: L('Month 12', 'Tháng 12'), detail: say('{gb} stored. {total} this month.', 'Đang lưu {gb}. {total} trong tháng này.', { gb: gb(Object.values(year.stored).reduce((a, b) => a + b, 0)), total: usd(year.total) }), state: [billPanel('bill-12', 12, year)] });
    const growing = steady.total > year.total + 1;
    stage.hop('s3', 'billing', {
      status: steady.total <= WORKLOAD.budget ? 'success' : 'error',
      title: L('Month 24', 'Tháng 24'),
      detail: growing
        ? say('{total} and still growing: something in the bucket is never deleted.', '{total} và vẫn đang tăng: có thứ gì đó trong bucket không bao giờ bị xoá.', { total: usd(steady.total) })
        : say('{total}: the bill has settled, because every byte now has an end date.', '{total}: hoá đơn đã ổn định, vì mọi byte giờ đều có ngày kết thúc.', { total: usd(steady.total) }),
      state: [billPanel('bill-24', 24, steady)],
    });
    stage.t.phase(undefined);

    const retained = life.expiresAt === undefined || life.expiresAt >= WORKLOAD.retainDays;
    const purged = life.purgedAt !== undefined && life.purgedAt <= WORKLOAD.purgeBy;
    const ok = retained && fastReads(rule) && purged && rule.abortDays > 0 && life.earlyDeleteDays === 0 && steady.total <= WORKLOAD.budget;
    return finish(
      stage,
      {
        ok,
        code: ok ? 'settled' : growing ? 'growing' : 'over-budget',
        summary: ok
          ? say('Every requirement holds and the bill settles at {total} a month.', 'Mọi yêu cầu đều đạt và hoá đơn ổn định ở {total} mỗi tháng.', { total: usd(steady.total) })
          : say('Month 24 costs {total}. Check which requirement is not met.', 'Tháng 24 tốn {total}. Hãy xem yêu cầu nào chưa đạt.', { total: usd(steady.total) }),
      },
      { valid: true, retained, fastReads: fastReads(rule), purgedAt: life.purgedAt ?? -1, abortDays: rule.abortDays, earlyDeleteDays: life.earlyDeleteDays, monthOne: year.total, steady: steady.total },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const valid = facts.valid === true;
    const purgedAt = Number(facts.purgedAt ?? -1);
    const steady = Number(facts.steady ?? 0);
    const early = Number(facts.earlyDeleteDays ?? 0);
    return [
      { id: 'valid', label: L('S3 accepts the lifecycle configuration', 'S3 chấp nhận cấu hình lifecycle'), passed: valid },
      { id: 'retention', label: say('Every log is kept at least {d} days', 'Mọi log được giữ ít nhất {d} ngày', { d: WORKLOAD.retainDays }), passed: valid && facts.retained === true },
      { id: 'fast-reads', label: say('Logs up to {d} days old answer a plain GET, no restore', 'Log tới {d} ngày tuổi trả lời một GET bình thường, không cần restore', { d: WORKLOAD.warmUntil }), passed: valid && facts.fastReads === true },
      {
        id: 'purged',
        label: say('Every log, noncurrent versions included, is gone by day {d}', 'Mọi log, kể cả version noncurrent, biến mất trước ngày {d}', { d: WORKLOAD.purgeBy }),
        passed: valid && purgedAt >= 0 && purgedAt <= WORKLOAD.purgeBy,
        ...(purgedAt >= 0 ? { detail: say('gone on day {d}', 'biến mất ở ngày {d}', { d: purgedAt }) } : { detail: L('never: delete markers hide the data, they do not remove it', 'không bao giờ: delete marker che dữ liệu đi, chứ không xoá nó') }),
      },
      { id: 'multipart', label: L('Incomplete multipart uploads are aborted', 'Multipart upload dang dở bị huỷ'), passed: valid && Number(facts.abortDays ?? 0) > 0 },
      {
        id: 'no-early-delete',
        label: L('No minimum storage duration charges', 'Không có phí thời gian lưu tối thiểu'),
        passed: valid && early === 0,
        ...(early > 0 ? { detail: say('{d} days billed for data already deleted', '{d} ngày bị tính tiền cho dữ liệu đã xoá', { d: early }) } : {}),
      },
      { id: 'budget', label: say('The bill settles under {b} a month', 'Hoá đơn ổn định dưới {b} mỗi tháng', { b: usd(WORKLOAD.budget) }), passed: valid && steady <= WORKLOAD.budget, detail: say('month 24: {t}', 'tháng 24: {t}', { t: usd(steady) }) },
    ];
  },
};
