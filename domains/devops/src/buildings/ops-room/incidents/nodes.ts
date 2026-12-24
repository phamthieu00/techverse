import { L } from '@techverse/i18n';
import { pass, type OpsLab } from '../../../ops/lab';
import { asSomebody, nodeReady, serving } from '../../../ops/room/checks';
import type { Incident } from './types';

const GIB = 1_073_741_824;
const WORKERS = ['worker-1', 'worker-2', 'worker-3', 'worker-4'];

/** The node that carries the database. */
export const homeOfDatabase = (lab: OpsLab): string => lab.cluster.api.get('Pod', 'postgres-0', 'shop')?.spec.nodeName ?? 'worker-1';

/** Types a line as root on a node. */
export function onNode(lab: OpsLab, name: string, line: string): void {
  const machine = lab.cluster.machines.get(name);
  if (machine) lab.session.runAs(machine.host, 'root', line);
}

const everyDeployment = (lab: OpsLab): boolean => lab.cluster.api.list('Deployment', 'shop').every((entry) => entry.status.availableReplicas >= entry.spec.replicas);
const cordoned = (lab: OpsLab): boolean => lab.cluster.api.list('Node').some((node) => node.spec.unschedulable);

export const kubeletConfig: Incident = {
  id: 'kubelet-config',
  area: 'nodes',
  page: L('One worker is NotReady, and the shop is down. Tonight the kubelets were given a new configuration.', 'Một worker NotReady, và shop đã sập. Tối nay các kubelet vừa được cập nhật cấu hình mới.'),
  causes: [
    L('The kubelet cannot start, because its configuration has a mistake.', 'Kubelet không khởi động được vì cấu hình của nó có lỗi.'),
    L('The machine is switched off.', 'Máy đã bị tắt.'),
    L('The disk of the node is full.', 'Ổ đĩa của node đã đầy.'),
    L('The network of the node is down.', 'Mạng của node đã đứt.'),
  ],
  inject(lab) {
    const name = homeOfDatabase(lab);
    onNode(lab, name, "sed -i 's/cgroupDriver: systemd/cgroupDriver: sytemd/' /var/lib/kubelet/config.yaml");
    onNode(lab, name, 'systemctl restart kubelet');
    pass(lab, 110);
  },
  fixed: (lab) => WORKERS.every((name) => nodeReady(lab, name)) && serving(lab),
  look: L('A node that is NotReady has stopped reporting. Log in to it: `ssh worker-N`, then `systemctl status kubelet` and `journalctl -u kubelet`.', 'Node NotReady là node đã ngừng báo cáo. Hãy đăng nhập vào nó: `ssh worker-N`, rồi `systemctl status kubelet` và `journalctl -u kubelet`.'),
  remedy: L('The journal quotes the word it does not understand. Correct it in /var/lib/kubelet/config.yaml, and start the kubelet again. The other workers have a file to compare with.', 'Journal trích đúng từ mà nó không hiểu. Hãy sửa trong /var/lib/kubelet/config.yaml rồi khởi động lại kubelet. Các worker khác có file để so sánh.'),
  find: ['kubectl get nodes', "NODE=$(kubectl get pod postgres-0 -o jsonpath='{.spec.nodeName}')", 'kubectl describe node $NODE | grep -A 8 Conditions', 'ssh $NODE systemctl status kubelet', 'ssh $NODE sudo journalctl -u kubelet -n 5'],
  fix: ["NODE=$(kubectl get pod postgres-0 -o jsonpath='{.spec.nodeName}')", `ssh $NODE "sudo sed -i 's/sytemd/systemd/' /var/lib/kubelet/config.yaml"`, 'ssh $NODE sudo systemctl restart kubelet', 'sleep 40', 'kubectl get nodes'],
  lesson: L('The containers on that node never stopped. The cluster only lost sight of them, and took them out of every Service. Change nodes one at a time and look at `kubectl get nodes` before the next; a database with a single pod has no second chance.', 'Container trên node đó chưa hề dừng. Cluster chỉ không còn thấy chúng, và rút chúng khỏi mọi Service. Hãy thay đổi từng node một và xem `kubectl get nodes` trước khi sang node kế; database chỉ có một pod thì không có cơ hội thứ hai.'),
};

