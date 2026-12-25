import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, StatePanel, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { buildEstate, estateStage, estateTrace, SECRETS_NAME, secretCall, SITES, vpcRoutes, send, type InterfaceEndpoint, type SecretCall } from './estate';

/**
 * Challenge: an interface endpoint with private DNS changes the answer to a
 * public name for the whole VPC. Its security group knows only the subnet of
 * the team that created it, so everybody else runs into a timeout.
 */

type FixId = 'worker-iam' | 'endpoint-policy' | 'route-nat' | 'dns-off' | 'sg-workers';

const APP = { ip: SITES.orders.host, cidr: '10.0.11.0/24' };
const WORKERS = { ip: '10.0.12.31', cidr: '10.0.12.0/24' };
const ENDPOINT_ID = 'vpce-0c4e6a8b1d3f57924';
const ENDPOINT_SG = 'sg-0d5f7b9a2c4e68135';

const estate = buildEstate('tgw-split');
const endpoint = (fix?: FixId): InterfaceEndpoint => ({ privateDns: fix !== 'dns-off', allowFrom: fix === 'sg-workers' ? [APP.cidr, WORKERS.cidr] : [APP.cidr] });

function run(fix?: FixId): Trace {
  const stage = estateStage(fix ? `cloud-vpc-private-name-${fix}` : 'cloud-vpc-private-name', L('A name that moved', 'Một cái tên đã chuyển chỗ'), estate, { sites: ['orders'], outside: ['nat', 'secrets'] });
  const { t } = stage;
  const call = (who: LocalizedText, ip: string): SecretCall => {
    const result = secretCall(estate, endpoint(fix), ip);
    const dns: StatePanel = { id: 'dns', nodeId: 'orders', title: L('DNS answer inside the VPC', 'Câu trả lời DNS trong VPC'), columns: [`$ dig +short ${SECRETS_NAME}`], rows: [[result.ip]] };
    t.local('orders', { title: say('{w} looks up the name', '{w} tra cái tên', { w: who }), detail: say('The SDK asks for `{n}`, as always.', 'SDK hỏi `{n}`, như mọi khi.', { n: SECRETS_NAME }), state: [dns] });
    if (result.path === 'nat') {
      t.hop('orders', 'nat', { title: say('{w} leaves the VPC', '{w} đi ra khỏi VPC', { w: who }), detail: L('A public address: the default route sends it to the NAT gateway.', 'Một địa chỉ công cộng: tuyến mặc định đưa nó tới NAT gateway.'), state: [vpcRoutes(estate, 'orders', send(estate, 'orders', result.ip).route)] });
      t.hop('nat', 'secrets', { title: L('Secret delivered over the public path', 'Secret được trả về qua đường công cộng'), detail: L('It works, and it leaves the VPC and pays the NAT gateway per gigabyte.', 'Nó chạy được, nhưng ra khỏi VPC và trả tiền NAT gateway theo từng gigabyte.') });
    } else {
      t.hop('orders', 'secrets', { status: result.ok ? 'success' : 'dropped', title: say('{a} to {b}, port 443', '{a} tới {b}, cổng 443', { a: ip, b: result.ip }), detail: result.ok ? L('The endpoint accepts the connection.', 'Endpoint chấp nhận kết nối.') : L('The SYN reaches the endpoint\'s network interface and nothing comes back. No refusal, no HTTP status, no log line in Secrets Manager.', 'Gói SYN tới network interface của endpoint và không có gì quay lại. Không từ chối, không mã HTTP, không dòng log nào trong Secrets Manager.') });
    }
    return result;
  };
  t.phase(L('The app', 'Ứng dụng'));
  const app = call(L('The app', 'Ứng dụng'), APP.ip);
  t.phase(L('The workers', 'Các worker'));
  const workers = call(L('A worker', 'Một worker'), WORKERS.ip);
  t.phase(undefined);
  const isPrivate = app.path === 'private' && workers.path === 'private';
  const ok = app.ok && workers.ok && isPrivate;
  return estateTrace(
    stage,
    {
      ok,
      code: ok ? 'private' : workers.ok ? 'public-path' : 'timeout',
      summary: ok ? L('App and workers read their secrets over the endpoint.', 'Ứng dụng và worker đều đọc secret qua endpoint.') : workers.ok ? L('Everybody reads secrets again, and all of it leaves the VPC as before.', 'Ai cũng đọc được secret trở lại, và tất cả lại đi ra khỏi VPC như trước.') : L('The workers cannot read any secret. Invoices are not sent.', 'Các worker không đọc được secret nào. Hoá đơn không được gửi đi.'),
    },
    { app: app.path, workers: workers.ok ? workers.path : 'timeout' },
  );
}

// --- Diagnostics --------------------------------------------------------------------------------

const lookupName = () => secretCall(estate, endpoint(), WORKERS.ip).ip;

