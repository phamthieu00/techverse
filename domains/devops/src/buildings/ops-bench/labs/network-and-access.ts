import { L } from '@techverse/i18n';
import { allowed } from '../../../ops/kubectl/rbac';
import type { OpsLab } from '../../../ops/lab';
import { did, SHOP } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { heard, oneOf, ready, wall } from '../../../ops/room/network-checks';
import { bench, typed } from './lab';

const SUPPORT = 'system:serviceaccount:shop:support';
const PREVIEW = 'preview.paperboat.example';

const probe = (lab: OpsLab) => lab.cluster.api.get('Pod', 'probe', SHOP);

const POLICY = `apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-probe-to-payments
  namespace: shop
spec:
  podSelector:
    matchLabels:
      app: payments
  ingress:
    - from:
        - podSelector:
            matchLabels:
              run: probe
      ports:
        - port: 8080
`;

export const networkAndAccess = bench({
  id: 'network-and-access',
  brief: L(
    'Two questions decide who gets in: may this program talk to that one, and may this person do that? Start a small pod to look at the network from the inside, and find out.',
    'Hai câu hỏi quyết định ai được vào: chương trình này có được nói chuyện với chương trình kia không, và người này có được làm việc đó không? Hãy khởi động một pod nhỏ để nhìn mạng từ bên trong, và tìm câu trả lời.',
  ),
  handover: L('You know how to open a door. Now give out keys that open one door only.', 'Bạn đã biết mở cửa. Giờ hãy phát những chiếc chìa chỉ mở đúng một cửa.'),
  debrief: L(
    'Names lead to Services, Services to pods, and a NetworkPolicy decides whether a packet may pass. RBAC does the same for people and pipelines. Both begin with nothing and add what is needed: that way a forgotten rule is a question and not a hole.',
    'Tên dẫn tới Service, Service dẫn tới pod, và NetworkPolicy quyết định gói tin có được qua không. RBAC làm điều tương tự với con người và pipeline. Cả hai bắt đầu từ con số không rồi thêm những gì cần: nhờ vậy một quy tắc bị quên chỉ gây ra câu hỏi, không để lại lỗ hổng.',
  ),
  objectives: [
    step(
      'learn',
      'probe',
      L('Start a pod called `probe` in the shop, with busybox, that stays for a while', 'Khởi động một pod tên `probe` trong shop, dùng busybox, và sống được một lúc'),
      L('`kubectl run NAME --image=IMAGE --restart=Never -- sleep 3600`. A pod ends with its program, so give it something to wait for.', '`kubectl run TÊN --image=IMAGE --restart=Never -- sleep 3600`. Pod kết thúc cùng chương trình của nó, nên hãy cho nó thứ gì đó để chờ.'),
      ['kubectl run probe --image=busybox:1.37 --restart=Never -- sleep 3600', 'kubectl wait --for=condition=ready pod/probe --timeout=60s'],
      (lab) => {
        const pod = probe(lab);
        return pod !== undefined && lab.cluster.isReady(pod);
      },
    ),
    step(
      'learn',
      'names',
      L('From inside it, ask the DNS of the cluster for `payments` and for `postgres`', 'Từ bên trong pod đó, hỏi DNS của cluster về `payments` và `postgres`'),
      L('`kubectl exec probe -- nslookup payments`. The answer shows the full name. `postgres` has no address of its own: its Service is headless and names the pod directly.', '`kubectl exec probe -- nslookup payments`. Câu trả lời cho thấy tên đầy đủ. `postgres` không có địa chỉ riêng: Service của nó là headless và chỉ thẳng tới pod.'),
      ['kubectl exec probe -- nslookup payments', 'kubectl exec probe -- nslookup postgres', 'kubectl get services'],
      (lab) => did(lab, 'dns:payments*') && did(lab, 'dns:postgres*'),
    ),
    step(
      'learn',
      'wall',
      L('Call `http://payments:8080/healthz` from `probe`. The name is right, and still nobody answers. Which rule is it?', 'Gọi `http://payments:8080/healthz` từ `probe`. Tên đúng, mà vẫn không ai trả lời. Do quy tắc nào?'),
      L('`wget -T 3` gives up after three seconds. A timeout and not a refusal: the packet was dropped on the way. `kubectl get networkpolicies` shows who may talk to whom.', '`wget -T 3` bỏ cuộc sau ba giây. Hết giờ chứ không phải bị từ chối: gói tin đã bị bỏ dọc đường. `kubectl get networkpolicies` cho biết ai được nói chuyện với ai.'),
      ['kubectl exec probe -- wget -qO- -T 3 http://payments:8080/healthz', 'kubectl get networkpolicies', 'kubectl describe networkpolicy allow-api-to-payments'],
      (lab) => heard(lab, /^http:(payments|10\.)[\w.-]*:8080\/.*:timeout$/) && did(lab, 'look:NetworkPolicy:*', `describe:NetworkPolicy/${SHOP}/*`),
    ),
    step(
      'learn',
      'forward',
      L('Reach `payments` from the bastion through a port-forward', 'Truy cập `payments` từ bastion bằng port-forward'),
      L('`kubectl port-forward svc/payments 9090:8080 &` opens a tunnel through the API server, and `curl localhost:9090/healthz` uses it. Good for looking, never for customers.', '`kubectl port-forward svc/payments 9090:8080 &` mở một đường hầm qua API server, và `curl localhost:9090/healthz` dùng nó. Tốt để xem xét, không bao giờ dùng cho khách.'),
      ['kubectl port-forward svc/payments 9090:8080 &', 'curl localhost:9090/healthz'],
      (lab) => heard(lab, /^http:(localhost|127\.0\.0\.1):\d+\/.*:200$/),
    ),
    step(
      'practice',
      'open',
      L('Allow `probe`, and only `probe`, to call `payments` on port 8080', 'Cho phép `probe`, và chỉ `probe`, gọi `payments` ở cổng 8080'),
      L('Write a NetworkPolicy for the pods `app: payments` that lets in pods with the label `run: probe`. Policies add up, so the others stay as they are. Do not give the probe the label `app: api` instead: the Service would send customers to it.', 'Viết một NetworkPolicy cho các pod `app: payments`, cho pod có label `run: probe` đi vào. Các policy cộng dồn, nên những cái khác giữ nguyên. Đừng gắn label `app: api` cho probe: Service sẽ gửi khách tới đó.'),
      [...typed('allow-probe.yaml', POLICY), 'kubectl apply -f allow-probe.yaml', 'kubectl exec probe -- wget -qO- -T 3 http://payments:8080/healthz'],
      (lab) => wall(lab, probe(lab), oneOf(lab, 'payments'), 8080) === null && typeof wall(lab, oneOf(lab, 'worker'), oneOf(lab, 'payments'), 8080) === 'string' && heard(lab, /^http:(payments|10\.)[\w.-]*:8080\/.*:200$/),
    ),
    step(
      'practice',
      'service',
      L('Give the web pods a second Service called `web-preview`, port 80', 'Đặt thêm một Service tên `web-preview` cho các pod web, cổng 80'),
      L('`kubectl expose deployment web --name=web-preview --port=80 --target-port=8080` copies the selector. A Service without endpoints is a sign that leads nowhere, so look at both.', '`kubectl expose deployment web --name=web-preview --port=80 --target-port=8080` sao chép selector. Service không có endpoint là biển chỉ đường dẫn vào chỗ trống, nên hãy xem cả hai.'),
      ['kubectl expose deployment web --name=web-preview --port=80 --target-port=8080', 'kubectl get endpointslices -l kubernetes.io/service-name=web-preview'],
      (lab) => ready(lab, 'web-preview') > 0,
    ),
    step(
      'practice',
      'door',
      L(`Lead \`http://${PREVIEW}\` to it with an Ingress, and call it from outside`, `Dẫn \`http://${PREVIEW}\` tới đó bằng một Ingress, rồi gọi từ bên ngoài`),
      L(`\`kubectl create ingress preview --class=traefik --rule="${PREVIEW}/*=web-preview:80"\`. Without a class no controller feels responsible.`, `\`kubectl create ingress preview --class=traefik --rule="${PREVIEW}/*=web-preview:80"\`. Không có class thì chẳng controller nào nhận việc.`),
      [`kubectl create ingress preview --class=traefik --rule="${PREVIEW}/*=web-preview:80"`, 'sleep 5', `curl -i http://${PREVIEW}/`],
      (lab) => did(lab, `http:${PREVIEW}:80/:200`, `http:${PREVIEW}:443/:200`),
    ),
    step(
      'build',
      'support',
      L('The support team wants to see pods and read their logs, nothing more. Create the service account `support` with a role for it', 'Đội hỗ trợ muốn xem pod và đọc log, không hơn. Tạo service account `support` với role tương ứng'),
      L('Three objects: a ServiceAccount, a Role that says what may be done (`--verb=get,list,watch --resource=pods,pods/log`), and a RoleBinding that says who.', 'Ba đối tượng: một ServiceAccount, một Role nói được làm gì (`--verb=get,list,watch --resource=pods,pods/log`), và một RoleBinding nói ai được làm.'),
      ['kubectl create serviceaccount support', 'kubectl create role support --verb=get,list,watch --resource=pods,pods/log', 'kubectl create rolebinding support --role=support --serviceaccount=shop:support'],
      (lab) => {
        const may = (verb: string, resource: string) => allowed(lab.cluster, SUPPORT, verb, resource, SHOP);
        return may('get', 'pods') && may('list', 'pods') && may('get', 'pods/log') && !['get', 'list'].some((verb) => may(verb, 'secrets')) && !['pods', 'deployments'].some((kind) => ['delete', 'create', 'update', 'patch'].some((verb) => may(verb, kind))) && !may('create', 'pods/exec');
      },
    ),
    step(
      'build',
      'proof',
      L('Prove it: ask the cluster what `support` may and may not do', 'Chứng minh: hỏi cluster xem `support` được và không được làm gì'),
      L(`\`kubectl auth can-i get secrets --as=${SUPPORT}\`. With \`--as\` you can also try real commands in their place.`, `\`kubectl auth can-i get secrets --as=${SUPPORT}\`. Với \`--as\` bạn còn chạy thử được lệnh thật thay họ.`),
      [`kubectl auth can-i get pods --as=${SUPPORT}`, `kubectl auth can-i get secrets --as=${SUPPORT}`, `kubectl delete pod probe --as=${SUPPORT}`],
      (lab) => did(lab, `can-i:${SUPPORT}:*`),
      { once: true },
    ),
    step(
      'build',
      'tidy',
      L('Clean up: remove `probe` and the rule that let it in', 'Dọn dẹp: xoá `probe` và quy tắc đã cho nó vào'),
      L('Pods for looking around are forgotten easily, and so are the holes made for them.', 'Pod dùng để xem xét rất dễ bị quên, và những lỗ hổng mở ra cho nó cũng vậy.'),
      ['kubectl delete -f allow-probe.yaml', 'kubectl delete pod probe', 'kubectl get pods,networkpolicies'],
      (lab) => probe(lab) === undefined && !lab.cluster.api.list('NetworkPolicy', SHOP).some((policy) => JSON.stringify(policy.spec).includes('"probe"')),
      { final: true },
    ),
  ],
});
