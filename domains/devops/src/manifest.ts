import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'devops';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'kingdom',
  status: 'live',
  name: L('DevOps Kingdom', 'Vương quốc DevOps'),
  tagline: L('Turn a commit into a running system, the same way every time.', 'Biến một commit thành hệ thống đang chạy, lần nào cũng theo cùng một cách.'),
  description: L(
    'Code is only useful once it runs somewhere. In this kingdom of forges and shipyards you follow a change from the repository through the pipeline, into a container and onto a cluster, and you learn to watch it once it is live.',
    'Mã nguồn chỉ có giá trị khi nó chạy ở đâu đó. Ở vương quốc của lò rèn và bến cảng này, bạn theo một thay đổi từ kho mã qua pipeline, vào container rồi lên cluster, và học cách quan sát nó khi đã chạy thật.',
  ),
  palette: { primary: '#ff9a3d', accent: '#ffd166', glow: '#ff8a3d' },
  map: { x: 2700, y: 400 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['git-forge', 'pipeline-foundry', 'container-yard', 'cluster-harbor', 'ops-bench', 'terraform-hall', 'gitops-tower', 'observability-tower', 'ops-room'],
  districts: [
    {
      id: 'forge-works',
      name: L('Forge Works', 'Xưởng Rèn'),
      description: L(
        'Where changes are recorded and hammered into something shippable: version control first, then the pipeline that builds and tests every commit.',
        'Nơi mỗi thay đổi được ghi lại rồi rèn thành thứ có thể phát hành: trước là quản lý phiên bản, sau là pipeline build và test từng commit.',
      ),
      buildings: [
        {
          id: 'git-forge',
          site: 'git-forge',
          status: 'open',
          name: L('Git Forge', 'Lò rèn Git'),
          summary: L('How history is recorded, branched and merged.', 'Lịch sử mã nguồn được ghi lại, rẽ nhánh và hợp nhất như thế nào.'),
          topics: [L('Git commits, trees and the object graph', 'Commit, tree và đồ thị đối tượng của Git'), L('Branching and merging', 'Tạo nhánh và merge'), L('Rebase and rewriting history', 'Rebase và viết lại lịch sử'), L('Pull requests and code review', 'Pull request và review code'), L('Trunk-based development', 'Phát triển theo trunk-based')],
          load: () => import('./buildings/git-forge').then((m) => m.content),
          units: [
            unit('git-forge', 'git-history', 'theory', 10, L('How Git records history', 'Git ghi lại lịch sử như thế nào'), L('Blobs, trees and commits; branches as pointers; merge, rebase, push and the reflog.', 'Blob, tree và commit; nhánh là con trỏ; merge, rebase, push và reflog.')),
            unit('git-forge', 'merge-paths', 'visualization', 7, L('Three ways to merge', 'Ba kiểu merge'), L('Fast-forward, a three-way merge and a conflict, from the same feature branch.', 'Fast-forward, merge ba chiều và xung đột, từ cùng một nhánh tính năng.')),
            unit('git-forge', 'integrate-and-push', 'lab', 12, L('Push after a teammate', 'Push sau đồng đội'), L('Fetch, integrate and push so your commits land without losing anyone else’s.', 'Fetch, tích hợp và push để commit của bạn lên được mà không làm mất commit của ai.')),
            unit('git-forge', 'vanished-commit', 'challenge', 15, L('The commit that vanished', 'Commit biến mất'), L('A force push cut your work out of main. Find it again and bring it back safely.', 'Một lượt force push đã cắt công việc của bạn khỏi main. Hãy tìm lại và đưa nó trở về một cách an toàn.')),
          ],
        },
        {
          id: 'pipeline-foundry',
          site: 'pipeline-foundry',
          status: 'open',
          name: L('Pipeline Foundry', 'Xưởng đúc Pipeline'),
          summary: L('How a commit is built, tested, packaged and deployed without anyone doing it by hand.', 'Một commit được build, test, đóng gói và triển khai mà không ai phải làm bằng tay như thế nào.'),
          topics: [L('Continuous integration', 'Tích hợp liên tục (CI)'), L('Stages, jobs and runners', 'Stage, job và runner'), L('Artifacts and image tags', 'Artifact và tag của image'), L('Continuous delivery versus continuous deployment', 'Continuous delivery và continuous deployment'), L('Rolling updates and rollbacks', 'Rolling update và rollback')],
          load: () => import('./buildings/pipeline-foundry').then((m) => m.content),
          units: [
            unit('pipeline-foundry', 'cicd-primer', 'theory', 8, L('CI/CD primer', 'Nhập môn CI/CD'), L('Stages, artifacts and what a red pipeline protects you from.', 'Stage, artifact và những gì một pipeline đỏ bảo vệ bạn.')),
            unit('pipeline-foundry', 'pipeline-run', 'visualization', 6, L('A pipeline run', 'Một lượt chạy pipeline'), L('Follow one commit from git push to a healthy rollout, then watch a failing test stop another.', 'Theo một commit từ git push đến khi rollout khoẻ mạnh, rồi xem một test thất bại chặn commit khác lại.')),
            unit('pipeline-foundry', 'pipeline-config', 'lab', 15, L('Tune the pipeline', 'Tinh chỉnh pipeline'), L('Set allow_failure, when, the image tag and the rollout strategy so good commits ship and bad ones stop.', 'Chỉnh allow_failure, when, tag của image và chiến lược rollout để commit tốt được phát hành còn commit hỏng bị chặn.')),
            unit('pipeline-foundry', 'stuck-rollout', 'challenge', 15, L('The rollout that never finished', 'Lượt rollout không bao giờ xong'), L('A green pipeline fails at deploy while the new pod runs fine. Find out what it is waiting for.', 'Pipeline xanh lại thất bại ở bước deploy trong khi pod mới vẫn chạy ổn. Hãy tìm xem nó đang chờ điều gì.')),
          ],
        },
      ],
    },
    {
      id: 'container-docks',
      name: L('Container Docks', 'Bến Container'),
      description: L(
        'Where software is packed into images and shipped onto clusters that keep it running.',
        'Nơi phần mềm được đóng thành image rồi đưa lên những cluster giữ cho nó luôn chạy.',
      ),
      buildings: [
        {
          id: 'container-yard',
          site: 'container-yard',
          status: 'open',
          name: L('Container Yard', 'Bãi Container'),
          summary: L('How an application and everything it needs become one portable image.', 'Ứng dụng cùng mọi thứ nó cần trở thành một image mang đi đâu cũng chạy như thế nào.'),
          topics: [L('Docker images and layers', 'Image và layer của Docker'), L('Dockerfile and the build cache', 'Dockerfile và build cache'), L('Volumes and container networks', 'Volume và mạng container'), L('Docker Compose for multi-service stacks', 'Docker Compose cho hệ nhiều service'), L('Registries and image distribution', 'Registry và phân phối image')],
          load: () => import('./buildings/container-yard').then((m) => m.content),
          units: [
            unit('container-yard', 'images-and-layers', 'theory', 12, L('Images, layers and the build cache', 'Image, layer và build cache'), L('Layers and manifests, cache rules, multi-stage builds, tags versus digests, and the run flags for ports, networks and volumes.', 'Layer và manifest, quy tắc cache, multi-stage build, tag so với digest, và các cờ chạy cho port, mạng và volume.')),
            unit('container-yard', 'build-cache', 'visualization', 7, L('One edit, three Dockerfiles', 'Một lần sửa, ba Dockerfile'), L('Watch the cache hold, break and split across stages, and what docker push uploads each time.', 'Xem cache được giữ, bị phá và tách theo stage, cùng những gì docker push phải tải lên mỗi lần.')),
            unit('container-yard', 'run-and-connect', 'lab', 12, L('Run the API and its database', 'Chạy API cùng cơ sở dữ liệu'), L('Pick ports, the listen address, the network and the volume so curl answers, names resolve and data survives.', 'Chọn port, địa chỉ lắng nghe, mạng và volume để curl có phản hồi, tên được phân giải và dữ liệu còn nguyên.')),
            unit('container-yard', 'stale-tag', 'challenge', 15, L('The fix that never arrived', 'Bản sửa không bao giờ tới nơi'), L('The pipeline is green and staging was redeployed, yet it still runs the old code. Find out which image 1.4.2 really is.', 'Pipeline xanh và staging đã được triển khai lại, vậy mà vẫn chạy mã cũ. Hãy tìm xem 1.4.2 thực ra là image nào.')),
          ],
        },
        {
          id: 'cluster-harbor',
          site: 'cluster-harbor',
          status: 'open',
          name: L('Cluster Harbor', 'Cảng Cluster'),
          summary: L('How Kubernetes keeps the declared number of containers running, wherever they land.', 'Kubernetes giữ đúng số container đã khai báo luôn chạy, dù chúng nằm ở node nào.'),
          topics: [L('Kubernetes pods, Deployments and Services', 'Pod, Deployment và Service của Kubernetes'), L('Control loops and the scheduler', 'Vòng lặp điều khiển và scheduler'), L('ConfigMaps and Secrets', 'ConfigMap và Secret'), L('Ingress and service discovery', 'Ingress và service discovery'), L('Helm charts and releases', 'Helm chart và release')],
          load: () => import('./buildings/cluster-harbor').then((m) => m.content),
          units: [
            unit('cluster-harbor', 'how-a-cluster-runs', 'theory', 14, L('How a cluster keeps things running', 'Cluster giữ mọi thứ chạy như thế nào'), L('Controllers and the control loop, requests and limits, taints, Services and DNS, ConfigMaps and Secrets, and how to read a container that stopped.', 'Controller và vòng lặp điều khiển, request và limit, taint, Service và DNS, ConfigMap và Secret, và cách đọc một container đã dừng.')),
            unit('cluster-harbor', 'control-loop', 'visualization', 8, L('Who does what after kubectl apply', 'Ai làm gì sau kubectl apply'), L('Apply a Deployment, delete one of its pods, then scale past what the nodes can promise.', 'Apply một Deployment, xoá một pod của nó, rồi scale vượt quá mức các node có thể hứa.')),
            unit('cluster-harbor', 'schedule-and-serve', 'lab', 14, L('Fit it, size it, find it', 'Cho vừa, đặt kích cỡ, tìm thấy'), L('Choose memory requests and limits and a Service selector and targetPort so three replicas schedule, survive load and answer by DNS name.', 'Chọn memory request và limit cùng selector và targetPort của Service để ba replica được lập lịch, chịu được tải và trả lời qua tên DNS.')),
            unit('cluster-harbor', 'restart-storm', 'challenge', 15, L('The 2 a.m. restart storm', 'Cơn bão restart lúc 2 giờ sáng'), L('Every night all three pods crash-loop for a quarter of an hour. The incident channel says memory leak. Find out what is really killing them.', 'Đêm nào cả ba pod cũng crash-loop suốt mười lăm phút. Kênh sự cố bảo là rò rỉ bộ nhớ. Hãy tìm xem thực ra cái gì đang giết chúng.')),
          ],
        },
      ],
    },
    {
      id: 'control-heights',
      name: L('Control Heights', 'Đồi Điều khiển'),
      description: L(
        'The towers that steer everything below: infrastructure declared as code, deployments driven from Git, and instruments that tell you what production is really doing.',
        'Những toà tháp điều khiển mọi thứ bên dưới: hạ tầng khai báo bằng mã, triển khai điều khiển từ Git, và các thiết bị đo cho bạn biết production thực sự đang làm gì.',
      ),
      buildings: [
        {
          id: 'terraform-hall',
          site: 'terraform-hall',
          status: 'open',
          name: L('Terraform Hall', 'Sảnh Terraform'),
          summary: L('How infrastructure is described in files, reviewed like code and applied by a tool.', 'Hạ tầng được mô tả trong file, review như code và áp dụng bằng công cụ như thế nào.'),
          topics: [L('Infrastructure as code', 'Hạ tầng dưới dạng mã (IaC)'), L('Terraform providers and resources', 'Provider và resource của Terraform'), L('State, locking and drift', 'State, khoá state và drift'), L('Plan and apply', 'Plan và apply'), L('Modules and environments', 'Module và môi trường')],
          load: () => import('./buildings/terraform-hall').then((m) => m.content),
          units: [
            unit('terraform-hall', 'state-and-plan', 'theory', 14, L('State, plans and how Terraform decides', 'State, plan và cách Terraform ra quyết định'), L('Configuration versus state versus reality, reading plan symbols, remote state and locking, drift, ForceNew and the lifecycle block, moved and import, modules, provider pinning, and secrets in state.', 'Cấu hình, state và thực tế; đọc ký hiệu của plan; remote state và khoá; drift; ForceNew và khối lifecycle; moved và import; module; ghim phiên bản provider; và secret trong state.')),
            unit('terraform-hall', 'plan-and-apply', 'visualization', 8, L('Three runs of plan and apply', 'Ba lần chạy plan và apply'), L('A console change the plan reverts, an AMI bump that forces replacement, and a second apply that meets the state lock.', 'Một thay đổi trên console bị plan hoàn tác, một lần nâng AMI buộc phải thay thế, và một lần apply thứ hai gặp khoá state.')),
            unit('terraform-hall', 'refactor-into-module', 'lab', 14, L('Move the database into a module', 'Chuyển database vào một module'), L('Choose how state follows the move and how the security group is replaced, so the plan moves the database instead of destroying it.', 'Chọn cách state đi theo việc di chuyển và cách security group được thay thế, để plan chuyển database đi thay vì xoá nó.')),
            unit('terraform-hall', 'forgotten-bucket', 'challenge', 15, L('The bucket Terraform forgot', 'Bucket mà Terraform quên mất'), L('Every pipeline fails creating a bucket that already exists. Find out how state lost it, and bring it back without losing a file.', 'Mọi pipeline đều hỏng khi tạo một bucket đã tồn tại. Hãy tìm xem state đã làm mất nó thế nào, và đưa nó trở lại mà không mất file nào.')),
          ],
        },
        {
          id: 'gitops-tower',
          site: 'gitops-tower',
          status: 'open',
          name: L('GitOps Tower', 'Tháp GitOps'),
          summary: L('How a Git repository becomes the control panel for what runs in the cluster.', 'Một kho Git trở thành bảng điều khiển cho những gì chạy trong cluster như thế nào.'),
          topics: [L('GitOps: Git as the source of truth', 'GitOps: Git là nguồn sự thật duy nhất'), L('Argo CD applications, sync status and health', 'Application, trạng thái sync và health trong Argo CD'), L('Drift, self-healing and pruning', 'Drift, tự phục hồi và prune'), L('Fields owned by other controllers', 'Các trường do controller khác sở hữu'), L('Promoting changes between environments', 'Đưa thay đổi qua các môi trường'), L('Rolling back with Git', 'Rollback bằng Git')],
          load: () => import('./buildings/gitops-tower').then((m) => m.content),
          units: [
            unit('gitops-tower', 'pull-based-delivery', 'theory', 15, L('Pull-based delivery with Argo CD', 'Triển khai kiểu pull với Argo CD'), L('Why an agent pulls instead of CI pushing, the Application resource, sync status versus health, automated sync with self-heal and prune, fields an HPA owns, promotion with Kustomize overlays, rollback, waves and hooks, and secrets.', 'Vì sao để agent kéo về thay vì CI đẩy vào, resource Application, trạng thái sync so với health, automated sync cùng self-heal và prune, các trường do HPA sở hữu, đưa thay đổi qua môi trường bằng overlay Kustomize, rollback, wave và hook, và secret.')),
            unit('gitops-tower', 'sync-and-drift', 'visualization', 9, L('A release, a drift and a rollback', 'Một bản phát hành, một lần drift và một lần rollback'), L('One image travels to production by pull request, a manual edit and a deleted manifest meet two sync policies, and a bad release is Synced and Degraded at once.', 'Một image đi tới production qua pull request, một sửa đổi bằng tay và một manifest bị xoá gặp hai chính sách sync khác nhau, và một bản phát hành lỗi vừa Synced vừa Degraded.')),
            unit('gitops-tower', 'sync-policy', 'lab', 15, L('A sync policy for a sale day', 'Chính sách sync cho một ngày khuyến mãi'), L('Set automated sync, prune, self-heal and ignored fields so that a merge is enough to release and clean up, manual edits are reverted, and the HPA keeps control of the replicas.', 'Đặt automated sync, prune, self-heal và các trường được bỏ qua sao cho chỉ cần merge là vừa phát hành vừa dọn dẹp xong, sửa đổi bằng tay bị hoàn tác, và HPA giữ quyền quyết định số replica.')),
            unit('gitops-tower', 'undone-fix', 'challenge', 15, L('The fix that keeps undoing itself', 'Bản sửa cứ tự hoàn tác'), L('Payments fail, the rollback reports success, and seconds later it is gone. Find out who undoes it, and make a fix that lasts.', 'Thanh toán lỗi, lệnh rollback báo thành công, rồi vài giây sau nó biến mất. Hãy tìm xem ai đang hoàn tác nó, và làm một bản sửa giữ được lâu dài.')),
          ],
        },
        {
          id: 'observability-tower',
          site: 'observability-tower',
          status: 'open',
          name: L('Observability Tower', 'Tháp Quan sát'),
          summary: L('How you find out what a running system is doing, and when it stops doing it.', 'Làm sao biết một hệ thống đang chạy thực sự làm gì, và khi nào nó ngừng làm việc đó.'),
          topics: [L('Observability: metrics, logs and traces', 'Observability: metric, log và trace'), L('Prometheus: scraping, counters and rate()', 'Prometheus: scrape, counter và rate()'), L('Histograms, percentiles and cardinality', 'Histogram, percentile và cardinality'), L('SLIs, SLOs and error budgets', 'SLI, SLO và error budget'), L('Alerting that people trust', 'Cảnh báo đáng tin cậy'), L('OpenTelemetry and trace sampling', 'OpenTelemetry và lấy mẫu trace')],
          load: () => import('./buildings/observability-tower').then((m) => m.content),
          units: [
            unit('observability-tower', 'signals-and-slos', 'theory', 18, L('Signals, SLOs and alerts', 'Tín hiệu, SLO và cảnh báo'), L('Metrics, traces and logs and how to move between them, the Prometheus pull model, rate before sum, histograms and percentiles, cardinality, error budgets, burn-rate alerts, Alertmanager, and OpenTelemetry with head and tail sampling.', 'Metric, trace và log cùng cách đi từ loại này sang loại kia, mô hình pull của Prometheus, rate trước sum, histogram và percentile, cardinality, error budget, cảnh báo theo burn rate, Alertmanager, và OpenTelemetry với head sampling và tail sampling.')),
            unit('observability-tower', 'follow-the-signal', 'visualization', 10, L('Follow the signal', 'Lần theo tín hiệu'), L('Trace one failed checkout from the page to a log line, see what a restart does to rate and sum, and find out why three percentiles cannot be averaged.', 'Lần theo một lần thanh toán lỗi từ cảnh báo tới dòng log, xem một lần khởi động lại làm gì với rate và sum, và tìm hiểu vì sao không thể lấy trung bình ba percentile.')),
            unit('observability-tower', 'burn-rate', 'lab', 15, L('An alert worth waking up for', 'Một cảnh báo đáng để thức dậy'), L('Choose windows, burn rates and the for clause, then replay two days of production: page for the outage and the slow burn, sleep through the rest, and notice when the metrics vanish.', 'Chọn cửa sổ, burn rate và mệnh đề for, rồi phát lại hai ngày production: gọi người vì sự cố lớn và đợt cháy chậm, để họ ngủ yên với những chuyện còn lại, và nhận ra khi metric biến mất.')),
            unit('observability-tower', 'silent-pager', 'challenge', 15, L('The pager that stayed silent', 'Máy nhắn tin im lặng'), L('Payments failed for half an hour and nobody was paged, although the alert was written for exactly that. Find out what blinded it, and prove that it sees again.', 'Thanh toán lỗi suốt nửa giờ mà không ai được gọi, dù cảnh báo được viết ra cho đúng trường hợp đó. Hãy tìm xem điều gì đã làm nó mù, và chứng minh rằng nó đã thấy lại.')),
          ],
        },
      ],
    },
    {
      id: 'operations-deck',
      name: L('Operations Deck', 'Boong Vận hành'),
      description: L(
        'A computer, a terminal and a complete production cluster with customers on it. Here you type the commands yourself: first in peace, then with the pager ringing.',
        'Một chiếc máy tính, một terminal và cả một cluster production hoàn chỉnh đang có khách. Ở đây bạn tự tay gõ lệnh: lúc đầu trong yên tĩnh, sau đó là khi máy báo động reo.',
      ),
      buildings: [
        {
          id: 'ops-bench',
          site: 'ops-bench',
          status: 'open',
          name: L('Command Deck', 'Boong Thực Hành'),
          summary: L('Every important docker, kubectl and helm command, typed on a simulated production cluster of seven machines.', 'Mọi lệnh docker, kubectl và helm quan trọng, tự tay gõ trên một cluster production mô phỏng gồm bảy máy.'),
          topics: [
            L('The parts of a production cluster', 'Các bộ phận của một cluster production'),
            L('Docker: containers, images, Compose', 'Docker: container, image, Compose'),
            L('kubectl: rollout, rollback, config and secrets', 'kubectl: rollout, rollback, config và secret'),
            L('Services, Ingress, NetworkPolicy and RBAC', 'Service, Ingress, NetworkPolicy và RBAC'),
            L('Volumes, jobs, backup and restore', 'Volume, job, sao lưu và khôi phục'),
            L('Node maintenance, etcd snapshots and Helm', 'Bảo trì node, snapshot etcd và Helm'),
          ],
          load: () => import('./buildings/ops-bench').then((m) => m.content),
          units: [
            unit('ops-bench', 'anatomy-of-production', 'theory', 14, L('Anatomy of a production cluster', 'Giải phẫu một cluster production'), L('The seven machines, the parts of the control plane and what you notice when one is gone, everything Kubernetes leaves to you, the way of a request, and a cheat sheet.', 'Bảy cỗ máy, các bộ phận của control plane và dấu hiệu khi một bộ phận biến mất, mọi thứ Kubernetes để lại cho bạn tự lo, đường đi của một request, và bảng tra nhanh.')),
            unit('ops-bench', 'docker-containers', 'lab', 20, L('Lab 1: Containers with Docker', 'Bài 1: Container với Docker'), L('Run, ask, look inside, mount files, connect two containers, keep data in a volume, set limits and clean up.', 'Chạy, kiểm tra, xem bên trong, mount file, nối hai container, giữ dữ liệu trong volume, đặt giới hạn và dọn dẹp.')),
            unit('ops-bench', 'docker-images', 'lab', 25, L('Lab 2: An image fit for production', 'Bài 2: Một image xứng với production'), L('Turn a hasty Dockerfile of 1.2 GB into a lean image without secrets, push it to the registry, and run the whole shop with Compose.', 'Biến một Dockerfile viết vội nặng 1,2 GB thành image gọn không chứa bí mật, đẩy lên registry, rồi chạy cả cửa hàng bằng Compose.')),
            unit('ops-bench', 'cluster-tour', 'lab', 20, L('Lab 3: A walk through the cluster', 'Bài 3: Đi một vòng quanh cluster'), L('Contexts, nodes, control plane, namespaces, the way of a request, logs, exec, explain, top and jsonpath.', 'Context, node, control plane, namespace, đường đi của một request, log, exec, explain, top và jsonpath.')),
            unit('ops-bench', 'release-and-rollback', 'lab', 25, L('Lab 4: Release and rollback', 'Bài 4: Phát hành và rollback'), L('Diff, apply, rollout status, undo, a canary with pause and resume, surge settings, scaling and a restart without a gap.', 'Diff, apply, rollout status, undo, canary bằng pause và resume, thiết lập surge, mở rộng và restart không gián đoạn.')),
            unit('ops-bench', 'config-and-secrets', 'lab', 25, L('Lab 5: Settings and secrets', 'Bài 5: Thiết lập và bí mật'), L('When a program notices a new setting, how to reload a mounted file, and how to change the database password while customers are paying.', 'Khi nào chương trình nhận ra thiết lập mới, làm sao nạp lại file được mount, và cách đổi mật khẩu database trong lúc khách đang thanh toán.')),
            unit('ops-bench', 'network-and-access', 'lab', 25, L('Lab 6: Network and access', 'Bài 6: Mạng và quyền truy cập'), L('DNS, port-forward, a NetworkPolicy that drops your packets, a Service, an Ingress, and a role that may look and not touch.', 'DNS, port-forward, một NetworkPolicy chặn gói tin của bạn, Service, Ingress, và một role chỉ được xem chứ không được động vào.')),
            unit('ops-bench', 'data-and-jobs', 'lab', 25, L('Lab 7: Data that must not be lost', 'Bài 7: Dữ liệu không được phép mất'), L('StatefulSet and volumes, a backup on demand, a growing disk, and a table that suddenly is empty.', 'StatefulSet và volume, sao lưu theo yêu cầu, ổ đĩa lớn dần, và một bảng bỗng dưng trống rỗng.')),
            unit('ops-bench', 'node-care', 'lab', 25, L('Lab 8: Looking after the machines', 'Bài 8: Chăm sóc các cỗ máy'), L('Drain a node while the shop is selling, work on it over SSH, take a snapshot of etcd, check certificates, and reserve a machine.', 'Drain một node trong lúc cửa hàng vẫn bán, làm việc trên máy qua SSH, chụp snapshot etcd, kiểm tra chứng chỉ, và dành riêng một máy.')),
            unit('ops-bench', 'helm-releases', 'lab', 20, L('Lab 9: Releases with Helm', 'Bài 9: Phát hành bằng Helm'), L('Search, values, upgrade, rollback, lint, template, and a chart of your own from install to uninstall.', 'Tìm chart, values, upgrade, rollback, lint, template, và một chart của riêng bạn từ lúc cài tới lúc gỡ.')),
            unit('ops-bench', 'ship-a-service', 'challenge', 35, L('Ship a service on your own', 'Tự mình đưa một dịch vụ lên production'), L('From a folder of source code to a protected service in production: image, secret, deployment, network and budget. No steps are given.', 'Từ một thư mục mã nguồn tới một dịch vụ được bảo vệ trên production: image, secret, deployment, mạng và budget. Không có hướng dẫn từng bước.')),
          ],
        },
        {
          id: 'ops-room',
          site: 'ops-room',
          status: 'open',
          name: L('Production Ops Room', 'Phòng Trực Production'),
          summary: L('The pager rings, customers wait, and the cluster is yours. 32 realistic faults to find and repair.', 'Máy báo động reo, khách đang chờ, và cluster nằm trong tay bạn. 32 sự cố thực tế để tìm và sửa.'),
          topics: [
            L('The first five minutes of an incident', 'Năm phút đầu của một sự cố'),
            L('Reading pod states, events and status codes', 'Đọc trạng thái pod, event và mã trạng thái'),
            L('Rolling back under pressure', 'Rollback dưới áp lực'),
            L('Failures of nodes, DNS, storage and the control plane', 'Hỏng hóc ở node, DNS, lưu trữ và control plane'),
            L('Restoring data and writing a postmortem', 'Khôi phục dữ liệu và viết postmortem'),
          ],
          load: () => import('./buildings/ops-room').then((m) => m.content),
          units: [
            unit('ops-room', 'first-five-minutes', 'theory', 12, L('The first five minutes', 'Năm phút đầu tiên'), L('A fixed order of questions, what pod states and status codes tell you, when to go back and when to repair, commands to think about twice, and the postmortem.', 'Một thứ tự câu hỏi cố định, trạng thái pod và mã trạng thái nói gì, khi nào quay lại và khi nào sửa, những lệnh cần nghĩ hai lần, và postmortem.')),
            unit('ops-room', 'bad-release', 'visualization', 8, L('One bad release, two endings', 'Một bản phát hành hỏng, hai kết cục'), L('The same broken version, once with a rolling update and once without. Only one of them is an outage.', 'Vẫn phiên bản hỏng đó, một lần có rolling update và một lần không. Chỉ một trong hai trở thành sự cố.')),
            unit('ops-room', 'first-page', 'lab', 20, L('Your first page', 'Báo động đầu tiên của bạn'), L('A release hangs. Take the page, find the cause, go back, repair and close it, with a hint for every step.', 'Một bản phát hành bị treo. Nhận báo động, tìm nguyên nhân, quay lại, sửa rồi đóng, bước nào cũng có gợi ý.')),
            unit('ops-room', 'drill-range', 'lab', 40, L('The drill range', 'Bãi diễn tập'), L('32 faults in seven areas, each on a cluster of its own. Pick them one by one, and come back whenever you like.', '32 sự cố thuộc bảy nhóm, mỗi cái trên một cluster riêng. Chọn từng cái một, và quay lại bất cứ khi nào bạn muốn.')),
            unit('ops-room', 'friday-release', 'challenge', 25, L('Friday, five o’clock', 'Năm giờ chiều thứ Sáu'), L('A release went out without a complaint, and some time later the pager rings. Get the customers out, then release a version that lasts.', 'Bản phát hành đã lên mà không ai phàn nàn, và một lúc sau máy báo động reo. Đưa khách ra khỏi đó, rồi phát hành một phiên bản trụ được.')),
            unit('ops-room', 'checkout-down', 'challenge', 25, L('Nobody can pay', 'Không ai thanh toán được'), L('Every pod is green and the money has stopped. Follow one request, twice.', 'Mọi pod đều xanh mà tiền ngừng chảy. Hãy đi theo một request, hai lần.')),
            unit('ops-room', 'lost-node', 'challenge', 25, L('The machine that went quiet', 'Cỗ máy bỗng im lặng'), L('A worker is gone, and the database was on it. kubectl knows that much; for the rest you have to log in.', 'Một worker biến mất, và database nằm trên đó. kubectl chỉ biết tới đấy; phần còn lại bạn phải đăng nhập vào máy.')),
            unit('ops-room', 'silent-cluster', 'challenge', 25, L('When Kubernetes itself fails', 'Khi chính Kubernetes gặp sự cố'), L('The shop runs, but the cluster has stopped doing one of its jobs, and it does not complain.', 'Cửa hàng vẫn chạy, nhưng cluster đã ngừng làm một trong các việc của nó, và nó không hề kêu ca.')),
            unit('ops-room', 'black-friday', 'challenge', 25, L('The busiest hour of the year', 'Giờ bận rộn nhất trong năm'), L('Sixteen times the usual visitors, and an autoscaler that does nothing. Find every link of the chain that has broken.', 'Khách đông gấp mười sáu lần ngày thường, và một autoscaler không làm gì cả. Hãy tìm mọi mắt xích đã đứt.')),
            unit('ops-room', 'on-call-night', 'challenge', 35, L('A night on call', 'Một đêm trực'), L('Three pages in one night, and all of them are about the data. What you do with the first one decides about the last.', 'Ba báo động trong một đêm, và tất cả đều liên quan tới dữ liệu. Cách bạn xử lý cái đầu tiên quyết định cái cuối cùng.')),
          ],
        },
      ],
    },
  ],
  links: [
    {
      to: 'backend',
      title: L('Shipping the service', 'Đưa service lên production'),
      relation: L(
        'A backend service reaches its users only through a pipeline, an image and a cluster, and it has to cooperate: expose health checks, read its configuration from the environment and shut down gracefully. DevOps builds the road; the service must be built to travel on it.',
        'Một service backend chỉ đến được với người dùng qua pipeline, image và cluster, và nó phải hợp tác: cung cấp health check, đọc cấu hình từ môi trường và tắt êm. DevOps làm ra con đường; service phải được xây để đi được trên con đường ấy.',
      ),
      concepts: [L('Health and readiness endpoints', 'Endpoint health và readiness'), L('Configuration from the environment', 'Cấu hình qua biến môi trường'), L('Graceful shutdown', 'Tắt êm (graceful shutdown)'), L('Database migrations', 'Migration cơ sở dữ liệu')],
    },
  ],
};
