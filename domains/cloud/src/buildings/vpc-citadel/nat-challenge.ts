import { L, type LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition } from '@techverse/lab-engine';
import { say } from '../../text';
import {
  buildTrace,
  connect,
  createSim,
  CONNECT_TIMEOUT_MS,
  describeNatGateways,
  describeRouteTables,
  describeSecurityGroup,
  describeSubnets,
  reachabilityReport,
  type ConnectResult,
  type VpcNetwork,
} from './network';
import { APP_IP, ID, local, REPO_HOST, REPO_IP, twoTierVpc, WEB_PUBLIC_IP } from './topology';

/**
 * Challenge: the private app subnet cannot reach the internet. Someone created
 * the NAT gateway in the app subnet itself, so after translating a packet it
 * looks up the app subnet's route table, finds 0.0.0.0/0 → itself, and has
 * nowhere to go.
 */

type FixId = 'sg-egress' | 'nacl-ephemeral' | 'route-igw' | 'app-eip' | 'nat-public';

function network(fix?: FixId): VpcNetwork {
  const natInPublic = fix === 'nat-public';
  const natId = natInPublic ? ID.natNew : ID.nat;
  return twoTierVpc({
    id: fix ? `cloud-vpc-nat-${fix}` : 'cloud-vpc-nat',
    title: L('Private subnet, no way out', 'Private subnet, không lối ra'),
    publicRoutes: [local(), { destination: '0.0.0.0/0', target: ID.igw }],
    appRoutes: [local(), { destination: '0.0.0.0/0', target: fix === 'route-igw' ? ID.igw : natId }],
    webSg: [{ ports: { from: 443, to: 443 }, source: '0.0.0.0/0' }],
    nat: { subnet: natInPublic ? 'public' : 'app', id: natId },
    ...(fix === 'app-eip' ? { appPublicIp: '198.51.100.21' } : {}),
    externals: ['customer-a', 'repo'],
  });
}

function run(fix?: FixId) {
  const net = network(fix);
  const sim = createSim(net);
  sim.t.phase(L('A customer opens the shop', 'Một khách hàng mở cửa hàng'));
  const customer = connect(sim, { from: 'customer-a', to: WEB_PUBLIC_IP, port: 443, clientPort: 50944 });
  sim.t.phase(say('The app instance downloads updates from {host}', 'Instance ứng dụng tải bản cập nhật từ {host}', { host: REPO_HOST }));
  const updates = connect(sim, {
    from: 'app',
    to: REPO_IP,
    port: 443,
    clientPort: 38544,
    detail: say('`dnf upgrade` on the app instance connects to {host} ({ip}) over HTTPS.', '`dnf upgrade` trên instance ứng dụng kết nối tới {host} ({ip}) qua HTTPS.', { host: REPO_HOST, ip: REPO_IP }),
  });
  sim.t.phase(undefined);
  const ok = customer.status === 'established' && updates.status === 'established';
  const status = (result: ConnectResult) => (result.status === 'established' ? L('connected', 'kết nối được') : L('timed out', 'hết thời gian chờ'));
  const trace = buildTrace(
    sim,
    {
      ok,
      code: ok ? 'updates-flowing' : 'updates-timeout',
      summary: say('Customer → web server: {customer}. App instance → {host}: {updates}.', 'Khách hàng → máy chủ web: {customer}. Instance ứng dụng → {host}: {updates}.', { customer: status(customer), updates: status(updates), host: REPO_HOST }),
    },
    { customer: customer.status, updates: updates.status, ...(updates.drop ? { droppedBy: updates.drop.component, dropCode: updates.drop.code } : {}) },
  );
  return { net, trace, customer, updates };
}

function curlOutput(result: ConnectResult): string {
  const prompt = `[ec2-user@ip-${APP_IP.replace(/\./g, '-')} ~]$ curl -sS -m 10 -o /dev/null -w '%{http_code}\\n' https://${REPO_HOST}/`;
  if (result.status === 'established') return `${prompt}\n200`;
  return `${prompt}\ncurl: (28) Connection timed out after ${CONNECT_TIMEOUT_MS + 1} milliseconds`;
}

function reachability(): string {
  const net = network();
  const sim = createSim(net);
  const result = connect(sim, { from: 'app', to: REPO_IP, port: 443, clientPort: 38544 });
  return reachabilityReport(sim, result, `${ID.app} (${APP_IP})`, `${REPO_IP}:443`);
}