function workerLog(): string {
  const result = secretCall(estate, endpoint(), WORKERS.ip);
  return ['2026-12-22 09:04:11 INFO  invoice-worker starting, subnet workers', result.ok ? '2026-12-22 09:04:12 INFO  secret loaded' : `2026-12-22 09:05:11 ERROR botocore.exceptions.ConnectTimeoutError: Connect timeout on endpoint URL: "https://${SECRETS_NAME}/"`].join('\n');
}

function describeEndpoint(): string {
  return JSON.stringify([{ VpcEndpointId: ENDPOINT_ID, VpcEndpointType: 'Interface', ServiceName: 'com.amazonaws.eu-west-1.secretsmanager', State: 'available', PrivateDnsEnabled: endpoint().privateDns, Groups: [{ GroupId: ENDPOINT_SG, GroupName: 'secrets-endpoint-sg' }] }], null, 2);
}

const endpointPolicy = () => JSON.stringify({ Statement: [{ Action: '*', Effect: 'Allow', Principal: '*', Resource: '*' }] }, null, 2);

const groupRules = () => ['False  tcp  443  443  ', 'True   -1   -1   -1   '].map((row, index) => (index === 0 ? endpoint().allowFrom.map((cidr) => row + cidr).join('\n') : `${row}0.0.0.0/0`)).join('\n');

const subnets = () => [`app       ${APP.cidr}   rtb-07e1c3a5f9b2d4068`, `workers   ${WORKERS.cidr}   rtb-07e1c3a5f9b2d4068`].join('\n');

const FEEDBACK: Record<FixId, LocalizedText> = {
  'worker-iam': L('Still a timeout. A missing permission is an answer: Secrets Manager would return `AccessDeniedException` within milliseconds. Here nobody answers, because the connection is never established. Take the extra policy away again.', 'Vẫn hết thời gian chờ. Thiếu quyền cũng là một câu trả lời: Secrets Manager sẽ trả về `AccessDeniedException` trong vài mili giây. Ở đây không ai trả lời cả, vì kết nối chưa bao giờ được thiết lập. Hãy gỡ policy thừa đó ra.'),
  'endpoint-policy': L('Still a timeout. The endpoint already had the default policy, which allows everything. A policy is read after a request arrives, and no request arrives.', 'Vẫn hết thời gian chờ. Endpoint vốn đã có policy mặc định, cho phép mọi thứ. Policy chỉ được đọc sau khi yêu cầu tới nơi, mà không yêu cầu nào tới nơi cả.'),
  'route-nat': say('Still a timeout. The workers already had a default route, and it no longer matters: the name now resolves to `{ip}`, which the `local` route covers. A NAT gateway is for addresses outside the VPC.', 'Vẫn hết thời gian chờ. Các worker vốn đã có tuyến mặc định, và nó không còn quan trọng: cái tên giờ phân giải ra `{ip}`, thứ mà tuyến `local` đã phủ. NAT gateway dành cho các địa chỉ bên ngoài VPC.', { ip: lookupName() }),
  'dns-off': L('The workers run again, and the app has left the endpoint too. The name is public for everybody, all secrets travel through the NAT gateway, and the company pays for an endpoint that nobody uses. As a rollback during an incident this is a fair choice. It is not the fix.', 'Các worker chạy lại, và ứng dụng cũng rời khỏi endpoint. Cái tên trở lại công cộng với mọi người, mọi secret đi qua NAT gateway, và công ty trả tiền cho một endpoint không ai dùng. Để rollback giữa sự cố thì đây là lựa chọn chấp nhận được. Nhưng đó không phải là cách sửa.'),
  'sg-workers': L('The security group of the endpoint now accepts both subnets on port 443. For the next subnet, allow the whole VPC or a shared security group from the start: private DNS moves every client in the VPC at once.', 'Security group của endpoint giờ nhận cả hai subnet ở cổng 443. Với subnet tiếp theo, hãy cho phép cả VPC hoặc một security group dùng chung ngay từ đầu: private DNS chuyển mọi client trong VPC cùng một lúc.'),
};

