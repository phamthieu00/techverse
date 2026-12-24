import { L } from '@techverse/i18n';
import { did, fileOf, looked, SHOP } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench } from './lab';

const CONTROL_PLANE = ['etcd', 'kube-apiserver', 'kube-scheduler', 'kube-controller-manager'];

export const clusterTour = bench({
  id: 'cluster-tour',
  brief: L(
    'You are the new operator of Paperboat. Nothing is broken today, so take the time to walk through the whole cluster: the machines, the parts that steer it, and the way of a request from the front door to a pod.',
    'Bạn là người vận hành mới của Paperboat. Hôm nay không có gì hỏng, nên hãy thong thả đi một vòng quanh cả cluster: các máy, những bộ phận điều khiển nó, và đường đi của một request từ cửa trước tới pod.',
  ),
  handover: L('You know your way around. Now let the tools collect the answers for you.', 'Bạn đã thuộc đường. Giờ hãy để công cụ gom câu trả lời giúp bạn.'),
  debrief: L(
    'Three machines decide, four machines work, and everything they know lies in etcd. Remember the order Ingress, Service, EndpointSlice, Pod: when something is unreachable, you will walk it again, step by step.',
    'Ba máy ra quyết định, bốn máy làm việc, và mọi điều chúng biết nằm trong etcd. Hãy nhớ thứ tự Ingress, Service, EndpointSlice, Pod: khi có thứ gì không truy cập được, bạn sẽ lại đi đúng con đường này, từng bước một.',
  ),
  objectives: [
    step(
      'learn',
      'contexts',
      L('Which cluster does kubectl talk to, and in which namespace? Look at your contexts', 'kubectl đang nói chuyện với cluster nào, trong namespace nào? Hãy xem các context'),
      L('A context is a cluster, a user and a namespace under one name. The star marks the one in use. Check it before anything dangerous.', 'Context gồm một cluster, một user và một namespace dưới cùng một tên. Dấu sao đánh dấu cái đang dùng. Hãy kiểm tra nó trước mọi việc nguy hiểm.'),
      ['kubectl config get-contexts', 'kubectl cluster-info'],
      (lab) => did(lab, 'kubectl:config'),
    ),
    step(
      'learn',
      'nodes',
      L('List the machines with their roles and addresses', 'Liệt kê các máy kèm vai trò và địa chỉ'),
      L('`-o wide` adds columns to any `get`.', '`-o wide` thêm cột cho mọi lệnh `get`.'),
      ['kubectl get nodes -o wide'],
      (lab) => looked(lab, 'Node', ''),
    ),
    step(
      'learn',
      'brain',
      L('Find the four parts of the control plane, and describe one of them', 'Tìm bốn bộ phận của control plane, rồi describe một trong số đó'),
      L('They run as pods in the namespace kube-system: etcd, kube-apiserver, kube-scheduler and kube-controller-manager, one of each on every cp machine.', 'Chúng chạy dưới dạng pod trong namespace kube-system: etcd, kube-apiserver, kube-scheduler và kube-controller-manager, mỗi máy cp có đủ một bộ.'),
      ['kubectl get pods -n kube-system -o wide', 'kubectl describe pod kube-apiserver-cp-1 -n kube-system'],
      (lab) => did(lab, ...CONTROL_PLANE.map((name) => `describe:Pod/kube-system/${name}*`)),
    ),
    step(
      'learn',
      'rooms',
      L('See what else lives here: all namespaces, and all pods in them', 'Xem còn những gì ở đây: mọi namespace, và mọi pod trong đó'),
      L('`-A` asks every namespace at once. Look out for the network, storage, monitoring and certificate parts: Kubernetes itself brings none of them.', '`-A` hỏi mọi namespace cùng lúc. Hãy để ý các phần mạng, lưu trữ, giám sát và chứng chỉ: bản thân Kubernetes không kèm sẵn thứ nào.'),
      ['kubectl get namespaces', 'kubectl get pods -A'],
      (lab) => looked(lab, 'Namespace', '') && did(lab, 'look:Pod:*'),
    ),
    step(
      'learn',
      'request',
      L('Follow a request into the shop: the Ingress, the Services, and the EndpointSlices behind them', 'Đi theo một request vào shop: Ingress, các Service, rồi các EndpointSlice đằng sau'),
      L('The Ingress chooses a Service by host and path. The Service has a fixed address, and its EndpointSlice lists the pods behind it. Of these, `kubectl describe svc api` names only the ones that are ready.', 'Ingress chọn Service theo host và path. Service có địa chỉ cố định, còn EndpointSlice của nó liệt kê các pod đứng sau. Trong số đó, `kubectl describe svc api` chỉ nêu những pod đang sẵn sàng.'),
      ['kubectl describe ingress shop', 'kubectl get services', 'kubectl get endpointslices'],
      (lab) => looked(lab, 'Ingress') && looked(lab, 'Service') && looked(lab, 'EndpointSlice'),
    ),
    step(
      'learn',
      'family',
      L('See who made the api pods: the Deployment, its ReplicaSets, and the pods', 'Xem ai tạo ra các pod api: Deployment, các ReplicaSet của nó, và các pod'),
      L('One `get` takes several kinds, separated by commas, and `-l app=api` keeps to one program. The old ReplicaSets with 0 pods are what a rollback goes back to.', 'Một lệnh `get` nhận nhiều loại, cách nhau bằng dấu phẩy, và `-l app=api` chỉ giữ một chương trình. Những ReplicaSet cũ có 0 pod chính là nơi rollback quay về.'),
      ['kubectl get deployment,replicaset,pod -l app=api', 'kubectl describe deployment api'],
      (lab) => looked(lab, 'ReplicaSet') && looked(lab, 'Deployment'),
    ),
    step(
      'learn',
      'listen',
      L('Read the log of an api pod, and run a command inside it', 'Đọc log của một pod api, và chạy một lệnh bên trong nó'),
      L('`deploy/api` picks a pod for you. After `--` comes the command for the container; `exec -it … -- sh` gives you a whole shell, `exit` leads out.', '`deploy/api` tự chọn một pod cho bạn. Sau `--` là lệnh dành cho container; `exec -it … -- sh` cho cả một shell, `exit` để thoát ra.'),
      ['kubectl logs deploy/api --tail=5', 'kubectl exec deploy/api -- ls -l'],
      (lab) => did(lab, `logs:${SHOP}/api-*`) && did(lab, `exec:${SHOP}/api-*`),
    ),
    step(
      'learn',
      'manual',
      L('Ask the cluster itself what `strategy` in a Deployment means', 'Hỏi chính cluster xem `strategy` trong Deployment nghĩa là gì'),
      L('`kubectl explain` has the manual of every field: `kubectl explain deployment.spec.strategy`. `kubectl api-resources` lists all kinds and their short names.', '`kubectl explain` có hướng dẫn cho từng trường: `kubectl explain deployment.spec.strategy`. `kubectl api-resources` liệt kê mọi loại cùng tên viết tắt.'),
      ['kubectl api-resources', 'kubectl explain deployment.spec.strategy'],
      (lab) => did(lab, 'kubectl:explain'),
    ),
    step(
      'learn',
      'usage',
      L('Which machine works hardest, and which pod?', 'Máy nào làm việc nặng nhất, và pod nào?'),
      L('`kubectl top nodes` and `kubectl top pods`. The numbers come from the metrics-server; the autoscaler reads the same ones.', '`kubectl top nodes` và `kubectl top pods`. Số liệu đến từ metrics-server; bộ autoscaler cũng đọc đúng các số này.'),
      ['kubectl top nodes', 'kubectl top pods -A --sort-by=memory'],
      (lab) => did(lab, 'kubectl:top'),
    ),
    step(
      'practice',
      'images',
      L('Write every image that runs in the shop into ~/images.txt, each one once', 'Ghi mọi image đang chạy trong shop vào ~/images.txt, mỗi cái một lần'),
      L('`-o jsonpath` picks fields out of the answer, and `{range .items[*]}…{"\\n"}{end}` makes one line for each pod. Then `sort | uniq`.', '`-o jsonpath` nhặt từng trường trong câu trả lời, và `{range .items[*]}…{"\\n"}{end}` tạo một dòng cho mỗi pod. Rồi `sort | uniq`.'),
      [`kubectl get pods -o jsonpath='{range .items[*]}{.spec.containers[0].image}{"\\n"}{end}' | sort | uniq > images.txt`, 'cat images.txt'],
      (lab) => {
        const lines = fileOf(lab, 'images.txt').split('\n').map((line) => line.trim()).filter(Boolean);
        const wanted = new Set(lab.cluster.api.list('Pod', SHOP).filter((pod) => pod.status.phase === 'Running').flatMap((pod) => pod.spec.containers.map((container) => container.image)));
        return lines.length > 0 && new Set(lines).size === lines.length && [...wanted].every((image) => lines.includes(image));
      },
    ),
    step(
      'practice',
      'staging',
      L('Switch to the staging context, see which api version runs there, and switch back to production', 'Chuyển sang context staging, xem ở đó chạy phiên bản api nào, rồi quay lại production'),
      L('`kubectl config use-context NAME` switches. For a single question, `-n staging` is safer: nothing stays switched.', '`kubectl config use-context TÊN` để chuyển. Nếu chỉ hỏi một câu, `-n staging` an toàn hơn: không có gì bị chuyển sang và để quên.'),
      ['kubectl config use-context staging', 'kubectl get deployments -o wide', 'kubectl config use-context production'],
      (lab) => looked(lab, 'Deployment', 'staging') && /^current-context: production$/m.test(fileOf(lab, '.kube/config')),
    ),
  ],
});
