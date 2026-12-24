import { L, same } from '@techverse/i18n';
import type { StatePanel, Trace } from '@techverse/lab-engine';
import { ACCOUNT, finish, httpPacket, MEDIA_BUCKET, ORIGIN, REGION, terminalPanel, vaultStage, type VaultStage } from './vault';

/**
 * Visualization: what a versioned bucket really does on DELETE, a browser
 * upload in three parts through presigned URLs and a CORS preflight, and the
 * same upload abandoned halfway, until a lifecycle rule aborts it.
 */

const INVOICE_BUCKET = 'orders-invoices';
const INVOICE_KEY = 'invoices/2026/12/INV-8812.pdf';
const V1 = 'Wq3uX0.3o1bF8kTnZ2yRrE5dGx7hJmQa';
const V2 = 'p9LmC4vB2nK7sHq1tYwE6zRuA0dXoFj3';
const MARKER = 'kT6yP0wQ3rZ9eM1nB5vX8cL2hJ4gD7sA';
const ETAG_V1 = '"8f14e45fceea167a5a36dedd4bea2543"';
const ETAG_V2 = '"c9f0f895fb98ab9159f51fd0297e236d"';

function versionsPanel(rows: string[][]): StatePanel {
  return { id: 'versions', nodeId: 's3', title: L(`Versions of ${INVOICE_KEY}`, `Các version của ${INVOICE_KEY}`), columns: ['VersionId', 'Type', 'IsLatest', 'Size'], rows };
}

