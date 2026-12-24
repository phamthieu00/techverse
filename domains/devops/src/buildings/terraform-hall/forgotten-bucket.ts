import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { apply, cloneState, hasChanges, hex, plan, renderPlan, stateList, summaryLine, type Cloud, type Config, type ResourceBlock, type StateFile } from './terraform';
import { filePanel, provision, STATE_BUCKET, STATE_KEY, terminalPanel, WEB_CONFIG } from './story';

/**
 * Challenge: two applies against the same state ran at once on Tuesday, and
 * the S3 backend had no locking configured. Both started from serial 41; the
 * one that wrote last erased the other's record of the bucket it created.
 * Now `main` wants to create a bucket that already exists. Every diagnostic
 * prints from the backend versions and the fake AWS that `incident()` builds.
 */

const BUCKET = 'shop-prod-invoice-exports';
const EXPORTS = 214;

const BUCKET_BLOCK: ResourceBlock = { address: 'aws_s3_bucket.invoice_exports', attrs: { bucket: BUCKET } };
const IPSET_BLOCK: ResourceBlock = {
  address: 'aws_wafv2_ip_set.scrapers',
  attrs: { name: 'scrapers', scope: 'REGIONAL', ip_address_version: 'IPV4', addresses: ['203.0.113.0/24', '198.51.100.77/32'] },
};

const CONFIG_CI: Config = { resources: [...WEB_CONFIG.resources, BUCKET_BLOCK] };
const CONFIG_LAPTOP: Config = { resources: [...WEB_CONFIG.resources, IPSET_BLOCK] };
const CONFIG_MAIN: Config = { resources: [...WEB_CONFIG.resources, BUCKET_BLOCK, IPSET_BLOCK] };

const NODES: TraceNode[] = [
  { id: 'ci', kind: 'stage', label: L('CI runner', 'CI runner'), caption: 'terraform apply -auto-approve', position: { x: 0, y: -120 } },
  { id: 'laptop', kind: 'client', label: L("Linh's laptop", 'Laptop của Linh'), caption: 'hotfix/block-scrapers', position: { x: 0, y: 120 } },
  { id: 'backend', kind: 'storage', label: L('S3 backend (versioned)', 'S3 backend (có versioning)'), caption: `s3://${STATE_BUCKET}/${STATE_KEY}`, position: { x: 300, y: 0 } },
  { id: 'aws', kind: 'service', label: L('AWS APIs', 'Các API của AWS'), caption: 'eu-central-1', position: { x: 600, y: 0 } },
];

const LINKS: TraceLink[] = [
  { id: 'ci-backend', a: 'ci', b: 'backend', label: 'HTTPS' },
  { id: 'laptop-backend', a: 'laptop', b: 'backend', label: 'HTTPS' },
  { id: 'ci-aws', a: 'ci', b: 'aws', label: 'HTTPS' },
  { id: 'laptop-aws', a: 'laptop', b: 'aws', label: 'HTTPS' },
];

interface Version {
  versionId: string;
  lastModified: string;
  state: StateFile;
}

interface Backend {
  lockfile: boolean;
  versions: Version[];
}

interface Incident {
  cloud: Cloud;
  backend: Backend;
  /** Objects in the invoice exports bucket: written by the invoicing job, unknown to Terraform. */
  exports: number;
  ciLog: string[];
  laptopLog: string[];
  t: ReturnType<typeof traceBuilder>;
}

const VERSION_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._';

function versionId(seed: string): string {
  return (hex(`version:${seed}`, 64).match(/../g) ?? []).map((pair) => VERSION_CHARS[parseInt(pair, 16) % VERSION_CHARS.length]).join('');
}

function latest(backend: Backend): Version {
  const last = backend.versions[backend.versions.length - 1];
  if (!last) throw new Error('empty backend');
  return last;
}

function put(backend: Backend, state: StateFile, at: string): Version {
  const version = { versionId: versionId(`${backend.versions.length}:${at}`), lastModified: at, state: cloneState(state) };
  backend.versions.push(version);
  return version;
}

function backendTf(backend: Backend): string[] {
  const args: [string, string][] = [['bucket', `"${STATE_BUCKET}"`], ['key', `"${STATE_KEY}"`], ['region', '"eu-central-1"'], ['encrypt', 'true'], ...(backend.lockfile ? [['use_lockfile', 'true'] as [string, string]] : [])];
  const width = Math.max(...args.map(([key]) => key.length));
  return ['terraform {', '  backend "s3" {', ...args.map(([key, value]) => `    ${key.padEnd(width)} = ${value}`), '  }', '}'];
}

