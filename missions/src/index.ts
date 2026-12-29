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

export const launchAiAssistant: Mission = {
  id: 'launch-ai-assistant',
  title: L('Launch an AI assistant that people can rely on', 'Ra mắt một trợ lý AI mà mọi người tin cậy được'),
  summary: L(
    'Take a support assistant from an idea to real customers: understand what the model does, feed it fresh facts, let it act within limits, guard it against its own input, prove that it is good, and keep it affordable and observable once it is live.',
    'Đưa một trợ lý hỗ trợ khách hàng từ ý tưởng tới khách thật: hiểu mô hình làm gì, cấp cho nó dữ kiện mới, cho nó hành động trong giới hạn, bảo vệ nó trước chính đầu vào của nó, chứng minh nó tốt, rồi giữ cho nó vừa túi tiền và quan sát được khi đã chạy thật.',
  ),
  outcome: L(
    'You can say for every wrong answer whether the model, the data, a tool, a missing guard or the release process is to blame, and you know which number would have warned you.',
    'Với mỗi câu trả lời sai, bạn nói được lỗi nằm ở mô hình, ở dữ liệu, ở một công cụ, ở một lớp bảo vệ còn thiếu hay ở quy trình phát hành, và biết con số nào đáng lẽ đã cảnh báo bạn.',
  ),
  steps: [
    {
      id: 'know-the-model',
      domainId: 'ai',
      title: L('Know what the model does', 'Hiểu mô hình làm gì'),
      description: L('Train a small network yourself, then follow a language model from token to token. After that, a fluent wrong answer is no longer a surprise.', 'Tự huấn luyện một mạng nhỏ, rồi theo một mô hình ngôn ngữ đi từ token này sang token khác. Sau đó, một câu trả lời trôi chảy mà sai sẽ không còn làm bạn ngạc nhiên.'),
      unitIds: ['ai.neuron-workshop.playground', 'ai.llm-core.llm-primer', 'ai.llm-core.next-token'],
    },
    {
      id: 'bring-fresh-facts',
      domainId: 'data',
      title: L('Bring in fresh facts', 'Mang dữ kiện mới về'),
      description: L('The assistant can only be as right as its sources. Load what has changed, and make sure that a retry does not load it twice.', 'Trợ lý chỉ đúng được tới mức nguồn của nó đúng. Hãy nạp những gì đã thay đổi, và bảo đảm một lần retry không nạp chúng hai lần.'),
      unitIds: ['data.etl-factory.incremental-load'],
    },
    {
      id: 'ground-the-answers',
      domainId: 'ai',
      title: L('Ground the answers in sources', 'Đặt câu trả lời trên nền nguồn tài liệu'),
      description: L('Retrieve the right passages, give them to the model, and let it say so when they contain no answer.', 'Lấy về đúng đoạn văn, đưa cho mô hình, và để nó nói thẳng khi trong đó không có câu trả lời.'),
      unitIds: ['ai.rag-archive.rag-primer', 'ai.rag-archive.retrieval-tuning'],
    },
    {
      id: 'let-it-act',
      domainId: 'ai',
      title: L('Let it act, within limits', 'Cho nó hành động, trong giới hạn'),
      description: L('Wire models, checks and people into a workflow, and give it only as many tokens and tools as the job needs.', 'Nối mô hình, bước kiểm tra và con người thành một workflow, và chỉ cấp cho nó số token và công cụ mà công việc cần.'),
      unitIds: ['ai.agent-workshop.workflow-patterns', 'ai.agent-workshop.pattern-builder'],
    },
    {
      id: 'know-who-asks',
      domainId: 'security',
      title: L('Know who is asking', 'Biết ai đang hỏi'),
      description: L('An assistant that looks up orders must act with the rights of the customer in front of it. That begins with a token that is really checked.', 'Một trợ lý tra cứu đơn hàng phải hành động với quyền của đúng người khách trước mặt nó. Điều đó bắt đầu từ một token được kiểm tra thật sự.'),
      unitIds: ['security.identity-gatehouse.token-verifier', 'security.owasp-proving-ground.untrusted-input'],
    },
    {
      id: 'guard-and-prove',
      domainId: 'ai',
      title: L('Guard it, and prove that it is good', 'Bảo vệ nó, và chứng minh nó tốt'),
      description: L('Put layers between a planted instruction and the damage it could do, then let a release gate decide with numbers.', 'Đặt nhiều lớp giữa một chỉ dẫn bị cài vào và thiệt hại nó có thể gây ra, rồi để một cổng phát hành quyết định bằng con số.'),
      unitIds: ['ai.guardian-wall.defence-range', 'ai.eval-range.release-gate'],
    },
    {
      id: 'release-in-steps',
      domainId: 'devops',
      title: L('Release it in small steps', 'Phát hành từng bước nhỏ'),
      description: L('A new prompt or model is a release like any other: a few customers first, a metric that can stop it, and an alert worth waking up for.', 'Một prompt hay mô hình mới cũng là một bản phát hành như mọi bản khác: trước hết cho vài khách, có một metric đủ sức chặn nó lại, và một cảnh báo đáng để thức dậy.'),
      unitIds: ['devops.pipeline-foundry.canary-plan', 'devops.observability-tower.burn-rate'],
    },
    {
      id: 'keep-it-running',
      domainId: 'ai',
      title: L('Keep it running and affordable', 'Giữ cho nó chạy và vừa túi tiền'),
      description: L('One door to all models, with limits, a cache and a second provider, and a trace for every answer, so that a bill never comes as a surprise.', 'Một cửa cho mọi mô hình, có giới hạn, có cache và một nhà cung cấp dự phòng, kèm trace cho từng câu trả lời, để không hoá đơn nào làm bạn bất ngờ.'),
      unitIds: ['ai.llmops-tower.gateway-console', 'ai.llmops-tower.the-runaway-bill'],
    },
  ],
};

export const missions: readonly Mission[] = [deployBackendApi, launchAiAssistant];
