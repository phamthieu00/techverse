import { L } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { finish, link, node, observatoryStage, terminal } from '../cost-observatory/observatory';
import { COPY_REGION, LOOP_STOPS_AFTER, runsForOneUpload, versionsPanel } from './copies';

/**
 * Visualization: a replicated bucket pair that drifts apart, a delete against
 * a locked version, and a function that wakes itself up.
 */

export function driftScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-s3-replica-drift',
    title: L('Two buckets, one rule', 'Hai bucket, một quy tắc'),
    nodes: [
      node('app', 'service', L('orders-app', 'orders-app'), L('writes invoices', 'ghi hoá đơn'), 0, 160),
      node('source', 'storage', L('Source bucket', 'Bucket nguồn'), 'eu-west-1', 340, 160),
      node('rule', 'process', L('Replication', 'Sao chép'), L('asynchronous', 'bất đồng bộ'), 660, 160),
      node('copy', 'storage', L('Destination bucket', 'Bucket đích'), COPY_REGION, 980, 160),
    ],
    links: [link('app', 'source', 'S3 API'), link('source', 'rule', L('new versions', 'version mới')), link('rule', 'copy', L('replicas', 'bản sao'))],
  });
  const state = (source: [string, ReturnType<typeof L>][], copy: [string, ReturnType<typeof L>][]) => [versionsPanel('source', 'source', L('invoices/7001.pdf', 'invoices/7001.pdf'), source), versionsPanel('copy', 'copy', L('invoices/7001.pdf', 'invoices/7001.pdf'), copy)];
  const data = L('data', 'dữ liệu');
  const marker = L('delete marker', 'delete marker');

  stage.t.phase(L('An ordinary PUT', 'Một lệnh PUT bình thường'));
  stage.hop('app', 'source', { title: L('PUT invoices/7001.pdf', 'PUT invoices/7001.pdf'), detail: L('S3 answers 200 as soon as the source bucket has the object. Nobody waits for the copy.', 'S3 trả lời 200 ngay khi bucket nguồn có object. Không ai chờ bản sao.'), state: state([['v1', data]], []) });
  stage.hop('source', 'rule', { title: L('Status PENDING', 'Trạng thái PENDING'), detail: L('A HEAD on the source object now shows `x-amz-replication-status: PENDING`.', 'Lúc này HEAD trên object nguồn cho thấy `x-amz-replication-status: PENDING`.') });
  stage.hop('rule', 'copy', { status: 'success', title: L('Status COMPLETED, and REPLICA over there', 'Trạng thái COMPLETED, và REPLICA ở đầu kia'), detail: L('The version ID, the metadata and the tags are the same in both buckets.', 'Version ID, metadata và tag giống nhau ở cả hai bucket.'), state: state([['v1', data]], [['v1', data]]) });

  stage.t.phase(L('An encrypted PUT', 'Một lệnh PUT có mã hoá'));
  stage.hop('app', 'source', { title: L('PUT invoices/7002.pdf with SSE-KMS', 'PUT invoices/7002.pdf với SSE-KMS'), detail: L('Same bucket, same prefix, but encrypted with a KMS key.', 'Cùng bucket, cùng prefix, nhưng mã hoá bằng một KMS key.') });
  stage.hop('source', 'rule', { status: 'dropped', title: L('The rule skips it', 'Quy tắc bỏ qua nó'), detail: L('Objects under SSE-KMS are copied only if the rule selects them and names a key in the destination Region. There is no error to notice.', 'Object dùng SSE-KMS chỉ được chép nếu quy tắc chọn chúng và chỉ ra một key ở Region đích. Không có lỗi nào để mà nhận ra.') });

  stage.t.phase(L('A plain DELETE', 'Một lệnh DELETE thường'));
  stage.hop('app', 'source', { title: L('DELETE invoices/7001.pdf', 'DELETE invoices/7001.pdf'), detail: L('The source gets a delete marker, as in every versioned bucket.', 'Bucket nguồn nhận một delete marker, như mọi bucket có versioning.'), state: state([['v2', marker], ['v1', data]], [['v1', data]]) });
  stage.hop('source', 'rule', { status: 'dropped', title: L('Delete markers stay home', 'Delete marker ở lại nhà'), detail: L('By default the marker is not copied. For a backup that is what you want. For a mirror that customers read, it is a file that will not go away.', 'Mặc định marker không được chép. Với một bản sao lưu, đó là điều bạn muốn. Với một bản gương mà khách hàng đọc, đó là một file không chịu biến mất.') });
  stage.local('copy', { status: 'error', title: L('One file too many, one too few', 'Thừa một file, thiếu một file'), detail: L('7001 is still served here, and 7002 never arrived. The rule works exactly as configured.', '7001 vẫn được phục vụ ở đây, còn 7002 thì chưa bao giờ tới. Quy tắc chạy đúng y như cấu hình.') });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'buckets-differ', summary: L('Replication copies new object versions that the rule selects. Everything else is an opt-in or another tool.', 'Replication chép các version mới mà quy tắc chọn. Mọi thứ khác phải bật riêng hoặc cần công cụ khác.') }, { missing: 1, extra: 1 });
}