function incident(id: string): Incident {
  const { cloud, state } = provision(WEB_CONFIG, 41, 'shop-prod');
  const backend: Backend = { lockfile: false, versions: [] };
  put(backend, state, '2026-12-19T16:40:12.000Z');
  const t = traceBuilder({ id, title: L('The bucket Terraform forgot', 'Bucket mà Terraform quên mất'), nodes: NODES, links: LINKS, lanes: ['ci', 'laptop', 'backend', 'aws'] });

  t.phase(L('Tuesday 14:02', 'Thứ Ba 14:02'));
  const ciRead = latest(backend).state;
  t.hop('ci', 'backend', {
    duration: 200,
    title: L(`Pipeline #311 reads serial ${ciRead.serial}`, `Pipeline #311 đọc serial ${ciRead.serial}`),
    detail: L(`PR #88 (add the invoice exports bucket) was merged to \`main\`, and the pipeline runs \`terraform apply -auto-approve\`. \`backend.tf\` configures no lock, so there is nothing to acquire.`, `PR #88 (thêm bucket xuất hoá đơn) đã được merge vào \`main\`, và pipeline chạy \`terraform apply -auto-approve\`. \`backend.tf\` không cấu hình khoá nào, nên chẳng có gì để lấy.`),
  });
  const laptopRead = latest(backend).state;
  t.hop('laptop', 'backend', {
    duration: 200,
    title: L(`Linh's apply reads serial ${laptopRead.serial}`, `Lần apply của Linh đọc serial ${laptopRead.serial}`),
    detail: L('Four seconds later, during a scraping attack, Linh applies a hotfix branch from her laptop that adds a WAF IP set. Nothing tells either run that the other one exists.', 'Bốn giây sau, giữa một đợt bị cào dữ liệu, Linh apply một nhánh hotfix từ laptop để thêm một WAF IP set. Không có gì báo cho lần chạy nào biết lần kia đang tồn tại.'),
  });

  const ciPlan = plan(CONFIG_CI, ciRead, cloud);
  const ciResult = apply(ciPlan, cloud);
  t.hop('ci', 'aws', { duration: 900, status: 'success', title: same(`CreateBucket ${BUCKET}`), detail: L(`Planned from serial ${ciRead.serial}: ${summaryLine(ciPlan)}`, `Lập plan từ serial ${ciRead.serial}: ${summaryLine(ciPlan)}`), state: [terminalPanel('ci', 'terraform apply -auto-approve', ciResult.log)] });
  const laptopPlan = plan(CONFIG_LAPTOP, laptopRead, cloud);
  const laptopResult = apply(laptopPlan, cloud);
  t.hop('laptop', 'aws', { duration: 1100, status: 'success', title: same('CreateIPSet scrapers'), detail: L(`Also planned from serial ${laptopRead.serial}, so this run has never heard of the bucket: ${summaryLine(laptopPlan)}`, `Cũng lập plan từ serial ${laptopRead.serial}, nên lần chạy này chưa từng nghe tới bucket: ${summaryLine(laptopPlan)}`), state: [terminalPanel('laptop', 'terraform apply', laptopResult.log)] });

  const ciVersion = put(backend, ciResult.state, '2026-12-22T14:02:19.000Z');
  t.hop('ci', 'backend', { duration: 200, status: 'success', title: L(`#311 writes serial ${ciVersion.state.serial}`, `#311 ghi serial ${ciVersion.state.serial}`), detail: L('The state now records the bucket.', 'State giờ đã ghi nhận bucket.') });
  const laptopVersion = put(backend, laptopResult.state, '2026-12-22T14:02:26.000Z');
  t.hop('laptop', 'backend', {
    duration: 200,
    status: 'info',
    title: L(`Linh writes serial ${laptopVersion.state.serial}, seven seconds later`, `Linh ghi serial ${laptopVersion.state.serial}, bảy giây sau`),
    detail: L('A plain PutObject: the last writer wins. Both runs printed "Apply complete!".', 'Một lệnh PutObject bình thường: ai ghi sau thắng. Cả hai lần chạy đều in "Apply complete!".'),
  });

  t.phase(L('Tuesday afternoon', 'Chiều thứ Ba'));
  t.local('aws', { duration: 600, title: L(`The invoicing job writes ${EXPORTS} exports`, `Job hoá đơn ghi ${EXPORTS} file xuất`), detail: L(`Finance starts using the new bucket. Terraform does not manage objects in it; they are data.`, `Bộ phận tài chính bắt đầu dùng bucket mới. Terraform không quản lý các object trong đó; chúng là dữ liệu.`) });
  return { cloud, backend, exports: EXPORTS, ciLog: ciResult.log, laptopLog: laptopResult.log, t };
}

