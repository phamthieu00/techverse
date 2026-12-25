import { L, same, type LocalizedText } from '@techverse/i18n';
import type { LabCheckResult, LabDefinition, StepInput, Trace } from '@techverse/lab-engine';
import { say } from '../../text';
import { PRICE } from '../cost-observatory/prices';
import { buildEstate, drawLeg, drawTrip, estateStage, estateTrace, PAYMENT_IP, S3_IP, s3Call, SECRETS_NAME, secretCall, send, SITES, vpcRoutes, type BucketOwner, type Hub, type S3Policy, type VpcRouting } from './estate';

/**
 * Lab: join four VPCs and an office, keep staging away from production, and
 * give the orders VPC private roads to S3 and Secrets Manager. Each setting is
 * reasonable by itself; the paths and their replies decide.
 */

type S3Road = 'nat' | 'gateway' | 'interface';
type SecretsRoad = 'none' | 'endpoint' | 'endpoint-dns';

const BUCKET: Record<BucketOwner, string> = { own: 'books-orders-invoices', foreign: 'totally-harmless-backup', aws: 'prod-eu-west-1-starport-layer-bucket' };

export const networksLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    'Production and the office reach each other and the shared services, staging reaches only the shared services, and the orders VPC uses AWS services over private roads without leaking data or breaking its image pulls.',
    'Production và văn phòng tới được nhau và tới dịch vụ dùng chung, staging chỉ tới được dịch vụ dùng chung, còn VPC orders dùng dịch vụ AWS qua đường riêng mà không làm lộ dữ liệu hay hỏng việc kéo image.',
  ),
  brief: say(
    'Four VPCs grew up apart: **orders** `{o}` and **search** `{s}` in production, **staging** `{t}`, and **shared** `{h}` with Git and monitoring. The **office** `{f}` comes in over a Site-to-Site VPN. Orders calls a payment provider on the internet through its NAT gateway, moves 2,000 GB a month to and from its own S3 buckets, pulls container images from ECR and reads secrets. Security has two wishes: staging must never reach production, and a stolen credential must not be able to copy data into a bucket outside the company from this VPC. Choose the connections and the endpoints. The run follows every path, and its reply.',
    'Bốn VPC lớn lên tách rời nhau: **orders** `{o}` và **search** `{s}` thuộc production, **staging** `{t}`, và **shared** `{h}` chứa Git cùng hệ thống giám sát. **Văn phòng** `{f}` đi vào qua một Site-to-Site VPN. Orders gọi một nhà cung cấp thanh toán trên Internet qua NAT gateway của nó, mỗi tháng chuyển 2.000 GB với các S3 bucket của chính mình, kéo container image từ ECR và đọc secret. Đội bảo mật có hai yêu cầu: staging không bao giờ được chạm tới production, và một credential bị đánh cắp không thể dùng từ VPC này để chép dữ liệu sang bucket ngoài công ty. Hãy chọn các kết nối và endpoint. Mỗi lần chạy đi theo từng đường, cả chiều trả lời.',
    { o: SITES.orders.cidr, s: SITES.search.cidr, t: SITES.staging.cidr, h: SITES.shared.cidr, f: SITES.office.cidr },
  ),
  params: [
    {
      id: 'hub',
      kind: 'select',
      label: L('How the networks are joined', 'Các mạng được nối thế nào'),
      options: [
        { value: 'peering', label: L('peer every VPC with shared; the VPN ends in shared', 'peering mọi VPC với shared; VPN kết thúc ở shared') },
        { value: 'tgw-one', label: L('transit gateway, one table for all', 'transit gateway, một bảng cho tất cả') },
        { value: 'tgw-one-way', label: L('transit gateway; tables prod, staging, shared; only production and office propagate to shared', 'transit gateway; các bảng prod, staging, shared; chỉ production và văn phòng propagate vào shared') },
        { value: 'tgw-split', label: L('transit gateway; tables prod, staging, shared; every network propagates to shared', 'transit gateway; các bảng prod, staging, shared; mọi mạng đều propagate vào shared') },
      ],
      default: 'peering',
    },
    {
      id: 'routing',
      kind: 'select',
      label: L('What the VPC route tables send there', 'Bảng định tuyến của VPC gửi gì tới đó'),
      options: [
        { value: 'shared', label: L('only 10.100.0.0/16', 'chỉ 10.100.0.0/16') },
        { value: 'private', label: L('10.0.0.0/8 and 192.168.0.0/16', '10.0.0.0/8 và 192.168.0.0/16') },
        { value: 'all', label: L('0.0.0.0/0, in place of the NAT route', '0.0.0.0/0, thay cho tuyến tới NAT') },
      ],
      default: 'shared',
    },
    {
      id: 's3',
      kind: 'select',
      label: L('Orders to S3', 'Từ orders tới S3'),
      options: [
        { value: 'nat', label: L('nothing special', 'không làm gì đặc biệt') },
        { value: 'gateway', label: same('gateway endpoint') },
        { value: 'interface', label: L('interface endpoint, default DNS settings', 'interface endpoint, thiết lập DNS mặc định') },
      ],
      default: 'nat',
    },
    {
      id: 's3Policy',
      kind: 'select',
      label: L('Policy on the S3 endpoint', 'Policy trên S3 endpoint'),
      options: [
        { value: 'full', label: L('full access, the default', 'full access, mặc định') },
        { value: 'org', label: L('only buckets of our organization', 'chỉ bucket thuộc tổ chức của mình') },
        { value: 'org-and-ecr', label: L('buckets of our organization, and read the ECR layer bucket of this Region', 'bucket thuộc tổ chức của mình, và đọc bucket chứa layer của ECR trong Region này') },
      ],
      default: 'full',
    },
    {
      id: 'secrets',
      kind: 'select',
      label: L('Orders to Secrets Manager', 'Từ orders tới Secrets Manager'),
      options: [
        { value: 'none', label: L('nothing special', 'không làm gì đặc biệt') },
        { value: 'endpoint', label: L('interface endpoint, private DNS off', 'interface endpoint, tắt private DNS') },
        { value: 'endpoint-dns', label: L('interface endpoint, private DNS on', 'interface endpoint, bật private DNS') },
      ],
      default: 'none',
    },
  ],
  simulate(config): Trace {
    const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T) => options.find((option) => option === value) ?? fallback;
    const hub = pick<Hub>(config.hub, ['peering', 'tgw-one', 'tgw-one-way', 'tgw-split'], 'peering');
    const routing = pick<VpcRouting>(config.routing, ['shared', 'private', 'all'], 'shared');
    const s3 = pick<S3Road>(config.s3, ['nat', 'gateway', 'interface'], 'nat');
    const policy = pick<S3Policy>(config.s3Policy, ['full', 'org', 'org-and-ecr'], 'full');
    const secrets = pick<SecretsRoad>(config.secrets, ['none', 'endpoint', 'endpoint-dns'], 'none');
    const estate = buildEstate(hub, routing, s3 === 'gateway');
    const stage = estateStage('cloud-vpc-networks-lab', L('Four VPCs, an office and AWS services', 'Bốn VPC, một văn phòng và các dịch vụ AWS'), estate, { sites: ['orders', 'search', 'staging', 'shared', 'office'], tgw: hub !== 'peering', outside: ['nat', 's3', 'secrets', 'internet'] });
    const { t } = stage;

    t.phase(L('Shared services', 'Dịch vụ dùng chung'));
    const ordersShared = drawTrip(stage, 'orders', 'shared', L('Orders sends metrics to monitoring.', 'Orders gửi metric tới hệ thống giám sát.'));
    const stagingShared = drawTrip(stage, 'staging', 'shared', L('Staging pulls from Git.', 'Staging pull từ Git.'));
    t.phase(L('Production', 'Production'));
    const searchOrders = drawTrip(stage, 'search', 'orders', L('Search asks orders for the best sellers.', 'Search hỏi orders danh sách bán chạy.'));
    const officeOrders = drawTrip(stage, 'office', 'orders', L('An engineer opens the admin page from the office.', 'Một kỹ sư mở trang quản trị từ văn phòng.'));
    t.phase(L('Staging against production', 'Staging và production'));
    const stagingOrders = drawTrip(stage, 'staging', 'orders', L('A test script still has the address of the production database.', 'Một script kiểm thử vẫn còn giữ địa chỉ cơ sở dữ liệu production.'), { shouldFail: true });

    t.phase(L('Out of the orders VPC', 'Ra khỏi VPC orders'));
    const payment = send(estate, 'orders', PAYMENT_IP);
    if (payment.code === 'internet') {
      t.hop('orders', 'nat', { title: same('POST pay.example'), detail: L('Not a private address, so the packet takes the default route.', 'Không phải địa chỉ private, nên gói tin đi theo tuyến mặc định.'), state: [vpcRoutes(estate, 'orders', payment.route)] });
      t.hop('nat', 'internet', { title: L('Payment accepted', 'Thanh toán được chấp nhận'), detail: L('The provider sees the public address of the NAT gateway.', 'Nhà cung cấp thấy địa chỉ công cộng của NAT gateway.') });
    } else {
      drawLeg(stage, payment, same('POST pay.example'), L('The default route now points to the other networks, and none of them leads to the internet.', 'Tuyến mặc định giờ trỏ về các mạng khác, và không mạng nào dẫn ra Internet.'));
    }
    const calls = { own: s3Call(estate, policy, 'own'), foreign: s3Call(estate, policy, 'foreign'), aws: s3Call(estate, policy, 'aws') };
    const s3Step = (owner: BucketOwner, title: LocalizedText, wanted: boolean) => {
      const call = calls[owner];
      const good = call.ok === wanted;
      const verdict = call.path === 'none' ? L('No road leads to S3.', 'Không có đường nào tới S3.') : call.path === 'nat' ? (s3 === 'interface' ? L('The normal S3 name still resolves to public addresses, so the traffic passes the NAT gateway and never meets the new endpoint or its policy.', 'Tên S3 thông thường vẫn phân giải ra địa chỉ công cộng, nên lưu lượng đi qua NAT gateway và không hề gặp endpoint mới hay policy của nó.') : L('Through the NAT gateway. No endpoint policy is asked on this road.', 'Đi qua NAT gateway. Trên đường này không endpoint policy nào được hỏi.')) : call.ok ? L('Through the gateway endpoint; its policy allows the bucket.', 'Đi qua gateway endpoint; policy của nó cho phép bucket này.') : L('Through the gateway endpoint; its policy does not allow the bucket. S3 answers 403 AccessDenied.', 'Đi qua gateway endpoint; policy của nó không cho phép bucket này. S3 trả về 403 AccessDenied.');
      const step = { status: good ? 'delivered' : 'error', title, detail: verdict, ...(owner === 'own' ? { state: [vpcRoutes(estate, 'orders', send(estate, 'orders', S3_IP).route)] } : {}) } satisfies StepInput;
      if (call.path === 'none') t.local('orders', step);
      else t.hop('orders', call.path === 'endpoint' ? 's3' : 'nat', step);
    };
    s3Step('own', same(`PUT ${BUCKET.own}`), true);
    s3Step('aws', L('Pull an image: its layers come from S3', 'Kéo image: các layer của nó nằm trên S3'), true);
    s3Step('foreign', same(`PUT ${BUCKET.foreign}`), false);
    const secret = secretCall(estate, secrets === 'none' ? undefined : { privateDns: secrets === 'endpoint-dns', allowFrom: [SITES.orders.cidr] }, SITES.orders.host);
    const secretStep = {
      status: secret.ok && secret.path === 'private' ? 'delivered' : 'error',
      title: same('GetSecretValue'),
      detail: say('`{n}` resolves to {ip}. {w}', '`{n}` phân giải ra {ip}. {w}', { n: SECRETS_NAME, ip: secret.ip, w: secret.path === 'private' ? L('That is an interface in this VPC.', 'Đó là một interface trong VPC này.') : L('That is a public address.', 'Đó là một địa chỉ công cộng.') }),
    } satisfies StepInput;
    if (secret.path === 'none') t.local('orders', secretStep);
    else t.hop('orders', secret.path === 'nat' ? 'nat' : 'secrets', secretStep);
    t.phase(undefined);

    const facts = {
      shared: ordersShared.ok && stagingShared.ok,
      production: searchOrders.ok && officeOrders.ok,
      isolated: !stagingOrders.ok,
      internet: payment.code === 'internet',
      images: calls.aws.ok,
      s3Path: calls.own.ok ? calls.own.path : 'none',
      leak: calls.foreign.ok,
      secretPath: secret.ok ? secret.path : 'none',
    };
    const ok = facts.shared && facts.production && facts.isolated && facts.internet && facts.images && facts.s3Path === 'endpoint' && !facts.leak && facts.secretPath === 'private';
    return estateTrace(stage, { ok, code: ok ? 'connected' : 'incomplete', summary: ok ? L('Every wanted path works in both directions, and the unwanted ones end in a missing route or a policy.', 'Mọi đường cần có đều chạy cả hai chiều, còn những đường không mong muốn dừng ở một tuyến còn thiếu hoặc một policy.') : L('Some path is missing, or one is open that should not be.', 'Còn thiếu một đường nào đó, hoặc có đường đang mở mà đáng lẽ không được mở.') }, facts);
  },
  evaluate(trace): LabCheckResult[] {
    const is = (name: string) => trace.facts?.[name] === true;
    const path = (name: string) => String(trace.facts?.[name] ?? 'none');
    const pathText = (name: string): LocalizedText => (path(name) === 'nat' ? L('through the NAT gateway', 'qua NAT gateway') : path(name) === 'none' ? L('no road', 'không có đường') : L('over a private road', 'qua đường riêng'));
    return [
      { id: 'shared', label: L('Orders and staging reach the shared services and get replies', 'Orders và staging tới được dịch vụ dùng chung và nhận được trả lời'), passed: is('shared') },
      { id: 'production', label: L('Search and the office reach orders', 'Search và văn phòng tới được orders'), passed: is('production') },
      { id: 'isolated', label: L('Staging does not reach orders', 'Staging không tới được orders'), passed: is('isolated') },
      { id: 'outside', label: L('Orders still reaches the payment provider and pulls images', 'Orders vẫn tới được nhà cung cấp thanh toán và kéo được image'), passed: is('internet') && is('images') },
      { id: 's3-road', label: say('S3 traffic of orders costs no ${p} per GB', 'Lưu lượng S3 của orders không tốn ${p} mỗi GB', { p: PRICE.natGB }), passed: path('s3Path') === 'endpoint', detail: pathText('s3Path') },
      { id: 'no-leak', label: L('Data cannot be copied to a bucket outside the company', 'Không chép được dữ liệu sang bucket ngoài công ty'), passed: !is('leak') },
      { id: 'secret-road', label: L('The normal Secrets Manager name leads to a private address', 'Tên Secrets Manager thông thường dẫn tới một địa chỉ private'), passed: path('secretPath') === 'private', detail: pathText('secretPath') },
    ];
  },
};
