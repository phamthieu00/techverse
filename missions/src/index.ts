import type { Mission } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';

/**
 * Missions cross domains. Each step names the units that complete it, so a
 * mission's progress is derived from unit progress and stores nothing itself.
 */
export const deployBackendApi: Mission = {
  id: 'deploy-backend-api',
  title: L('Deploy a production-ready backend API', 'Triển khai một backend API sẵn sàng cho production'),
  summary: L(
    'Take one API from a process on a server to a service the internet can reach safely: build it, ship it through a pipeline, place it in a VPC, make it findable and encrypted, and guard who may call it.',
    'Đưa một API từ một tiến trình trên máy chủ thành dịch vụ mà Internet có thể truy cập an toàn: xây dựng nó, đưa qua pipeline, đặt vào VPC, giúp người khác tìm thấy và mã hoá kết nối, rồi kiểm soát ai được phép gọi.',
  ),
  outcome: L(
    'You can explain every hop between a user’s browser and your handler, and say which layer to look at when something breaks.',
    'Bạn giải thích được từng chặng giữa trình duyệt của người dùng và handler của mình, và biết nên xem tầng nào khi có sự cố.',
  ),
  steps: [
    {
      id: 'run-as-process',
      domainId: 'linux',
      title: L('Run it as a well-behaved process', 'Chạy nó như một tiến trình đúng mực'),
      description: L('A server is a process: it is started, it is signalled, and it must shut down cleanly on SIGTERM so deploys drop no requests.', 'Một server là một tiến trình: nó được khởi động, nhận tín hiệu, và phải tắt gọn gàng khi nhận SIGTERM để việc triển khai không làm rơi yêu cầu nào.'),
      unitIds: ['linux.process-hall.process-primer', 'linux.process-hall.process-lifecycle'],
    },
    {
      id: 'serve-and-cache',
      domainId: 'backend',
      title: L('Serve requests, and cache the hot ones', 'Phục vụ yêu cầu, và cache những yêu cầu nóng'),
      description: L('Write the handler path: read through a cache, fall back to the database, and invalidate on writes.', 'Viết luồng xử lý của handler: đọc qua cache, quay về cơ sở dữ liệu khi cần, và huỷ cache khi có ghi.'),
      unitIds: ['backend.api-exchange.caching-primer', 'backend.api-exchange.cache-aside'],
    },
    {
      id: 'ship-through-pipeline',
      domainId: 'devops',
      title: L('Ship it through a pipeline', 'Đưa nó qua pipeline'),
      description: L('Every commit is built, tested and packaged as an image; a failing test stops the rollout before users see it.', 'Mỗi commit được build, kiểm thử và đóng gói thành image; một test thất bại sẽ chặn rollout trước khi người dùng thấy.'),
      unitIds: ['devops.pipeline-foundry.cicd-primer', 'devops.pipeline-foundry.pipeline-run'],
    },
    {
      id: 'place-in-vpc',
      domainId: 'cloud',
      title: L('Place it in a VPC', 'Đặt nó vào một VPC'),
      description: L('Public load balancer, private application subnets, a database nobody outside can reach.', 'Load balancer công khai, subnet ứng dụng riêng tư, và một cơ sở dữ liệu không ai bên ngoài truy cập được.'),
      unitIds: ['cloud.vpc-citadel.vpc-primer', 'cloud.vpc-citadel.vpc-request-path'],
    },
    {
      id: 'reachable-and-encrypted',
      domainId: 'networking',
      title: L('Make it findable, reachable and encrypted', 'Giúp nó tìm thấy được, truy cập được và được mã hoá'),
      description: L('A DNS name that resolves, a TCP connection that opens, a TLS certificate browsers trust, and a firewall that lets in 443 and nothing it should not.', 'Một tên miền phân giải được, một kết nối TCP mở được, một chứng chỉ TLS được trình duyệt tin cậy, và một tường lửa cho 443 vào nhưng chặn những gì không nên vào.'),
      unitIds: [
        'networking.dns-harbor.dns-resolution',
        'networking.tcp-castle.three-way-handshake',
        'networking.tls-lighthouse.tls-handshake',
        'networking.firewall-bastion.allow-vs-drop',
        'networking.http-exchange.request-flow',
      ],
    },
    {
      id: 'guard-the-gate',
      domainId: 'security',
      title: L('Guard who may call it', 'Kiểm soát ai được phép gọi nó'),
      description: L('Authenticate every request, then authorize what it asks for: two separate questions, answered in order.', 'Xác thực từng yêu cầu, rồi phân quyền cho việc nó đòi làm: hai câu hỏi riêng biệt, được trả lời theo thứ tự.'),
      unitIds: ['security.identity-gatehouse.authn-authz-primer', 'security.identity-gatehouse.request-gate'],
    },
  ],
};

export const missions: readonly Mission[] = [deployBackendApi];