/** The next pipeline on `main`, then a follow-up plan. */
function finish(inc: Incident, config: Config, run: number): Trace {
  const { cloud, backend, t } = inc;
  t.phase(L(`Pipeline #${run} on main`, `Pipeline #${run} trên main`));
  const read = latest(backend).state;
  const p = plan(config, read, cloud);
  t.hop('ci', 'backend', {
    duration: 200,
    title: L(`Read serial ${read.serial}${backend.lockfile ? ' (lock acquired)' : ''}`, `Đọc serial ${read.serial}${backend.lockfile ? ' (đã lấy khoá)' : ''}`),
    detail: L(`\`main\` now contains both PR #88 and Linh's hotfix. ${summaryLine(p)}`, `\`main\` giờ chứa cả PR #88 lẫn hotfix của Linh. ${summaryLine(p)}`),
    state: [terminalPanel('ci', 'terraform plan', renderPlan(p))],
  });
  const result = apply(p, cloud);
  t.hop('ci', 'aws', {
    duration: 900,
    status: result.ok ? 'success' : 'error',
    title: result.ok ? same(result.log[result.log.length - 1] ?? '') : same(result.errors[0]?.[0]?.split(':')[0] ?? 'Error'),
    detail: result.ok ? L('Every planned operation succeeded.', 'Mọi thao tác trong plan đều thành công.') : L('AWS refuses to create something that already exists.', 'AWS từ chối tạo một thứ đã tồn tại.'),
    state: [terminalPanel('ci', 'terraform apply -auto-approve', result.log)],
  });
  if (result.ok) put(backend, result.state, `2026-12-23T09:1${run % 10}:00.000Z`);
  const again = plan(config, latest(backend).state, cloud);
  const clean = !hasChanges(again) && again.errors.length === 0;
  const bucketLive = cloud.objects.some((o) => o.type === 'aws_s3_bucket' && o.attrs.bucket === BUCKET);
  const exportsKept = bucketLive && inc.exports === EXPORTS;
  t.local('ci', {
    duration: 500,
    status: clean ? 'success' : 'error',
    title: same('terraform plan'),
    detail: clean ? L('State, configuration and AWS agree.', 'State, cấu hình và AWS khớp nhau.') : L('The next run would try the same thing again.', 'Lần chạy kế tiếp sẽ lại thử đúng việc đó.'),
    state: [terminalPanel('ci', 'terraform plan', renderPlan(again))],
  });
  const ok = result.ok && clean && exportsKept && backend.lockfile;
  return t.build(
    {
      ok,
      code: ok ? 'state-repaired' : !result.ok ? 'apply-failed' : !exportsKept ? 'data-lost' : !backend.lockfile ? 'still-unlocked' : 'not-clean',
      summary: ok
        ? L(`The bucket is back in state with its ${EXPORTS} exports, the follow-up plan is clean, and runs now take a lock.`, `Bucket đã trở lại state cùng ${EXPORTS} file xuất, lần plan tiếp theo sạch, và các lần chạy giờ đều lấy khoá.`)
        : !result.ok
          ? L(`Pipeline #${run} failed: ${result.errors[0]?.[0] ?? ''}`, `Pipeline #${run} thất bại: ${result.errors[0]?.[0] ?? ''}`)
          : !exportsKept
            ? L(`The pipeline is green, but the bucket is new and empty: ${EXPORTS} invoice exports were deleted.`, `Pipeline xanh, nhưng bucket là bucket mới và trống: ${EXPORTS} file xuất hoá đơn đã bị xoá.`)
            : L('The plan is clean, but nothing stops the next two runs from overwriting each other again.', 'Plan đã sạch, nhưng không gì ngăn hai lần chạy tiếp theo lại ghi đè lên nhau.'),
    },
    { applyOk: result.ok, clean, exportsKept, locked: backend.lockfile },
  );
}