export const diskPressure: Incident = {
  id: 'disk-pressure',
  area: 'nodes',
  page: L('Pods keep disappearing from worker-3 and turn up as Evicted. Somebody was measuring something there last week.', 'Pod trên worker-3 cứ biến mất rồi hiện ra với trạng thái Evicted. Tuần trước có người đo đạc gì đó ở đấy.'),
  causes: [
    L('The disk of the node is nearly full, so the kubelet evicts pods.', 'Ổ đĩa của node gần đầy, nên kubelet đuổi pod đi.'),
    L('The node has run out of memory.', 'Node đã hết bộ nhớ.'),
    L('The pods exceed their memory limit.', 'Các pod vượt memory limit.'),
    L('Somebody drains the node.', 'Có người đang drain node.'),
  ],
  inject(lab) {
    const machine = lab.cluster.machines.get('worker-3');
    machine?.host.fs.seed({
      '/var/log/trace': { dir: true },
      '/var/log/trace/requests-full.log': { content: 'trace of every request, started 17 December, never stopped\n', size: 31 * GIB, mtime: lab.world.now - 3_600_000 },
      '/var/tmp/heap-2026-12-17.hprof': { content: 'heap dump\n', size: 14 * GIB, mtime: lab.world.now - 7 * 86_400_000 },
    });
    pass(lab, 90);
  },
  fixed: (lab) => lab.cluster.api.get('Node', 'worker-3')?.status.conditions.find((condition) => condition.type === 'DiskPressure')?.status === 'False' && everyDeployment(lab) && serving(lab),
  look: L('`kubectl describe node worker-3` has the conditions. On the node, `df -h` shows how full the disk is, and `sudo du -h -d 2 /var` where it went.', '`kubectl describe node worker-3` có phần Conditions. Trên node, `df -h` cho thấy ổ đầy tới đâu, còn `sudo du -h -d 2 /var` cho biết nó đi đâu mất.'),
  remedy: L('Remove what nobody needs: a trace log and an old heap dump. The pressure goes away by itself; evicted pods stay in the list until somebody deletes them.', 'Xoá những thứ không ai cần: một log trace và một heap dump cũ. Áp lực đĩa sẽ tự hết; các pod bị đuổi vẫn nằm trong danh sách cho tới khi có người xoá.'),
  find: ['kubectl get pods -o wide', 'kubectl describe node worker-3 | grep Pressure', 'ssh worker-3 df -h /', 'ssh worker-3 sudo du -h -d 2 /var'],
  fix: ['ssh worker-3 sudo rm /var/log/trace/requests-full.log /var/tmp/heap-2026-12-17.hprof', 'ssh worker-3 df -h /', 'kubectl delete pods --field-selector=status.phase=Failed', 'sleep 40'],
  lesson: L('The kubelet protects the node before it protects your pods, and starts to evict when a tenth of the disk is left. Things written by hand on a node belong to nobody, so give every debug log an end date.', 'Kubelet bảo vệ node trước khi bảo vệ pod của bạn, và bắt đầu đuổi pod khi đĩa còn một phần mười. Những gì ghi bằng tay lên node thì chẳng thuộc về ai, nên mọi log debug phải có ngày kết thúc.'),
};

