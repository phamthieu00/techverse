import { L } from '@techverse/i18n';
import { iso } from '../../../ops/cluster/units';
import { allowed } from '../../../ops/kubectl/rbac';
import { pass, type OpsLab } from '../../../ops/lab';
import { asSomebody, rolledOut, serving } from '../../../ops/room/checks';
import { onNode } from './nodes';
import type { Incident } from './types';

const PLANES = ['cp-1', 'cp-2', 'cp-3'];
const everyDeployment = (lab: OpsLab): boolean => lab.cluster.api.list('Deployment', 'shop').every((entry) => entry.status.availableReplicas >= entry.spec.replicas);

export const deadScheduler: Incident = {
  id: 'dead-scheduler',
  area: 'platform',
  page: L('A new pod of web stays Pending, and `kubectl describe` shows not a single event for it. The platform team tuned the control plane at noon.', 'Một pod mới của web cứ Pending, và `kubectl describe` không cho thấy event nào của nó. Trưa nay đội nền tảng có tinh chỉnh control plane.'),
  causes: [
    L('No scheduler is running: its manifest has a flag that does not exist.', 'Không scheduler nào chạy: manifest của nó có một cờ không tồn tại.'),
    L('The workers are full.', 'Các worker đã đầy.'),
    L('etcd has lost its quorum.', 'etcd đã mất quorum.'),
    L('The quota of the namespace is used up.', 'Quota của namespace đã dùng hết.'),
  ],
  inject(lab) {
    for (const name of PLANES) onNode(lab, name, "sed -i 's/--leader-elect=true/--leader-elct=true/' /etc/kubernetes/manifests/kube-scheduler.yaml");
    pass(lab, 60);
    asSomebody(lab, "kubectl delete pod $(kubectl get pods -l app=web -o name | head -n 1 | cut -d/ -f2) --wait=false");
    pass(lab, 60);
  },
  fixed: (lab) => PLANES.every((name) => lab.cluster.isReady(lab.cluster.api.get('Pod', `kube-scheduler-${name}`, 'kube-system') ?? ({ metadata: { deletionTimestamp: 'gone' } } as never))) && everyDeployment(lab) && serving(lab),
  look: L('Pending without any event means that nobody has even looked at the pod. That is the job of one program: see how its pods in kube-system are doing, and what their logs say.', 'Pending mà không có event nào nghĩa là chưa ai nhìn tới pod đó. Việc này thuộc về đúng một chương trình: xem các pod của nó trong kube-system ra sao, và log nói gì.'),
  remedy: L('Static pods are files on the control plane nodes. Correct /etc/kubernetes/manifests/kube-scheduler.yaml on all three, through ssh; the kubelet notices the change by itself.', 'Static pod là các file trên node control plane. Hãy sửa /etc/kubernetes/manifests/kube-scheduler.yaml trên cả ba node qua ssh; kubelet tự nhận ra thay đổi.'),
  find: ['kubectl get pods -l app=web', 'kubectl get pods -n kube-system -l component=kube-scheduler', 'kubectl logs -n kube-system kube-scheduler-cp-1'],
  fix: [`for node in cp-1 cp-2 cp-3; do ssh $node "sudo sed -i 's/leader-elct/leader-elect/' /etc/kubernetes/manifests/kube-scheduler.yaml"; done`, 'sleep 60', 'kubectl get pods -n kube-system -l component=kube-scheduler', 'kubectl get pods -l app=web'],
  lesson: L('A dead scheduler hurts nobody who already runs, so it can go unnoticed for hours. A static pod cannot be repaired through the API: what you see there is only its mirror. Three schedulers protect from a broken machine, not from the same mistake made three times.', 'Scheduler chết không hại gì tới những pod đang chạy, nên có thể hàng giờ không ai biết. Static pod không sửa được qua API: thứ bạn thấy ở đó chỉ là bản phản chiếu. Ba scheduler bảo vệ khỏi một máy hỏng, chứ không khỏi cùng một lỗi lặp lại ba lần.'),
};