const FEEDBACK: Record<FixId, LocalizedText> = {
  'sg-egress': L(
    'app-sg already allows all outbound traffic, as every new security group does, and its describe output says so. The SYN leaves the instance without trouble; it is lost further along.',
    'app-sg vốn đã cho phép mọi lưu lượng outbound, như mọi security group mới tạo, và output của lệnh describe cũng ghi rõ điều đó. Gói SYN rời instance mà không gặp trở ngại nào; nó bị mất ở đoạn sau.',
  ),
  'nacl-ephemeral': L(
    'The app subnet uses a default network ACL that already allows everything in both directions. ACL rules matter for replies, but here the SYN never even leaves the VPC, so no reply exists to be blocked.',
    'Subnet app dùng network ACL mặc định, vốn đã cho phép mọi thứ theo cả hai chiều. Luật ACL có ảnh hưởng tới gói trả lời, nhưng ở đây gói SYN còn chưa ra khỏi VPC, nên chẳng có gói trả lời nào để bị chặn.',
  ),
  'route-igw': L(
    'Now the app subnet is a public subnet, yet its instance has only a private address. The internet gateway translates only for interfaces that have a public IPv4 address, so it drops the SYN. You also stopped using the NAT gateway altogether.',
    'Giờ subnet app đã thành subnet public, nhưng instance trong đó chỉ có địa chỉ private. Internet gateway chỉ dịch địa chỉ cho những interface có IPv4 public, nên nó drop gói SYN. Bạn cũng đã thôi dùng NAT gateway hoàn toàn.',
  ),
  'app-eip': L(
    'A public address does nothing while the subnet routes 0.0.0.0/0 to the NAT gateway: the SYN still goes to the NAT gateway, which still looks up the same route table and finds itself. Exposing an app server to the internet is the opposite of what a private subnet is for.',
    'Một địa chỉ public chẳng giúp được gì khi subnet vẫn định tuyến 0.0.0.0/0 tới NAT gateway: gói SYN vẫn tới NAT gateway, và nó vẫn tra đúng bảng định tuyến đó rồi lại thấy chính mình. Đưa máy chủ ứng dụng ra Internet là điều ngược hẳn với mục đích của private subnet.',
  ),
  'nat-public': L(
    'The new NAT gateway lives in the public subnet, so after rewriting the source it uses the public route table, whose 0.0.0.0/0 points at the internet gateway. The update downloads, and the instance is still unreachable from outside. Delete the old NAT gateway so you stop paying for it.',
    'NAT gateway mới nằm trong subnet public, nên sau khi viết lại địa chỉ nguồn nó dùng bảng định tuyến public, nơi 0.0.0.0/0 trỏ tới internet gateway. Bản cập nhật tải về được, và instance vẫn không thể bị truy cập từ bên ngoài. Hãy xoá NAT gateway cũ để không phải trả tiền cho nó nữa.',
  ),
};