export const forgottenCordon: Incident = {
  id: 'forgotten-cordon',
  area: 'nodes',
  page: L('The nodes were patched last night. This morning two pods fell over, and their replacements have been Pending ever since.', 'Đêm qua các node vừa được vá. Sáng nay hai pod bị ngã, và các pod thay thế Pending từ đó tới giờ.'),
  causes: [
    L('All workers are still cordoned after the maintenance.', 'Tất cả worker vẫn bị cordon sau đợt bảo trì.'),
    L('The scheduler is not running.', 'Scheduler không chạy.'),
    L('The workers have no memory left.', 'Các worker đã hết bộ nhớ.'),
    L('The new pods ask for a label that no node has.', 'Pod mới đòi một nhãn mà không node nào có.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl cordon ${WORKERS.join(' ')}`, "kubectl delete pod $(kubectl get pods -l app=web -o name | head -n 1 | cut -d/ -f2) $(kubectl get pods -l app=api -o name | head -n 1 | cut -d/ -f2) --wait=false");
    pass(lab, 90);
  },
  fixed: (lab) => !cordoned(lab) && everyDeployment(lab) && serving(lab),
  look: L('The scheduler counts the nodes and says why it refused each one. `kubectl get nodes` shows the same in a single word.', 'Scheduler đếm từng node và nói vì sao loại nó. `kubectl get nodes` cho thấy điều tương tự chỉ trong một từ.'),
  remedy: L('Allow pods on the workers again with `kubectl uncordon`. It takes several names at once.', 'Cho phép pod vào worker trở lại bằng `kubectl uncordon`. Lệnh này nhận nhiều tên cùng lúc.'),
  find: ['kubectl get pods', 'kubectl describe pods | grep FailedScheduling', 'kubectl get nodes'],
  fix: [`kubectl uncordon ${WORKERS.join(' ')}`, 'sleep 40', 'kubectl get pods'],
  lesson: L('A cordon hurts nobody until the next pod needs a place, which can be days later. Maintenance ends with uncordon and with one look at `kubectl get nodes`, not with the last reboot.', 'Cordon không làm hại ai cho tới khi có pod mới cần chỗ, có thể là nhiều ngày sau. Bảo trì kết thúc bằng uncordon và một lần nhìn `kubectl get nodes`, chứ không phải bằng lần khởi động lại cuối cùng.'),
};

export const stuckDrain: Incident = {
  id: 'stuck-drain',
  area: 'nodes',
  page: L('The disk of worker-2 will be replaced in half an hour, but `kubectl drain worker-2` never gets to the end. Empty the node, and keep the shop running.', 'Nửa giờ nữa ổ đĩa của worker-2 sẽ được thay, nhưng `kubectl drain worker-2` không bao giờ chạy xong. Hãy dọn trống node này, và giữ cho shop vẫn chạy.'),
  causes: [
    L('A disruption budget asks for as many pods as there are, so none may leave.', 'Một disruption budget đòi số pod bằng đúng số đang có, nên không pod nào được rời đi.'),
    L('The other nodes have no room for the pods.', 'Các node khác không còn chỗ cho các pod.'),
    L('A pod has a finalizer that nobody removes.', 'Một pod có finalizer mà không ai gỡ.'),
    L('The kubelet of worker-2 no longer answers.', 'Kubelet của worker-2 không còn trả lời.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch pdb api -p '{"spec":{"minAvailable":3}}'`, 'kubectl cordon worker-1 worker-3 worker-4', "kubectl delete pod $(kubectl get pods -l app=api -o name | head -n 1 | cut -d/ -f2)");
    pass(lab, 20);
    asSomebody(lab, 'kubectl uncordon worker-1 worker-3 worker-4', 'kubectl cordon worker-2');
    pass(lab, 40);
  },
  fixed(lab) {
    const { api } = lab.cluster;
    const left = lab.cluster.podsOn('worker-2').filter((pod) => pod.metadata.ownerReferences?.[0]?.kind !== 'DaemonSet' && pod.status.phase === 'Running');
    return api.get('Node', 'worker-2')?.spec.unschedulable === true && left.length === 0 && api.get('PodDisruptionBudget', 'api', 'shop') !== undefined && everyDeployment(lab) && serving(lab);
  },
  look: L('Try the drain with `--ignore-daemonsets --delete-emptydir-data --timeout=30s` and read who says no. Then look at `kubectl get pdb`: how many disruptions are allowed?', 'Thử drain với `--ignore-daemonsets --delete-emptydir-data --timeout=30s` và đọc xem ai nói không. Rồi xem `kubectl get pdb`: đang cho phép bao nhiêu lần gián đoạn?'),
  remedy: L('Three of three leaves no room. The file in ~/shop/k8s says 2; bring the live budget back to that, or run more replicas. Deleting the budget or forcing the pods out would work too, and would take the protection away.', 'Ba trên ba thì không còn khoảng trống nào. File trong ~/shop/k8s ghi là 2; hãy đưa budget đang chạy về mức đó, hoặc chạy thêm replica. Xoá budget hay ép pod ra cũng xong việc, nhưng sẽ mất luôn lớp bảo vệ.'),
  find: ['kubectl drain worker-2 --ignore-daemonsets --delete-emptydir-data --timeout=30s', 'kubectl get pdb', 'kubectl diff -f shop/k8s/api.yaml'],
  fix: ['kubectl apply -f shop/k8s/api.yaml', 'kubectl drain worker-2 --ignore-daemonsets --delete-emptydir-data', 'kubectl get pods -o wide', 'sleep 30'],
  lesson: L('A budget is a promise to your customers, and a drain keeps it even when that takes forever. It needs a gap between the replicas you run and the ones you insist on: with minAvailable equal to replicas, no node can ever be maintained.', 'Budget là lời hứa với khách hàng, và drain giữ lời hứa đó dù phải chờ mãi mãi. Cần có khoảng cách giữa số replica đang chạy và số bạn đòi hỏi: nếu minAvailable bằng replicas thì không node nào bảo trì được.'),
};