export const brokenDns: Incident = {
  id: 'broken-dns',
  area: 'platform',
  page: L('Everything fails at once: the api, the worker, even staging. The logs are full of ENOTFOUND, for names that worked an hour ago.', 'Mọi thứ hỏng cùng lúc: api, worker, cả staging. Log đầy ENOTFOUND, với những cái tên mà một giờ trước vẫn dùng được.'),
  causes: [
    L('CoreDNS does not start, because its Corefile has a typing error.', 'CoreDNS không khởi động được vì Corefile có lỗi gõ.'),
    L('The services were deleted.', 'Các service đã bị xoá.'),
    L('An egress policy forgets the way to the DNS server.', 'Một policy egress quên đường tới máy chủ DNS.'),
    L('The addresses in the ConfigMap of the api are wrong.', 'Địa chỉ trong ConfigMap của api bị sai.'),
  ],
  inject(lab) {
    const config = lab.cluster.api.get('ConfigMap', 'coredns', 'kube-system');
    if (config?.data) {
      config.data = { Corefile: config.data.Corefile.replace('forward . /etc', 'foward . /etc') };
      lab.cluster.api.touch(config);
    }
    asSomebody(lab, 'kubectl delete pods -n kube-system -l k8s-app=kube-dns --wait=false');
    pass(lab, 80);
  },
  fixed: (lab) => rolledOut(lab, 'coredns', 'kube-system') && serving(lab),
  look: L('When everything loses its names at once, ask whoever gives the names: the pods with k8s-app=kube-dns in kube-system, and their logs.', 'Khi mọi thứ cùng lúc mất tên, hãy hỏi kẻ phát tên: các pod có nhãn k8s-app=kube-dns trong kube-system, và log của chúng.'),
  remedy: L('The Corefile lives in the ConfigMap `coredns`. Correct the word with `kubectl edit configmap coredns -n kube-system`, then restart the deployment.', 'Corefile nằm trong ConfigMap `coredns`. Hãy sửa từ bị sai bằng `kubectl edit configmap coredns -n kube-system`, rồi restart deployment.'),
  find: ['kubectl logs deploy/api --tail=5', 'kubectl get pods -n kube-system -l k8s-app=kube-dns', 'kubectl logs -n kube-system deploy/coredns'],
  fix: ["kubectl get configmap coredns -n kube-system -o yaml | sed 's/foward/forward/' | kubectl apply -f -", 'kubectl rollout restart deploy/coredns -n kube-system', 'kubectl rollout status deploy/coredns -n kube-system', 'sleep 40'],
  lesson: L('DNS is the first dependency of every program and the last one people suspect. The file was wrong long before the pods restarted. Try a change of the Corefile on one replica, and keep the old text next to you.', 'DNS là phụ thuộc đầu tiên của mọi chương trình và là thứ cuối cùng người ta nghi ngờ. File đã sai từ lâu trước khi pod restart. Hãy thử thay đổi Corefile trên một replica, và luôn để sẵn bản cũ bên cạnh.'),
};

export const stuckNamespace: Incident = {
  id: 'stuck-namespace',
  area: 'platform',
  page: L('The namespace `demo` was deleted yesterday and is still Terminating. The pipeline cannot create it again.', 'Namespace `demo` đã bị xoá từ hôm qua mà vẫn Terminating. Pipeline không tạo lại nó được.'),
  causes: [
    L('An object in it has a finalizer whose controller no longer exists.', 'Một đối tượng trong đó có finalizer mà controller của nó không còn tồn tại.'),
    L('A pod in it refuses to stop.', 'Một pod trong đó không chịu dừng.'),
    L('Somebody else creates new objects in it all the time.', 'Có ai đó liên tục tạo đối tượng mới trong đó.'),
    L('The user has no permission to delete it.', 'Người dùng không có quyền xoá nó.'),
  ],
  inject(lab) {
    const { cluster } = lab;
    const { api, now } = cluster;
    // It happened yesterday.
    cluster.now = now - 26 * 3_600_000;
    api.create({ kind: 'Namespace', metadata: { name: 'demo' } });
    api.create({ kind: 'Certificate', metadata: { name: 'demo-tls', namespace: 'demo', finalizers: ['demo-operator.example/cleanup'] }, spec: { secretName: 'demo-tls', dnsNames: ['demo.paperboat.example'], issuerRef: { kind: 'ClusterIssuer', name: 'letsencrypt-prod' } }, status: { notAfter: iso(now + 60 * 86_400_000), conditions: [] } });
    const namespace = api.get('Namespace', 'demo');
    cluster.now += 7_200_000;
    if (namespace) api.delete(namespace);
    cluster.now = now;
    pass(lab, 40);
  },
  fixed: (lab) => lab.cluster.api.get('Namespace', 'demo') === undefined && serving(lab),
  look: L('`kubectl describe namespace demo` tells what is left. `kubectl get all` does not show every kind; certificates, for example, have to be asked for by name.', '`kubectl describe namespace demo` cho biết còn sót gì. `kubectl get all` không hiện mọi loại; chứng chỉ chẳng hạn, phải hỏi đích danh.'),
  remedy: L('Find out who was supposed to clean up, and do that work yourself if it matters. Then take the finalizer off the object with a patch, and the rest follows.', 'Tìm xem lẽ ra ai phải dọn dẹp, và tự làm việc đó nếu nó quan trọng. Sau đó gỡ finalizer khỏi đối tượng bằng một lệnh patch, phần còn lại sẽ tự trôi.'),
  find: ['kubectl get namespaces', 'kubectl describe namespace demo', 'kubectl get certificates -n demo -o yaml'],
  fix: [`kubectl patch certificate demo-tls -n demo --type=merge -p '{"metadata":{"finalizers":null}}'`, 'sleep 10', 'kubectl get namespaces'],
  lesson: L('A finalizer says: wait until I have tidied up. Uninstall an operator before its objects, and nobody is left to do it. Taking the finalizer off skips the tidying, so ask first what it was for.', 'Finalizer có nghĩa là: đợi tôi dọn xong đã. Gỡ operator trước các đối tượng của nó thì không còn ai dọn nữa. Gỡ finalizer là bỏ qua việc dọn dẹp, nên hãy hỏi trước xem nó để làm gì.'),
};