export const natChallenge: ChallengeDefinition = {
  brief: L(
    `The app instances in the private subnet 10.0.11.0/24 have not installed a security update for a week: every \`dnf upgrade\` hangs and then fails. Last week the team rebuilt the VPC with infrastructure as code and created a NAT gateway so that private instances could reach the internet. Customers can still use the shop.`,
    `Các instance ứng dụng trong private subnet 10.0.11.0/24 đã một tuần không cài được bản vá bảo mật nào: mỗi lần \`dnf upgrade\` đều treo rồi thất bại. Tuần trước nhóm đã dựng lại VPC bằng infrastructure as code và tạo một NAT gateway để các instance private ra được Internet. Khách hàng vẫn dùng cửa hàng bình thường.`,
  ),
  objective: L(
    `The app instance reaches ${REPO_HOST} over HTTPS, stays private, and customers still reach the shop.`,
    `Instance ứng dụng kết nối được tới ${REPO_HOST} qua HTTPS, vẫn giữ là private, và khách hàng vẫn vào được cửa hàng.`,
  ),
  symptom: () => run().trace,
  diagnostics: [
    { id: 'curl', label: L('Try the repository from the app instance', 'Thử kết nối tới kho gói từ instance ứng dụng'), command: `curl -sS -m 10 -o /dev/null -w '%{http_code}\\n' https://${REPO_HOST}/`, run: () => curlOutput(run().updates) },
    { id: 'subnets', label: L('List the subnets', 'Liệt kê các subnet'), command: `aws ec2 describe-subnets --filters Name=vpc-id,Values=${ID.vpc}`, run: () => describeSubnets(network()) },
    { id: 'route-tables', label: L('Show the route tables', 'Xem các bảng định tuyến'), command: `aws ec2 describe-route-tables --filters Name=vpc-id,Values=${ID.vpc}`, run: () => describeRouteTables(network()) },
    { id: 'nat-gateways', label: L('Show the NAT gateways', 'Xem các NAT gateway'), command: `aws ec2 describe-nat-gateways --filter Name=vpc-id,Values=${ID.vpc}`, run: () => describeNatGateways(network()) },
    {
      id: 'app-sg',
      label: L('Show the app security group', 'Xem security group của tầng ứng dụng'),
      command: `aws ec2 describe-security-groups --group-ids ${ID.appSg}`,
      run: () => {
        const sg = network().hosts.find((host) => host.node === 'app')?.sg;
        return sg ? describeSecurityGroup(sg) : '';
      },
    },
    { id: 'reachability', label: L('Analyze the path with Reachability Analyzer', 'Phân tích đường đi bằng Reachability Analyzer'), command: `aws ec2 start-network-insights-analysis --network-insights-path-id nip-0b1d3f5a7c9e24681`, run: reachability },
  ],
  fixes: [
    { id: 'sg-egress', label: L('Add an outbound rule to app-sg allowing TCP 443 to 0.0.0.0/0', 'Thêm luật outbound cho app-sg cho phép TCP 443 tới 0.0.0.0/0') },
    { id: 'nacl-ephemeral', label: L('Add an inbound rule for TCP 1024-65535 to the app subnet\'s network ACL', 'Thêm luật inbound cho TCP 1024-65535 vào network ACL của subnet app') },
    { id: 'route-igw', label: L(`Point the app route table's 0.0.0.0/0 at the internet gateway ${ID.igw}`, `Trỏ 0.0.0.0/0 trong bảng định tuyến app tới internet gateway ${ID.igw}`) },
    { id: 'app-eip', label: L('Associate an Elastic IP address with the app instance', 'Gắn một địa chỉ Elastic IP cho instance ứng dụng') },
    {
      id: 'nat-public',
      label: L('Create a NAT gateway in the public subnet and point the app route table\'s 0.0.0.0/0 at it', 'Tạo một NAT gateway trong subnet public và trỏ 0.0.0.0/0 của bảng định tuyến app tới nó'),
      detail: L(`The new gateway is ${ID.natNew}; the old one is deleted afterwards.`, `Gateway mới là ${ID.natNew}; gateway cũ sẽ bị xoá sau đó.`),
    },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as FixId[]).find((id) => id === fixId);
    const { trace } = run(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('Traffic inside the VPC and traffic from customers both work. Only connections that start in the private subnet and leave the VPC fail, and they fail with a timeout: something drops them.', 'Lưu lượng bên trong VPC và lưu lượng từ khách hàng đều chạy tốt. Chỉ những kết nối bắt đầu từ private subnet và đi ra ngoài VPC là thất bại, và chúng thất bại bằng timeout: có thứ gì đó đang drop chúng.'),
    L('After a NAT gateway rewrites the source address, it has to forward the packet somewhere. Which route table does a NAT gateway consult?', 'Sau khi NAT gateway viết lại địa chỉ nguồn, nó phải chuyển gói tin đi đâu đó. NAT gateway tra bảng định tuyến nào?'),
    L('Compare the NAT gateway\'s SubnetId with the subnet list. What does that subnet\'s route table say about 0.0.0.0/0?', 'So SubnetId của NAT gateway với danh sách subnet. Bảng định tuyến của subnet đó nói gì về 0.0.0.0/0?'),
  ],
  solution: L(
    'A NAT gateway is an interface in one subnet, and like every interface it uses that subnet\'s route table. This one was created in the app subnet, so after rewriting the source of the SYN it looked up rtb-app, found 0.0.0.0/0 → itself, and the packet went nowhere. A NAT gateway only works when it sits in a **public** subnet, one whose route table sends 0.0.0.0/0 to the internet gateway, while the private subnets send their 0.0.0.0/0 to the NAT gateway. Giving the instance a public address or routing it straight to the internet gateway would either not work or defeat the purpose of the private subnet; security groups and ACLs were never involved, which the reachability analysis shows: it stops at a route table.',
    'NAT gateway là một interface nằm trong một subnet, và như mọi interface, nó dùng bảng định tuyến của subnet đó. Gateway này lại được tạo trong subnet app, nên sau khi viết lại nguồn của gói SYN, nó tra rtb-app, thấy 0.0.0.0/0 → chính nó, và gói tin chẳng đi đâu được. NAT gateway chỉ hoạt động khi nằm trong một subnet **public**, tức subnet có bảng định tuyến gửi 0.0.0.0/0 tới internet gateway, còn các private subnet thì gửi 0.0.0.0/0 tới NAT gateway. Gắn địa chỉ public cho instance hay định tuyến thẳng ra internet gateway thì hoặc không chạy, hoặc phá hỏng mục đích của private subnet; security group và ACL chưa bao giờ dính dáng gì, và bản phân tích reachability cho thấy điều đó: nó dừng lại ở một bảng định tuyến.',
  ),
};