export const privateNameChallenge: ChallengeDefinition = {
  brief: say(
    'The invoice workers have been down since nine this morning. They cannot read their database password from Secrets Manager, and nobody has touched them for weeks: same image, same role, same subnet `{w}`. The app in `{a}` reads secrets without any trouble, faster than yesterday even. At 08:55 the platform team created something for the app team, "a private connection to Secrets Manager, no code change needed". Security wants to keep it: secrets should not leave the VPC any more.',
    'Các worker xuất hoá đơn ngừng chạy từ chín giờ sáng nay. Chúng không đọc được mật khẩu cơ sở dữ liệu từ Secrets Manager, mà nhiều tuần rồi không ai đụng vào chúng: vẫn image đó, role đó, subnet `{w}` đó. Ứng dụng ở `{a}` đọc secret không gặp trở ngại gì, còn nhanh hơn hôm qua. Lúc 08:55, đội platform đã tạo một thứ cho đội ứng dụng: "một kết nối riêng tới Secrets Manager, không cần sửa mã". Đội bảo mật muốn giữ nó: secret không nên ra khỏi VPC nữa.',
    { w: WORKERS.cidr, a: APP.cidr },
  ),
  objective: L('App and workers both read their secrets, and neither leaves the VPC to do so.', 'Ứng dụng và worker đều đọc được secret, và không bên nào phải ra khỏi VPC để làm việc đó.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'log', label: L('Read the log of a worker', 'Đọc log của một worker'), command: 'journalctl -u invoice-worker --since 09:00', run: workerLog },
    { id: 'dig', label: L('Resolve the name on a worker', 'Phân giải tên đó trên một worker'), command: `dig +short ${SECRETS_NAME}`, run: lookupName },
    { id: 'endpoint', label: L('Describe the new endpoint', 'Xem endpoint mới'), command: "aws ec2 describe-vpc-endpoints --filters Name=service-name,Values=com.amazonaws.eu-west-1.secretsmanager --query 'VpcEndpoints[].{VpcEndpointId:VpcEndpointId,VpcEndpointType:VpcEndpointType,ServiceName:ServiceName,State:State,PrivateDnsEnabled:PrivateDnsEnabled,Groups:Groups}'", run: describeEndpoint },
    { id: 'policy', label: L('Read the policy of the endpoint', 'Đọc policy của endpoint'), command: `aws ec2 describe-vpc-endpoints --vpc-endpoint-ids ${ENDPOINT_ID} --query 'VpcEndpoints[0].PolicyDocument' --output text`, run: endpointPolicy },
    { id: 'group', label: L('List the rules of its security group (egress, protocol, from, to, range)', 'Liệt kê luật của security group (egress, giao thức, từ, tới, dải địa chỉ)'), command: `aws ec2 describe-security-group-rules --filters Name=group-id,Values=${ENDPOINT_SG} --query 'SecurityGroupRules[].[IsEgress,IpProtocol,FromPort,ToPort,CidrIpv4]' --output text`, run: groupRules },
    { id: 'subnets', label: L('Compare the two subnets', 'So sánh hai subnet'), command: './subnets.sh  # name, CIDR, route table', run: subnets },
  ],
  fixes: [
    { id: 'route-nat', label: L('Add another `0.0.0.0/0` route to a NAT gateway for the workers subnet', 'Thêm một tuyến `0.0.0.0/0` tới NAT gateway cho subnet của worker') },
    { id: 'worker-iam', label: L('Attach `SecretsManagerReadWrite` to the role of the workers', 'Gắn `SecretsManagerReadWrite` cho role của worker') },
    { id: 'sg-workers', label: say('In `secrets-endpoint-sg`, allow TCP 443 from `{w}`', 'Trong `secrets-endpoint-sg`, cho phép TCP 443 từ `{w}`', { w: WORKERS.cidr }) },
    { id: 'dns-off', label: L('Turn off private DNS on the endpoint', 'Tắt private DNS trên endpoint') },
    { id: 'endpoint-policy', label: L('Set the endpoint policy to full access', 'Đặt endpoint policy thành full access') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const trace = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Timeout or refusal? A missing permission gives an answer. Look for something that drops packets.', 'Hết thời gian chờ hay bị từ chối? Thiếu quyền thì vẫn có câu trả lời. Hãy tìm thứ gì đó đang drop gói tin.'),
    L('Resolve the name on a worker. Is that the address of a public service? Whose address is it now?', 'Hãy phân giải cái tên đó trên một worker. Đó có phải địa chỉ của một dịch vụ công cộng không? Giờ nó là địa chỉ của ai?'),
    L('An interface endpoint is a network interface, and every network interface has a security group. Compare the ranges it lets in with the subnet of the workers.', 'Interface endpoint là một network interface, và network interface nào cũng có security group. Hãy so các dải địa chỉ nó cho vào với subnet của worker.'),
  ],
  solution: say(
    'Private DNS is what makes an interface endpoint work without a code change: inside the VPC, `{n}` now resolves to `{ip}`. That holds for the **whole VPC**, not only for the team that asked. The endpoint\'s security group allowed port 443 from `{a}` only, so the workers in `{w}` were sent to a door that was closed to them, and a security group drops without a word. Permissions, endpoint policy and NAT routes all come before or after that door. Allow the workers\' subnet, and before the next endpoint list who uses the service in that VPC.',
    'Private DNS là thứ khiến interface endpoint chạy được mà không phải sửa mã: trong VPC, `{n}` giờ phân giải ra `{ip}`. Điều đó đúng với **cả VPC**, không chỉ với đội đã yêu cầu. Security group của endpoint chỉ cho cổng 443 từ `{a}`, nên các worker ở `{w}` bị đưa tới một cánh cửa đóng với chúng, và security group thì drop không một lời. Quyền, endpoint policy và tuyến NAT đều nằm trước hoặc sau cánh cửa đó. Hãy cho phép subnet của worker, và trước khi tạo endpoint tiếp theo, hãy liệt kê những ai đang dùng dịch vụ đó trong VPC.',
    { n: SECRETS_NAME, ip: lookupName(), a: APP.cidr, w: WORKERS.cidr },
  ),
};
