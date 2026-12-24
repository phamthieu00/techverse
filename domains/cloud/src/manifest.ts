import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'cloud';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'kingdom',
  status: 'live',
  name: L('Cloud Kingdom', 'Vương quốc Đám mây'),
  tagline: L('A data centre you create with one API call and delete with another.', 'Một trung tâm dữ liệu bạn tạo ra bằng một lời gọi API và xoá đi bằng một lời gọi khác.'),
  description: L(
    'The cloud is somebody else\'s hardware behind an API. In these floating cities you assemble the pieces every AWS architecture is made of: identities and permissions, a private network, servers, storage and managed databases, and you learn what each of them costs.',
    'Cloud là phần cứng của người khác nằm sau một API. Ở những thành phố lơ lửng này, bạn lắp ghép các mảnh làm nên mọi kiến trúc AWS: danh tính và quyền hạn, mạng riêng, máy chủ, lưu trữ và cơ sở dữ liệu được quản lý, đồng thời biết mỗi thứ tốn bao nhiêu.',
  ),
  palette: { primary: '#b9c8ff', accent: '#7fd4ff', glow: '#9fb4ff' },
  map: { x: 1800, y: 340 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['iam-gatehouse', 'vpc-citadel', 'ec2-foundry', 'load-balancer-spire', 's3-vaults', 'rds-reservoir', 'cost-observatory'],
  districts: [
    {
      id: 'sky-gate',
      name: L('Sky Gate', 'Cổng Trời'),
      description: L(
        'The way in: who may call the cloud\'s API, and what the bill looks like when they do.',
        'Lối vào: ai được gọi API của cloud, và hoá đơn trông ra sao khi họ gọi.',
      ),
      buildings: [
        {
          id: 'iam-gatehouse',
          site: 'iam-gatehouse',
          status: 'open',
          name: L('IAM Gatehouse', 'Cổng gác IAM'),
          summary: L('Every API call is signed by someone. IAM decides whether it is allowed.', 'Mọi lời gọi API đều do ai đó ký. IAM quyết định nó có được phép hay không.'),
          topics: [L('AWS accounts, regions and Availability Zones', 'Tài khoản AWS, region và Availability Zone'), L('IAM users, groups and roles', 'IAM user, group và role'), L('Policies and how they are evaluated', 'Policy và cách chúng được đánh giá'), L('Temporary credentials with STS', 'Thông tin xác thực tạm thời với STS'), L('The shared responsibility model', 'Mô hình trách nhiệm chung')],
          load: () => import('./buildings/iam-gatehouse').then((m) => m.content),
          units: [
            unit('iam-gatehouse', 'iam-primer', 'theory', 10, L('IAM primer', 'Nhập môn IAM'), L('Principals, roles and temporary credentials, how a policy reads, and the order in which AWS evaluates them.', 'Principal, role và thông tin xác thực tạm thời, cách đọc một policy, và thứ tự AWS đánh giá chúng.')),
            unit('iam-gatehouse', 'policy-evaluation', 'visualization', 7, L('How AWS decides one request', 'AWS quyết định một yêu cầu như thế nào'), L('One role session, three S3 requests: an allow, an explicit deny and an implicit deny, statement by statement.', 'Một role session, ba yêu cầu S3: một allow, một explicit deny và một implicit deny, xét từng statement.')),
            unit('iam-gatehouse', 'least-privilege', 'lab', 15, L('Least privilege for orders-app', 'Quyền tối thiểu cho orders-app'), L('Rewrite an s3:* policy so the role can do its three jobs and nothing else.', 'Viết lại một policy s3:* để role làm được đúng ba việc của nó và không gì khác.')),
            unit('iam-gatehouse', 'access-denied', 'challenge', 12, L('AccessDenied on our own exports', 'AccessDenied trên chính file export của mình'), L('A nightly job lost access to its bucket after a security review. Find the statement responsible without opening payroll data to everyone.', 'Một job hằng đêm mất quyền truy cập bucket sau một đợt rà soát bảo mật. Hãy tìm statement gây ra chuyện này mà không để lộ dữ liệu payroll cho mọi người.')),
          ],
        },
        {
          id: 'cost-observatory',
          site: 'cost-observatory',
          status: 'open',
          name: L('Cost Observatory', 'Đài quan sát Chi phí'),
          summary: L('Where the money goes, and how to notice before the invoice does it for you.', 'Tiền đi đâu, và làm sao nhận ra trước khi hoá đơn nhắc bạn.'),
          topics: [L('On-Demand, Savings Plans, Reserved Instances and Spot', 'On-Demand, Savings Plan, Reserved Instance và Spot'), L('Commitments: break-even, utilisation and coverage', 'Cam kết: điểm hoà vốn, utilisation và coverage'), L('Data transfer, NAT gateways and VPC endpoints', 'Truyền dữ liệu, NAT gateway và VPC endpoint'), L('Tagging and cost allocation', 'Gắn tag và phân bổ chi phí'), L('Cost Explorer, Budgets and Cost Anomaly Detection', 'Cost Explorer, Budgets và Cost Anomaly Detection'), L('Right-sizing and waste', 'Chọn đúng kích cỡ và dọn lãng phí'), L('Unit economics', 'Chi phí trên mỗi đơn vị')],
          load: () => import('./buildings/cost-observatory').then((m) => m.content),
          units: [
            unit('cost-observatory', 'cost-primer', 'theory', 18, L('Cloud cost primer', 'Nhập môn chi phí cloud'), L('Four ways to pay for the same instance and when each one wins, data transfer and NAT, tags and showback, budgets that only warn, right-sizing with memory, common waste, and cost per order.', 'Bốn cách trả tiền cho cùng một instance và khi nào cách nào thắng, truyền dữ liệu và NAT, tag và showback, ngân sách chỉ biết cảnh báo, chọn kích cỡ có tính cả bộ nhớ, các khoản lãng phí thường gặp, và chi phí trên mỗi đơn hàng.')),
            unit('cost-observatory', 'watching-the-money', 'visualization', 8, L('Watching the money', 'Dõi theo dòng tiền'), L('One day of a Savings Plan that wastes the night; a forgotten fleet and the three alerts that do not stop it; a tag that cannot explain the days before it existed.', 'Một ngày của Savings Plan bỏ phí cả ban đêm; một đội máy bị bỏ quên và ba cảnh báo không dừng được nó; một tag không giải thích được những ngày trước khi nó tồn tại.')),
            unit('cost-observatory', 'commit-to-the-baseline', 'lab', 15, L('Commit to the baseline', 'Cam kết theo mức nền'), L('Choose a Savings Plan, its hourly commitment, what runs on Spot and when staging sleeps, so that the bill falls and still holds after the fleet changes instance family.', 'Chọn Savings Plan, mức cam kết mỗi giờ, thứ gì chạy trên Spot và khi nào staging nghỉ, sao cho hoá đơn giảm và vẫn giữ được sau khi đội máy đổi họ instance.')),
            unit('cost-observatory', 'nat-surcharge', 'challenge', 12, L('The surcharge nobody ordered', 'Khoản phụ phí không ai đặt mua'), L('Same orders, same instances, hundreds of dollars more, all of it under EC2 - Other. Find the traffic that takes the paid way out.', 'Vẫn từng ấy đơn hàng, vẫn từng ấy instance, mà tốn thêm hàng trăm đô la, tất cả nằm trong EC2 - Other. Hãy tìm luồng dữ liệu đang đi lối ra có thu phí.')),
          ],
        },
      ],
    },
    {
      id: 'skyway-network',
      name: L('Skyway Network', 'Mạng lưới Thiên lộ'),
      description: L(
        'The virtual roads between the clouds: private networks, their gates, and the spire that spreads traffic across them.',
        'Những con đường ảo nối các tầng mây: mạng riêng, các cổng ra vào, và ngọn tháp phân phối lưu lượng trên đó.',
      ),
      buildings: [
        {
          id: 'vpc-citadel',
          site: 'vpc-citadel',
          status: 'open',
          name: L('VPC Citadel', 'Thành VPC'),
          summary: L('Your own private network in the cloud, and the gates that let traffic in and out.', 'Mạng riêng của bạn trên cloud, cùng những cánh cổng cho lưu lượng ra vào.'),
          topics: [L('VPC and CIDR planning', 'VPC và quy hoạch CIDR'), L('Public and private subnets', 'Public subnet và private subnet'), L('Route tables, internet gateways and NAT gateways', 'Bảng định tuyến, internet gateway và NAT gateway'), L('Security groups and network ACLs', 'Security group và network ACL'), L('Cloud networking: peering and VPC endpoints', 'Mạng trên cloud: peering và VPC endpoint')],
          load: () => import('./buildings/vpc-citadel').then((m) => m.content),
          units: [
            unit('vpc-citadel', 'vpc-primer', 'theory', 9, L('VPC primer', 'Nhập môn VPC'), L('CIDR blocks, public and private subnets, route tables and security groups.', 'Dải CIDR, public subnet và private subnet, bảng định tuyến và security group.')),
            unit('vpc-citadel', 'vpc-request-path', 'visualization', 7, L('A request crosses the VPC', 'Một yêu cầu băng qua VPC'), L('From the internet gateway to the database and back, with every route table and security group on the way.', 'Từ internet gateway tới cơ sở dữ liệu rồi quay về, qua từng bảng định tuyến và security group trên đường.')),
            unit('vpc-citadel', 'open-the-gates', 'lab', 15, L('Open the right gates', 'Mở đúng những cánh cổng'), L('Edit routes, a security group and a network ACL until customers get in, a scanner and SSH stay out, and private instances can download updates.', 'Sửa tuyến, security group và network ACL cho tới khi khách hàng vào được, máy quét và SSH bị chặn ngoài cửa, còn instance private tải được bản cập nhật.')),
            unit('vpc-citadel', 'no-way-out', 'challenge', 12, L('Private subnet, no way out', 'Private subnet, không lối ra'), L('Private instances cannot reach the internet although a NAT gateway exists. Find out why.', 'Instance private không ra được Internet dù đã có NAT gateway. Hãy tìm ra lý do.')),
          ],
        },
        {
          id: 'load-balancer-spire',
          site: 'load-balancer-spire',
          status: 'open',
          name: L('Load Balancer Spire', 'Tháp Load Balancer'),
          summary: L('One stable address in front of a fleet that keeps changing.', 'Một địa chỉ ổn định đứng trước một đội máy luôn thay đổi.'),
          topics: [L('Application and Network Load Balancers', 'Application Load Balancer và Network Load Balancer'), L('Listeners, rules and target groups', 'Listener, rule và target group'), L('Health checks', 'Health check'), L('TLS termination', 'Kết thúc TLS tại load balancer'), L('Cross-zone load balancing', 'Cân bằng tải giữa các zone')],
          load: () => import('./buildings/load-balancer-spire').then((m) => m.content),
          units: [
            unit('load-balancer-spire', 'elb-primer', 'theory', 14, L('Elastic Load Balancing primer', 'Nhập môn Elastic Load Balancing'), L('ALB against NLB, listeners and rules, health-check defaults, draining with Auto Scaling, cross-zone, the idle-timeout 502, ACM and the client\'s address.', 'ALB so với NLB, listener và rule, giá trị mặc định của health check, draining cùng Auto Scaling, cross-zone, lỗi 502 do idle timeout, ACM và địa chỉ của client.')),
            unit('load-balancer-spire', 'through-the-alb', 'visualization', 8, L('Through the ALB', 'Đi qua ALB'), L('One HTTPS request through listener, rules and target group; a keep-alive race that ends in 502; a scale-in that drains first.', 'Một yêu cầu HTTPS qua listener, rule và target group; một cuộc đua keep-alive kết thúc bằng 502; một lần scale-in drain trước rồi mới kết thúc.')),
            unit('load-balancer-spire', 'production-listener', 'lab', 15, L('A production-ready listener', 'Một listener sẵn sàng cho production'), L('Choose the certificate, health check, client-IP source, timeouts and deregistration delay until orders-alb serves without errors and scales in cleanly.', 'Chọn certificate, health check, nguồn IP client, các timeout và deregistration delay cho tới khi orders-alb phục vụ không lỗi và scale-in gọn gàng.')),
            unit('load-balancer-spire', 'hot-zone', 'challenge', 12, L('Two hot instances out of four', 'Hai instance nóng trong bốn'), L('Behind an NLB, half the fleet runs near 90 % CPU while the rest idles. Find out why without adding instances.', 'Sau một NLB, nửa đội máy chạy gần 90 % CPU trong khi nửa kia ngồi không. Hãy tìm ra lý do mà không thêm instance.')),
          ],
        },
      ],
    },
    {
      id: 'cumulus-terraces',
      name: L('Cumulus Terraces', 'Thềm Mây'),
      description: L(
        'Where the work happens and the data rests: virtual servers, object storage and managed databases.',
        'Nơi công việc diễn ra và dữ liệu yên vị: máy chủ ảo, lưu trữ đối tượng và cơ sở dữ liệu được quản lý.',
      ),
      buildings: [
        {
          id: 'ec2-foundry',
          site: 'ec2-foundry',
          status: 'open',
          name: L('EC2 Foundry', 'Xưởng EC2'),
          summary: L('Virtual machines billed by the second: choose a size, boot an image, attach a disk.', 'Máy ảo tính tiền theo giây: chọn kích cỡ, khởi động từ image, gắn ổ đĩa.'),
          topics: [L('EC2 instance types and AMIs', 'Loại instance EC2 và AMI'), L('EBS volumes and snapshots', 'EBS volume và snapshot'), L('User data and instance metadata', 'User data và instance metadata'), L('Auto Scaling groups', 'Auto Scaling group'), L('Key pairs and Session Manager', 'Key pair và Session Manager')],
          load: () => import('./buildings/ec2-foundry').then((m) => m.content),
          units: [
            unit('ec2-foundry', 'ec2-primer', 'theory', 12, L('EC2 primer', 'Nhập môn EC2'), L('Instance types and AMIs, EBS against instance store, user data and cloud-init, IMDSv2, Auto Scaling health checks and Spot.', 'Instance type và AMI, EBS so với instance store, user data và cloud-init, IMDSv2, health check của Auto Scaling và Spot.')),
            unit('ec2-foundry', 'boot-to-credentials', 'visualization', 8, L('From RunInstances to credentials', 'Từ RunInstances tới credential'), L('One launch through placement, first boot and IMDSv2; the same launch with a hop limit one too small; a Spot interruption.', 'Một lần khởi chạy qua đặt chỗ, khởi động đầu và IMDSv2; cùng lần khởi chạy đó với hop limit thiếu một; một lần Spot bị gián đoạn.')),
            unit('ec2-foundry', 'healthy-fleet', 'lab', 15, L('A healthy fleet', 'Một đội máy khoẻ mạnh'), L('Choose the AMI, instance type, metadata options and health checks until a new instance launches, gets credentials over IMDSv2 only and stays InService.', 'Chọn AMI, loại instance, metadata options và health check cho tới khi một instance mới khởi chạy được, lấy credential chỉ qua IMDSv2 và ở lại InService.')),
            unit('ec2-foundry', 'silent-user-data', 'challenge', 12, L('The user data that never ran', 'User data chưa từng chạy'), L('Since a new launch template version, every instance is replaced five minutes after launch. Find out why without hiding the failure.', 'Từ khi có phiên bản launch template mới, instance nào cũng bị thay năm phút sau khi khởi chạy. Hãy tìm ra lý do mà không che giấu lỗi.')),
          ],
        },
        {
          id: 's3-vaults',
          site: 's3-vaults',
          status: 'open',
          name: L('S3 Vaults', 'Hầm chứa S3'),
          summary: L('Object storage that never fills up, and the policies that keep it private.', 'Kho lưu trữ đối tượng không bao giờ đầy, cùng các policy giữ cho nó riêng tư.'),
          topics: [L('S3 buckets, objects and keys', 'S3 bucket, object và key'), L('Storage classes and lifecycle rules', 'Lớp lưu trữ và quy tắc vòng đời'), L('Bucket policies and Block Public Access', 'Bucket policy và Block Public Access'), L('Versioning and replication', 'Versioning và sao chép dữ liệu'), L('Pre-signed URLs', 'Pre-signed URL')],
          load: () => import('./buildings/s3-vaults').then((m) => m.content),
          units: [
            unit('s3-vaults', 's3-primer', 'theory', 14, L('S3 primer', 'Nhập môn S3'), L('Keys and prefixes, strong consistency, storage classes and lifecycle, versioning and delete markers, Block Public Access, presigned URLs, SSE-KMS, multipart and CORS.', 'Key và prefix, nhất quán mạnh, lớp lưu trữ và lifecycle, versioning và delete marker, Block Public Access, presigned URL, SSE-KMS, multipart và CORS.')),
            unit('s3-vaults', 'inside-the-vault', 'visualization', 8, L('Inside the vault', 'Bên trong hầm chứa'), L('A DELETE that frees nothing on a versioned bucket; a browser upload in three presigned parts through CORS; the same upload abandoned and billed until a lifecycle rule aborts it.', 'Một DELETE không giải phóng gì trên bucket có versioning; một upload từ trình duyệt thành ba part ký trước qua CORS; cùng upload đó bị bỏ dở và bị tính tiền cho tới khi lifecycle rule huỷ nó.')),
            unit('s3-vaults', 'lifecycle-ledger', 'lab', 15, L('A log bucket with an end date', 'Một bucket log có ngày kết thúc'), L('Write one lifecycle rule for a versioned log bucket that keeps logs a year, reads them fast for 90 days, purges every version and settles under budget.', 'Viết một lifecycle rule cho bucket log có versioning để giữ log một năm, đọc nhanh trong 90 ngày, xoá sạch mọi version và giữ hoá đơn dưới ngân sách.')),
            unit('s3-vaults', 'expired-links', 'challenge', 12, L('Seven-day links that die in an hour', 'Link bảy ngày chết sau một giờ'), L('Partners\' download links promise a week and fail after an hour with ExpiredToken. Fix it without a public bucket or a long-lived key.', 'Link tải của đối tác hứa một tuần nhưng hỏng sau một giờ với ExpiredToken. Hãy sửa mà không mở bucket public hay dùng key dài hạn.')),
          ],
        },
        {
          id: 'rds-reservoir',
          site: 'rds-reservoir',
          status: 'open',
          name: L('RDS Reservoir', 'Hồ chứa RDS'),
          summary: L('A relational database where backups, patching and failover are somebody else\'s job.', 'Cơ sở dữ liệu quan hệ mà việc sao lưu, vá lỗi và failover là phần việc của người khác.'),
          topics: [L('RDS engines, instance classes and max_connections', 'Engine, instance class và max_connections của RDS'), L('Multi-AZ and read replicas', 'Multi-AZ và read replica'), L('Surviving a failover: DNS caching, timeouts, retries and RDS Proxy', 'Sống sót qua failover: DNS cache, timeout, thử lại và RDS Proxy'), L('Backups and point-in-time recovery', 'Sao lưu và khôi phục theo thời điểm'), L('Parameter groups and pending-reboot', 'Parameter group và pending-reboot'), L('Storage autoscaling and storage-full', 'Storage autoscaling và storage-full'), L('Subnet groups and connectivity', 'Subnet group và kết nối'), L('Encryption at rest and in transit', 'Mã hoá khi lưu trữ và khi truyền')],
          load: () => import('./buildings/rds-reservoir').then((m) => m.content),
          units: [
            unit('rds-reservoir', 'rds-primer', 'theory', 16, L('RDS primer', 'Nhập môn RDS'), L('What AWS runs and what stays your job, Multi-AZ against read replicas, surviving a failover, point-in-time recovery, parameter groups, storage, and encryption.', 'AWS vận hành gì và việc gì vẫn là của bạn, Multi-AZ so với read replica, sống sót qua failover, khôi phục theo thời điểm, parameter group, lưu trữ và mã hoá.')),
            unit('rds-reservoir', 'standby-replica-restore', 'visualization', 8, L('Standby, replica, restore', 'Standby, replica, khôi phục'), L('A Multi-AZ failover that moves a DNS record; a read replica that answers late, refuses writes and gets promoted; a bad DELETE undone from a second instance.', 'Một lần failover Multi-AZ chuyển một bản ghi DNS; một read replica trả lời muộn, từ chối lệnh ghi và được promote; một lệnh DELETE sai được gỡ lại từ một instance thứ hai.')),
            unit('rds-reservoir', 'survive-the-failover', 'lab', 15, L('Survive the failover', 'Sống sót qua failover'), L('Choose the deployment and four client settings so that a Java worker recovers from a lost primary within two minutes, with no order lost or written twice.', 'Chọn kiểu triển khai và bốn thiết lập phía client để một worker Java phục hồi sau khi mất primary trong vòng hai phút, không mất đơn nào và không ghi trùng đơn nào.')),
            unit('rds-reservoir', 'pending-reboot', 'challenge', 12, L('Four hundred connections on paper', 'Bốn trăm kết nối trên giấy'), L('The parameter group says 400, the sale needs 300, and the database refuses a third of them. Find out which number is real.', 'Parameter group ghi 400, đợt giảm giá cần 300, còn cơ sở dữ liệu từ chối một phần ba số đó. Hãy tìm xem con số nào là thật.')),
          ],
        },
      ],
    },
  ],
  links: [
    {
      to: 'devops',
      title: L('Infrastructure through pipelines', 'Hạ tầng qua pipeline'),
      relation: L(
        'Every cloud resource is created through an API, and that is what lets DevOps treat infrastructure as code: Terraform declares it, pipelines apply it, and deployments land on it. The cloud supplies the building blocks; DevOps makes changing them repeatable.',
        'Mọi tài nguyên cloud đều được tạo qua API, và chính điều đó cho phép DevOps coi hạ tầng như mã: Terraform khai báo, pipeline áp dụng, còn các bản triển khai chạy trên đó. Cloud cung cấp các khối xây dựng; DevOps làm cho việc thay đổi chúng lặp lại được.',
      ),
      concepts: [L('Terraform providers', 'Terraform provider'), L('Deployment roles for pipelines', 'Role triển khai cho pipeline'), L('Container registries', 'Container registry'), L('Managed Kubernetes', 'Kubernetes được quản lý')],
    },
  ],
};
