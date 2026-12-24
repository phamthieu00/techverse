import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'security';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'fortress',
  status: 'live',
  name: L('Security Fortress', 'Pháo đài Bảo mật'),
  tagline: L('Every gate asks two questions: who are you, and what are you allowed to do?', 'Mỗi cánh cổng hỏi hai câu: bạn là ai, và bạn được phép làm gì?'),
  description: L(
    'Security is not a wall around a system but a property of every part of it. In the fortress you learn the controls layer by layer: filtering and encrypting traffic, proving identity, granting the least access that works, guarding secrets, and hardening the code and the containers that attackers aim at.',
    'Bảo mật không phải bức tường bao quanh hệ thống mà là thuộc tính của từng thành phần trong đó. Trong pháo đài, bạn học các biện pháp kiểm soát theo từng lớp: lọc và mã hoá lưu lượng, chứng minh danh tính, cấp quyền tối thiểu vừa đủ dùng, canh giữ secret, và gia cố mã nguồn cùng container mà kẻ tấn công nhắm tới.',
  ),
  palette: { primary: '#ff6b6b', accent: '#ffc857', glow: '#ff5d5d' },
  map: { x: 470, y: 1010 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['perimeter-gate', 'tls-chamber', 'identity-gatehouse', 'iam-armory', 'secrets-vault', 'owasp-proving-ground', 'container-ramparts'],
  districts: [
    {
      id: 'outer-walls',
      name: L('Outer Walls', 'Vòng Thành ngoài'),
      description: L(
        'The first line of defence: which traffic may approach at all, and how it is kept private on the way.',
        'Tuyến phòng thủ đầu tiên: lưu lượng nào được phép đến gần, và nó được giữ kín trên đường đi ra sao.',
      ),
      buildings: [
        {
          id: 'perimeter-gate',
          site: 'perimeter-gate',
          status: 'open',
          load: () => import('./buildings/perimeter-gate').then((m) => m.content),
          name: L('Perimeter Gate', 'Cổng Vành đai'),
          summary: L('What is allowed to reach the system at all.', 'Những gì được phép chạm tới hệ thống.'),
          topics: [L('Network security: firewalls and segmentation', 'Bảo mật mạng: tường lửa và phân vùng mạng'), L('Zero trust networking', 'Mạng zero trust'), L('Web application firewalls', 'Tường lửa ứng dụng web (WAF)'), L('DDoS protection and rate limiting', 'Chống DDoS và giới hạn tần suất'), L('VPNs and bastion hosts', 'VPN và bastion host')],
          units: [
            unit('perimeter-gate', 'edge-defense-primer', 'theory', 12, L('Defence at the edge', 'Phòng thủ tại biên'), L('Layers in front of an application, three kinds of DDoS, WAF scoring and false positives, token buckets, trusting X-Forwarded-For, and why zero trust does not rely on any of it.', 'Các lớp đứng trước ứng dụng, ba kiểu DDoS, cách WAF chấm điểm và false positive, token bucket, tin X-Forwarded-For thế nào, và vì sao zero trust không dựa vào bất kỳ thứ nào trong số đó.')),
            unit('perimeter-gate', 'edge-layers', 'visualization', 8, L('Through the edge, layer by layer', 'Qua biên, từng lớp một'), L('A normal request crosses the CDN, the WAF and the rate limiter; an SQL injection probe stops at the WAF, and a login burst at the limiter.', 'Một yêu cầu bình thường đi qua CDN, WAF và bộ giới hạn tần suất; một lần dò SQL injection dừng ở WAF, còn một loạt đăng nhập dồn dập dừng ở bộ giới hạn.')),
            unit('perimeter-gate', 'login-rate-limit', 'lab', 15, L('Rate-limit a login endpoint', 'Giới hạn tần suất cho trang đăng nhập'), L('Pick the client key, burst and refill rate so customers and a whole office behind NAT can log in, while a bot that forges X-Forwarded-For cannot.', 'Chọn khoá client, burst và tốc độ nạp lại sao cho khách hàng và cả một văn phòng sau NAT đăng nhập được, còn một bot giả mạo X-Forwarded-For thì không.')),
            unit('perimeter-gate', 'waf-false-positive', 'challenge', 15, L('The WAF blocks support tickets', 'WAF chặn ticket hỗ trợ'), L('Since the WAF started blocking, tickets with pasted HTML get 403. Make them pass without letting any real attack through.', 'Từ khi WAF bắt đầu chặn, các ticket có dán HTML nhận 403. Hãy cho chúng đi qua mà không để lọt đòn tấn công thật nào.')),
          ],
        },
        {
          id: 'tls-chamber',
          site: 'tls-chamber',
          status: 'open',
          load: () => import('./buildings/tls-chamber').then((m) => m.content),
          name: L('TLS Chamber', 'Phòng Mã hoá TLS'),
          summary: L('Running the PKI behind service-to-service TLS: who issues, who verifies, and what happens when a key or a CA goes wrong.', 'Vận hành PKI phía sau TLS giữa các dịch vụ: ai cấp, ai kiểm tra, và chuyện gì xảy ra khi một khoá hay một CA gặp sự cố.'),
          topics: [L('Certificates and public key infrastructure: an internal CA hierarchy', 'Chứng chỉ và hạ tầng khoá công khai (PKI): hệ thống phân cấp CA nội bộ'), L('Mutual TLS', 'Mutual TLS (mTLS)'), L('Certificate rotation and ACME', 'Xoay vòng chứng chỉ và ACME'), L('Revocation: CRL, OCSP and short-lived certificates', 'Thu hồi: CRL, OCSP và chứng chỉ ngắn hạn'), L('Key protection and pinning pitfalls', 'Bảo vệ khoá và các cái bẫy của pinning')],
          units: [
            unit('tls-chamber', 'pki-operations-primer', 'theory', 14, L('Operating a private PKI', 'Vận hành một PKI nội bộ'), L('What a server checks in a client certificate, why the root stays offline, renewal windows, revocation and its limits, key protection and pinning.', 'Server kiểm tra gì trong chứng chỉ client, vì sao root nằm offline, cửa sổ gia hạn, thu hồi và giới hạn của nó, bảo vệ khoá và pinning.')),
            unit('tls-chamber', 'client-cert-checks', 'visualization', 8, L('What the server does with a client certificate', 'Server làm gì với chứng chỉ client'), L('Chain to the root, dates and usage, the CRL, then authorization: a caller that gets 201, a leaked key that is revoked, and a genuine certificate that gets 403.', 'Chuỗi tới root, thời hạn và mục đích sử dụng, CRL, rồi phân quyền: một bên gọi nhận 201, một khoá bị lộ bị thu hồi, và một chứng chỉ thật nhận 403.')),
            unit('tls-chamber', 'rotation-policy', 'lab', 15, L('Choose a certificate policy', 'Chọn chính sách chứng chỉ'), L('Pick the issuer, lifetime, renewal window and revocation checking so 600 workloads survive a 10-hour CA outage and a stolen key goes stale within a day.', 'Chọn bên cấp, thời hạn, cửa sổ gia hạn và cách kiểm tra thu hồi sao cho 600 workload vượt qua 10 giờ CA ngừng hoạt động và một khoá bị đánh cắp mất giá trị trong vòng một ngày.')),
            unit('tls-chamber', 'intermediate-rotation', 'challenge', 15, L('Rotation day breaks payments', 'Ngày xoay vòng làm hỏng payments'), L('The issuing intermediate was rotated on schedule, and now some callers get unknown authority. Fix it so it survives the next rotation too.', 'Chứng chỉ trung gian cấp phát được xoay vòng đúng lịch, và giờ một số bên gọi nhận lỗi unknown authority. Hãy sửa sao cho nó vượt qua cả lần xoay vòng sau.')),
          ],
        },
      ],
    },
    {
      id: 'identity-keep',
      name: L('Identity Keep', 'Nội thành Danh tính'),
      description: L(
        'The inner gates: proving who a caller is, deciding what they may do, and guarding the keys that prove it.',
        'Các cổng bên trong: chứng minh người gọi là ai, quyết định họ được làm gì, và canh giữ những chiếc khoá dùng để chứng minh điều đó.',
      ),
      buildings: [
        {
          id: 'identity-gatehouse',
          site: 'identity-gatehouse',
          status: 'open',
          name: L('Identity Gatehouse', 'Cổng gác Danh tính'),
          summary: L('How a request proves who sent it, and how the system decides what it may do.', 'Một yêu cầu chứng minh ai đã gửi nó ra sao, và hệ thống quyết định nó được làm gì như thế nào.'),
          topics: [L('Authentication versus authorization', 'Xác thực và phân quyền'), L('Sessions, bearer tokens and JWTs', 'Session, bearer token và JWT'), L('OAuth 2.0 and OpenID Connect', 'OAuth 2.0 và OpenID Connect'), L('Role-based and attribute-based access control', 'Kiểm soát truy cập theo vai trò và theo thuộc tính'), L('401 versus 403', '401 và 403'), L('Multi-factor authentication', 'Xác thực đa yếu tố (MFA)')],
          load: () => import('./buildings/identity-gatehouse').then((m) => m.content),
          units: [
            unit('identity-gatehouse', 'authn-authz-primer', 'theory', 9, L('Authentication and authorization', 'Xác thực và phân quyền'), L('Two different questions, how a JWT answers the first, and how roles answer the second.', 'Hai câu hỏi khác nhau, JWT trả lời câu thứ nhất thế nào, và vai trò trả lời câu thứ hai ra sao.')),
            unit('identity-gatehouse', 'request-gate', 'visualization', 7, L('A request at the gate', 'Một yêu cầu trước cổng'), L('TLS, token validation and a policy check, in order. Then the same token asks for something its role may not do.', 'TLS, kiểm tra token rồi kiểm tra chính sách, theo đúng thứ tự. Sau đó vẫn token ấy đòi làm một việc mà vai trò của nó không được phép.')),
            unit('identity-gatehouse', 'token-verifier', 'lab', 14, L('Tune a token verifier', 'Tinh chỉnh bộ kiểm tra token'), L('Choose the algorithm allow-list, time checks, clock-skew leeway and audience so two genuine tokens pass and four bad ones get a 401.', 'Chọn allow-list thuật toán, bước kiểm tra thời gian, dung sai lệch đồng hồ và audience sao cho hai token thật đi qua còn bốn token xấu nhận 401.')),
            unit('identity-gatehouse', 'refund-forbidden', 'challenge', 15, L('Refunds return 403', 'Hoàn tiền trả về 403'), L('Since a release, finance cannot refund and logging in again does not help. Find the authorization bug without granting anyone more than they need.', 'Từ một bản phát hành, finance không hoàn tiền được và đăng nhập lại cũng không giúp gì. Tìm lỗi phân quyền mà không cấp cho ai nhiều quyền hơn mức cần.')),
          ],
        },
        {
          id: 'iam-armory',
          site: 'iam-armory',
          status: 'open',
          load: () => import('./buildings/iam-armory').then((m) => m.content),
          name: L('IAM Armory', 'Kho vũ khí IAM'),
          summary: L('Identities for people and for machines, and the smallest set of permissions each one needs.', 'Danh tính cho con người và cho máy móc, cùng tập quyền nhỏ nhất mà mỗi danh tính cần.'),
          topics: [L('IAM: identities, roles and policies', 'IAM: danh tính, role và policy'), L('Least privilege', 'Đặc quyền tối thiểu'), L('Service accounts and workload identity', 'Service account và workload identity'), L('Federation and single sign-on', 'Liên kết danh tính và đăng nhập một lần (SSO)'), L('Auditing access', 'Kiểm toán truy cập')],
          units: [
            unit('iam-armory', 'iam-primer', 'theory', 10, L('Identities, policies and least privilege', 'Danh tính, policy và đặc quyền tối thiểu'), L('Principals and roles, what a policy statement says, how allow and deny combine, and why machines should hold short-lived credentials.', 'Principal và role, một policy statement nói gì, allow và deny kết hợp với nhau ra sao, và vì sao máy móc nên giữ thông tin xác thực ngắn hạn.')),
            unit('iam-armory', 'policy-evaluation', 'visualization', 8, L('How a request is judged', 'Một yêu cầu được phán xử thế nào'), L('A pod trades its service-account token for role credentials, then three calls get allow, implicit deny and explicit deny.', 'Một pod đổi token service account lấy thông tin xác thực của role, rồi ba lời gọi lần lượt nhận allow, implicit deny và explicit deny.')),
            unit('iam-armory', 'least-privilege', 'lab', 15, L('Write a least-privilege policy', 'Viết một policy đặc quyền tối thiểu'), L('Replace an Allow * on * with the smallest set of statements that lets an invoice worker do its job and nothing else.', 'Thay một Allow * trên * bằng tập statement nhỏ nhất cho phép một worker xử lý hoá đơn làm đúng việc của nó và không gì khác.')),
            unit('iam-armory', 'export-access-denied', 'challenge', 15, L('The export job gets AccessDenied', 'Job xuất báo cáo nhận AccessDenied'), L('The role policy allows the write, yet S3 refuses it. Find which layer of the evaluation says no, and fix it without loosening the guardrail.', 'Policy của role cho phép ghi, vậy mà S3 vẫn từ chối. Tìm lớp nào trong quá trình đánh giá nói không, và sửa mà không nới lỏng hàng rào bảo vệ.')),
          ],
        },
        {
          id: 'secrets-vault',
          site: 'secrets-vault',
          status: 'open',
          load: () => import('./buildings/secrets-vault').then((m) => m.content),
          name: L('Secrets Vault', 'Hầm Bí mật'),
          summary: L('Where passwords, keys and tokens live, and how they reach the code that needs them.', 'Mật khẩu, khoá và token nằm ở đâu, và chúng đến được đoạn mã cần dùng bằng cách nào.'),
          topics: [L('Secrets management versus configuration', 'Quản lý secret và cấu hình'), L('Vault and cloud secret managers', 'Vault và các dịch vụ quản lý secret trên cloud'), L('Envelope encryption and KMS', 'Envelope encryption và KMS'), L('Rotation and short-lived credentials', 'Xoay vòng và thông tin xác thực ngắn hạn'), L('Keeping secrets out of Git and images', 'Không để secret lọt vào Git và image')],
          units: [
            unit('secrets-vault', 'secrets-primer', 'theory', 14, L('Keeping secrets', 'Canh giữ secret'), L('Where secrets leak and why a leak means rotation, Vault leases and dynamic credentials, envelope encryption, Kubernetes Secrets at rest, rotating with two valid credentials, and scanning in CI.', 'Secret bị lộ ở đâu và vì sao lộ thì phải xoay vòng, lease của Vault và thông tin xác thực động, envelope encryption, Kubernetes Secret khi lưu trữ, xoay vòng với hai thông tin xác thực cùng hợp lệ, và quét trong CI.')),
            unit('secrets-vault', 'secret-paths', 'visualization', 9, L('How a secret travels', 'Một secret đi lại thế nào'), L('A pod logs in to Vault and gets a Postgres user for one lease; then a Kubernetes Secret lands in etcd as plaintext, and again under KMS v2 envelope encryption.', 'Một pod đăng nhập vào Vault và nhận một user Postgres trong một lease; sau đó một Kubernetes Secret nằm trong etcd ở dạng rõ, rồi một lần nữa dưới envelope encryption của KMS v2.')),
            unit('secrets-vault', 'dual-credential-rotation', 'lab', 15, L('Rotate a leaked password without an outage', 'Xoay vòng mật khẩu bị lộ mà không gây sự cố'), L('Pick the rotation strategy, how pods receive the credential, a restart and a grace period, so the leaked password dies within an hour and no pod sees a failed login.', 'Chọn chiến lược xoay vòng, cách pod nhận thông tin xác thực, việc khởi động lại và thời gian ân hạn, sao cho mật khẩu bị lộ chết trong vòng một giờ và không pod nào gặp lần đăng nhập thất bại.')),
            unit('secrets-vault', 'leaked-key-in-image', 'challenge', 15, L('The rotated key is still being abused', 'Khoá đã xoay vòng vẫn bị lạm dụng'), L('The leaked key was rotated and deleted from Git, yet someone keeps buying labels with the new one. Find where it leaks and contain it without breaking checkout.', 'Khoá bị lộ đã được xoay vòng và xoá khỏi Git, vậy mà ai đó vẫn mua nhãn bằng khoá mới. Tìm chỗ rò và khống chế nó mà không làm hỏng thanh toán.')),
          ],
        },
      ],
    },
    {
      id: 'proving-grounds',
      name: L('Proving Grounds', 'Thao trường'),
      description: L(
        'Where defences are tested against real attacks: vulnerable code, and the containers and clusters it runs in.',
        'Nơi hàng phòng thủ được thử bằng những đòn tấn công thật: mã nguồn có lỗ hổng, cùng container và cluster nơi nó chạy.',
      ),
      buildings: [
        {
          id: 'owasp-proving-ground',
          site: 'owasp-proving-ground',
          status: 'open',
          load: () => import('./buildings/owasp-proving-ground').then((m) => m.content),
          name: L('OWASP Proving Ground', 'Thao trường OWASP'),
          summary: L('The mistakes attackers look for first, and how to stop making them.', 'Những lỗi kẻ tấn công tìm đầu tiên, và cách để thôi mắc phải chúng.'),
          topics: [L('The OWASP Top 10', 'OWASP Top 10'), L('Injection and cross-site scripting', 'Injection và cross-site scripting (XSS)'), L('Broken access control', 'Lỗi kiểm soát truy cập'), L('SSRF and CSRF', 'SSRF và CSRF'), L('Security headers, CSP and HSTS', 'Security header, CSP và HSTS'), L('Threat modelling with STRIDE', 'Mô hình hoá mối đe doạ với STRIDE'), L('Dependency risk: lockfiles, advisories and reachability', 'Rủi ro từ thư viện phụ thuộc: lockfile, advisory và khả năng chạm tới')],
          units: [
            unit('owasp-proving-ground', 'appsec-primer', 'theory', 18, L('Flaws in your own code', 'Lỗ hổng trong mã của chính bạn'), L('The OWASP Top 10:2025 as a map, bound parameters, output encoding by context, object-level checks in the query, CSRF, SSRF, security headers and HSTS, STRIDE, and dependency risk.', 'OWASP Top 10:2025 như một tấm bản đồ, tham số được bind, mã hoá đầu ra theo ngữ cảnh, kiểm tra theo đối tượng ngay trong truy vấn, CSRF, SSRF, security header và HSTS, STRIDE, và rủi ro từ thư viện phụ thuộc.')),
            unit('owasp-proving-ground', 'untrusted-input', 'visualization', 10, L('When input stops being data', 'Khi đầu vào thôi không còn là dữ liệu'), L('A search box, a product review and a link preview: the same input against the usual code and against the fix, for SQL injection, XSS and SSRF.', 'Một ô tìm kiếm, một bài đánh giá sản phẩm và một bản xem trước link: cùng một đầu vào chạy với đoạn mã thường gặp rồi với bản sửa, cho SQL injection, XSS và SSRF.')),
            unit('owasp-proving-ground', 'browser-headers', 'lab', 15, L('Choose the security headers', 'Chọn các security header'), L('Pick the CSP, the SameSite attribute and the HSTS policy so an injected script and a forged form fail, without breaking checkout or locking users out of a subdomain.', 'Chọn CSP, thuộc tính SameSite và policy HSTS sao cho script bị chèn và form giả mạo đều thất bại, mà không làm hỏng thanh toán hay khoá người dùng khỏi một subdomain.')),
            unit('owasp-proving-ground', 'invoice-bola', 'challenge', 15, L('Someone else\'s invoice', 'Hoá đơn của người khác'), L('Any logged-in customer can open any invoice by changing the number in the URL. Close it on every route, whatever the caller knows or sends.', 'Khách hàng nào đã đăng nhập cũng mở được mọi hoá đơn chỉ bằng cách đổi con số trong URL. Hãy bịt lỗ hổng trên mọi route, bất kể bên gọi biết gì hay gửi gì.')),
          ],
        },
        {
          id: 'container-ramparts',
          site: 'container-ramparts',
          status: 'open',
          load: () => import('./buildings/container-ramparts').then((m) => m.content),
          name: L('Container Ramparts', 'Luỹ Container'),
          summary: L('Shrinking what a compromised container, or a compromised pod, can reach.', 'Thu hẹp những gì một container, hay một pod, có thể chạm tới khi đã bị chiếm quyền.'),
          topics: [L('Container security: minimal images, scanning and triage', 'Bảo mật container: image tối giản, quét và phân loại lỗ hổng'), L('The securityContext: non-root users, dropped capabilities, read-only disks', 'securityContext: chạy không dùng root, bỏ capability, ổ đĩa chỉ đọc'), L('Pod Security Standards and admission control', 'Pod Security Standards và admission control'), L('Kubernetes security: RBAC and service accounts', 'Bảo mật Kubernetes: RBAC và service account'), L('Network policies and the plugins that enforce them', 'Network policy và các plugin thực thi chúng'), L('Image signing and provenance', 'Ký image và nguồn gốc image')],
          units: [
            unit('container-ramparts', 'blast-radius-primer', 'theory', 18, L('When the container is already lost', 'Khi container đã thất thủ'), L('Smaller images and honest scan results, the securityContext and its error messages, Pod Security Standards, RBAC, NetworkPolicy, and signatures that name who built the image.', 'Image nhỏ hơn và kết quả quét trung thực, securityContext và các thông báo lỗi của nó, Pod Security Standards, RBAC, NetworkPolicy, và chữ ký nêu rõ ai đã build image.')),
            unit('container-ramparts', 'three-gates', 'visualization', 10, L('Three gates around one container', 'Ba cánh cổng quanh một container'), L('A pod on its way through admission and the kubelet, a stolen service-account token under four sets of permissions, and an image tag that no longer means what it did.', 'Một pod trên đường qua admission và kubelet, một token service account bị đánh cắp dưới bốn tập quyền, và một tag image không còn mang ý nghĩa như trước.')),
            unit('container-ramparts', 'harden-namespace', 'lab', 15, L('Harden the shop namespace', 'Gia cố namespace shop'), L('Choose the image user, the container settings, the namespace labels, the permissions and the network rules so that a shell in the storefront is worth little, without stopping orders or another team.', 'Chọn user của image, thiết lập container, nhãn namespace, quyền và quy tắc mạng sao cho một shell trong storefront chẳng đáng giá mấy, mà không làm ngừng đơn hàng hay ảnh hưởng nhóm khác.')),
            unit('container-ramparts', 'paper-policy', 'challenge', 15, L('The policy that changes nothing', 'Policy chẳng thay đổi gì'), L('A NetworkPolicy has protected the payments database for four months, and a tester connects at the first attempt. Make it real without taking the shop down.', 'Một NetworkPolicy đã bảo vệ database của payments suốt bốn tháng, vậy mà người kiểm thử kết nối được ngay lần đầu. Hãy làm cho nó có hiệu lực thật mà không đánh sập cửa hàng.')),
          ],
        },
      ],
    },
  ],
  links: [],
};