export function versionedDeleteScenario(): Trace {
  const stage = vaultStage({ id: 'cloud-s3-versioned-delete', title: L('DELETE on a versioned bucket', 'DELETE trên một bucket có versioning'), nodes: ['app', 's3', 'billing'], bucket: INVOICE_BUCKET });
  stage.t.phase(L('Two writes to one key', 'Hai lần ghi vào một key'));
  stage.hop('app', 's3', {
    title: same(`PUT /${INVOICE_KEY}`),
    detail: L('The app stores an invoice. Versioning is enabled on the bucket, so S3 gives this write its own version ID instead of replacing anything.', 'Ứng dụng lưu một hoá đơn. Bucket bật versioning, nên S3 cấp cho lần ghi này một version ID riêng thay vì thay thế thứ gì.'),
    packet: httpPacket('put-v1', `PUT /${INVOICE_KEY} HTTP/1.1`, [
      { name: 'Host', value: `${INVOICE_BUCKET}.s3.${REGION}.amazonaws.com` },
      { name: 'Content-Type', value: 'application/pdf' },
      { name: 'Content-Length', value: '48213' },
    ]),
  });
  stage.hop('s3', 'app', { status: 'success', title: same('200 OK'), detail: same(`ETag: ${ETAG_V1} · x-amz-version-id: ${V1}`), state: [versionsPanel([[V1, 'object', 'true', '48213']])] });
  stage.hop('app', 's3', { title: same(`PUT /${INVOICE_KEY}`), detail: L('The invoice is regenerated with a corrected address and written to the same key.', 'Hoá đơn được tạo lại với địa chỉ đã sửa và ghi vào cùng key.') });
  stage.hop('s3', 'app', {
    status: 'success',
    title: same(`200 OK · ETag: ${ETAG_V2}`),
    detail: L(`A new version, ${V2}, becomes the current one. The first is now **noncurrent**: invisible to a normal GET or LIST, still stored, still billed. Since December 2020 every read after this 200 sees the new version; S3 is strongly consistent.`, `Một version mới, ${V2}, trở thành version hiện hành. Version đầu giờ là **noncurrent**: vô hình với GET hay LIST bình thường, vẫn được lưu, vẫn bị tính tiền. Từ tháng 12/2020, mọi lần đọc sau phản hồi 200 này đều thấy version mới; S3 nhất quán mạnh.`),
    state: [versionsPanel([[V2, 'object', 'true', '48377'], [V1, 'object', 'false', '48213']])],
  });

  stage.t.phase(L('Delete', 'Xoá'));
  stage.hop('app', 's3', { title: same(`DELETE /${INVOICE_KEY}`), detail: L('A cleanup script deletes the invoice, without a version ID, as `aws s3 rm` does.', 'Một script dọn dẹp xoá hoá đơn, không kèm version ID, giống như `aws s3 rm`.') });
  stage.local('s3', {
    title: L('Insert a delete marker', 'Chèn một delete marker'),
    detail: L('Nothing is removed. S3 adds a zero-byte **delete marker** with its own version ID and makes it the current version. Both invoices are still there.', 'Không gì bị xoá. S3 thêm một **delete marker** không byte nào với version ID riêng và đặt nó làm version hiện hành. Cả hai hoá đơn vẫn ở đó.'),
    state: [versionsPanel([[MARKER, 'delete marker', 'true', '0'], [V2, 'object', 'false', '48377'], [V1, 'object', 'false', '48213']])],
  });
  stage.hop('s3', 'app', { status: 'success', title: same('204 No Content'), detail: same(`x-amz-delete-marker: true · x-amz-version-id: ${MARKER}`) });
  stage.hop('app', 's3', { title: same(`GET /${INVOICE_KEY}`), detail: L('Someone tries to open the invoice.', 'Ai đó thử mở hoá đơn.') });
  stage.hop('s3', 'app', {
    status: 'error',
    title: same('404 Not Found'),
    detail: L('The current version is a delete marker, so the key looks deleted: `NoSuchKey`, "The specified key does not exist.", with the header `x-amz-delete-marker: true`.', 'Version hiện hành là delete marker, nên key trông như đã bị xoá: `NoSuchKey`, "The specified key does not exist.", kèm header `x-amz-delete-marker: true`.'),
  });

  stage.t.phase(L('What is still stored', 'Thứ vẫn còn được lưu'));
  stage.local('s3', {
    title: same('list-object-versions'),
    detail: L('Only the versions API shows what is really in the bucket.', 'Chỉ API version mới cho thấy thứ thật sự nằm trong bucket.'),
    state: [
      terminalPanel('list-versions', 's3', `aws s3api list-object-versions --bucket ${INVOICE_BUCKET} --prefix ${INVOICE_KEY} --query '{Versions: Versions[].[VersionId,IsLatest,Size], DeleteMarkers: DeleteMarkers[].[VersionId,IsLatest]}'`, [
        '{',
        '    "Versions": [',
        `        ["${V2}", false, 48377],`,
        `        ["${V1}", false, 48213]`,
        '    ],',
        '    "DeleteMarkers": [',
        `        ["${MARKER}", true]`,
        '    ]',
        '}',
      ]),
    ],
  });
  stage.hop('s3', 'billing', {
    title: L('Storage still billed', 'Dung lượng vẫn bị tính tiền'),
    detail: L('`BucketSizeBytes` in CloudWatch, and the bill, still count 96,590 bytes for a key that "does not exist". Only a lifecycle rule with `NoncurrentVersionExpiration`, or a DELETE that names a version ID, removes data from a versioned bucket.', '`BucketSizeBytes` trong CloudWatch, và cả hoá đơn, vẫn đếm 96.590 byte cho một key "không tồn tại". Chỉ một lifecycle rule có `NoncurrentVersionExpiration`, hoặc một DELETE chỉ rõ version ID, mới xoá được dữ liệu khỏi bucket có versioning.'),
  });

  stage.t.phase(L('Undelete', 'Khôi phục'));
  stage.hop('app', 's3', { title: same(`DELETE /${INVOICE_KEY}?versionId=${MARKER}`), detail: L('Deleting the delete marker itself, by its version ID, is how you undelete.', 'Xoá chính delete marker, theo version ID của nó, là cách khôi phục.') });
  stage.hop('s3', 'app', {
    status: 'success',
    title: same('204 No Content'),
    detail: L(`The marker is permanently removed and ${V2} is current again. A GET returns the corrected invoice.`, `Marker bị xoá vĩnh viễn và ${V2} lại là version hiện hành. GET trả về hoá đơn đã sửa.`),
    state: [versionsPanel([[V2, 'object', 'true', '48377'], [V1, 'object', 'false', '48213']])],
  });
  stage.t.phase(undefined);
  return finish(
    stage,
    { ok: true, code: 'restored', summary: L('A DELETE without a version ID hid the invoice behind a delete marker and freed nothing; deleting the marker brought it back.', 'Một DELETE không kèm version ID chỉ giấu hoá đơn sau một delete marker và không giải phóng gì; xoá marker đó đưa nó trở lại.') },
    { versions: 2, deleteMarkers: 0, bytesStored: 96_590 },
  );
}

