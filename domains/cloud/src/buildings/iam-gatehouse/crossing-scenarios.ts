import { L, type LocalizedText } from '@techverse/i18n';
import type { Trace } from '@techverse/lab-engine';
import { OTHER_EXTERNAL_ID, organization, OUR_EXTERNAL_ID, PROD_ID, TOOLING_ID, VENDOR, VENDOR_ID } from './accounts';
import { assumeRequest, finishOrg, orgCall, orgStage, role, type Actor, type Party, type Target } from './organization';
import type { AuthRequest, Policy } from './policy';

/**
 * Visualization: who has to say yes when a request leaves its account. A
 * pipeline assumes a role in production (both sides allow), a bucket policy
 * alone fails to let another account in, and a vendor is tricked into using
 * our role for a stranger until the trust policy asks for an external ID.
 */

const DEPLOYER_ARN = `arn:aws:iam::${PROD_ID}:role/orders-deployer`;
const RELEASES = 'arn:aws:s3:::orders-releases';
const RELEASE_OBJECT = `${RELEASES}/orders-app/4.12.0.zip`;

const CI: Actor = { node: 'ci', kind: 'process', label: L('CI pipeline', 'Pipeline CI'), caption: 'role ci-deploy' };

function ciRole(identity: Policy[]): Party {
  return role(organization().tooling, 'ci-deploy', 'run-8127', 'AROAQXYZCIDEPLOY00001', identity);
}

const mayAssume: Policy = { id: 'ci-assume', name: 'ci-assume-deployer', kind: 'identity', statements: [{ sid: 'AssumeDeployer', effect: 'Allow', actions: ['sts:AssumeRole'], resources: [DEPLOYER_ARN] }] };

export function bothSidesScenario(): Trace {
  const { tooling, prod } = organization();
  const stage = orgStage({ id: 'cloud-iam-crossing-both-sides', title: L('A pipeline crosses into production', 'Một pipeline bước sang production'), actors: [CI], near: tooling, far: prod });
  const trust: Policy = { id: 'orders-deployer-trust', name: 'orders-deployer trust', kind: 'trust', statements: [{ sid: 'TrustCi', effect: 'Allow', principal: `arn:aws:iam::${TOOLING_ID}:role/ci-deploy`, actions: ['sts:AssumeRole'], resources: ['*'] }] };
  stage.t.phase(L('Cross the border', 'Qua biên giới'));
  const assume = orgCall(stage, {
    actor: 'ci',
    party: ciRole([mayAssume]),
    target: { arn: DEPLOYER_ARN, account: prod, policy: trust },
    request: assumeRequest(DEPLOYER_ARN),
    id: 'assume',
    detail: L('The pipeline runs in the tooling account as `ci-deploy`. It asks STS for credentials of `orders-deployer`, a role that lives in the production account.', 'Pipeline chạy trong tài khoản tooling với role `ci-deploy`. Nó xin STS credential của `orders-deployer`, một role nằm trong tài khoản production.'),
    success: L('STS returns an `ASIA…` key, a secret and a session token that expire in an hour. From here on the pipeline acts as a principal **of the production account**, and has lost the permissions of `ci-deploy`.', 'STS trả về một key `ASIA…`, một secret và một session token hết hạn sau một giờ. Từ đây pipeline hành động như một principal **của tài khoản production**, và không còn quyền của `ci-deploy`.'),
  });
  stage.t.phase(L('Work inside', 'Làm việc bên trong'));
  const deployer = role(prod, 'orders-deployer', 'run-8127', 'AROAQXYZDEPLOYER00001', [
    { id: 'deploy', name: 'orders-deploy', kind: 'identity', statements: [{ sid: 'Releases', effect: 'Allow', actions: ['s3:PutObject', 's3:GetObject'], resources: [`${RELEASES}/*`] }] },
  ]);
  const put = orgCall(stage, {
    actor: 'ci',
    party: deployer,
    target: { arn: RELEASES, account: prod },
    request: { action: 's3:PutObject', resource: RELEASE_OBJECT },
    id: 'put',
    detail: L('The same process now signs with the new credentials. To AWS the caller is `assumed-role/orders-deployer/run-8127`.', 'Vẫn tiến trình đó, giờ ký bằng credential mới. Với AWS, bên gọi là `assumed-role/orders-deployer/run-8127`.'),
    success: L('The bucket has no policy at all. Inside one account the identity policy is enough. The object belongs to the production account, and so does the CloudTrail record of who wrote it.', 'Bucket hoàn toàn không có policy. Trong cùng một tài khoản, identity policy là đủ. Object thuộc về tài khoản production, và bản ghi CloudTrail về người đã ghi nó cũng vậy.'),
  });
  stage.t.phase(undefined);
  const allowed = assume.allowed && put.allowed;
  return finishOrg(
    stage,
    { ok: allowed, code: allowed ? 'deployed' : 'refused', summary: L('The caller\'s account allowed the question and the role\'s account allowed the answer. After that, everything happened inside production.', 'Tài khoản của bên gọi cho phép đặt câu hỏi, còn tài khoản của role cho phép câu trả lời. Sau đó, mọi việc diễn ra bên trong production.') },
    { assume: assume.allowed, put: put.allowed },
  );
}

