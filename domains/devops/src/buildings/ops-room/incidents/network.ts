import { L } from '@techverse/i18n';
import { certificateFor, writeCertificate } from '../../../ops/cluster/network';
import { encode, iso } from '../../../ops/cluster/units';
import { pass, type OpsLab } from '../../../ops/lab';
import { SHOP_HOST } from '../../../ops/production/seed';
import { asSomebody, put, serving } from '../../../ops/room/checks';
import type { Incident } from './types';

const DAY = 86_400_000;
/** The rule that everything is forbidden unless a policy allows it has to survive a repair. */
const closed = (lab: OpsLab): boolean => lab.cluster.api.get('NetworkPolicy', 'default-deny', 'shop') !== undefined;

export const selector: Incident = {
  id: 'selector',
  area: 'network',
  page: L('Every call to /api answers 503, "no available server". The api pods look perfectly healthy.', 'Mọi lời gọi tới /api đều trả 503, "no available server". Các pod api trông hoàn toàn khoẻ mạnh.'),
  causes: [
    L('The selector of the Service matches no pod.', 'Selector của Service không khớp với pod nào.'),
    L('The api pods are not ready.', 'Các pod api chưa sẵn sàng.'),
    L('The ingress points at a service that does not exist.', 'Ingress trỏ tới một service không tồn tại.'),
    L('A NetworkPolicy keeps the ingress controller out.', 'Một NetworkPolicy ngăn ingress controller đi vào.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch svc api -p '{"spec":{"selector":{"app":"api","track":"stable"}}}'`);
    pass(lab, 60);
  },
  fixed: (lab) => serving(lab),
  look: L('Follow the request: ingress, Service, pods. Between the last two stands the list of endpoints, and `kubectl get endpointslices` or `kubectl describe svc api` shows who is on it.', 'Lần theo yêu cầu: ingress, Service, pod. Giữa hai thứ cuối là danh sách endpoint; `kubectl get endpointslices` hoặc `kubectl describe svc api` cho biết ai có tên trong đó.'),
  remedy: L('The selector must name labels that the pods really carry: compare it with `kubectl get pods --show-labels`.', 'Selector phải nêu những nhãn mà pod thật sự có: hãy so với `kubectl get pods --show-labels`.'),
  find: ['kubectl get pods -l app=api --show-labels', 'kubectl describe svc api', 'kubectl get endpointslices'],
  fix: [`kubectl patch svc api --type=json -p '[{"op":"remove","path":"/spec/selector/track"}]'`, 'kubectl get endpointslices', 'sleep 20'],
  lesson: L('A Service does not know pods, it knows labels. No endpoints with healthy pods nearly always means that selector and labels have drifted apart; no endpoints with unhealthy pods means the probes.', 'Service không biết pod, nó chỉ biết nhãn. Không có endpoint mà pod vẫn khoẻ thì hầu như luôn là selector lệch với nhãn; không có endpoint mà pod không khoẻ thì hãy xem probe.'),
};

export const targetPort: Incident = {
  id: 'target-port',
  area: 'network',
  page: L('Checkout answers 502 for everybody. payments has two healthy pods, and its log is empty.', 'Checkout trả 502 cho tất cả mọi người. payments có hai pod khoẻ mạnh, và log của nó trống trơn.'),
  causes: [
    L('The Service of payments sends the traffic to a port where nobody listens.', 'Service của payments gửi lưu lượng tới một cổng không ai lắng nghe.'),
    L('The name of the service cannot be resolved.', 'Không phân giải được tên của service.'),
    L('A NetworkPolicy drops the packets of the api.', 'Một NetworkPolicy vứt gói tin của api.'),
    L('payments refuses the key of the payment provider.', 'payments từ chối khoá của nhà cung cấp thanh toán.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch svc payments --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":8081}]'`);
    pass(lab, 60);
  },
  fixed: (lab) => serving(lab),
  look: L('The log of the api tells how the call to payments ends. Refused at once means: the machine is there, the port is not. Compare the port of the endpoints with the port of the container.', 'Log của api cho biết lời gọi tới payments kết thúc ra sao. Bị từ chối ngay nghĩa là: máy có đó, cổng thì không. Hãy so cổng của endpoint với cổng của container.'),
  remedy: L('targetPort should be `http`, the name of the port in the pod. Names keep working when a number changes.', 'targetPort nên là `http`, tên của cổng trong pod. Dùng tên thì khi số đổi vẫn chạy.'),
  find: ['kubectl logs deploy/api --tail=5', 'kubectl describe svc payments', "kubectl get deploy payments -o jsonpath='{.spec.template.spec.containers[0].ports}'"],
  fix: ['kubectl apply -f shop/k8s/payments.yaml', 'kubectl describe svc payments', 'sleep 20'],
  lesson: L('port is where the Service listens, targetPort is where the container does. An empty log on the receiving side is a clue as well: the request never arrived.', 'port là nơi Service lắng nghe, targetPort là nơi container lắng nghe. Log trống ở phía nhận cũng là một manh mối: yêu cầu chưa bao giờ tới nơi.'),
};

export const policyLabel: Incident = {
  id: 'policy-label',
  area: 'network',
  page: L('Checkout hangs and then answers 502. It began when the network policies were cleaned up.', 'Checkout bị treo rồi trả 502. Chuyện bắt đầu từ lúc dọn lại các network policy.'),
  causes: [
    L('The policy that lets the api in to payments names a label the api does not have.', 'Policy cho api vào payments lại ghi một nhãn mà api không có.'),
    L('The Service of payments points at a wrong port.', 'Service của payments trỏ sai cổng.'),
    L('payments is overloaded and answers too late.', 'payments bị quá tải nên trả lời quá muộn.'),
    L('The network plugin has died on one node.', 'Network plugin đã chết trên một node.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch networkpolicy allow-api-to-payments --type=json -p '[{"op":"replace","path":"/spec/ingress/0/from/0/podSelector/matchLabels","value":{"app":"shop-api"}}]'`);
    pass(lab, 60);
  },
  fixed: (lab) => closed(lab) && serving(lab),
  look: L('A timeout, not a refusal: somebody swallows the packets. In this namespace everything is forbidden unless a policy allows it, so read the policy for payments: who may come in?', 'Hết thời gian chờ chứ không phải bị từ chối: có kẻ nuốt mất gói tin. Trong namespace này mọi thứ đều bị cấm trừ khi có policy cho phép, vậy hãy đọc policy của payments: ai được vào?'),
  remedy: L('Correct the label in that one policy. Do not delete `default-deny`: it would work, and it would open the database as well.', 'Sửa nhãn trong đúng policy đó. Đừng xoá `default-deny`: làm vậy thì chạy được, nhưng database cũng mở toang.'),
  find: ['kubectl logs deploy/api --tail=5', 'kubectl get networkpolicy', 'kubectl describe networkpolicy allow-api-to-payments', 'kubectl get pods --show-labels'],
  fix: ['kubectl apply -f shop/k8s/02-network-policies.yaml', 'sleep 20'],
  lesson: L('A NetworkPolicy gives no error message, only silence. When a connection times out inside the cluster, look at the policies on both ends before you suspect the network.', 'NetworkPolicy không đưa ra thông báo lỗi nào, chỉ có im lặng. Khi một kết nối trong cluster bị hết thời gian chờ, hãy xem policy ở cả hai đầu trước khi nghi ngờ mạng.'),
};

const EGRESS = `# Security review, 24 December: the api may talk to nobody but its own services.
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: api-egress
  namespace: shop
spec:
  podSelector:
    matchLabels:
      app: api
  policyTypes: ["Egress"]
  egress:
    - to:
        - podSelector:
            matchLabels:
              app: postgres
      ports:
        - port: 5432
    - to:
        - podSelector:
            matchLabels:
              app.kubernetes.io/name: redis
      ports:
        - port: 6379
    - to:
        - podSelector:
            matchLabels:
              app: payments
      ports:
        - port: 8080
`;

export const dnsEgress: Incident = {
  id: 'dns-egress',
  area: 'network',
  page: L('The api went down the moment the new security policy was applied. The policy names every service the api needs, we checked twice. It has to stay: the audit is tomorrow.', 'api sập đúng lúc policy bảo mật mới được áp dụng. Policy nêu đủ mọi service mà api cần, chúng tôi đã kiểm tra hai lần. Nó phải ở lại: mai là buổi kiểm toán.'),
  causes: [
    L('The policy forgets the way to the DNS server, so no name can be resolved.', 'Policy quên đường tới máy chủ DNS, nên không phân giải được tên nào.'),
    L('The policy selects the wrong pods.', 'Policy chọn nhầm pod.'),
    L('The database refuses the password.', 'Database từ chối mật khẩu.'),
    L('CoreDNS is down.', 'CoreDNS đã sập.'),
  ],
  inject(lab) {
    put(lab, 'shop/k8s/03-api-egress.yaml', EGRESS);
    asSomebody(lab, 'kubectl apply -f shop/k8s/03-api-egress.yaml');
    pass(lab, 60);
  },
  fixed: (lab) => closed(lab) && lab.cluster.api.list('NetworkPolicy', 'shop').some((policy) => policy.spec.policyTypes?.includes('Egress') && policy.spec.podSelector.matchLabels?.app === 'api' && (policy.spec.egress ?? []).every((rule) => (rule.to ?? []).length > 0)) && serving(lab),
  look: L('Read the error of the api: does it fail to connect, or does it not even know the address? Then ask from inside a pod: `kubectl exec deploy/api -- nslookup postgres`.', 'Đọc lỗi của api: nó không nối được, hay còn chưa biết cả địa chỉ? Rồi hỏi từ bên trong pod: `kubectl exec deploy/api -- nslookup postgres`.'),
  remedy: L('Add one more rule to the policy: UDP and TCP port 53 to the pods with k8s-app: kube-dns in kube-system. The file is ~/shop/k8s/03-api-egress.yaml.', 'Thêm một quy tắc nữa vào policy: cổng 53 UDP và TCP tới các pod có nhãn k8s-app: kube-dns ở kube-system. File là ~/shop/k8s/03-api-egress.yaml.'),
  find: ['kubectl logs deploy/api --tail=5', 'kubectl exec deploy/api -- nslookup postgres', 'kubectl describe networkpolicy api-egress'],
  fix: [
    `kubectl patch networkpolicy api-egress --type=json -p '[{"op":"add","path":"/spec/egress/-","value":{"to":[{"namespaceSelector":{"matchLabels":{"kubernetes.io/metadata.name":"kube-system"}},"podSelector":{"matchLabels":{"k8s-app":"kube-dns"}}}],"ports":[{"port":53,"protocol":"UDP"},{"port":53,"protocol":"TCP"}]}}]'`,
    'kubectl exec deploy/api -- nslookup postgres',
    'sleep 20',
  ],
  lesson: L('The first egress policy of nearly every team forgets DNS. As soon as one policy selects a pod for egress, everything it does not name is forbidden, and the question for the name comes before every connection.', 'Policy egress đầu tiên của hầu hết mọi đội đều quên DNS. Chỉ cần một policy chọn pod cho chiều egress, mọi thứ nó không nêu đều bị cấm, mà câu hỏi về tên luôn đi trước mọi kết nối.'),
};

export const ingressPort: Incident = {
  id: 'ingress-port',
  area: 'network',
  page: L('The front page loads, but /api answers "404 page not found". The api itself knows this path well.', 'Trang chủ vẫn mở được, nhưng /api trả "404 page not found". Bản thân api thì biết rất rõ đường dẫn này.'),
  causes: [
    L('The ingress names a port that the Service does not have.', 'Ingress nêu một cổng mà Service không có.'),
    L('The new version of the api has moved its paths.', 'Phiên bản mới của api đã đổi đường dẫn.'),
    L('The certificate does not cover this path.', 'Chứng chỉ không bao gồm đường dẫn này.'),
    L('The api pods are not ready.', 'Các pod api chưa sẵn sàng.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch ingress shop --type=json -p '[{"op":"replace","path":"/spec/rules/0/http/paths/0/backend/service/port/name","value":"web"}]'`);
    pass(lab, 60);
  },
  fixed: (lab) => serving(lab),
  look: L('Who wrote this 404? The api answers in JSON, this is plain text: it comes from the ingress controller. Hold the ingress next to the Service it points at.', 'Ai đã viết ra trang 404 này? api trả lời bằng JSON, còn đây là văn bản thường: nó đến từ ingress controller. Hãy đặt ingress cạnh Service mà nó trỏ tới.'),
  remedy: L('The Service calls its port `http`. Correct the name in the ingress, or apply ~/shop/k8s/ingress.yaml.', 'Service gọi cổng của nó là `http`. Hãy sửa tên trong ingress, hoặc apply ~/shop/k8s/ingress.yaml.'),
  find: ['curl -i https://shop.paperboat.example/api/products', 'kubectl describe ingress shop', 'kubectl get svc api -o yaml'],
  fix: ['kubectl apply -f shop/k8s/ingress.yaml', 'curl -i https://shop.paperboat.example/api/products', 'sleep 20'],
  lesson: L('The status code tells where to look. 404 in plain text: no route. 503: a route, but no ready pod. 502: the pod refused. 504: no answer in time. And who signed the answer matters as much as the number.', 'Mã trạng thái cho biết nên nhìn vào đâu. 404 dạng văn bản: không có tuyến. 503: có tuyến nhưng không có pod sẵn sàng. 502: pod từ chối. 504: không trả lời kịp. Và ai là người viết câu trả lời cũng quan trọng như con số.'),
};

export const expiredCertificate: Incident = {
  id: 'expired-certificate',
  area: 'network',
  page: L('Browsers warn every customer: the connection is not private. Sales have dropped to zero, all pods are green.', 'Trình duyệt cảnh báo mọi khách: kết nối không riêng tư. Doanh số về không, còn mọi pod đều xanh.'),
  causes: [
    L('The certificate has expired, because its renewal asks an issuer that does not exist.', 'Chứng chỉ đã hết hạn, vì việc gia hạn hỏi tới một issuer không tồn tại.'),
    L('The certificate was issued for another host name.', 'Chứng chỉ được cấp cho một tên miền khác.'),
    L('The ingress names a TLS secret that is missing.', 'Ingress nêu một TLS secret không có.'),
    L('cert-manager is not running.', 'cert-manager không chạy.'),
  ],
  inject(lab) {
    const { api, now } = lab.cluster;
    const end = now - 1_800_000;
    const secret = api.get('Secret', 'shop-tls', 'shop');
    const certificate = api.get('Certificate', 'shop-tls', 'shop') as unknown as { spec: { issuerRef: { name: string } }; status: { notAfter: string }; metadata: object } | undefined;
    if (!secret?.data || !certificate) return;
    secret.data = { ...secret.data, 'tls.crt': encode(writeCertificate({ subject: SHOP_HOST, issuer: "C = US, O = Let's Encrypt, CN = R13", names: [SHOP_HOST], notBefore: end - 90 * DAY, notAfter: end })) };
    api.touch(secret);
    certificate.spec.issuerRef.name = 'letsencrypt';
    certificate.status.notAfter = iso(end);
    api.touch(certificate as never);
    pass(lab, 60);
  },
  fixed: (lab) => certificateFor(lab.cluster, SHOP_HOST).notAfter > lab.cluster.now + 30 * DAY && serving(lab),
  look: L('Ask as a customer: `curl -v https://shop.paperboat.example/`. cert-manager should have renewed the certificate a month ago, and the object `certificate/shop-tls` says why it did not.', 'Hãy hỏi như một khách hàng: `curl -v https://shop.paperboat.example/`. Lẽ ra cert-manager đã gia hạn chứng chỉ từ một tháng trước, và đối tượng `certificate/shop-tls` nói vì sao nó không làm.'),
  remedy: L('List the issuers that exist with `kubectl get clusterissuers`, and give the certificate the right one. cert-manager does the rest by itself.', 'Liệt kê các issuer đang có bằng `kubectl get clusterissuers`, rồi đặt đúng tên cho chứng chỉ. Phần còn lại cert-manager tự làm.'),
  find: ['curl -v https://shop.paperboat.example/', 'kubectl describe certificate shop-tls', 'kubectl get clusterissuers'],
  fix: ['kubectl apply -f shop/k8s/ingress.yaml', 'sleep 30', 'kubectl get certificate', 'curl -I https://shop.paperboat.example/'],
  lesson: L('A certificate gives ninety days of warning and is still the classic outage, because the renewal fails quietly. Alert on the days that are left, not on the day it ends.', 'Chứng chỉ báo trước tận chín mươi ngày mà vẫn là sự cố kinh điển, vì việc gia hạn thất bại trong im lặng. Hãy đặt cảnh báo theo số ngày còn lại, đừng đợi tới ngày hết hạn.'),
};