// --- Browser multipart upload -----------------------------------------------------------

const VIDEO_KEY = 'uploads/u-4471/site-walkthrough.mp4';
const UPLOAD_ID = 'VXBsb2FkIElEIGZvciBzaXRlLXdhbGt0aHJvdWdoLm1wNCBpbiBvcmRlcnM';
const MIB = 1024 * 1024;
const PARTS = [
  { n: 1, bytes: 16 * MIB, etag: '"e1f6a2b9c4d3e8f7a0b1c2d3e4f5a6b7"' },
  { n: 2, bytes: 16 * MIB, etag: '"3c7d9e1f2a4b6c8d0e2f4a6b8c0d2e4f"' },
  { n: 3, bytes: 9 * MIB + 524_288, etag: '"a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3"' },
];
const FINAL_ETAG = '"5d41402abc4b2a76b9719d911017c592-3"';

function partsPanel(done: number): StatePanel {
  return {
    id: 'parts',
    nodeId: 's3',
    title: L(`Parts of upload ${UPLOAD_ID.slice(0, 12)}…`, `Các part của upload ${UPLOAD_ID.slice(0, 12)}…`),
    columns: ['PartNumber', 'Size', 'ETag'],
    rows: PARTS.slice(0, done).map((part) => [String(part.n), `${(part.bytes / MIB).toFixed(1)} MiB`, part.etag]),
  };
}

function startUpload(stage: VaultStage): void {
  stage.t.phase(L('Start the upload', 'Bắt đầu upload'));
  stage.hop('browser', 'app', { title: same('POST /api/uploads'), detail: L('The browser asks to upload a 41.5 MiB video. The file never passes through the app: the app only hands out permission.', 'Trình duyệt xin upload một video 41,5 MiB. Tệp không bao giờ đi qua ứng dụng: ứng dụng chỉ cấp quyền.') });
  stage.hop('app', 's3', { title: same('CreateMultipartUpload'), detail: same(`aws s3api create-multipart-upload --bucket ${MEDIA_BUCKET} --key ${VIDEO_KEY} --content-type video/mp4`) });
  stage.hop('s3', 'app', { status: 'success', title: same('200 OK'), detail: L('S3 returns an `UploadId`. Until the upload is completed or aborted, every part sent under it is stored and billed.', 'S3 trả về một `UploadId`. Cho tới khi upload được hoàn tất hoặc huỷ, mọi part gửi dưới nó đều được lưu và bị tính tiền.'), state: [terminalPanel('create-mpu', 'app', 'aws s3api create-multipart-upload …', ['{', `    "Bucket": "${MEDIA_BUCKET}",`, `    "Key": "${VIDEO_KEY}",`, `    "UploadId": "${UPLOAD_ID}"`, '}'])] });
  stage.local('app', {
    title: L('Presign three UploadPart URLs', 'Ký trước ba URL UploadPart'),
    detail: L('Signing is local HMAC arithmetic with the app role\'s credentials: no call to AWS. Each URL allows exactly one `PUT ?partNumber=N&uploadId=…` for 15 minutes. Parts must be at least 5 MiB, except the last; 16 MiB parts keep a retry cheap.', 'Việc ký là phép tính HMAC cục bộ bằng credential của role ứng dụng: không gọi AWS. Mỗi URL cho phép đúng một `PUT ?partNumber=N&uploadId=…` trong 15 phút. Mỗi part phải từ 5 MiB trở lên, trừ part cuối; part 16 MiB giúp thử lại không tốn kém.'),
  });
  stage.hop('app', 'browser', { status: 'success', title: same('200 OK'), detail: L('`{ uploadId, parts: [{ partNumber, url }, …] }`', '`{ uploadId, parts: [{ partNumber, url }, …] }`') });
  stage.t.phase(L('CORS preflight', 'CORS preflight'));
  stage.hop('browser', 's3', {
    title: same(`OPTIONS /${VIDEO_KEY}`),
    detail: L('The page at shop.example.com is about to PUT to another origin with a non-simple header, so the browser first asks S3 whether that is allowed.', 'Trang ở shop.example.com sắp PUT tới một origin khác với header không đơn giản, nên trình duyệt hỏi S3 trước xem việc đó có được phép không.'),
    packet: httpPacket('preflight', `OPTIONS /${VIDEO_KEY}?partNumber=1&uploadId=… HTTP/1.1`, [
      { name: 'Origin', value: ORIGIN },
      { name: 'Access-Control-Request-Method', value: 'PUT' },
      { name: 'Access-Control-Request-Headers', value: 'content-type' },
    ]),
  });
  stage.local('s3', {
    title: L('Match a CORS rule', 'Khớp một CORS rule'),
    detail: L('The bucket\'s CORS configuration has a rule with this origin, the PUT method and the header. Without it S3 answers 403 `AccessForbidden`, "CORSResponse: CORS is not enabled for this bucket.", and the browser blocks the upload.', 'Cấu hình CORS của bucket có một rule chứa origin này, method PUT và header đó. Không có nó, S3 trả về 403 `AccessForbidden`, "CORSResponse: CORS is not enabled for this bucket.", và trình duyệt chặn upload.'),
    state: [terminalPanel('cors', 's3', `aws s3api get-bucket-cors --bucket ${MEDIA_BUCKET}`, ['{', '    "CORSRules": [{', '        "AllowedHeaders": ["content-type"],', '        "AllowedMethods": ["PUT"],', `        "AllowedOrigins": ["${ORIGIN}"],`, '        "ExposeHeaders": ["ETag"],', '        "MaxAgeSeconds": 3000', '    }]', '}'])],
  });
  stage.hop('s3', 'browser', {
    status: 'success',
    title: same('200 OK'),
    detail: L('`ExposeHeaders: ETag` matters: without it the browser hides each part\'s ETag from JavaScript, and the upload can never be completed.', '`ExposeHeaders: ETag` rất quan trọng: thiếu nó, trình duyệt giấu ETag của từng part khỏi JavaScript, và upload không bao giờ hoàn tất được.'),
    packet: httpPacket('preflight-ok', 'HTTP/1.1 200 OK', [
      { name: 'Access-Control-Allow-Origin', value: ORIGIN },
      { name: 'Access-Control-Allow-Methods', value: 'PUT' },
      { name: 'Access-Control-Expose-Headers', value: 'ETag' },
      { name: 'Access-Control-Max-Age', value: '3000' },
    ]),
  });
}