const ROBOT = 'system:serviceaccount:shop:deployer';

export const lockedPipeline: Incident = {
  id: 'locked-pipeline',
  area: 'platform',
  page: L('The pipeline cannot deploy any more: "deployments.apps is forbidden: User system:serviceaccount:shop:deployer cannot patch". People can still deploy by hand.', 'Pipeline không triển khai được nữa: "deployments.apps is forbidden: User system:serviceaccount:shop:deployer cannot patch". Người thì vẫn triển khai bằng tay được.'),
  causes: [
    L('The role binding names a service account in the wrong namespace.', 'Role binding nêu một service account ở sai namespace.'),
    L('The token of the pipeline has expired.', 'Token của pipeline đã hết hạn.'),
    L('The role no longer allows changing deployments.', 'Role không còn cho phép thay đổi deployment.'),
    L('The API server is overloaded.', 'API server bị quá tải.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch rolebinding deployer --type=json -p '[{"op":"replace","path":"/subjects/0/namespace","value":"ci"}]'`);
    pass(lab, 20);
  },
  fixed: (lab) => allowed(lab.cluster, ROBOT, 'patch', 'deployments', 'shop') && !allowed(lab.cluster, ROBOT, 'get', 'secrets', 'shop') && !allowed(lab.cluster, ROBOT, 'patch', 'deployments', 'kube-system') && serving(lab),
  look: L('Forbidden is not Unauthorized: the cluster knows who is asking. `kubectl auth can-i --as=` repeats the question for somebody else. Then follow the chain from subject to binding to role.', 'Forbidden khác Unauthorized: cluster biết ai đang hỏi. `kubectl auth can-i --as=` hỏi lại thay cho người khác. Rồi lần theo chuỗi từ subject tới binding tới role.'),
  remedy: L('Put the namespace in the binding right; ~/shop/k8s/01-rbac.yaml has it. Do not give the pipeline cluster-admin: it works, and it hands the whole cluster to whoever steals the token.', 'Sửa lại namespace trong binding; ~/shop/k8s/01-rbac.yaml có sẵn. Đừng cấp cluster-admin cho pipeline: chạy được đấy, nhưng ai lấy được token thì có cả cluster.'),
  find: [`kubectl auth can-i patch deployments --as=${ROBOT}`, 'kubectl describe role deployer', 'kubectl describe rolebinding deployer'],
  fix: ['kubectl apply -f shop/k8s/01-rbac.yaml', `kubectl auth can-i patch deployments --as=${ROBOT}`, `kubectl auth can-i get secrets --as=${ROBOT}`],
  lesson: L('401 asks who you are, 403 knows it and says no. A binding is only text: it does not check whether its subject exists, so a wrong namespace is accepted without a word.', '401 hỏi bạn là ai, 403 biết bạn là ai và nói không. Binding chỉ là chữ: nó không kiểm tra subject có tồn tại hay không, nên sai namespace vẫn được chấp nhận mà không một lời.'),
};
