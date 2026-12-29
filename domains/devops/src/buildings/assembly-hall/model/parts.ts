import { L, same, type LocalizedText } from '@techverse/i18n';
import type { TraceNodeKind } from '@techverse/lab-engine';
import { PART_IDS, type PartId, type Placed, type Plan, type Side } from './plan';

/**
 * Everything a system can be built from, with what it carries and what it costs
 * on either side. The numbers are rounded list prices and cautious benchmarks:
 * right in size, not to the dollar. The engine reads them; nothing else decides
 * how much a design can take.
 */

export type Tier = 'edge' | 'entry' | 'app' | 'data' | 'ops';
export const TIERS: readonly Tier[] = ['edge', 'entry', 'app', 'data', 'ops'];

/**
 * What the count of a part means.
 * `one`: a service, or a fixed set of machines. `pool`: all of them work.
 * `pair`: the second one waits for the first to fail. `shards`: each holds a part of the data.
 */
export type Counting = 'one' | 'pool' | 'pair' | 'shards';

export interface Size {
  id: string;
  label: LocalizedText;
  /** On-premises: the price of one machine. Cloud: one of it for a month. Both in US dollars. */
  price: number;
  /** On-premises: what it costs every month on top, such as the rent of a line. */
  rent?: number;
  /** Processor cores of one machine, for parts that calculate. */
  cores?: number;
  /** What one machine passes on, in the unit of the part (`UNIT`). */
  carries?: number;
  /** Cache only: how many reads are found in it, 0..1. */
  hits?: number;
  /** Physical machines behind one of it. Default 1 on-premises. */
  machines?: number;
  /** Watts of one machine. */
  watts?: number;
}

export interface SideSpec {
  /** What you would really use here. */
  product: LocalizedText;
  /** What is different on this side: who does the work, what to look out for. */
  note: LocalizedText;
  counting: Counting;
  sizes: Size[];
  /** The most of it the bench lets you place. */
  most: number;
  /** An autoscaler can change the count. */
  scales?: boolean;
  /** Shards can have a standby copy. */
  standby?: boolean;
  /** Days from the order until it works. 0 means minutes. */
  days: number;
}

export interface PartSpec {
  id: PartId;
  tier: Tier;
  glyph: TraceNodeKind;
  name: LocalizedText;
  /** Fits under a small picture. */
  short: LocalizedText;
  what: LocalizedText;
  /** What happens to a growing system that does not have it. */
  without: LocalizedText;
  /** `null`: this side has nothing to buy or set up here. */
  sides: Record<Side, SideSpec | null>;
}

/** What `carries` counts, for the parts that are not measured in cores. */
export type LoadUnit = 'rps' | 'gbps' | 'cores' | 'ops' | 'msgs' | 'connections';
export const UNIT: Partial<Record<PartId, LoadUnit>> = {
  line: 'gbps',
  firewall: 'gbps',
  storage: 'gbps',
  lb: 'rps',
  gateway: 'rps',
  cache: 'ops',
  queue: 'msgs',
};

const SERVER_16: Omit<Size, 'id'> = { label: L('16 cores, 64 GB', '16 nhân, 64 GB'), cores: 16, price: 4500, watts: 220 };
const SERVER_32: Omit<Size, 'id'> = { label: L('32 cores, 128 GB', '32 nhân, 128 GB'), cores: 32, price: 8000, watts: 350 };
const SERVER_64: Omit<Size, 'id'> = { label: L('64 cores, 256 GB', '64 nhân, 256 GB'), cores: 64, price: 15000, watts: 600 };

const NODES: Size[] = [
  { id: 's', label: same('m7g.large · 2 vCPU, 8 GB'), cores: 2, price: 60 },
  { id: 'm', label: same('m7g.xlarge · 4 vCPU, 16 GB'), cores: 4, price: 119 },
  { id: 'l', label: same('m7g.2xlarge · 8 vCPU, 32 GB'), cores: 8, price: 238 },
  { id: 'xl', label: same('m7g.4xlarge · 16 vCPU, 64 GB'), cores: 16, price: 477 },
];

const SQL_SERVERS: Size[] = [
  { id: 's', label: L('16 cores, 128 GB, NVMe', '16 nhân, 128 GB, NVMe'), cores: 16, price: 9000, watts: 300 },
  { id: 'm', label: L('32 cores, 256 GB, NVMe', '32 nhân, 256 GB, NVMe'), cores: 32, price: 16000, watts: 450 },
  { id: 'l', label: L('64 cores, 1 TB, NVMe', '64 nhân, 1 TB, NVMe'), cores: 64, price: 38000, watts: 800 },
];
const SQL_CLASSES: Size[] = [
  { id: 's', label: same('db.r7g.large · 2 vCPU, 16 GB'), cores: 2, price: 230 },
  { id: 'm', label: same('db.r7g.2xlarge · 8 vCPU, 64 GB'), cores: 8, price: 850 },
  { id: 'l', label: same('db.r7g.8xlarge · 32 vCPU, 256 GB'), cores: 32, price: 3300 },
  { id: 'xl', label: same('db.r7g.16xlarge · 64 vCPU, 512 GB'), cores: 64, price: 6600 },
];

const MANAGED = L('Managed service', 'Dịch vụ có sẵn');

