import { L, same, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { ACCOUNT, amzDate, clock, errorXml, EXPORT_BUCKET, finish, getPresigned, KMS_KEY_ARN, MAX_PRESIGN_SECONDS, REGION, terminalPanel, vaultStage, type GetResult, type PresignedUrl, type Signer, type VaultStage } from './vault';

/**
 * Challenge: a nightly job assumes the role exports-job, writes a partner
 * export to an SSE-KMS bucket, presigns a GET for seven days and emails it.
 * The URL is signed with the role session's temporary credentials, which
 * expire after the AssumeRole default of one hour, so every click after
 * 03:00 gets `ExpiredToken`. A presigned URL cannot outlive the credentials
 * that signed it.
 *
 * The clock is in seconds from 2026-12-21T00:00:00Z.
 */

type FixId = 'expires-30d' | 'longer-session' | 'iam-user' | 'public-policy' | 'on-demand';

const ROLE = 'exports-job';
const ROLE_ARN = `arn:aws:iam::${ACCOUNT}:role/${ROLE}`;
const SESSION = 'nightly-export-20261221';
const SESSION_ARN = `arn:aws:sts::${ACCOUNT}:assumed-role/${ROLE}/${SESSION}`;
const USER_ARN = `arn:aws:iam::${ACCOUNT}:user/exports-presigner`;
const KEY = 'exports/acme/2026-12-20.csv.gz';
const OBJECT_URL = `https://${EXPORT_BUCKET}.s3.${REGION}.amazonaws.com/${KEY}`;
const PORTAL = 'https://partners.shop.example.com';

const ASSUMED_AT = 2 * 3600;
const SIGNED_AT = ASSUMED_AT + 12;
const WEEK = MAX_PRESIGN_SECONDS;

/** When the partner's team clicks the link. The last click is after the seven days and must fail. */
const CLICKS = [
  { at: 2 * 3600 + 40 * 60, who: L('the night shift', 'ca đêm') },
  { at: 9 * 3600 + 15 * 60, who: L('the morning reconciliation', 'đối soát buổi sáng') },
  { at: 3 * 86_400 + 10 * 3600, who: L('an auditor, three days later', 'một kiểm toán viên, ba ngày sau') },
  { at: 6 * 86_400 + 16 * 3600, who: L('a re-run, on day six', 'một lần chạy lại, ngày thứ sáu') },
  { at: 7 * 86_400 + 3 * 3600, who: L('someone forwarding an old email, after a week', 'ai đó chuyển tiếp email cũ, sau một tuần') },
];

interface Setup {
  signer: Signer;
  expiresIn: number;
  sessionSeconds?: number;
  publicPolicyAttempted: boolean;
  onDemand: boolean;
}

function roleSigner(seconds: number): Signer {
  return { accessKeyId: 'ASIAQ3EGUXK7LMBVR2FN', expiresAt: ASSUMED_AT + seconds, kmsDecrypt: true, arn: SESSION_ARN };
}

function setup(fix?: FixId): Setup {
  if (fix === 'iam-user') return { signer: { accessKeyId: 'AKIAQ3EGUXK7PZ4HWD6T', kmsDecrypt: false, arn: USER_ARN }, expiresIn: WEEK, publicPolicyAttempted: false, onDemand: false };
  const sessionSeconds = fix === 'longer-session' ? 43_200 : 3600;
  return { signer: roleSigner(sessionSeconds), expiresIn: fix === 'expires-30d' ? 30 * 86_400 : WEEK, sessionSeconds, publicPolicyAttempted: fix === 'public-policy', onDemand: fix === 'on-demand' };
}

const BPA_ERROR = `An error occurred (AccessDenied) when calling the PutBucketPolicy operation: User: ${SESSION_ARN} is not authorized to perform: s3:PutBucketPolicy on resource: "arn:aws:s3:::${EXPORT_BUCKET}" because public policies are blocked by the BlockPublicPolicy block public access setting.`;

/** What the partner gets for one click, and the URL that was used. */
function click(s: Setup, at: number): { result: GetResult | { status: 410; code: 'Gone' }; url: PresignedUrl } {
  if (s.onDemand) {
    // The portal re-signs on every click with the role credentials the SDK keeps refreshed,
    // at least ten minutes before they expire, for five minutes.
    const url: PresignedUrl = { signer: { ...roleSigner(3600), expiresAt: at + 3000 }, signedAt: at, expiresIn: 300 };
    if (at > SIGNED_AT + WEEK) return { result: { status: 410, code: 'Gone' }, url };
    return { result: getPresigned(url, at + 1), url };
  }
  const url: PresignedUrl = { signer: s.signer, signedAt: SIGNED_AT, expiresIn: s.expiresIn };
  return { result: getPresigned(url, at), url };
}

const STATUS_TEXT: Record<number, string> = { 200: '200 OK', 400: '400 Bad Request', 403: '403 Forbidden', 410: '410 Gone' };

function nightlyExport(stage: VaultStage, s: Setup): void {
  stage.t.phase(L('Nightly export, 02:00', 'Export hằng đêm, 02:00'));
  if (s.sessionSeconds !== undefined) {
    stage.hop('job', 'sts', {
      title: same('AssumeRole'),
      detail: s.sessionSeconds === 3600 ? L('`aws sts assume-role` without `--duration-seconds`: the session lasts the default one hour.', '`aws sts assume-role` không có `--duration-seconds`: session kéo dài mặc định một giờ.') : L('`--duration-seconds 43200`, allowed because the role\'s `MaxSessionDuration` is now 12 hours.', '`--duration-seconds 43200`, được phép vì `MaxSessionDuration` của role giờ là 12 giờ.'),
    });
    stage.hop('sts', 'job', { status: 'success', title: L('Temporary credentials', 'Credential tạm thời'), detail: say('`AccessKeyId` ASIA…, a secret key and a session token, valid until {t}.', '`AccessKeyId` ASIA…, một secret key và một session token, có hiệu lực tới {t}.', { t: clock(s.signer.expiresAt ?? 0) }) });
  } else {
    stage.local('job', { title: L('Load an access key', 'Nạp access key'), detail: L('The job reads the long-term access key of the IAM user `exports-presigner` from Secrets Manager. It never expires on its own.', 'Job đọc access key dài hạn của IAM user `exports-presigner` từ Secrets Manager. Nó không bao giờ tự hết hạn.') });
  }
  stage.hop('job', 's3', { title: same(`PutObject ${KEY}`), detail: L('The bucket\'s default encryption is SSE-KMS with a customer managed key and S3 Bucket Keys enabled.', 'Mã hoá mặc định của bucket là SSE-KMS với một customer managed key và bật S3 Bucket Key.') });
  stage.hop('s3', 'kms', { title: same('GenerateDataKey'), detail: L('S3 asks KMS, on behalf of the caller, for a bucket-level data key, and encrypts the object with a key derived from it.', 'S3 thay mặt người gọi xin KMS một data key cấp bucket, và mã hoá object bằng một key suy ra từ nó.') });
  stage.hop('s3', 'job', { status: 'success', title: same('200 OK'), detail: same(`x-amz-server-side-encryption: aws:kms · x-amz-server-side-encryption-bucket-key-enabled: true`) });
  if (s.publicPolicyAttempted) {
    stage.hop('job', 's3', { title: same('PutBucketPolicy'), detail: L('A policy that lets `"Principal": "*"` call `s3:GetObject` on `exports/*`.', 'Một policy cho phép `"Principal": "*"` gọi `s3:GetObject` trên `exports/*`.') });
    stage.hop('s3', 'job', { status: 'error', title: same('403 AccessDenied'), detail: L('Block Public Access rejects the policy before it is stored. Nothing about the bucket changes.', 'Block Public Access từ chối policy trước khi nó được lưu. Bucket không thay đổi gì.'), state: [terminalPanel('put-policy', 'job', `aws s3api put-bucket-policy --bucket ${EXPORT_BUCKET} --policy file://public-exports.json`, [BPA_ERROR])] });
  }
  if (s.onDemand) {
    stage.hop('job', 'partner', { title: L('Email the portal link', 'Email đường link của portal'), detail: same(`${PORTAL}/exports/acme/2026-12-20`) });
    return;
  }
  stage.local('job', { title: L('Presign GET', 'Ký trước GET'), detail: say('`aws s3 presign` computes a SigV4 signature with the credentials it has. It calls nothing and checks nothing: it would sign a URL for a key that does not exist. `X-Amz-Expires` is {e}.', '`aws s3 presign` tính chữ ký SigV4 bằng credential nó đang có. Nó không gọi gì và không kiểm tra gì: nó vẫn ký URL cho một key không tồn tại. `X-Amz-Expires` là {e}.', { e: s.expiresIn }) });
  stage.hop('job', 'partner', { title: L('Email the link', 'Email đường link'), detail: L('"Your export is ready. The link is valid for 7 days."', '"Export của bạn đã sẵn sàng. Đường link có hiệu lực trong 7 ngày."') });
}

function run(fix?: FixId): { trace: Trace; setup: Setup } {
  const s = setup(fix);
  const stage = vaultStage({
    id: fix ? `cloud-s3-expired-links-${fix}` : 'cloud-s3-expired-links',
    title: L('Seven-day links that die in an hour', 'Link bảy ngày chết sau một giờ'),
    nodes: s.onDemand ? ['partner', 'app', 'job', 'sts', 's3', 'kms'] : ['partner', 'job', 'sts', 's3', 'kms'],
    bucket: EXPORT_BUCKET,
    captions: { job: s.sessionSeconds === undefined ? 'user exports-presigner' : `role ${ROLE}`, app: 'partners.shop.example.com · role exports-job' },
    labels: { app: L('Partner portal', 'Cổng đối tác') },
  });
  nightlyExport(stage, s);
  const results = CLICKS.map((entry) => {
    const { result, url } = click(s, entry.at);
    stage.t.phase(say('{t}: {who}', '{t}: {who}', { t: clock(entry.at), who: entry.who }));
    const inWindow = entry.at <= SIGNED_AT + WEEK;
    if (s.onDemand) {
      stage.hop('partner', 'app', { title: same('GET /exports/acme/2026-12-20'), detail: L('The partner is signed in to the portal, which checks that this partner may see this export and that the link is less than seven days old.', 'Đối tác đã đăng nhập vào portal, nơi kiểm tra đối tác này có được xem export này không và đường link còn chưa quá bảy ngày.') });
      if (result.status === 410) {
        stage.hop('app', 'partner', { status: 'success', title: same('410 Gone'), detail: L('The link is older than seven days. The portal refuses by itself; nothing is signed.', 'Đường link đã quá bảy ngày. Portal tự từ chối; không có gì được ký.') });
        return { inWindow, status: result.status };
      }
      stage.hop('app', 'partner', { title: same('302 Found'), detail: say('`Location:` a URL presigned just now, `X-Amz-Expires=300`, with credentials valid until {t}.', '`Location:` một URL vừa được ký, `X-Amz-Expires=300`, bằng credential có hiệu lực tới {t}.', { t: clock(url.signer.expiresAt ?? 0) }) });
    }
    stage.hop('partner', 's3', { title: same(`GET /${KEY}?X-Amz-…`), detail: L('S3 checks the signature, the expiry, the session token and then whether the signer may read the object.', 'S3 kiểm tra chữ ký, hạn dùng, session token rồi mới xét người ký có được đọc object không.') });
    if (result.status === 200) {
      stage.hop('s3', 'kms', { title: same('Decrypt'), detail: L('The request is authorised as the signer, so KMS checks that the signer may use the key.', 'Yêu cầu được cấp quyền với tư cách người ký, nên KMS kiểm tra người ký có được dùng key không.') });
      stage.hop('s3', 'partner', { status: 'success', title: same('200 OK'), detail: L('The export downloads.', 'Export được tải về.') });
    } else {
      if (result.code === 'AccessDenied' && result.reason === 'kms') {
        stage.hop('s3', 'kms', { status: 'error', title: same('Decrypt'), detail: L('The key policy does not let this principal use the key, so S3 cannot decrypt the object.', 'Key policy không cho principal này dùng key, nên S3 không giải mã được object.') });
      }
      stage.hop('s3', 'partner', {
        status: inWindow ? 'error' : 'success',
        title: same(`${STATUS_TEXT[result.status] ?? String(result.status)} ${result.code}`),
        detail: inWindow ? L('The partner gets an XML error instead of the file.', 'Đối tác nhận một lỗi XML thay vì tệp.') : L('After seven days a link should stop working, and this one does.', 'Sau bảy ngày, đường link phải thôi hoạt động, và link này đúng là thôi.'),
        state: [terminalPanel(`click-${entry.at}`, 'partner', 'curl -s "$URL" | xmllint --format -', errorXml(result as GetResult, url, entry.at))],
      });
    }
    return { inWindow, status: result.status };
  });
  stage.t.phase(undefined);
  const served = results.filter((r) => r.inWindow && r.status === 200).length;
  const wanted = results.filter((r) => r.inWindow).length;
  const closed = results.every((r) => r.inWindow || r.status !== 200);
  const ok = served === wanted && closed;
  const trace = finish(
    stage,
    {
      ok,
      code: ok ? 'served' : served === 0 ? 'all-failed' : 'partly-served',
      summary: ok
        ? L('Every click within the seven days downloads the export, the forwarded email from last week does not, and the bucket stays private.', 'Mọi lần bấm trong bảy ngày đều tải được export, email chuyển tiếp từ tuần trước thì không, và bucket vẫn riêng tư.')
        : say('{served} of {wanted} clicks within the seven days downloaded the export.', '{served} trên {wanted} lần bấm trong bảy ngày tải được export.', { served, wanted }),
    },
    { served, wanted, closedAfterWeek: closed, firstError: results.find((r) => r.status !== 200)?.status ?? 0 },
  );
  return { trace, setup: s };
}

// --- Diagnostics: what the commands print for the broken job ----------------------------

const SIGNATURE = '9f2c1e7a4b8d3f60e5a1c9b7d2f48e6a03b5c7d9e1f2a4b6c8d0e2f4a6b8c0d2';

function urlParts(s: Setup): string {
  const credential = `${s.signer.accessKeyId}%2F${amzDate(SIGNED_AT).slice(0, 8)}%2F${REGION}%2Fs3%2Faws4_request`;
  const token = s.signer.expiresAt !== undefined ? ['X-Amz-Security-Token=IQoJb3JpZ2luX2VjEJr%2F%2F%2F%2F%2F%2F%2F%2F%2F%2FwEaCWV1LXdlc3QtMSJHMEUCIQD…'] : [];
  return [OBJECT_URL, 'X-Amz-Algorithm=AWS4-HMAC-SHA256', `X-Amz-Credential=${credential}`, `X-Amz-Date=${amzDate(SIGNED_AT)}`, `X-Amz-Expires=${s.expiresIn}`, 'X-Amz-SignedHeaders=host', ...token, `X-Amz-Signature=${SIGNATURE}`].join('\n');
}

/** CloudTrail prints credential expiry as "Dec 21, 2026, 3:00:00 AM". */
function trailTime(seconds: number): string {
  const day = 21 + Math.floor(seconds / 86_400);
  const rest = seconds % 86_400;
  const hours = Math.floor(rest / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Dec ${day}, 2026, ${hours % 12 === 0 ? 12 : hours % 12}:${pad(Math.floor(rest / 60) % 60)}:${pad(rest % 60)} ${hours < 12 ? 'AM' : 'PM'}`;
}

function assumeRoleEvent(s: Setup): string {
  const explicit = s.sessionSeconds !== undefined && s.sessionSeconds !== 3600;
  const params = [`    "roleArn": "${ROLE_ARN}",`, `    "roleSessionName": "${SESSION}"${explicit ? ',' : ''}`];
  if (explicit) params.push(`    "durationSeconds": ${s.sessionSeconds ?? 3600}`);
  return ['{', '  "eventTime": "2026-12-21T02:00:00Z",', '  "eventName": "AssumeRole",', '  "requestParameters": {', ...params.map((line) => `  ${line}`), '  },', '  "responseElements": {', '    "credentials": {', `      "accessKeyId": "${s.signer.accessKeyId}",`, `      "expiration": "${trailTime(s.signer.expiresAt ?? 0)}"`, '    }', '  }', '}'].join('\n');
}

function getRole(s: Setup): string {
  return ['{', `    "Arn": "${ROLE_ARN}",`, `    "MaxSessionDuration": ${s.sessionSeconds === 43_200 ? 43_200 : 3600}`, '}'].join('\n');
}

function headObject(): string {
  return ['{', '    "AcceptRanges": "bytes",', '    "LastModified": "2026-12-21T02:00:09+00:00",', '    "ContentLength": 18734212,', '    "ETag": "\\"2b1f0e7c94a3d5b8e6f1a0c2d4b6e8f0\\"",', '    "ContentType": "application/gzip",', '    "ServerSideEncryption": "aws:kms",', `    "SSEKMSKeyId": "${KMS_KEY_ARN}",`, '    "BucketKeyEnabled": true,', '    "Metadata": {}', '}'].join('\n');
}

function publicAccessBlock(): string {
  return ['{', '    "PublicAccessBlockConfiguration": {', '        "BlockPublicAcls": true,', '        "IgnorePublicAcls": true,', '        "BlockPublicPolicy": true,', '        "RestrictPublicBuckets": true', '    }', '}'].join('\n');
}

const MORNING = CLICKS[1]?.at ?? 33_300;

const FEEDBACK: Record<FixId, LocalizedText> = {
  'expires-30d': L(
    'Now no link works at all, not even at 02:40. SigV4 query authentication allows at most 604800 seconds, and S3 rejects anything longer with `AuthorizationQueryParametersError`. The URL\'s own expiry was never the problem: it was already seven days.',
    'Giờ không link nào chạy, kể cả lúc 02:40. Xác thực SigV4 qua query string cho phép tối đa 604800 giây, và S3 từ chối mọi giá trị dài hơn với `AuthorizationQueryParametersError`. Hạn dùng của chính URL chưa bao giờ là vấn đề: nó vốn đã là bảy ngày.',
  ),
  'longer-session': L(
    'The 09:15 click works now, the auditor three days later still gets `ExpiredToken`. A role session lasts at most 12 hours, so a URL signed with it can never last seven days. (A session obtained by role chaining is capped at one hour whatever you ask for.)',
    'Lần bấm lúc 09:15 giờ chạy được, kiểm toán viên ba ngày sau vẫn nhận `ExpiredToken`. Một role session kéo dài tối đa 12 giờ, nên URL ký bằng nó không bao giờ sống được bảy ngày. (Session có được nhờ role chaining bị giới hạn một giờ dù bạn xin bao lâu.)',
  ),
  'iam-user': L(
    'A long-term access key does make a URL last seven days, but now every click gets `AccessDenied` for `kms:Decrypt`: a presigned request acts as its signer, and the key policy of `alias/orders-exports` only lets the `exports-job` role use the key. You could add the user to the key policy, but then a static access key that never expires, stored in a secret, can read every export. That trades an outage for a standing risk.',
    'Access key dài hạn đúng là giúp URL sống bảy ngày, nhưng giờ lần bấm nào cũng nhận `AccessDenied` cho `kms:Decrypt`: một request đã ký trước hành động với tư cách người ký, và key policy của `alias/orders-exports` chỉ cho role `exports-job` dùng key. Bạn có thể thêm user vào key policy, nhưng khi đó một access key tĩnh không bao giờ hết hạn, nằm trong một secret, đọc được mọi export. Đó là đổi một sự cố lấy một rủi ro thường trực.',
  ),
  'public-policy': L(
    'S3 refuses the policy: `BlockPublicPolicy` is on, as it is by default for every new bucket, so `PutBucketPolicy` fails with AccessDenied and nothing changes. That is Block Public Access doing its job. Even a public policy would not help here: anonymous requests cannot use a KMS key, so SSE-KMS objects are never readable anonymously.',
    'S3 từ chối policy: `BlockPublicPolicy` đang bật, như mặc định với mọi bucket mới, nên `PutBucketPolicy` thất bại với AccessDenied và không có gì thay đổi. Đó là Block Public Access đang làm đúng việc. Kể cả một policy public cũng không giúp được: request ẩn danh không dùng được KMS key, nên object SSE-KMS không bao giờ đọc ẩn danh được.',
  ),
  'on-demand': L(
    'The email now carries a portal link. On each click the portal checks the partner and the link\'s age, then signs a five-minute URL with credentials the SDK keeps fresh, and redirects. Every click within the week downloads the file, the forwarded email from last week gets 410, no long-term key exists and the bucket stays private.',
    'Email giờ chứa một đường link tới portal. Mỗi lần bấm, portal kiểm tra đối tác và tuổi của link, rồi ký một URL năm phút bằng credential mà SDK luôn giữ mới, và chuyển hướng. Mọi lần bấm trong tuần đều tải được tệp, email chuyển tiếp từ tuần trước nhận 410, không có key dài hạn nào tồn tại và bucket vẫn riêng tư.',
  ),
};

export const expiredLinksChallenge: ChallengeDefinition = {
  brief: L(
    `Every night at 02:00 the job \`export-partner-orders\` assumes the role \`${ROLE}\`, writes the day's export for each partner to \`s3://${EXPORT_BUCKET}/exports/\`, presigns a GET with \`aws s3 presign --expires-in ${WEEK}\` and emails the link: "valid for 7 days". The bucket uses SSE-KMS with the customer managed key \`alias/orders-exports\` and has Block Public Access on. Partners say the links work for "about an hour" and then show an XML error. The night shift at Acme Logistics can always download; the morning team never can.`,
    `Mỗi đêm lúc 02:00, job \`export-partner-orders\` assume role \`${ROLE}\`, ghi export trong ngày của từng đối tác vào \`s3://${EXPORT_BUCKET}/exports/\`, ký trước một GET bằng \`aws s3 presign --expires-in ${WEEK}\` và email đường link: "có hiệu lực 7 ngày". Bucket dùng SSE-KMS với customer managed key \`alias/orders-exports\` và bật Block Public Access. Đối tác nói link chạy được "khoảng một giờ" rồi hiện lỗi XML. Ca đêm ở Acme Logistics lúc nào cũng tải được; đội buổi sáng thì không bao giờ.`,
  ),
  objective: L(
    'Every click within seven days of the email downloads the export, a link older than seven days no longer works, and the bucket stays private.',
    'Mọi lần bấm trong vòng bảy ngày kể từ email đều tải được export, link quá bảy ngày thì không còn chạy, và bucket vẫn riêng tư.',
  ),
  symptom: () => run().trace,
  diagnostics: [
    { id: 'url', label: L('Split the emailed URL into its query parameters', 'Tách URL trong email thành các tham số query'), command: "echo \"$URL\" | tr '?&' '\\n\\n'", run: () => urlParts(run().setup) },
    {
      id: 'curl',
      label: L('Fetch the URL the way the morning team does', 'Tải URL như đội buổi sáng làm'),
      command: 'curl -s "$URL" | xmllint --format -',
      run: () => {
        const s = run().setup;
        const url: PresignedUrl = { signer: s.signer, signedAt: SIGNED_AT, expiresIn: s.expiresIn };
        const result = getPresigned(url, MORNING);
        return result.status === 200 ? '(18734212 bytes of gzip)' : errorXml(result, url, MORNING).join('\n');
      },
    },
    {
      id: 'cloudtrail',
      label: L('Find the job\'s AssumeRole call in CloudTrail', 'Tìm lời gọi AssumeRole của job trong CloudTrail'),
      command: `aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=AssumeRole --start-time 2026-12-21T01:59:00Z --max-results 1 --query 'Events[0].CloudTrailEvent' --output text | jq '{eventTime, eventName, requestParameters, responseElements: {credentials: .responseElements.credentials | {accessKeyId, expiration}}}'`,
      run: () => assumeRoleEvent(run().setup),
    },
    { id: 'role', label: L('Read the role\'s maximum session duration', 'Đọc thời lượng session tối đa của role'), command: `aws iam get-role --role-name ${ROLE} --query 'Role.{Arn: Arn, MaxSessionDuration: MaxSessionDuration}'`, run: () => getRole(run().setup) },
    { id: 'head-object', label: L('Inspect the export object', 'Xem object export'), command: `aws s3api head-object --bucket ${EXPORT_BUCKET} --key ${KEY}`, run: headObject },
    { id: 'public-access', label: L('Read the bucket\'s Block Public Access settings', 'Đọc thiết lập Block Public Access của bucket'), command: `aws s3api get-public-access-block --bucket ${EXPORT_BUCKET}`, run: publicAccessBlock },
  ],
  fixes: [
    { id: 'expires-30d', label: L('Presign with `--expires-in 2592000` (30 days) so the links have headroom', 'Ký trước với `--expires-in 2592000` (30 ngày) để link có dư thời gian') },
    { id: 'longer-session', label: L('Raise the role\'s `MaxSessionDuration` to 43200 and assume it with `--duration-seconds 43200`', 'Tăng `MaxSessionDuration` của role lên 43200 và assume nó với `--duration-seconds 43200`') },
    { id: 'iam-user', label: L('Create an IAM user `exports-presigner` allowed `s3:GetObject` on `exports/*` and presign with its access key', 'Tạo IAM user `exports-presigner` được phép `s3:GetObject` trên `exports/*` và ký trước bằng access key của nó') },
    { id: 'public-policy', label: L('Add a bucket policy that allows `s3:GetObject` on `exports/*` to `"Principal": "*"`', 'Thêm một bucket policy cho phép `"Principal": "*"` gọi `s3:GetObject` trên `exports/*`') },
    { id: 'on-demand', label: L('Email a portal link instead; on each click the portal, running as `exports-job`, checks the partner and the link\'s age and redirects to a freshly presigned 5-minute URL', 'Email một đường link tới portal; mỗi lần bấm, portal chạy với role `exports-job` kiểm tra đối tác và tuổi của link rồi chuyển hướng tới một URL vừa ký, hạn 5 phút') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const { trace } = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The URL says `X-Amz-Expires=604800`, yet the morning click fails. Read the error code: is it the URL that expired, or something the URL carries?', 'URL ghi `X-Amz-Expires=604800`, vậy mà lần bấm buổi sáng thất bại. Hãy đọc mã lỗi: thứ hết hạn là URL, hay một thứ URL mang theo?'),
    L('The access key ID starts with `ASIA` and the URL carries `X-Amz-Security-Token`: it was signed with temporary credentials. CloudTrail shows when they expired.', 'Access key ID bắt đầu bằng `ASIA` và URL mang `X-Amz-Security-Token`: nó được ký bằng credential tạm thời. CloudTrail cho biết chúng hết hạn lúc nào.'),
    L('A presigned URL can never outlive the credentials that signed it, and a role session lasts 12 hours at most. Either sign with something that lives seven days and can use the KMS key, or do not sign until the partner clicks.', 'Một URL ký trước không bao giờ sống lâu hơn credential đã ký nó, và một role session dài tối đa 12 giờ. Hoặc ký bằng thứ sống được bảy ngày và dùng được KMS key, hoặc đừng ký cho tới khi đối tác bấm.'),
  ],
  solution: L(
    `A presigned URL is a request signed in advance with somebody's credentials, and S3 evaluates it when it arrives: the signature, \`X-Amz-Expires\`, the session token and the signer's permissions, including permission to use the object's KMS key. The job signed with the credentials of a role session that \`assume-role\` created with its default one-hour duration, so every link died at 03:00 with \`ExpiredToken\` although it claimed seven days. Asking for more than ${WEEK} seconds is rejected outright, a 12-hour session only moves the cliff, an IAM user's key outlives the week but cannot decrypt SSE-KMS objects until the key policy is widened, and Block Public Access refuses a public policy, which could not read KMS-encrypted objects anyway. Signing on demand puts the seven-day rule in the portal, where it belongs, and keeps every URL short-lived and every credential temporary.`,
    `URL ký trước là một request được ký sẵn bằng credential của ai đó, và S3 đánh giá nó lúc nó tới: chữ ký, \`X-Amz-Expires\`, session token và quyền của người ký, kể cả quyền dùng KMS key của object. Job ký bằng credential của một role session mà \`assume-role\` tạo ra với thời lượng mặc định một giờ, nên link nào cũng chết lúc 03:00 với \`ExpiredToken\` dù nó hứa bảy ngày. Xin hơn ${WEEK} giây thì bị từ chối thẳng, session 12 giờ chỉ dời vách đá đi, key của IAM user sống qua được một tuần nhưng không giải mã được object SSE-KMS cho tới khi key policy được nới ra, còn Block Public Access từ chối policy public, thứ vốn cũng không đọc được object mã hoá bằng KMS. Ký theo yêu cầu đặt luật bảy ngày vào portal, đúng chỗ của nó, và giữ mọi URL ngắn hạn, mọi credential tạm thời.`,
  ),
};
