import { L } from '@techverse/i18n';
import type { OpsLab } from '../../../ops/lab';
import { did, nodeReady, serving } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench } from './lab';

const NODE = 'worker-2';
const PKI = '/etc/kubernetes/pki/etcd';

const cordoned = (lab: OpsLab, name: string): boolean => lab.cluster.api.get('Node', name)?.spec.unschedulable === true;
/** Pods on a machine that could live elsewhere. */
const guests = (lab: OpsLab, name: string) => lab.cluster.api.list('Pod').filter((pod) => pod.spec.nodeName === name && pod.status.phase === 'Running' && !pod.metadata.ownerReferences?.some((owner) => owner.kind === 'DaemonSet' || owner.kind === 'Node'));

export const nodeCare = bench({
  id: 'node-care',
  brief: L(
    'The machine `worker-2` needs maintenance during business hours. Empty it, work on it, and bring it back, and let no customer notice. After that, a look at what keeps the cluster itself alive.',
    'Máy `worker-2` cần bảo trì ngay trong giờ làm việc. Hãy dồn hết pod khỏi nó, làm việc trên máy, rồi đưa nó trở lại, và đừng để khách nào nhận ra. Sau đó, xem qua những thứ giữ cho chính cluster sống.',
  ),
  handover: L('The machine is healthy again but still closed for new pods. Bring it back, then look after the heart of the cluster.', 'Máy đã khoẻ lại nhưng vẫn đang đóng cửa với pod mới. Hãy đưa nó trở lại, rồi chăm sóc trái tim của cluster.'),
  debrief: L(
    'Drain asks every PodDisruptionBudget before it moves a pod: that is why nobody noticed. And with the snapshot in your hands, even three lost control planes would be a bad day and not the end.',
    'Drain hỏi từng PodDisruptionBudget trước khi dời pod: vì thế không ai nhận ra gì. Và với bản snapshot trong tay, mất cả ba control plane cũng chỉ là một ngày tồi tệ, không phải dấu chấm hết.',
  ),
  objectives: [
    step(
      'learn',
      'describe',
      L('What runs on `worker-2`, and how full is it?', 'Trên `worker-2` có gì đang chạy, và nó đầy tới đâu?'),
      L('`kubectl describe node worker-2` shows conditions, all pods, and the sum of what they have asked for.', '`kubectl describe node worker-2` cho xem các condition, mọi pod, và tổng tài nguyên chúng đã xin.'),
      [`kubectl describe node ${NODE}`, `kubectl get pods -A -o wide --field-selector spec.nodeName=${NODE}`],
      (lab) => did(lab, `describe:Node//${NODE}`),
    ),
    step(
      'learn',
      'inside',
      L('Look at the machine from the inside: the log of its kubelet, and its containers', 'Nhìn máy từ bên trong: log của kubelet, và các container của nó'),
      L('`ssh worker-2`, then `sudo journalctl -u kubelet -n 20` and `sudo crictl ps`. This works even when the API server does not. `exit` brings you back.', '`ssh worker-2`, rồi `sudo journalctl -u kubelet -n 20` và `sudo crictl ps`. Cách này dùng được cả khi API server không hoạt động. `exit` đưa bạn trở lại.'),
      [`ssh ${NODE}`, 'systemctl status kubelet', 'sudo journalctl -u kubelet -n 20', 'sudo crictl ps', 'df -h', 'exit'],
      (lab) => did(lab, `journal:${NODE}:*`) && did(lab, `crictl:ps:${NODE}`),
    ),
    step(
      'practice',
      'drain',
      L('Empty `worker-2` and keep new pods away, while the shop goes on selling', 'Dồn hết pod khỏi `worker-2` và ngăn pod mới vào, trong khi shop vẫn bán hàng'),
      L('`kubectl drain worker-2 --ignore-daemonsets --delete-emptydir-data`. It cordons the node first and then evicts the pods one by one. DaemonSet pods stay: they belong to the machine.', '`kubectl drain worker-2 --ignore-daemonsets --delete-emptydir-data`. Nó cordon node trước, rồi evict từng pod một. Pod của DaemonSet ở lại: chúng thuộc về máy.'),
      [`kubectl drain ${NODE} --ignore-daemonsets --delete-emptydir-data`, 'kubectl get nodes', `kubectl get pods -A -o wide --field-selector spec.nodeName=${NODE}`],
      (lab) => cordoned(lab, NODE) && guests(lab, NODE).length === 0,
    ),
    step(
      'practice',
      'restart',
      L('Do the maintenance: restart the kubelet on `worker-2`, and see that the node is Ready', 'Làm bảo trì: khởi động lại kubelet trên `worker-2`, và xem node đã Ready chưa'),
      L('`ssh worker-2 sudo systemctl restart kubelet`. The containers go on running meanwhile: the kubelet looks after them, it does not contain them.', '`ssh worker-2 sudo systemctl restart kubelet`. Trong lúc đó container vẫn chạy: kubelet trông nom chúng chứ không chứa chúng.'),
      [`ssh ${NODE} sudo systemctl restart kubelet`, `ssh ${NODE} systemctl is-active kubelet`, 'sleep 10', 'kubectl get nodes'],
      (lab) => did(lab, `systemctl:restart:${NODE}:kubelet`, `systemctl:start:${NODE}:kubelet`) && nodeReady(lab, NODE),
    ),
    step(
      'build',
      'back',
      L('Open `worker-2` for pods again', 'Mở lại `worker-2` cho pod'),
      L('`kubectl uncordon worker-2`. Nothing moves back by itself: the node fills with the next rollout.', '`kubectl uncordon worker-2`. Không có gì tự quay lại: node sẽ đầy dần theo những lần rollout sau.'),
      [`kubectl uncordon ${NODE}`, 'kubectl get nodes'],
      (lab) => !cordoned(lab, NODE) && nodeReady(lab, NODE) && serving(lab),
    ),
    step(
      'build',
      'snapshot',
      L('Save the memory of the cluster: take a snapshot of etcd on `cp-1`', 'Lưu lại trí nhớ của cluster: chụp snapshot etcd trên `cp-1`'),
      L(`etcd wants to know who asks: \`sudo etcdctl --cacert=${PKI}/ca.crt --cert=${PKI}/server.crt --key=${PKI}/server.key snapshot save /var/backups/etcd.db\`. Check it with \`snapshot status\`, and in real life store it on another machine.`, `etcd muốn biết ai đang hỏi: \`sudo etcdctl --cacert=${PKI}/ca.crt --cert=${PKI}/server.crt --key=${PKI}/server.key snapshot save /var/backups/etcd.db\`. Kiểm tra bằng \`snapshot status\`, và ngoài đời thật hãy cất nó ở máy khác.`),
      ['ssh cp-1', `sudo etcdctl --cacert=${PKI}/ca.crt --cert=${PKI}/server.crt --key=${PKI}/server.key snapshot save /var/backups/etcd.db`, 'sudo etcdctl snapshot status /var/backups/etcd.db'],
      (lab) => did(lab, 'etcd:snapshot'),
      { once: true },
    ),
    step(
      'build',
      'certs',
      L('When do the certificates of the control plane run out?', 'Chứng chỉ của control plane hết hạn khi nào?'),
      L('`sudo kubeadm certs check-expiration` on a cp machine. They last a year and are renewed with every upgrade; clusters that nobody upgrades stop on their birthday.', '`sudo kubeadm certs check-expiration` trên một máy cp. Chúng dùng được một năm và được gia hạn mỗi lần nâng cấp; cluster không ai nâng cấp sẽ dừng đúng ngày sinh nhật.'),
      ['sudo kubeadm certs check-expiration', 'exit'],
      (lab) => ['cp-1', 'cp-2', 'cp-3'].some((name) => did(lab, `certs:${name}:check-expiration`)),
      { once: true },
    ),
    step(
      'build',
      'reserve',
      L('Reserve `worker-4` for reports: label it `pool=reports`, and keep all other new pods away with a taint', 'Dành riêng `worker-4` cho báo cáo: gắn label `pool=reports`, và dùng taint ngăn mọi pod mới khác'),
      L('`kubectl label node` attracts pods that ask for it, `kubectl taint node worker-4 dedicated=reports:NoSchedule` keeps out those that do not tolerate it. You need both: one is a sign, the other a fence.', '`kubectl label node` thu hút pod nào yêu cầu nó, `kubectl taint node worker-4 dedicated=reports:NoSchedule` chặn pod nào không có toleration. Cần cả hai: một cái là biển chỉ dẫn, cái kia là hàng rào.'),
      ['kubectl label node worker-4 pool=reports', 'kubectl taint node worker-4 dedicated=reports:NoSchedule', 'kubectl describe node worker-4'],
      (lab) => {
        const node = lab.cluster.api.get('Node', 'worker-4');
        return node?.metadata.labels?.pool === 'reports' && node.spec.taints?.some((taint) => taint.effect === 'NoSchedule' && taint.value === 'reports') === true;
      },
    ),
  ],
});