function sendParts(stage: VaultStage, count: number): void {
  stage.t.phase(L('Upload the parts', 'Upload các part'));
  PARTS.slice(0, count).forEach((part) => {
    stage.hop('browser', 's3', { duration: 1200, title: same(`PUT ?partNumber=${part.n}`), detail: L(`${(part.bytes / MIB).toFixed(1)} MiB straight from the browser to S3, authorised by the presigned URL.`, `${(part.bytes / MIB).toFixed(1)} MiB đi thẳng từ trình duyệt tới S3, được cấp quyền bởi URL đã ký.`) });
    stage.hop('s3', 'browser', { status: 'success', title: same('200 OK'), detail: same(`ETag: ${part.etag}`), state: [partsPanel(part.n)] });
  });
}

export function multipartScenario(): Trace {
  const stage = vaultStage({ id: 'cloud-s3-browser-multipart', title: L('A browser uploads in three parts', 'Trình duyệt upload thành ba part'), nodes: ['browser', 'app', 's3'], bucket: MEDIA_BUCKET });
  startUpload(stage);
  sendParts(stage, PARTS.length);
  stage.t.phase(L('Complete', 'Hoàn tất'));
  stage.hop('browser', 'app', { title: same('POST /api/uploads/complete'), detail: L('The browser sends the part numbers and the ETags it read.', 'Trình duyệt gửi số thứ tự part và các ETag nó đọc được.') });
  stage.hop('app', 's3', { title: same('CompleteMultipartUpload'), detail: L('S3 checks every listed part exists with that ETag and assembles them, in part-number order, into one object.', 'S3 kiểm tra mọi part được liệt kê tồn tại với ETag đó và ghép chúng, theo thứ tự số part, thành một object.') });
  stage.hop('s3', 'app', {
    status: 'success',
    title: same('200 OK'),
    detail: L(`The object exists now, and its ETag, ${FINAL_ETAG}, is not the MD5 of the file: it is the MD5 of the parts' MD5s, followed by the number of parts.`, `Giờ object mới tồn tại, và ETag của nó, ${FINAL_ETAG}, không phải MD5 của tệp: đó là MD5 của các MD5 của từng part, theo sau là số part.`),
    state: [terminalPanel('ls', 'app', `aws s3 ls s3://${MEDIA_BUCKET}/uploads/u-4471/`, [`2026-12-21 10:04:37   43515904 site-walkthrough.mp4`])],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'completed', summary: L('Three parts went straight from the browser to S3 and became one 41.5 MiB object. The app never touched the bytes.', 'Ba part đi thẳng từ trình duyệt tới S3 và trở thành một object 41,5 MiB. Ứng dụng chưa từng chạm vào dữ liệu.') }, { parts: PARTS.length, bytes: 43_515_904 });
}

