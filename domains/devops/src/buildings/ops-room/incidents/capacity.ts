import { L } from '@techverse/i18n';
import { cpuM } from '../../../ops/cluster/units';
import { pass, type OpsLab } from '../../../ops/lab';
import { asSomebody, deployment, rolledOut, serving } from '../../../ops/room/checks';
import type { Incident } from './types';

/** Sixteen times the usual visitors: more than three api pods can answer. */
export function rush(lab: OpsLab, times = 16): void {
  const { traffic } = lab.cluster;
  if (traffic) lab.cluster.traffic = { ...traffic, journeys: traffic.journeys.map((journey) => ({ ...journey, rps: journey.rps * times })) };
}
const replicas = (lab: OpsLab): number => deployment(lab, 'api')?.status.availableReplicas ?? 0;

export const quota: Incident = {
  id: 'quota',
  area: 'capacity',
  page: L('The sale has begun, visitors are pouring in, and every sixth checkout fails. The autoscaler wants eight pods, there are three.', 'Đợt khuyến mãi đã bắt đầu, khách đổ vào, và cứ sáu lượt thanh toán thì một lượt lỗi. Autoscaler muốn tám pod, hiện chỉ có ba.'),
  causes: [
    L('The quota of the namespace does not allow another pod.', 'Quota của namespace không cho thêm pod nào nữa.'),
    L('The metrics server is down, so the autoscaler is blind.', 'metrics-server đã sập nên autoscaler không thấy gì.'),
    L('The nodes have no CPU left.', 'Các node đã hết CPU.'),
    L('The autoscaler has reached its maximum.', 'Autoscaler đã chạm mức tối đa.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch resourcequota shop-quota -p '{"spec":{"hard":{"requests.cpu":"2200m"}}}'`);
    rush(lab);
    pass(lab, 100);
  },
  fixed: (lab) => replicas(lab) >= 6 && serving(lab),
  look: L('Between the autoscaler and the pods stands the ReplicaSet. If it is asked for eight and has three, its events say who refused.', 'Giữa autoscaler và các pod là ReplicaSet. Nếu nó được yêu cầu tám mà chỉ có ba, event của nó cho biết ai đã từ chối.'),
  remedy: L('Compare `kubectl describe quota` with what eight pods ask for: 250m each, on top of the rest. The value in ~/shop/k8s/00-namespace.yaml was enough for a sale.', 'So `kubectl describe quota` với những gì tám pod cần: mỗi pod 250m, cộng với phần còn lại. Giá trị trong ~/shop/k8s/00-namespace.yaml đủ cho một đợt khuyến mãi.'),
  find: ['kubectl get hpa', 'kubectl get deploy api', "kubectl describe rs -l app=api | grep -i quota | tail -n 2", 'kubectl describe quota shop-quota'],
  fix: ['kubectl apply -f shop/k8s/00-namespace.yaml', 'kubectl rollout status deploy/api', 'sleep 30', 'kubectl get hpa'],
  lesson: L('A quota refuses pods without a sound: the deployment looks fine, and only the ReplicaSet complains. Before a sale, add up maxReplicas times the requests of every deployment and hold the sum against the quota.', 'Quota từ chối pod mà không gây tiếng động: deployment trông vẫn ổn, chỉ ReplicaSet lên tiếng. Trước một đợt khuyến mãi, hãy cộng maxReplicas nhân requests của mọi deployment rồi so với quota.'),
};

export const blindScaler: Incident = {
  id: 'blind-scaler',
  area: 'capacity',
  page: L('Many more visitors than usual, and /api answers 504 again and again. The autoscaler has not added a single pod.', 'Khách đông hơn hẳn mọi khi, và /api liên tục trả 504. Autoscaler chưa thêm pod nào.'),
  causes: [
    L('The metrics server is not running, so the autoscaler has no numbers.', 'metrics-server không chạy, nên autoscaler không có số liệu.'),
    L('The quota of the namespace is used up.', 'Quota của namespace đã dùng hết.'),
    L('The autoscaler points at another deployment.', 'Autoscaler trỏ tới một deployment khác.'),
    L('The pods have no CPU request to compare with.', 'Các pod không có CPU request để so sánh.'),
  ],
  inject(lab) {
    asSomebody(lab, 'kubectl scale deploy metrics-server -n kube-system --replicas=0');
    pass(lab, 20);
    rush(lab);
    pass(lab, 90);
  },
  fixed: (lab) => lab.cluster.metricsUp() && replicas(lab) >= 6 && serving(lab),
  look: L('`kubectl get hpa` shows an unknown where a percentage should be, and `kubectl top pods` fails as well. Both ask the same source.', '`kubectl get hpa` hiện unknown ở chỗ đáng lẽ là phần trăm, và `kubectl top pods` cũng hỏng. Cả hai đều hỏi cùng một nguồn.'),
  remedy: L('Bring the metrics server in kube-system back. If customers cannot wait, scale the api by hand first: without numbers the autoscaler does not interfere.', 'Đưa metrics-server ở kube-system trở lại. Nếu khách không thể đợi, hãy scale api bằng tay trước: khi không có số liệu, autoscaler không can thiệp.'),
  find: ['kubectl get hpa', 'kubectl top pods', 'kubectl describe hpa api', 'kubectl get deploy -n kube-system'],
  fix: ['kubectl scale deploy api --replicas=8', 'kubectl scale deploy metrics-server -n kube-system --replicas=1', 'kubectl rollout status deploy/api', 'sleep 30', 'kubectl get hpa'],
  lesson: L('An autoscaler without metrics does the safe thing: nothing. Watch the parts that the automation stands on, not only the automation, and keep the manual command at hand.', 'Autoscaler không có số liệu sẽ làm điều an toàn nhất: không làm gì. Hãy giám sát cả những phần mà hệ tự động dựa vào, đừng chỉ giám sát hệ tự động, và luôn sẵn lệnh làm bằng tay.'),
};

export const throttled: Incident = {
  id: 'throttled',
  area: 'capacity',
  page: L('Somebody saved CPU: since then /api is slow and times out now and then, although the nodes are nearly idle.', 'Có người vừa tiết kiệm CPU: từ đó /api chậm và thỉnh thoảng hết thời gian chờ, dù các node gần như rảnh rỗi.'),
  causes: [
    L('The CPU limit of the api is lower than what it needs, so it is throttled.', 'CPU limit của api thấp hơn mức nó cần, nên nó bị bóp lại.'),
    L('The nodes are out of CPU.', 'Các node đã hết CPU.'),
    L('The database is slow.', 'Database chạy chậm.'),
    L('The api runs into its memory limit.', 'api chạm memory limit.'),
  ],
  inject(lab) {
    asSomebody(lab, 'kubectl set resources deploy/api --requests=cpu=30m --limits=cpu=30m');
    pass(lab, 220);
  },
  fixed: (lab) => cpuM(deployment(lab, 'api')?.spec.template.spec.containers[0].resources?.limits?.cpu ?? '1') >= 150 && rolledOut(lab, 'api') && serving(lab),
  look: L('Hold `kubectl top pods` against the limits in the deployment. Usage that sits exactly at the limit is not a coincidence.', 'So `kubectl top pods` với limit trong deployment. Mức dùng nằm đúng bằng limit không phải là tình cờ.'),
  remedy: L('Give the api its old resources back: 250m requested, 1 as the limit. `kubectl diff -f shop/k8s/api.yaml` shows what was changed.', 'Trả lại tài nguyên cũ cho api: request 250m, limit 1. `kubectl diff -f shop/k8s/api.yaml` cho thấy đã đổi gì.'),
  find: ['kubectl top pods -l app=api', 'kubectl top nodes', 'kubectl get hpa', 'kubectl diff -f shop/k8s/api.yaml'],
  fix: ['kubectl set resources deploy/api --requests=cpu=250m --limits=cpu=1', 'kubectl rollout status deploy/api', 'sleep 20'],
  lesson: L('Too much memory gets a program killed, too much CPU only makes it wait. Throttling leaves no event and no restart, so it is found by comparing usage with the limit, or not at all.', 'Dùng quá bộ nhớ thì chương trình bị giết, dùng quá CPU thì chỉ phải chờ. Bị bóp CPU không để lại event hay lần restart nào, nên chỉ tìm ra được khi so mức dùng với limit.'),
};

export const nowhereToRun: Incident = {
  id: 'nowhere-to-run',
  area: 'capacity',
  page: L('The new release of the worker has been pending for ten minutes. Order confirmations still go out, but the team is waiting.', 'Bản phát hành mới của worker đã Pending mười phút. Thư xác nhận đơn vẫn được gửi, nhưng cả đội đang chờ.'),
  causes: [
    L('The pod asks for nodes with a label that no node has.', 'Pod đòi node có một nhãn mà không node nào có.'),
    L('The cluster has no CPU left.', 'Cluster đã hết CPU.'),
    L('The scheduler is not running.', 'Scheduler không chạy.'),
    L('A volume of the pod cannot be bound.', 'Một volume của pod không bind được.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch deploy worker -p '{"spec":{"template":{"spec":{"nodeSelector":{"disktype":"nvme"}}}}}'`);
    pass(lab, 100);
  },
  fixed: (lab) => rolledOut(lab, 'worker') && serving(lab),
  look: L('Pending means that no node was chosen. The scheduler explains in the events why each node was refused, and counts them.', 'Pending nghĩa là chưa chọn được node nào. Scheduler giải thích trong event vì sao từng node bị loại, và có đếm số lượng.'),
  remedy: L('Hold the nodeSelector against `kubectl get nodes --show-labels`: the disks here are called ssd. Correct it, or roll back.', 'So nodeSelector với `kubectl get nodes --show-labels`: đĩa ở đây được gọi là ssd. Hãy sửa lại, hoặc rollback.'),
  find: ['kubectl get pods -l app=worker', 'kubectl describe pods -l app=worker | grep FailedScheduling', 'kubectl get nodes -L disktype'],
  fix: [`kubectl patch deploy worker -p '{"spec":{"template":{"spec":{"nodeSelector":{"disktype":"ssd"}}}}}'`, 'kubectl rollout status deploy/worker', 'sleep 20'],
  lesson: L('Read the message of the scheduler as a sum: seven nodes, three with a taint, four without the label. When the numbers add up to all nodes, waiting will not help; something has to change.', 'Hãy đọc thông báo của scheduler như một phép cộng: bảy node, ba node có taint, bốn node thiếu nhãn. Khi tổng bằng đúng số node thì chờ thêm vô ích; phải có gì đó thay đổi.'),
};