export function lockedScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-s3-locked-version',
    title: L('Deleting something that is locked', 'Xoá một thứ đang bị khoá'),
    nodes: [
      node('admin', 'user', L('Stolen admin session', 'Phiên admin bị đánh cắp'), 's3:*', 0, 160),
      node('s3', 'service', L('Amazon S3', 'Amazon S3'), L('Object Lock check', 'kiểm tra Object Lock'), 380, 160),
      node('copy', 'storage', L('Copy bucket', 'Bucket bản sao'), L('compliance, 365 days', 'compliance, 365 ngày'), 760, 160),
    ],
    links: [link('admin', 's3', 'S3 API'), link('s3', 'copy', L('versions', 'các version'))],
  });
  const data = L('data, locked until 2027-12-21', 'dữ liệu, khoá tới 2027-12-21');
  const marker = L('delete marker', 'delete marker');
  const versions = (rows: [string, ReturnType<typeof L>][]) => [versionsPanel('versions', 'copy', L('invoices/7001.pdf', 'invoices/7001.pdf'), rows)];

  stage.t.phase(L('By name', 'Xoá theo tên'));
  stage.hop('admin', 's3', { title: L('delete-object, no version', 'delete-object, không kèm version'), detail: L('The session may do anything in S3.', 'Phiên này được làm mọi thứ trong S3.'), state: versions([['v1', data]]) });
  stage.hop('s3', 'copy', { title: L('Accepted: a marker on top', 'Chấp nhận: thêm một marker lên trên'), detail: L('Object Lock protects **versions**. A marker is a new version, so nothing stops it. To a careless reader the file is gone.', 'Object Lock bảo vệ **version**. Marker là một version mới, nên không có gì chặn nó. Với người đọc vội, file đã biến mất.'), state: versions([['v2', marker], ['v1', data]]) });
  stage.t.phase(L('By version', 'Xoá theo version'));
  stage.hop('admin', 's3', { title: L('delete-object --version-id v1', 'delete-object --version-id v1'), detail: L('Now the attacker means it, and adds the header that bypasses governance retention.', 'Giờ kẻ tấn công làm thật, và thêm cả header để vượt governance retention.') });
  stage.hop('s3', 'admin', { status: 'error', title: L('403 Access Denied', '403 Access Denied'), detail: L('In compliance mode the header has no effect, and neither has being the root user. The date cannot be moved closer either.', 'Ở chế độ compliance, header đó không có tác dụng, và là root user cũng vậy. Ngày hết hạn cũng không thể kéo gần lại.'), state: [terminal('refused', 's3', 'aws s3api get-object-retention --version-id v1', ['{ "Retention": {', '    "Mode": "COMPLIANCE",', '    "RetainUntilDate": "2027-12-21T00:00:00+00:00" } }'])] });
  stage.t.phase(L('Repair', 'Khắc phục'));
  stage.hop('admin', 's3', { title: L('The team deletes the marker', 'Đội xoá marker đi'), detail: L('With their own session again, they remove version v2.', 'Khi đã lấy lại quyền kiểm soát, họ xoá version v2.') });
  stage.hop('s3', 'copy', { status: 'success', title: L('The invoice is back', 'Hoá đơn trở lại'), detail: L('Nothing was restored. It never left.', 'Không có gì được khôi phục cả. Nó chưa từng rời đi.'), state: versions([['v1', data]]) });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'version-survived', summary: L('The lock did not prevent the DELETE. It prevented the loss.', 'Khoá không ngăn được lệnh DELETE. Nó ngăn việc mất dữ liệu.') }, { survived: true });
}