const LIST: PartSpec[] = [
  {
    id: 'dns',
    tier: 'edge',
    glyph: 'dns',
    name: same('DNS'),
    short: same('DNS'),
    what: L('Turns the name of the shop into an address. With health checks it can also send people to a second site.', 'Đổi tên miền của cửa hàng thành địa chỉ. Kèm health check, nó còn có thể đưa khách sang một địa điểm thứ hai.'),
    without: L('Customers would have to type an IP address, and it could never change.', 'Khách phải gõ địa chỉ IP, và địa chỉ đó không bao giờ được đổi.'),
    sides: {
      onprem: { product: L('Hosted DNS with anycast', 'DNS thuê ngoài, có anycast'), note: L('Even companies with their own data centre rent this one: a name server in the building that fails is of no use.', 'Ngay cả công ty có trung tâm dữ liệu riêng cũng thuê phần này: máy chủ tên miền nằm trong chính toà nhà đang gặp sự cố thì chẳng giúp được gì.'), counting: 'one', most: 1, days: 1, sizes: [{ id: 's', label: MANAGED, price: 0, rent: 25, machines: 0 }] },
      cloud: { product: same('Route 53'), note: L('Health checks and failover between regions are a few lines of configuration.', 'Health check và chuyển hướng giữa các region chỉ là vài dòng cấu hình.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 10 }] },
    },
  },
  {
    id: 'cdn',
    tier: 'edge',
    glyph: 'internet',
    name: L('CDN', 'CDN'),
    short: same('CDN'),
    what: L('Keeps copies of images, scripts and styles in hundreds of cities. About 95 of 100 such requests never reach you.', 'Giữ bản sao của ảnh, script và style ở hàng trăm thành phố. Khoảng 95 trên 100 request loại này không bao giờ tới chỗ bạn.'),
    without: L('Every image leaves through your own line, and people far away wait longer.', 'Mọi tấm ảnh đều đi ra bằng đường truyền của bạn, và khách ở xa phải chờ lâu hơn.'),
    sides: {
      onprem: { product: L('A rented CDN such as Cloudflare or Fastly', 'CDN thuê ngoài như Cloudflare hay Fastly'), note: L('Nobody builds this one alone. Your own origin has to send the right `Cache-Control` headers.', 'Không ai tự xây phần này một mình. Máy chủ gốc của bạn phải gửi đúng header `Cache-Control`.'), counting: 'one', most: 1, days: 2, sizes: [{ id: 's', label: MANAGED, price: 0, rent: 20, machines: 0 }] },
      cloud: { product: same('CloudFront'), note: L('Traffic from S3 or the load balancer to CloudFront is free, so the CDN also lowers the bill for outgoing data.', 'Dữ liệu từ S3 hay load balancer sang CloudFront không tính phí, nên CDN còn làm giảm tiền dữ liệu đi ra.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 0 }] },
    },
  },
  {
    id: 'waf',
    tier: 'edge',
    glyph: 'firewall',
    name: L('WAF and DDoS protection', 'WAF và chống DDoS'),
    short: same('WAF'),
    what: L('Looks into every request and drops attacks and most bots before they cost you anything.', 'Xem nội dung từng request, chặn tấn công và phần lớn bot trước khi chúng làm bạn tốn tài nguyên.'),
    without: L('A flood of bots looks like a flood of customers, and your servers work for them.', 'Một làn sóng bot trông y như một làn sóng khách, và máy chủ của bạn làm việc cho chúng.'),
    sides: {
      onprem: { product: L('A rented scrubbing service in front of your line', 'Dịch vụ lọc thuê ngoài, đứng trước đường truyền'), note: L('It has to stand outside. A box in your own rack cannot help when the attack already fills the line.', 'Nó phải đứng bên ngoài. Một thiết bị trong tủ rack của bạn vô ích khi cuộc tấn công đã làm nghẽn đường truyền.'), counting: 'one', most: 1, days: 5, sizes: [{ id: 's', label: MANAGED, price: 0, rent: 200, machines: 0 }] },
      cloud: { product: same('AWS WAF + Shield Standard'), note: L('Attached to CloudFront or to the load balancer. Paid by rules and by the million requests.', 'Gắn vào CloudFront hoặc load balancer. Trả tiền theo số luật và theo triệu request.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 20 }] },
    },
  },
  {
    id: 'line',
    tier: 'entry',
    glyph: 'router',
    name: L('Internet line', 'Đường truyền Internet'),
    short: L('Line', 'Đường truyền'),
    what: L('The cable to the outside world. Its width is a hard limit for everything that leaves the building.', 'Sợi cáp nối ra thế giới bên ngoài. Độ rộng của nó là giới hạn cứng cho mọi thứ rời khỏi toà nhà.'),
    without: L('Every design in a room of your own needs one. Until you order a better one, you share the office line of 200 Mbps.', 'Hệ thống đặt trong phòng máy của bạn luôn cần đường truyền. Khi chưa đặt đường tốt hơn, bạn dùng chung đường 200 Mbps của văn phòng.'),
    sides: {
      onprem: {
        product: L('Leased lines, BGP with two providers', 'Kênh thuê riêng, BGP với hai nhà mạng'),
        note: L('The second line has to come from another provider and enter the building at another place. One excavator should not cut both.', 'Đường thứ hai phải của nhà mạng khác và vào toà nhà ở vị trí khác. Một chiếc máy xúc không được phép làm đứt cả hai.'),
        counting: 'pair',
        most: 2,
        days: 60,
        sizes: [
          { id: 's', label: same('1 Gbps'), carries: 1, price: 1000, rent: 700, machines: 0 },
          { id: 'm', label: same('10 Gbps'), carries: 10, price: 5000, rent: 3500, machines: 0 },
          { id: 'l', label: same('100 Gbps'), carries: 100, price: 20000, rent: 18000, machines: 0 },
        ],
      },
      cloud: null,
    },
  },
  {
    id: 'firewall',
    tier: 'entry',
    glyph: 'firewall',
    name: L('Network firewall', 'Tường lửa mạng'),
    short: L('Firewall', 'Tường lửa'),
    what: L('Decides who may talk to whom: the world to the web servers, the web servers to the database, nobody else.', 'Quyết định ai được nói chuyện với ai: bên ngoài tới máy chủ web, máy chủ web tới cơ sở dữ liệu, ngoài ra không ai cả.'),
    without: L('One forgotten open port, and the database answers the whole world.', 'Chỉ một cổng bị bỏ quên không đóng là cơ sở dữ liệu trả lời cả thế giới.'),
    sides: {
      onprem: {
        product: L('Two firewalls as an active/passive pair', 'Hai tường lửa chạy cặp active/passive'),
        note: L('It sees every byte, so it has to be as wide as the line. Two of them share their connection table, and the second takes over within seconds.', 'Mọi byte đều đi qua nó, nên nó phải rộng bằng đường truyền. Hai chiếc chia sẻ bảng kết nối, chiếc thứ hai tiếp quản trong vài giây.'),
        counting: 'pair',
        most: 2,
        days: 45,
        sizes: [
          { id: 's', label: same('2 Gbps'), carries: 2, price: 4000, watts: 100 },
          { id: 'm', label: same('12 Gbps'), carries: 12, price: 18000, watts: 250 },
          { id: 'l', label: same('100 Gbps'), carries: 100, price: 90000, watts: 800 },
        ],
      },
      cloud: { product: L('Security groups, NAT gateway', 'Security group, NAT gateway'), note: L('Security groups are free and part of the network itself, so they never become a bottleneck. You pay for the NAT gateway in each zone.', 'Security group miễn phí và là một phần của mạng, nên không bao giờ thành nút thắt. Bạn trả tiền cho NAT gateway ở mỗi zone.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 35 }] },
    },
  },
  {
    id: 'lb',
    tier: 'entry',
    glyph: 'loadbalancer',
    name: L('Load balancer', 'Load balancer'),
    short: same('LB'),
    what: L('One address in front of many servers. It opens the TLS connection, spreads the requests, and leaves out servers that do not answer.', 'Một địa chỉ đứng trước nhiều máy chủ. Nó mở kết nối TLS, chia đều request, và bỏ qua máy chủ không trả lời.'),
    without: L('All requests go to one server. A second one stands beside it and has nothing to do.', 'Mọi request dồn vào một máy chủ. Máy thứ hai đứng cạnh mà không có việc gì làm.'),
    sides: {
      onprem: {
        product: same('HAProxy + keepalived'),
        note: L('Two machines share one virtual address. When the first one falls silent, the second takes the address after about three seconds.', 'Hai máy dùng chung một địa chỉ ảo. Khi máy thứ nhất im lặng, máy thứ hai nhận địa chỉ đó sau khoảng ba giây.'),
        counting: 'pair',
        most: 2,
        days: 42,
        sizes: [
          { id: 's', label: L('8 cores, 25 GbE', '8 nhân, 25 GbE'), carries: 40_000, price: 3500, watts: 160 },
          { id: 'l', label: L('32 cores, 100 GbE', '32 nhân, 100 GbE'), carries: 250_000, price: 9000, watts: 350 },
        ],
      },
      cloud: { product: same('Application Load Balancer'), note: L('Lives in every zone at once and grows by itself. You pay for the hours and for what passes through.', 'Có mặt ở mọi zone cùng lúc và tự lớn lên. Bạn trả theo giờ và theo lượng dữ liệu đi qua.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 17 }] },
    },
  },
  {
    id: 'gateway',
    tier: 'entry',
    glyph: 'router',
    name: same('API gateway'),
    short: same('Gateway'),
    what: L('Checks tokens, limits how often each client may ask, and sends each path to its service. When there is too much, it turns the rest away politely with a 429.', 'Kiểm tra token, giới hạn tần suất của từng client, và đưa mỗi đường dẫn tới đúng service. Khi quá tải, nó lịch sự từ chối phần dư bằng mã 429.'),
    without: L('Every service checks tokens by itself, and too much load drags everybody down instead of only the last in the queue.', 'Service nào cũng phải tự kiểm tra token, và khi quá tải thì tất cả cùng chìm chứ không chỉ người đến sau.'),
    sides: {
      onprem: {
        product: same('Kong / Apache APISIX'),
        note: L('Runs on machines of its own, all of them active behind the load balancer.', 'Chạy trên máy riêng, tất cả cùng hoạt động phía sau load balancer.'),
        counting: 'pool',
        most: 12,
        days: 42,
        sizes: [{ id: 's', ...SERVER_16, carries: 25_000 }],
      },
      cloud: {
        product: same('API Gateway / Kong'),
        note: L('The managed one has a default limit of 10,000 requests per second for the whole account and is paid by the million. With heavy traffic, many teams run their own gateway on a few instances.', 'Bản có sẵn mặc định giới hạn 10.000 request mỗi giây cho cả tài khoản và tính tiền theo triệu request. Khi tải lớn, nhiều đội tự chạy gateway trên vài instance.'),
        counting: 'pool',
        most: 16,
        days: 0,
        sizes: [
          { id: 'managed', label: L('API Gateway, paid per request', 'API Gateway, trả theo request'), carries: 10_000, price: 0 },
          { id: 'own', label: L('Kong on m7g.xlarge', 'Kong trên m7g.xlarge'), carries: 12_000, price: 119 },
        ],
      },
    },
  },
  {
    id: 'app',
    tier: 'app',
    glyph: 'service',
    name: L('Application servers', 'Máy chủ ứng dụng'),
    short: L('App', 'Ứng dụng'),
    what: L('Your own code. It keeps nothing to itself, so any server can answer any request, and more servers carry more.', 'Mã nguồn của chính bạn. Nó không giữ gì cho riêng mình, nên máy nào cũng trả lời được mọi request, và thêm máy là thêm sức tải.'),
    without: L('There is nothing to run.', 'Không có gì để chạy.'),
    sides: {
      onprem: {
        product: L('Servers in your rack', 'Máy chủ trong tủ rack'),
        note: L('You buy for the busiest hour of the year, and the machines are there in the other hours, too. A new one takes about six weeks.', 'Bạn mua cho giờ cao điểm nhất trong năm, và những giờ còn lại máy vẫn nằm đó. Thêm một máy mất khoảng sáu tuần.'),
        counting: 'pool',
        most: 120,
        days: 42,
        sizes: [{ id: 's', ...SERVER_16 }, { id: 'm', ...SERVER_32 }, { id: 'l', ...SERVER_64 }],
      },
      cloud: {
        product: L('EC2 in an Auto Scaling group', 'EC2 trong Auto Scaling group'),
        note: L('The group adds a machine about two minutes after the load rises and removes it when it falls. Two minutes can be long.', 'Nhóm này thêm máy khoảng hai phút sau khi tải tăng và bớt máy khi tải giảm. Hai phút có khi là rất lâu.'),
        counting: 'pool',
        most: 400,
        scales: true,
        days: 0,
        sizes: NODES,
      },
    },
  },
  {
    id: 'worker',
    tier: 'app',
    glyph: 'process',
    name: L('Background workers', 'Worker chạy nền'),
    short: same('Worker'),
    what: L('Take slow work from the queue: invoices, mails, thumbnails. They may be late without a customer noticing.', 'Lấy việc chậm từ hàng đợi: hoá đơn, email, ảnh thu nhỏ. Chúng có trễ một chút thì khách cũng không nhận ra.'),
    without: L('The queue fills up and nobody empties it.', 'Hàng đợi cứ đầy lên mà không ai lấy ra.'),
    sides: {
      onprem: { product: L('Servers in your rack', 'Máy chủ trong tủ rack'), note: L('Often the same machines as the application, with a fixed share for the workers.', 'Thường là cùng loại máy với ứng dụng, dành một phần cố định cho worker.'), counting: 'pool', most: 40, days: 42, sizes: [{ id: 's', ...SERVER_16 }, { id: 'm', ...SERVER_32 }] },
      cloud: { product: L('EC2 or Fargate, scaled by queue length', 'EC2 hoặc Fargate, co giãn theo độ dài hàng đợi'), note: L('The best place for cheap Spot instances: an interrupted job simply goes back into the queue.', 'Chỗ hợp nhất để dùng Spot instance giá rẻ: việc bị ngắt giữa chừng chỉ cần quay lại hàng đợi.'), counting: 'pool', most: 120, scales: true, days: 0, sizes: NODES },
    },
  },
  {
    id: 'cluster',
    tier: 'app',
    glyph: 'stage',
    name: L('Kubernetes', 'Kubernetes'),
    short: L('Kubernetes', 'Kubernetes'),
    what: L('Watches over the containers: restarts what has died on another machine, and releases a new version step by step.', 'Trông coi các container: khởi động lại thứ đã chết trên một máy khác, và phát hành phiên bản mới theo từng bước.'),
    without: L('Somebody has to log in and do it by hand, also at three in the morning.', 'Phải có người đăng nhập và làm bằng tay, kể cả lúc ba giờ sáng.'),
    sides: {
      onprem: { product: L('Kubernetes with three control-plane nodes', 'Kubernetes với ba node control plane'), note: L('You also run etcd, the upgrades and the certificates. Three nodes, because the cluster needs a majority to decide.', 'Bạn vận hành luôn cả etcd, việc nâng cấp và chứng chỉ. Cần ba node, vì cluster phải có đa số mới ra quyết định được.'), counting: 'one', most: 1, days: 45, sizes: [{ id: 's', label: L('3 nodes, 8 cores each', '3 node, mỗi node 8 nhân'), price: 10500, machines: 3, watts: 150 }] },
      cloud: { product: same('EKS'), note: L('AWS runs the control plane. The upgrades of your nodes and add-ons are still yours.', 'AWS vận hành control plane. Việc nâng cấp node và add-on vẫn là của bạn.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 73 }] },
    },
  },
  {
    id: 'cache',
    tier: 'data',
    glyph: 'cache',
    name: L('Cache', 'Cache'),
    short: same('Cache'),
    what: L('Holds the answers people ask for most in memory. Nine of ten reads end here, and the database hardly notices the crowd.', 'Giữ trong bộ nhớ những câu trả lời được hỏi nhiều nhất. Chín trên mười lượt đọc dừng ở đây, và cơ sở dữ liệu gần như không thấy đám đông.'),
    without: L('Every page is worked out from the database again, also the one that has not changed for a week.', 'Trang nào cũng phải tính lại từ cơ sở dữ liệu, kể cả trang cả tuần không đổi.'),
    sides: {
      onprem: {
        product: same('Redis + Sentinel'),
        note: L('Sentinel notices a dead primary and appoints the copy. You decide how much memory it may use and what to throw out first.', 'Sentinel nhận ra primary đã chết và đưa bản sao lên thay. Bạn quyết định nó được dùng bao nhiêu bộ nhớ và bỏ thứ gì trước.'),
        counting: 'shards',
        most: 12,
        standby: true,
        days: 42,
        sizes: [
          { id: 's', label: L('64 GB of memory', '64 GB bộ nhớ'), carries: 100_000, hits: 0.9, price: 4500, watts: 180 },
          { id: 'l', label: L('256 GB of memory', '256 GB bộ nhớ'), carries: 120_000, hits: 0.95, price: 10000, watts: 260 },
        ],
      },
      cloud: {
        product: same('ElastiCache'),
        note: L('Failover, patches and backups are done for you. The size decides how much fits, and so how often it helps.', 'Failover, vá lỗi và sao lưu có người làm sẵn. Kích cỡ quyết định chứa được bao nhiêu, tức là giúp được bao nhiêu lần.'),
        counting: 'shards',
        most: 20,
        standby: true,
        days: 0,
        sizes: [
          { id: 's', label: same('cache.r7g.large · 13 GB'), carries: 90_000, hits: 0.85, price: 160 },
          { id: 'm', label: same('cache.r7g.xlarge · 26 GB'), carries: 100_000, hits: 0.9, price: 320 },
          { id: 'l', label: same('cache.r7g.4xlarge · 105 GB'), carries: 120_000, hits: 0.95, price: 1280 },
        ],
      },
    },
  },
  {
    id: 'pooler',
    tier: 'data',
    glyph: 'queue',
    name: L('Connection pooler', 'Bộ gộp kết nối'),
    short: same('Pooler'),
    what: L('Lets thousands of connections from the application share a few dozen to the database.', 'Cho hàng nghìn kết nối từ ứng dụng dùng chung vài chục kết nối tới cơ sở dữ liệu.'),
    without: L('Each new application server opens its own connections, until the database refuses: too many clients already.', 'Mỗi máy ứng dụng mới lại mở kết nối của riêng nó, tới khi cơ sở dữ liệu từ chối: too many clients already.'),
    sides: {
      onprem: { product: same('PgBouncer'), note: L('Small enough to run beside the database. In transaction mode, session settings and advisory locks no longer work as usual.', 'Nhỏ tới mức chạy ngay cạnh cơ sở dữ liệu được. Ở chế độ transaction, thiết lập theo phiên và advisory lock không còn hoạt động như thường.'), counting: 'one', most: 1, days: 1, sizes: [{ id: 's', label: L('Two small virtual machines', 'Hai máy ảo nhỏ'), price: 1200, machines: 0 }] },
      cloud: { product: same('RDS Proxy'), note: L('Also shortens a failover, because it holds the connections of the application while the database changes sides. Paid by the size of the database.', 'Còn rút ngắn cả lúc failover, vì nó giữ kết nối của ứng dụng trong khi cơ sở dữ liệu đổi máy. Trả tiền theo cỡ của cơ sở dữ liệu.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 0 }] },
    },
  },
  {
    id: 'db',
    tier: 'data',
    glyph: 'database',
    name: L('Primary database', 'Cơ sở dữ liệu chính'),
    short: L('Database', 'Database'),
    what: L('The truth about orders and money. Every write ends here, so it is the hardest part to multiply.', 'Sự thật về đơn hàng và tiền bạc. Mọi thao tác ghi đều kết thúc ở đây, nên nó là phần khó nhân lên nhất.'),
    without: L('It runs on the application server itself and fights with it for the processor. A second application server would have a second truth.', 'Nó chạy ngay trên máy ứng dụng và giành CPU với ứng dụng. Thêm máy ứng dụng thứ hai là có hai sự thật.'),
    sides: {
      onprem: {
        product: same('PostgreSQL + Patroni'),
        note: L('Patroni moves the primary to the standby after about 30 seconds. It asks an etcd cluster first, and that needs a majority of the rooms.', 'Patroni chuyển primary sang standby sau khoảng 30 giây. Trước đó nó phải hỏi cụm etcd, và etcd cần đa số các phòng máy.'),
        counting: 'shards',
        most: 8,
        standby: true,
        days: 42,
        sizes: SQL_SERVERS,
      },
      cloud: {
        product: same('RDS for PostgreSQL'),
        note: L('With Multi-AZ the copy stands in another zone and takes over within one or two minutes. Backups and small updates are included.', 'Với Multi-AZ, bản sao nằm ở một zone khác và tiếp quản trong một hai phút. Đã gồm sao lưu và các bản cập nhật nhỏ.'),
        counting: 'shards',
        most: 8,
        standby: true,
        days: 0,
        sizes: SQL_CLASSES,
      },
    },
  },
  {
    id: 'replica',
    tier: 'data',
    glyph: 'database',
    name: L('Read replicas', 'Replica chỉ đọc'),
    short: same('Replica'),
    what: L('Copies of the database that answer reads. They are a moment behind and do not help with writes.', 'Bản sao của cơ sở dữ liệu để trả lời lượt đọc. Chúng chậm hơn một nhịp và không giúp gì cho việc ghi.'),
    without: L('Reports, search and customers all ask the same machine that takes the orders.', 'Báo cáo, tìm kiếm và khách hàng đều hỏi đúng chiếc máy đang nhận đơn.'),
    sides: {
      onprem: { product: L('PostgreSQL streaming replication', 'PostgreSQL streaming replication'), note: L('Each replica repeats every write, so ten replicas do every write ten times. The count is per shard.', 'Mỗi replica lặp lại mọi thao tác ghi, nên mười replica là ghi mười lần. Số lượng tính cho mỗi shard.'), counting: 'pool', most: 10, days: 42, sizes: SQL_SERVERS },
      cloud: { product: same('RDS read replicas'), note: L('A new one is ready within the hour. Your application has to know which queries may go there.', 'Tạo thêm một cái trong chưa đầy một giờ. Ứng dụng của bạn phải biết truy vấn nào được gửi tới đó.'), counting: 'pool', most: 15, days: 0, sizes: SQL_CLASSES },
    },
  },
  {
    id: 'search',
    tier: 'data',
    glyph: 'model',
    name: L('Search engine', 'Máy tìm kiếm'),
    short: L('Search', 'Tìm kiếm'),
    what: L('Has an index made for searching text. A search costs it half of what it costs the database, and it spreads over many machines.', 'Có chỉ mục dành riêng cho tìm kiếm văn bản. Mỗi lượt tìm chỉ tốn một nửa so với cơ sở dữ liệu, và trải được ra nhiều máy.'),
    without: L('Three of a hundred requests are searches, and they take most of the database.', 'Trong một trăm request có ba lượt tìm kiếm, và chúng chiếm phần lớn cơ sở dữ liệu.'),
    sides: {
      onprem: { product: same('OpenSearch'), note: L('Wants memory and fast disks, and at least two nodes, so that every shard has a copy.', 'Cần nhiều bộ nhớ, đĩa nhanh, và ít nhất hai node để mỗi shard có một bản sao.'), counting: 'pool', most: 24, days: 42, sizes: [{ id: 's', ...SERVER_16, price: 5500 }, { id: 'm', ...SERVER_32, price: 9500 }] },
      cloud: { product: same('OpenSearch Service'), note: L('Upgrades and broken nodes are taken care of. Mapping and shard sizes are still your decision.', 'Việc nâng cấp và node hỏng đã có người lo. Mapping và kích thước shard vẫn do bạn quyết định.'), counting: 'pool', most: 40, days: 0, sizes: [{ id: 'm', label: same('r7g.xlarge.search · 4 vCPU'), cores: 4, price: 245 }, { id: 'l', label: same('r7g.4xlarge.search · 16 vCPU'), cores: 16, price: 980 }] },
    },
  },
  {
    id: 'queue',
    tier: 'data',
    glyph: 'queue',
    name: L('Message queue', 'Hàng đợi thông điệp'),
    short: L('Queue', 'Hàng đợi'),
    what: L('The customer gets an answer as soon as the order is written down. The slow rest waits here until a worker has time.', 'Khách nhận được câu trả lời ngay khi đơn được ghi lại. Phần việc chậm còn lại chờ ở đây tới khi có worker rảnh.'),
    without: L('The customer waits until the mail is sent and the invoice is drawn. A slow mail server stops the checkout.', 'Khách phải chờ tới khi email được gửi và hoá đơn vẽ xong. Máy chủ mail chậm là thanh toán đứng lại.'),
    sides: {
      onprem: {
        product: same('Apache Kafka'),
        note: L('Three brokers, each message on all of them. One may fail without anything being lost.', 'Ba broker, mỗi thông điệp có mặt trên cả ba. Một broker hỏng thì không mất gì.'),
        counting: 'one',
        most: 1,
        days: 42,
        sizes: [
          { id: 's', label: L('3 brokers', '3 broker'), carries: 30_000, price: 12000, machines: 3, watts: 180 },
          { id: 'l', label: L('6 brokers, NVMe', '6 broker, NVMe'), carries: 300_000, price: 48000, machines: 6, watts: 350 },
        ],
      },
      cloud: { product: same('SQS'), note: L('Has no servers you could see and no limit you are likely to meet. A message can arrive twice, so the workers have to cope with that.', 'Không có máy chủ nào để thấy, cũng không có giới hạn nào bạn dễ chạm tới. Một thông điệp có thể tới hai lần, nên worker phải chịu được điều đó.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 0 }] },
    },
  },
  {
    id: 'storage',
    tier: 'data',
    glyph: 'storage',
    name: L('Object storage', 'Kho đối tượng'),
    short: L('Storage', 'Kho file'),
    what: L('Images, invoices and uploads, in one place that all servers see. The CDN fetches from here without asking the application.', 'Ảnh, hoá đơn và file tải lên, ở một nơi mà mọi máy chủ đều thấy. CDN lấy thẳng từ đây mà không phải hỏi ứng dụng.'),
    without: L('Uploads lie on the disk of the server that received them. The next server does not have them.', 'File tải lên nằm trên đĩa của máy đã nhận nó. Máy bên cạnh không có.'),
    sides: {
      onprem: {
        product: same('MinIO / Ceph'),
        note: L('Spreads every file over several machines, so that broken disks do not matter. Replacing them is still your job.', 'Rải mỗi file ra nhiều máy để đĩa hỏng cũng không sao. Việc thay đĩa vẫn là của bạn.'),
        counting: 'one',
        most: 1,
        days: 42,
        sizes: [
          { id: 's', label: L('4 nodes, 200 TB', '4 node, 200 TB'), carries: 40, price: 36000, machines: 4, watts: 350 },
          { id: 'l', label: L('12 nodes, 1 PB', '12 node, 1 PB'), carries: 150, price: 120000, machines: 12, watts: 400 },
        ],
      },
      cloud: { product: same('S3'), note: L('Eleven nines of durability and no size to choose. A public bucket is the classic mistake here.', 'Độ bền mười một số 9 và không phải chọn dung lượng. Để bucket công khai là lỗi kinh điển ở đây.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 60 }] },
    },
  },
  {
    id: 'monitoring',
    tier: 'ops',
    glyph: 'model',
    name: L('Monitoring and logs', 'Giám sát và log'),
    short: L('Monitoring', 'Giám sát'),
    what: L('Metrics, logs and traces in one place, and an alert when customers are affected.', 'Metric, log và trace ở một nơi, và báo động khi khách hàng bị ảnh hưởng.'),
    without: L('The first alert is an angry customer on the phone, half an hour later.', 'Báo động đầu tiên là một khách hàng bực bội gọi điện, nửa tiếng sau đó.'),
    sides: {
      onprem: { product: same('Prometheus, Grafana, Loki'), note: L('Put it on machines of its own. A monitoring system that dies together with what it watches tells you nothing.', 'Hãy đặt nó trên máy riêng. Hệ thống giám sát chết cùng thứ nó trông coi thì chẳng báo được gì.'), counting: 'one', most: 1, days: 42, sizes: [{ id: 's', label: L('2 servers', '2 máy chủ'), price: 11000, machines: 2, watts: 220 }] },
      cloud: { product: same('CloudWatch / Managed Prometheus'), note: L('Nothing to install. The price follows the amount of logs, and it can surprise you.', 'Không phải cài gì. Giá đi theo lượng log, và có thể làm bạn bất ngờ.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 60 }] },
    },
  },
  {
    id: 'backup',
    tier: 'ops',
    glyph: 'storage',
    name: L('Backups', 'Sao lưu'),
    short: L('Backup', 'Sao lưu'),
    what: L('A copy from which you can go back in time. A replica is no backup: it repeats a wrong DELETE within milliseconds.', 'Bản sao cho phép bạn quay ngược thời gian. Replica không phải là sao lưu: nó lặp lại một lệnh DELETE nhầm chỉ sau vài mili giây.'),
    without: L('One wrong command, and the orders of five years are gone.', 'Một lệnh sai là mất sạch đơn hàng của năm năm.'),
    sides: {
      onprem: {
        product: same('pgBackRest'),
        note: L('Three copies, on two kinds of media, one of them somewhere else. The copy in the same room burns with the room.', 'Ba bản sao, trên hai loại phương tiện, một bản ở nơi khác. Bản nằm cùng phòng sẽ cháy cùng căn phòng.'),
        counting: 'one',
        most: 1,
        days: 30,
        sizes: [
          { id: 'near', label: L('In the same room', 'Trong cùng phòng máy'), price: 8000, watts: 250 },
          { id: 'far', label: L('With a copy elsewhere', 'Có thêm bản ở nơi khác'), price: 9000, rent: 250, watts: 250 },
        ],
      },
      cloud: {
        product: L('AWS Backup, snapshots', 'AWS Backup, snapshot'),
        note: L('Keep a copy in another account. Whoever takes over the first one should not be able to delete it as well.', 'Hãy giữ một bản ở tài khoản khác. Kẻ chiếm được tài khoản đầu không được phép xoá luôn bản đó.'),
        counting: 'one',
        most: 1,
        days: 0,
        sizes: [
          { id: 'near', label: L('In the same region', 'Trong cùng region'), price: 80 },
          { id: 'far', label: L('With a copy in another region', 'Có thêm bản ở region khác'), price: 180 },
        ],
      },
    },
  },
  {
    id: 'cicd',
    tier: 'ops',
    glyph: 'stage',
    name: L('Delivery pipeline', 'Pipeline phát hành'),
    short: same('CI/CD'),
    what: L('Builds, tests and releases every change in the same way, and can take it back.', 'Build, test và phát hành mọi thay đổi theo cùng một cách, và rút lại được.'),
    without: L('Somebody copies files to twenty servers and hopes to have forgotten none.', 'Có người chép file lên hai mươi máy chủ và hy vọng không sót máy nào.'),
    sides: {
      onprem: { product: same('GitLab, Harbor, Argo CD'), note: L('The runners, the registry and their disks are yours to look after.', 'Runner, registry và ổ đĩa của chúng đều do bạn chăm sóc.'), counting: 'one', most: 1, days: 42, sizes: [{ id: 's', label: L('2 servers', '2 máy chủ'), price: 9000, machines: 2, watts: 220 }] },
      cloud: { product: same('GitHub Actions, ECR, Argo CD'), note: L('Paid by the minute. The infrastructure itself is code, too, and goes through the same pipeline.', 'Trả tiền theo phút. Bản thân hạ tầng cũng là mã nguồn và đi qua cùng pipeline đó.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 120 }] },
    },
  },
  {
    id: 'secrets',
    tier: 'ops',
    glyph: 'process',
    name: L('Secrets store', 'Kho bí mật'),
    short: L('Secrets', 'Bí mật'),
    what: L('Passwords and keys in one guarded place, handed out for a short time and changed regularly.', 'Mật khẩu và khoá ở một nơi có canh gác, chỉ cấp trong thời gian ngắn và được đổi thường xuyên.'),
    without: L('The database password is in the repository, in a chat, and on the laptop of somebody who left.', 'Mật khẩu database nằm trong kho mã, trong đoạn chat, và trên laptop của một người đã nghỉ việc.'),
    sides: {
      onprem: { product: same('HashiCorp Vault'), note: L('After a restart somebody has to unseal it. Plan who that is at night.', 'Sau mỗi lần khởi động lại phải có người mở khoá nó. Hãy tính trước ban đêm ai làm việc đó.'), counting: 'one', most: 1, days: 3, sizes: [{ id: 's', label: L('Three small virtual machines', 'Ba máy ảo nhỏ'), price: 1800, machines: 0 }] },
      cloud: { product: same('Secrets Manager + KMS'), note: L('Servers prove who they are with an IAM role, so there is no first password to hide.', 'Máy chủ chứng minh danh tính bằng IAM role, nên không còn mật khẩu đầu tiên nào phải giấu.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 25 }] },
    },
  },
  {
    id: 'access',
    tier: 'ops',
    glyph: 'user',
    name: L('Access for the team', 'Lối vào cho đội vận hành'),
    short: L('Access', 'Lối vào'),
    what: L('One guarded door for the people who run the system, with a second factor and a record of what was done.', 'Một cánh cửa có canh gác cho người vận hành, có xác thực hai lớp và ghi lại những gì đã làm.'),
    without: L('SSH is open to the world, and nobody knows who changed the setting last night.', 'SSH mở ra cả thế giới, và không ai biết tối qua ai đã đổi thiết lập.'),
    sides: {
      onprem: { product: L('WireGuard VPN and a bastion host', 'VPN WireGuard và bastion host'), note: L('Keep a second way in, such as a remote console on a line of its own. The VPN is of no use when the firewall in front of it is broken.', 'Hãy giữ một lối vào thứ hai, như console từ xa trên đường truyền riêng. VPN vô ích khi tường lửa đứng trước nó hỏng.'), counting: 'one', most: 1, days: 3, sizes: [{ id: 's', label: L('One small server', 'Một máy chủ nhỏ'), price: 2500, watts: 100 }] },
      cloud: { product: same('IAM Identity Center, SSM'), note: L('No open port at all: the machine calls out, and the session is recorded.', 'Không mở cổng nào: máy tự gọi ra ngoài, và phiên làm việc được ghi lại.'), counting: 'one', most: 1, days: 0, sizes: [{ id: 's', label: MANAGED, price: 15 }] },
    },
  },
  {
    id: 'power',
    tier: 'ops',
    glyph: 'process',
    name: L('Emergency power', 'Nguồn điện dự phòng'),
    short: L('Power', 'Điện'),
    what: L('Batteries bridge the first minutes, a generator the hours after that.', 'Bộ lưu điện gánh vài phút đầu, máy phát gánh những giờ sau đó.'),
    without: L('When the street goes dark, so does the shop.', 'Khu phố mất điện là cửa hàng tắt theo.'),
    sides: {
      onprem: {
        product: L('UPS and diesel generator', 'UPS và máy phát diesel'),
        note: L('Test it under load every month. Generators like to fail on the first day they are needed.', 'Hãy chạy thử có tải mỗi tháng. Máy phát hay hỏng đúng vào ngày đầu tiên cần tới nó.'),
        counting: 'one',
        most: 1,
        days: 90,
        sizes: [
          { id: 'ups', label: L('UPS, about 15 minutes', 'UPS, khoảng 15 phút'), carries: 15, price: 9000, machines: 0 },
          { id: 'generator', label: L('UPS and generator', 'UPS và máy phát'), carries: 100_000, price: 55000, rent: 200, machines: 0 },
        ],
      },
      cloud: null,
    },
  },
  {
    id: 'dr',
    tier: 'ops',
    glyph: 'internet',
    name: L('Second site', 'Địa điểm thứ hai'),
    short: L('Second site', 'Địa điểm 2'),
    what: L('Another place, hundreds of kilometres away, that can take over when the whole first one is lost.', 'Một nơi khác, cách hàng trăm kilômét, tiếp quản được khi mất toàn bộ nơi thứ nhất.'),
    without: L('A flood, a fire or a failed region, and you start again from the backup, if there is one.', 'Một trận lụt, một đám cháy hay cả region sập, và bạn làm lại từ bản sao lưu, nếu có.'),
    sides: {
      onprem: {
        product: L('A second data centre in another city', 'Trung tâm dữ liệu thứ hai ở thành phố khác'),
        note: L('It costs almost as much as the first one, and most days it does nothing. Practise the switch, or it will not work.', 'Nó tốn gần bằng nơi thứ nhất, và phần lớn thời gian không làm gì. Hãy tập chuyển đổi, nếu không lúc cần sẽ không chạy.'),
        counting: 'one',
        most: 1,
        days: 120,
        sizes: [
          { id: 'pilot', label: L('Only the data is copied', 'Chỉ sao chép dữ liệu'), carries: 240, price: 0 },
          { id: 'warm', label: L('A small copy is running', 'Có một bản nhỏ đang chạy'), carries: 15, price: 0 },
          { id: 'active', label: L('Both sites serve customers', 'Cả hai nơi cùng phục vụ khách'), carries: 2, price: 0 },
        ],
      },
      cloud: {
        product: L('A second region', 'Một region thứ hai'),
        note: L('You only pay for what runs there. The infrastructure is code, so the rest can be created when it is needed.', 'Bạn chỉ trả cho thứ đang chạy ở đó. Hạ tầng là mã nguồn, nên phần còn lại có thể dựng lên khi cần.'),
        counting: 'one',
        most: 1,
        days: 0,
        sizes: [
          { id: 'pilot', label: L('Only the data is copied', 'Chỉ sao chép dữ liệu'), carries: 60, price: 0 },
          { id: 'warm', label: L('A small copy is running', 'Có một bản nhỏ đang chạy'), carries: 10, price: 0 },
          { id: 'active', label: L('Both regions serve customers', 'Cả hai region cùng phục vụ khách'), carries: 2, price: 0 },
        ],
      },
    },
  },
];

export const PARTS = Object.fromEntries(LIST.map((part) => [part.id, part])) as Record<PartId, PartSpec>;

/** `null` when this side has nothing of the kind. */
export const specOf = (side: Side, id: PartId): SideSpec | null => PARTS[id].sides[side];

/** What can be placed on this side, tier by tier. */
export const catalogOf = (side: Side): PartId[] => PART_IDS.filter((id) => specOf(side, id) !== null);

/** The size a part was placed in. An unknown one, from an older design for example, becomes the smallest. */
export function sizeOf(plan: Plan, id: PartId): Size {
  const spec = specOf(plan.side, id);
  const placed = plan.parts[id];
  if (!spec || !placed) throw new Error(`${id} is not part of this ${plan.side} design`);
  return spec.sizes.find((size) => size.id === placed.size) ?? spec.sizes[0];
}

/** How a part looks when it has just been placed: one of the smallest. */
export function fresh(side: Side, id: PartId): Placed {
  const spec = specOf(side, id);
  if (!spec) throw new Error(`${id} cannot be placed ${side}`);
  return { size: spec.sizes[0].id, count: 1 };
}

/** Brings a changed part back into what the catalogue allows. */
export function fit(side: Side, id: PartId, placed: Placed): Placed {
  const spec = specOf(side, id);
  if (!spec) throw new Error(`${id} cannot be placed ${side}`);
  const count = Math.round(Math.min(spec.most, Math.max(1, Number(placed.count) || 1)));
  const max = spec.scales && placed.max !== undefined ? Math.round(Math.min(spec.most, Math.max(count, Number(placed.max) || count))) : undefined;
  return {
    size: spec.sizes.some((size) => size.id === placed.size) ? placed.size : spec.sizes[0].id,
    count,
    ...(spec.standby && placed.standby ? { standby: true } : {}),
    ...(max !== undefined && max > count ? { max } : {}),
  };
}