export function oneSideScenario(): Trace {
  const { tooling, prod } = organization();
  const stage = orgStage({
    id: 'cloud-iam-crossing-one-side',
    title: L('A bucket policy on its own', 'Chỉ có bucket policy'),
    actors: [CI, { node: 'worker', kind: 'process', label: L('Worker in production', 'Worker trong production'), caption: 'role orders-worker' }],
    near: tooling,
    far: prod,
  });
  const workerArn = `arn:aws:iam::${PROD_ID}:role/orders-worker`;
  const ciArn = `arn:aws:iam::${TOOLING_ID}:role/ci-deploy`;
  const read = (principal: string, sid: string) => ({ sid, effect: 'Allow' as const, principal, actions: ['s3:GetObject'], resources: [`${RELEASES}/*`] });
  const target: Target = { arn: RELEASES, account: prod, policy: { id: 'orders-releases', name: 'orders-releases bucket policy', kind: 'resource', statements: [read(workerArn, 'WorkerReads'), read(ciArn, 'CiReads')] } };
  const request: AuthRequest = { action: 's3:GetObject', resource: RELEASE_OBJECT };

  stage.t.phase(L('Same account', 'Cùng tài khoản'));
  const worker = orgCall(stage, {
    actor: 'worker',
    party: role(prod, 'orders-worker', 'i-0d4f6a8c1e3b57902', 'AROAQXYZWORKER000001', []),
    target,
    request,
    id: 'worker',
    detail: L('`orders-worker` has no S3 statement in its own policies. Only the bucket policy mentions it.', '`orders-worker` không có statement S3 nào trong policy của mình. Chỉ bucket policy nhắc tới nó.'),
    success: L('Allowed: within one account, a resource policy that names the role is enough.', 'Được phép: trong cùng một tài khoản, một resource policy có nêu tên role là đủ.'),
  });
  stage.t.phase(L('From another account', 'Từ một tài khoản khác'));
  const ci = orgCall(stage, {
    actor: 'ci',
    party: ciRole([mayAssume]),
    target,
    request,
    id: 'ci',
    detail: L('`ci-deploy`, in the tooling account, asks for the same object. The bucket policy has the same kind of statement for it, and the bucket\'s owner considers the matter settled.', '`ci-deploy`, trong tài khoản tooling, xin cùng object đó. Bucket policy có một statement y hệt dành cho nó, và chủ bucket coi như mọi việc đã xong.'),
    success: L('The object is returned.', 'Object được trả về.'),
  });
  stage.t.phase(undefined);
  return finishOrg(
    stage,
    {
      ok: worker.allowed && ci.allowed,
      code: ci.allowed ? 'read' : 'one-side-only',
      summary: L('The same bucket policy let a role of its own account in and kept the other account out. Across accounts, the caller\'s own identity policy has to allow the request as well.', 'Cùng một bucket policy cho role của chính tài khoản đó vào nhưng giữ tài khoản kia ở ngoài. Khi đi xuyên tài khoản, identity policy của bên gọi cũng phải cho phép yêu cầu.'),
    },
    { worker: worker.allowed, ci: ci.allowed, missing: ci.failed?.id ?? 'none' },
  );
}