export function loopScenario(): Trace {
  const stage = observatoryStage({
    id: 'cloud-s3-event-loop',
    title: L('A function that wakes itself', 'Một function tự đánh thức mình'),
    nodes: [
      node('user', 'user', L('Customer', 'Khách hàng'), L('uploads one photo', 'tải lên một tấm ảnh'), 0, 160),
      node('bucket', 'storage', L('Media bucket', 'Bucket media'), L('event: ObjectCreated, whole bucket', 'sự kiện: ObjectCreated, cả bucket'), 360, 160),
      node('function', 'process', L('make-thumbnail', 'make-thumbnail'), 'Lambda', 740, 160),
    ],
    links: [link('user', 'bucket', 'PUT'), link('bucket', 'function', L('event', 'sự kiện'))],
  });
  const runs = runsForOneUpload(true);
  const counter = (n: number) => [{ id: 'runs', nodeId: 'function', title: L('Runs for this photo', 'Số lần chạy cho tấm ảnh này'), rows: [{ label: L('Invocations', 'Số lần gọi'), value: String(n), changed: true }] }];

  stage.t.phase(L('As intended', 'Đúng như dự định'));
  stage.hop('user', 'bucket', { title: L('PUT photos/cat.jpg', 'PUT photos/cat.jpg'), detail: L('One customer, one photo.', 'Một khách hàng, một tấm ảnh.') });
  stage.hop('bucket', 'function', { title: L('ObjectCreated:Put', 'ObjectCreated:Put'), detail: L('S3 invokes the function with the bucket name and the key.', 'S3 gọi function kèm tên bucket và key.'), state: counter(1) });
  stage.hop('function', 'bucket', { title: L('PUT thumb/photos/cat.jpg', 'PUT thumb/photos/cat.jpg'), detail: L('The thumbnail goes back into the same bucket. The developer sees it appear and is happy.', 'Ảnh thu nhỏ quay về cùng bucket. Lập trình viên thấy nó hiện ra và hài lòng.') });
  stage.t.phase(L('And again', 'Rồi lại nữa'));
  stage.hop('bucket', 'function', { status: 'error', title: L('A new object, a new event', 'Object mới, sự kiện mới'), detail: L('The notification covers the whole bucket. S3 does not know that this object is a result.', 'Notification áp dụng cho cả bucket. S3 không biết object này là một kết quả.'), state: counter(2) });
  stage.hop('function', 'bucket', { title: L('PUT thumb/thumb/photos/cat.jpg', 'PUT thumb/thumb/photos/cat.jpg'), detail: L('A thumbnail of the thumbnail.', 'Ảnh thu nhỏ của ảnh thu nhỏ.') });
  stage.hop('bucket', 'function', { status: 'error', title: say('Run {n}', 'Lần chạy {n}', { n: runs }), detail: L('Every round costs an invocation, a PUT and storage, multiplied by every photo of the day.', 'Mỗi vòng tốn một lần gọi, một lệnh PUT và dung lượng, nhân với mọi tấm ảnh trong ngày.'), state: counter(runs) });
  stage.local('function', { status: 'dropped', title: L('Lambda breaks the loop', 'Lambda ngắt vòng lặp'), detail: say('After about {n} invocations in one chain Lambda stops the next one. That net works only while a recent AWS SDK passes the trace header along. A client without it runs until somebody sees the bill.', 'Sau khoảng {n} lần gọi trong một chuỗi, Lambda chặn lần kế tiếp. Tấm lưới này chỉ có tác dụng khi AWS SDK đủ mới và chuyển tiếp trace header. Client không làm thế thì cứ chạy cho tới khi có người nhìn thấy hoá đơn.', { n: LOOP_STOPS_AFTER }) });
  stage.t.phase(undefined);
  return finish(stage, { ok: false, code: 'recursion', summary: L('Write results to another bucket, or limit the event to a prefix the function never writes to.', 'Hãy ghi kết quả sang bucket khác, hoặc giới hạn sự kiện ở một prefix mà function không bao giờ ghi vào.') }, { runs });
}