// --- Diagnostics -------------------------------------------------------------------------------

function shell(command: string, lines: string[]): string {
  return [`$ ${command}`, ...lines].join('\n');
}

const VERSIONS_CMD = `aws s3api list-object-versions --bucket ${STATE_BUCKET} --prefix ${STATE_KEY} --query 'Versions[].[VersionId,LastModified,IsLatest,Size]' --output text`;
const SERIALS_CMD = `for v in $(aws s3api list-object-versions --bucket ${STATE_BUCKET} --prefix ${STATE_KEY} --query 'Versions[].VersionId' --output text); do aws s3api get-object --bucket ${STATE_BUCKET} --key ${STATE_KEY} --version-id "$v" /tmp/s.json >/dev/null; jq -c '{serial, lineage, resources: [.resources[] | "\\(.type).\\(.name)"]}' /tmp/s.json; done`;

function versionLines(backend: Backend): string[] {
  const last = latest(backend);
  return [...backend.versions].reverse().map((v) => `${v.versionId}\t${v.lastModified.replace('.000Z', '+00:00')}\t${v === last ? 'True' : 'False'}\t${JSON.stringify(v.state).length * 9}`);
}

function serialLines(backend: Backend): string[] {
  return [...backend.versions].reverse().map((v) => JSON.stringify({ serial: v.state.serial, lineage: v.state.lineage, resources: v.state.resources.map((r) => r.address) }));
}

function bucketLines(inc: Incident): string[] {
  const exists = inc.cloud.objects.some((o) => o.type === 'aws_s3_bucket' && o.attrs.bucket === BUCKET);
  if (!exists) return ['', 'An error occurred (404) when calling the HeadBucket operation: Not Found'];
  return ['{', '    "BucketRegion": "eu-central-1",', '    "AccessPointAlias": false', '}', '', `Total Objects: ${inc.exports}`, `   Total Size: ${(inc.exports * 0.0857).toFixed(1)} MiB`];
}

function applyComplete(log: string[]): string[] {
  return log.filter((line) => line.startsWith('Apply complete!') || line.includes('Creation complete'));
}

// --- Fixes ---------------------------------------------------------------------------------------

type Fix = 'rerun' | 'lock-only' | 'rollback' | 'recreate' | 'import';