export function confusedDeputyScenario(): Trace {
  const { prod } = organization();
  const billingArn = `arn:aws:iam::${PROD_ID}:role/costwatch-readonly`;
  const stage = orgStage({
    id: 'cloud-iam-crossing-confused-deputy',
    title: L('The confused deputy', 'Kẻ được uỷ quyền bị lừa'),
    actors: [{ node: 'vendor', kind: 'service', label: L('CostWatch, a vendor', 'CostWatch, một nhà cung cấp'), caption: VENDOR_ID }],
    near: VENDOR,
    far: prod,
  });
  const collector = role(VENDOR, 'collector', 'poll', 'AROAQXYZCOLLECTOR0001', [{ id: 'assume-any', name: 'collector-assume', kind: 'identity', statements: [{ sid: 'CustomerRoles', effect: 'Allow', actions: ['sts:AssumeRole'], resources: ['*'] }] }]);
  const trust = (guarded: boolean): Policy => ({
    id: 'costwatch-trust',
    name: 'costwatch-readonly trust',
    kind: 'trust',
    statements: [{ sid: 'TrustCostWatch', effect: 'Allow', principal: `arn:aws:iam::${VENDOR_ID}:root`, actions: ['sts:AssumeRole'], resources: ['*'], ...(guarded ? { conditions: [{ operator: 'StringEquals' as const, key: 'sts:ExternalId', values: [OUR_EXTERNAL_ID] }] } : {}) }],
  });
  const poll = (id: string, guarded: boolean, externalId: string, detail: LocalizedText, shouldFail: boolean) =>
    orgCall(stage, {
      actor: 'vendor',
      party: collector,
      target: { arn: billingArn, account: prod, policy: trust(guarded) },
      request: assumeRequest(billingArn, externalId),
      id,
      detail,
      shouldFail,
      success: shouldFail
        ? L('CostWatch receives credentials for **our** account and shows our cost data to the stranger. Nobody broke in: a trusted party was talked into using its access for someone else.', 'CostWatch nhận credential của tài khoản **chúng ta** và hiển thị dữ liệu chi phí của ta cho người lạ. Không ai đột nhập: một bên được tin cậy đã bị dẫn dụ dùng quyền của mình cho người khác.')
        : L('Our own dashboard keeps working.', 'Dashboard của chính ta vẫn hoạt động.'),
    });
  stage.t.phase(L('Trust the vendor\'s account', 'Tin cả tài khoản của nhà cung cấp'));
  const tricked = poll(
    'tricked',
    false,
    OTHER_EXTERNAL_ID,
    L(`A stranger signs up at CostWatch and types **our** role ARN into the form. Account numbers and role names are not secrets. CostWatch calls AssumeRole for that customer, with that customer's external ID, \`${OTHER_EXTERNAL_ID}\`.`, `Một người lạ đăng ký CostWatch và gõ ARN role **của ta** vào biểu mẫu. Số tài khoản và tên role không phải bí mật. CostWatch gọi AssumeRole cho khách hàng đó, kèm external ID của khách hàng đó, \`${OTHER_EXTERNAL_ID}\`.`),
    true,
  );
  stage.t.phase(L('Ask on whose behalf', 'Hỏi xem đang làm thay ai'));
  const refused = poll('refused', true, OTHER_EXTERNAL_ID, L(`The trust policy now requires \`sts:ExternalId\` to equal \`${OUR_EXTERNAL_ID}\`, the ID CostWatch gave us. The stranger tries again. CostWatch still sends the stranger's own ID, because that is the customer it is working for.`, `Trust policy giờ yêu cầu \`sts:ExternalId\` bằng \`${OUR_EXTERNAL_ID}\`, ID mà CostWatch cấp cho ta. Người lạ thử lại. CostWatch vẫn gửi ID của chính người lạ, vì đó là khách hàng mà nó đang phục vụ.`), true);
  const served = poll('served', true, OUR_EXTERNAL_ID, L('CostWatch polls for us, with our external ID.', 'CostWatch lấy dữ liệu cho ta, với external ID của ta.'), false);
  stage.t.phase(undefined);
  const ok = tricked.allowed && !refused.allowed && served.allowed;
  return finishOrg(
    stage,
    { ok, code: ok ? 'deputy-guarded' : 'unexpected', summary: L('Without an external ID, anyone who knew the role ARN could borrow the vendor\'s access. With it, the vendor\'s request says which customer it is for, and the trust policy can check.', 'Không có external ID, bất kỳ ai biết ARN của role đều mượn được quyền của nhà cung cấp. Có nó, yêu cầu của nhà cung cấp cho biết đang phục vụ khách hàng nào, và trust policy kiểm tra được điều đó.') },
    { tricked: tricked.allowed, refused: !refused.allowed, served: served.allowed },
  );
}