export function abandonedUploadScenario(): Trace {
  const stage = vaultStage({ id: 'cloud-s3-abandoned-upload', title: L('An upload nobody finishes', 'Một upload không ai hoàn tất'), nodes: ['browser', 'app', 's3', 'lifecycle', 'billing'], bucket: MEDIA_BUCKET });
  startUpload(stage);
  sendParts(stage, 2);
  stage.local('browser', { status: 'error', title: L('Tab closed', 'Tab bị đóng'), detail: L('The customer closes the tab after two parts. Nobody calls CompleteMultipartUpload or AbortMultipartUpload.', 'Khách hàng đóng tab sau hai part. Không ai gọi CompleteMultipartUpload hay AbortMultipartUpload.') });
  stage.t.phase(L('Invisible, not free', 'Vô hình, nhưng không miễn phí'));
  stage.local('s3', {
    title: L('No object, 32 MiB stored', 'Không có object, vẫn lưu 32 MiB'),
    detail: L('`aws s3 ls` shows nothing, because there is no object yet. The parts are only visible to the multipart APIs, and S3 Storage Lens reports them as incomplete multipart upload bytes.', '`aws s3 ls` không cho thấy gì, vì chưa có object nào. Các part chỉ hiện ra với API multipart, và S3 Storage Lens báo chúng là byte của multipart upload dang dở.'),
    state: [
      terminalPanel('list-mpu', 's3', `aws s3api list-multipart-uploads --bucket ${MEDIA_BUCKET} --query 'Uploads[].{Key: Key, UploadId: UploadId, Initiated: Initiated, Initiator: Initiator.ID}'`, [
        '[',
        '    {',
        `        "Key": "${VIDEO_KEY}",`,
        `        "UploadId": "${UPLOAD_ID}",`,
        '        "Initiated": "2026-12-21T10:04:12+00:00",',
        `        "Initiator": "arn:aws:sts::${ACCOUNT}:assumed-role/orders-app/i-0d4f6a8c1e3b57902"`,
        '    }',
        ']',
      ]),
    ],
  });
  stage.hop('s3', 'billing', { title: L('Billed as STANDARD', 'Bị tính như STANDARD'), detail: L('The two parts cost the same as a 32 MiB object would, every day, for as long as the upload stays open. Uploads do not time out on their own.', 'Hai part tốn y như một object 32 MiB, mỗi ngày, chừng nào upload còn mở. Upload không tự hết hạn.') });
  stage.t.phase(L('Seven days later', 'Bảy ngày sau'));
  stage.hop('lifecycle', 's3', {
    title: same('AbortIncompleteMultipartUpload'),
    detail: L('The bucket\'s lifecycle rule has `DaysAfterInitiation: 7`. On its daily run S3 aborts the upload and deletes its parts. A later PUT to that upload ID gets `NoSuchUpload`.', 'Lifecycle rule của bucket có `DaysAfterInitiation: 7`. Ở lần chạy hằng ngày, S3 huỷ upload và xoá các part của nó. Một PUT sau đó vào upload ID này nhận `NoSuchUpload`.'),
    state: [terminalPanel('list-mpu-after', 's3', `aws s3api list-multipart-uploads --bucket ${MEDIA_BUCKET} --query 'length(Uploads || \`[]\`)'`, ['0'])],
  });
  stage.t.phase(undefined);
  return finish(stage, { ok: true, code: 'aborted', summary: L('The half-finished upload cost money for a week and then the lifecycle rule removed it. Without that rule it would be billed for ever.', 'Upload dở dang tốn tiền suốt một tuần rồi lifecycle rule mới xoá nó. Không có rule đó, nó sẽ bị tính tiền mãi mãi.') }, { parts: 2, abortedAfterDays: 7 });
}