function attemptFix(fix: Fix): { trace: Trace; feedback: LocalizedText } {
  const inc = incident(`terraform-forgotten-bucket-${fix}`);
  const { backend, cloud, t } = inc;
  t.phase(L('Your fix', 'Cách sửa của bạn'));
  let config = CONFIG_MAIN;
  let feedback: LocalizedText;
  switch (fix) {
    case 'rerun': {
      t.local('ci', { duration: 200, title: L('Re-run the failed job', 'Chạy lại job bị lỗi'), detail: L('Same commit, same state.', 'Cùng commit, cùng state.') });
      feedback = L(
        `Nothing changed between the runs: state serial ${latest(backend).state.serial} still has no \`${BUCKET_BLOCK.address}\`, so Terraform plans to create it again and S3 answers \`BucketAlreadyOwnedByYou\` again. Re-running only helps with transient errors.`,
        `Giữa hai lần chạy không có gì thay đổi: state serial ${latest(backend).state.serial} vẫn không có \`${BUCKET_BLOCK.address}\`, nên Terraform lại lên kế hoạch tạo nó và S3 lại trả lời \`BucketAlreadyOwnedByYou\`. Chạy lại chỉ giúp được với lỗi thoáng qua.`,
      );
      break;
    }
    case 'lock-only': {
      backend.lockfile = true;
      t.local('ci', { duration: 400, title: same('use_lockfile = true · terraform init -reconfigure'), detail: L('Locking is on from now on.', 'Từ giờ khoá đã được bật.'), state: [filePanel('ci', 'backend.tf', backendTf(backend))] });
      feedback = L(
        'Locking is the right prevention, and every S3 backend should have it, but it only protects future runs. The record of the bucket was already lost on Tuesday: state still does not know the bucket exists, so the plan still wants to create it.',
        'Khoá là cách phòng ngừa đúng, và S3 backend nào cũng nên có, nhưng nó chỉ bảo vệ các lần chạy sau này. Bản ghi về bucket đã mất từ hôm thứ Ba: state vẫn không biết bucket tồn tại, nên plan vẫn muốn tạo nó.',
      );
      break;
    }
    case 'rollback': {
      const ciVersion = backend.versions[1];
      if (ciVersion) put(backend, ciVersion.state, '2026-12-23T09:05:00.000Z');
      t.hop('ci', 'backend', {
        duration: 300,
        title: L('Restore the version pipeline #311 wrote', 'Khôi phục phiên bản mà pipeline #311 đã ghi'),
        detail: L('`aws s3api copy-object` with `?versionId=` makes that older version the latest one again.', '`aws s3api copy-object` với `?versionId=` biến phiên bản cũ đó thành bản mới nhất một lần nữa.'),
        state: [terminalPanel('ci', 'terraform state list', stateList(latest(backend).state))],
      });
      feedback = L(
        "Both serial-42 versions are incomplete: #311's knows the bucket but not Linh's IP set, and Linh's knows the IP set but not the bucket. Restoring one swaps which object is forgotten, and now WAF answers `WAFDuplicateItemException` for the IP set. Neither version is the truth; you have to merge them.",
        'Cả hai phiên bản serial 42 đều thiếu: bản của #311 biết bucket nhưng không biết IP set của Linh, còn bản của Linh biết IP set nhưng không biết bucket. Khôi phục một bản chỉ đổi object nào bị quên, và giờ WAF trả lời `WAFDuplicateItemException` cho IP set. Không phiên bản nào là sự thật; bạn phải gộp chúng lại.',
      );
      break;
    }
    case 'recreate': {
      cloud.objects = cloud.objects.filter((o) => !(o.type === 'aws_s3_bucket' && o.attrs.bucket === BUCKET));
      inc.exports = 0;
      t.local('aws', { duration: 400, status: 'error', title: same(`aws s3 rb s3://${BUCKET} --force`), detail: L(`Deletes every object in the bucket, then the bucket.`, `Xoá mọi object trong bucket, rồi xoá bucket.`), state: [terminalPanel('aws', `aws s3 rb s3://${BUCKET} --force`, [`remove_bucket: ${BUCKET}`])] });
      feedback = L(
        `The pipeline goes green because Terraform creates a new, empty bucket, but the ${EXPORTS} invoice exports went with the old one. Deleting real infrastructure to make state happy is backwards: bring state to the infrastructure. And nothing stops the next race.`,
        `Pipeline xanh lại vì Terraform tạo một bucket mới, trống trơn, nhưng ${EXPORTS} file xuất hoá đơn đã đi cùng bucket cũ. Xoá hạ tầng thật để chiều state là làm ngược: hãy đưa state về khớp với hạ tầng. Và cũng không gì ngăn được cuộc đua tiếp theo.`,
      );
      break;
    }
    case 'import': {
      backend.lockfile = true;
      config = { ...CONFIG_MAIN, imports: [{ to: BUCKET_BLOCK.address, id: BUCKET }] };
      t.local('ci', {
        duration: 500,
        title: L('Lock the backend and import the bucket', 'Khoá backend và import bucket'),
        detail: L('`use_lockfile = true` in `backend.tf`, `terraform init -reconfigure`, and an `import` block for the bucket in the pull request, so the plan shows exactly what will be adopted.', '`use_lockfile = true` trong `backend.tf`, `terraform init -reconfigure`, và một khối `import` cho bucket trong pull request, để plan cho thấy chính xác thứ gì sẽ được nhận vào.'),
        state: [filePanel('ci', 'backend.tf', backendTf(backend)), filePanel('ci', 'imports.tf', ['import {', `  to = ${BUCKET_BLOCK.address}`, `  id = "${BUCKET}"`, '}'], 'imports')],
      });
      feedback = L(
        `Fixed. The \`import\` block adopted the existing bucket into state (\`Plan: 1 to import, 0 to add, 0 to change, 0 to destroy.\`), the ${EXPORTS} exports were never touched, and with \`use_lockfile = true\` the second of two concurrent runs now fails fast with "Error acquiring the state lock" instead of overwriting state. Keep S3 versioning on the state bucket: it is what let you see both serial-42 writes.`,
        `Đã sửa xong. Khối \`import\` đã nhận bucket hiện có vào state (\`Plan: 1 to import, 0 to add, 0 to change, 0 to destroy.\`), ${EXPORTS} file xuất không hề bị động tới, và với \`use_lockfile = true\`, lần chạy thứ hai trong hai lần chạy đồng thời giờ sẽ dừng ngay với "Error acquiring the state lock" thay vì ghi đè state. Hãy giữ versioning trên bucket chứa state: nhờ nó bạn mới thấy được cả hai lần ghi serial 42.`,
      );
      break;
    }
  }
  return { trace: finish(inc, config, 315), feedback };
}

const FIX_IDS: Fix[] = ['rerun', 'lock-only', 'rollback', 'recreate', 'import'];

export const forgottenBucket: ChallengeDefinition = {
  brief: L(
    `Since Tuesday every pipeline on \`main\` in \`envs/prod\` fails at \`terraform apply\` with \`BucketAlreadyOwnedByYou\` for \`${BUCKET}\`, a bucket PR #88 added and pipeline #311 created successfully. Finance has been writing invoice exports to it ever since. Nobody has touched the bucket by hand. The state lives in S3, with versioning on.`,
    `Từ thứ Ba, mọi pipeline trên \`main\` của \`envs/prod\` đều hỏng ở \`terraform apply\` với lỗi \`BucketAlreadyOwnedByYou\` cho \`${BUCKET}\`, một bucket mà PR #88 đã thêm và pipeline #311 đã tạo thành công. Bộ phận tài chính ghi file xuất hoá đơn vào đó từ hôm ấy. Không ai động tay vào bucket. State nằm trên S3, có bật versioning.`,
  ),
  objective: L(
    `The pipeline on \`main\` applies cleanly and the next plan prints \`No changes.\`, the bucket keeps its ${EXPORTS} exports, and two runs can no longer write state at the same time.`,
    `Pipeline trên \`main\` apply thành công và lần plan tiếp theo in ra \`No changes.\`, bucket giữ nguyên ${EXPORTS} file xuất, và hai lần chạy không còn có thể ghi state cùng lúc.`,
  ),
  symptom: () => finish(incident('terraform-forgotten-bucket'), CONFIG_MAIN, 314),
  diagnostics: [
    { id: 'plan', label: L('What the pipeline plans', 'Pipeline lập plan gì'), command: 'terraform plan', run: () => {
      const inc = incident('diag');
      return shell('terraform plan', renderPlan(plan(CONFIG_MAIN, latest(inc.backend).state, inc.cloud)));
    } },
    { id: 'state', label: L('What state tracks', 'State đang theo dõi gì'), command: 'terraform state list', run: () => shell('terraform state list', stateList(latest(incident('diag').backend).state)) },
    { id: 'bucket', label: L('Does the bucket exist?', 'Bucket có tồn tại không?'), command: `aws s3api head-bucket --bucket ${BUCKET} && aws s3 ls s3://${BUCKET} --recursive --summarize | tail -2`, run: () => shell(`aws s3api head-bucket --bucket ${BUCKET} && aws s3 ls s3://${BUCKET} --recursive --summarize | tail -2`, bucketLines(incident('diag'))) },
    { id: 'runs', label: L("Tuesday's apply logs", 'Log apply hôm thứ Ba'), command: "gh run view 311 --log | grep -E 'complete'; # and Linh's terminal", run: () => {
      const inc = incident('diag');
      return [shell("gh run view 311 --log | grep -E 'complete'", applyComplete(inc.ciLog)), shell("# Linh's laptop, 14:02", applyComplete(inc.laptopLog))].join('\n\n');
    } },
    { id: 'versions', label: L('Versions of the state object', 'Các phiên bản của object state'), command: VERSIONS_CMD, run: () => shell(VERSIONS_CMD, versionLines(incident('diag').backend)) },
    { id: 'serials', label: L('Serial and resources in each version', 'Serial và resource trong từng phiên bản'), command: SERIALS_CMD, run: () => shell(SERIALS_CMD, serialLines(incident('diag').backend)) },
    { id: 'backend', label: L('Backend configuration', 'Cấu hình backend'), command: 'cat backend.tf', run: () => shell('cat backend.tf', backendTf(incident('diag').backend)) },
  ],
  fixes: [
    { id: 'rerun', label: L('Re-run the failed pipeline', 'Chạy lại pipeline bị lỗi') },
    { id: 'lock-only', label: L('Add `use_lockfile = true` to the backend and re-run', 'Thêm `use_lockfile = true` vào backend rồi chạy lại') },
    { id: 'rollback', label: L('Restore the state version pipeline #311 wrote, then re-run', 'Khôi phục phiên bản state mà pipeline #311 đã ghi, rồi chạy lại') },
    { id: 'recreate', label: L('`aws s3 rb --force` the bucket and let Terraform create it', '`aws s3 rb --force` bucket rồi để Terraform tạo lại') },
    { id: 'import', label: L('Add `use_lockfile = true` and an `import` block for the bucket, then run the pipeline', 'Thêm `use_lockfile = true` và một khối `import` cho bucket, rồi chạy pipeline') },
  ],
  attempt(fixId) {
    if (!FIX_IDS.includes(fixId as Fix)) {
      return { solved: false, trace: finish(incident('terraform-forgotten-bucket'), CONFIG_MAIN, 314), feedback: L('Nothing changed.', 'Không có gì thay đổi.') };
    }
    const { trace, feedback } = attemptFix(fixId as Fix);
    return { solved: trace.outcome.ok, trace, feedback };
  },
  hints: [
    L('Terraform wants to create a bucket that AWS says you already own. Compare what `terraform state list` tracks with what the configuration declares.', 'Terraform muốn tạo một bucket mà AWS bảo bạn đã sở hữu. Hãy so sánh những gì `terraform state list` theo dõi với những gì cấu hình khai báo.'),
    L("Two applies finished seven seconds apart on Tuesday. Which serial did each one start from, and what did each one write?", 'Hai lần apply kết thúc cách nhau bảy giây hôm thứ Ba. Mỗi lần bắt đầu từ serial nào, và mỗi lần đã ghi gì?'),
    L('There are two problems: state has lost an object that really exists, and nothing in `backend.tf` stops it happening again. Which command brings an existing object under management without touching it?', 'Có hai vấn đề: state đã mất một object vẫn đang tồn tại thật, và không có gì trong `backend.tf` ngăn chuyện này lặp lại. Lệnh nào đưa một object có sẵn vào quản lý mà không động tới nó?'),
  ],
  solution: L(
    `The S3 backend had no locking (\`use_lockfile\` or the older \`dynamodb_table\`). On Tuesday pipeline #311 and Linh's laptop both read state serial 41 within seconds. #311 created the bucket and wrote serial 42 with it; Linh's run created the WAF IP set and wrote its own serial 42 seven seconds later, built from serial 41, so it did not contain the bucket. S3 keeps both versions, but only the last one is current. Since then every plan sees a bucket in the configuration with no state entry and tries to create it. Re-running and turning on locking alone change nothing about the lost record; restoring #311's version forgets the IP set instead; deleting the bucket destroys data to satisfy state. The fix is to adopt the existing bucket with an \`import\` block (or \`terraform import aws_s3_bucket.invoice_exports ${BUCKET}\`) and to turn on locking so a second concurrent run fails with "Error acquiring the state lock". Run applies from one place, the pipeline, wherever you can.`,
    `S3 backend không có khoá (\`use_lockfile\` hoặc \`dynamodb_table\` kiểu cũ). Hôm thứ Ba, pipeline #311 và laptop của Linh cùng đọc state serial 41 trong vòng vài giây. #311 tạo bucket và ghi serial 42 có bucket; lần chạy của Linh tạo WAF IP set và ghi serial 42 của riêng nó bảy giây sau, dựng từ serial 41, nên không chứa bucket. S3 giữ cả hai phiên bản, nhưng chỉ bản cuối là hiện hành. Từ đó mọi lần plan đều thấy một bucket trong cấu hình mà không có mục trong state và cố tạo nó. Chạy lại hay chỉ bật khoá không thay đổi gì với bản ghi đã mất; khôi phục phiên bản của #311 thì lại quên IP set; xoá bucket là huỷ dữ liệu để chiều state. Cách sửa là nhận bucket hiện có bằng một khối \`import\` (hoặc \`terraform import aws_s3_bucket.invoice_exports ${BUCKET}\`) và bật khoá để lần chạy đồng thời thứ hai thất bại với "Error acquiring the state lock". Khi có thể, hãy chỉ chạy apply từ một nơi: pipeline.`,
  ),
};
