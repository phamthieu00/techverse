import { L } from '@techverse/i18n';
import { pass } from '../../../ops/lab';
import { database, deployment, did, envOf, ordersIn, podsOf, rolledOut, serving, tagOf } from '../../../ops/room/checks';
import { OPS_PHASES, step, type OpsJob } from '../../../ops/room/job';
import { blindScaler, quota, rush } from '../incidents/capacity';
import { halfRotation } from '../incidents/config';
import { policyLabel, targetPort } from '../incidents/network';
import { diskPressure, kubeletConfig } from '../incidents/nodes';
import { brokenDns, deadScheduler } from '../incidents/platform';
import { memoryLeak } from '../incidents/release';
import { failedBackup, lostOrders } from '../incidents/storage';
import type { Incident } from '../incidents/types';
import { onCall, pageSteps, shift } from './shift';

const IMAGE = 'registry.paperboat.example/shop/api';
const NEXT = '1.9.2';
const FILE = '/home/ops/shop/k8s/api.yaml';

/** A release that looks perfect for twenty minutes, and the version that puts it right. */
export const fridayRelease: OpsJob = {
  id: 'friday-release',
  scored: true,
  phases: OPS_PHASES,
  brief: L(
    'Friday afternoon. The new api went out without a complaint, everybody has gone home, and now the pager rings. Find out what is wrong with the version, and get the customers out of it.',
    'Chiều thứ Sáu. api mới đã lên mà không ai phàn nàn, mọi người đã về nhà, và giờ pager reo. Hãy tìm xem phiên bản này hỏng ở đâu, và đưa khách hàng ra khỏi đó.',
  ),
  handover: L(
    'The developers have found the leak and built api 1.9.2. It must be out before the weekend, because the old version cannot take the new orders. Like every 1.9, it wants CHECKOUT_TIMEOUT_MS. No customer may notice the release.',
    'Lập trình viên đã tìm ra chỗ rò rỉ và build api 1.9.2. Nó phải lên trước cuối tuần, vì bản cũ không nhận được loại đơn mới. Như mọi bản 1.9, nó cần CHECKOUT_TIMEOUT_MS. Không khách nào được nhận ra lần phát hành này.',
  ),
  debrief: L(
    'Back, then forward: the rollback bought the time in which the repair could be done in peace. And this time you looked at the memory after the release, when a leak shows, not only at the green ticks during it.',
    'Lùi, rồi tiến: rollback mua thời gian để việc sửa được làm trong yên ổn. Và lần này bạn đã xem bộ nhớ sau khi phát hành, lúc rò rỉ mới lộ ra, chứ không chỉ nhìn các dấu tích xanh trong lúc phát hành.',
  ),
  start: () => onCall(memoryLeak),
  objectives: [
    ...pageSteps('page-1', memoryLeak),
    step(
      'build',
      'in-the-file',
      L(`Bring ~/shop/k8s/api.yaml up to date: image \`${NEXT}\`, and \`CHECKOUT_TIMEOUT_MS\` in the ConfigMap`, `Cập nhật ~/shop/k8s/api.yaml: image \`${NEXT}\`, và \`CHECKOUT_TIMEOUT_MS\` trong ConfigMap`),
      L('What is only in the cluster is gone after the next `kubectl apply`. Edit the file with `nano` or `sed`; `kubectl diff -f` shows what it would change.', 'Thứ chỉ có trong cluster sẽ mất sau lần `kubectl apply` kế tiếp. Hãy sửa file bằng `nano` hoặc `sed`; `kubectl diff -f` cho thấy nó sẽ đổi gì.'),
      [`sed -i 's/api:1.8.2/api:${NEXT}/' shop/k8s/api.yaml`, `sed -i 's/^  LOG_LEVEL: info/  LOG_LEVEL: info\\n  CHECKOUT_TIMEOUT_MS: "3000"/' shop/k8s/api.yaml`, 'kubectl diff -f shop/k8s/api.yaml'],
      ({ bastion }) => bastion.fs.exists(FILE) && bastion.fs.read(FILE).includes(`${IMAGE}:${NEXT}`) && /CHECKOUT_TIMEOUT_MS:?/.test(bastion.fs.read(FILE)),
    ),
    step(
      'build',
      'rolled-out',
      L(`Roll out api ${NEXT} until every pod runs it, with the setting in place`, `Rollout api ${NEXT} cho tới khi mọi pod đều chạy nó, và có đủ thiết lập`),
      L('Apply the file: the ConfigMap comes first in it, so the new pods find the setting when they start. Then wait with `kubectl rollout status`.', 'Apply file đó: ConfigMap nằm trước trong file, nên pod mới sẽ thấy thiết lập khi khởi động. Rồi đợi bằng `kubectl rollout status`.'),
      ['kubectl apply -f shop/k8s/api.yaml', 'kubectl rollout status deploy/api'],
      (lab) => tagOf(lab, 'api') === NEXT && rolledOut(lab, 'api') && podsOf(lab, { app: 'api' }).every((pod) => (envOf(lab, pod).CHECKOUT_TIMEOUT_MS ?? '') !== ''),
    ),
    step('build', 'unnoticed', L('Customers are served all the time', 'Khách hàng được phục vụ suốt thời gian đó'), L('At least 99 of 100 requests in the last minute need a good answer. If they do not, look at the pods and give it time.', 'Trong một phút gần nhất, ít nhất 99 trên 100 yêu cầu phải có phản hồi tốt. Nếu chưa, hãy xem các pod và chờ thêm.'), ['sleep 60'], (lab) => serving(lab, 60)),
    step(
      'build',
      'watched',
      L('Watch the memory of the new version for three minutes with `kubectl top pods`', 'Theo dõi bộ nhớ của bản mới trong ba phút bằng `kubectl top pods`'),
      L('Look once, let time pass with `sleep`, and look again. A leak climbs; a healthy program finds its level.', 'Xem một lần, cho thời gian trôi bằng `sleep`, rồi xem lại. Rò rỉ thì cứ leo; chương trình khoẻ sẽ dừng ở một mức.'),
      ['kubectl top pods -l app=api', 'sleep 180', 'kubectl top pods -l app=api'],
      (lab, since) => lab.world.now - since >= 180_000 && did(lab, 'kubectl:top') && podsOf(lab, { app: 'api' }).every((pod) => pod.status.containerStatuses?.every((entry) => entry.restartCount === 0) ?? false),
      { final: true },
    ),
  ],
};

export const checkoutDown = shift({
  id: 'checkout-down',
  brief: L(
    'Nobody can pay. Every pod is green, every deployment is complete, and the money has stopped. Follow one request from the api to payments, and look at everything it passes.',
    'Không ai thanh toán được. Mọi pod đều xanh, mọi deployment đều đủ, và tiền ngừng chảy. Hãy đi theo một yêu cầu từ api tới payments, và xem kỹ mọi thứ nó đi qua.',
  ),
  handover: L('Checkout is down again, with the very same message. The same symptom is not yet the same cause: begin from the front.', 'Thanh toán lại sập, với đúng thông báo cũ. Cùng triệu chứng chưa chắc cùng nguyên nhân: hãy bắt đầu lại từ đầu.'),
  debrief: L(
    'Twice the same timeout, twice something else in the way: first a Service that pointed at a closed door, then a policy that knew the wrong name. Whoever repeats the last repair without looking loses an hour here.',
    'Hai lần cùng một lỗi timeout, hai lần vướng thứ khác nhau: đầu tiên là Service trỏ vào một cánh cửa đóng, sau đó là policy biết sai tên. Ai lặp lại cách sửa lần trước mà không nhìn sẽ mất cả giờ ở đây.',
  ),
  pages: [targetPort, policyLabel],
});

export const lostNode = shift({
  id: 'lost-node',
  brief: L(
    'A whole machine is missing, and the database lived on it. kubectl can tell you that it is gone, but not why: for that you have to log in.',
    'Cả một máy biến mất, và database nằm trên đó. kubectl cho bạn biết nó đã mất, nhưng không cho biết vì sao: muốn biết phải đăng nhập vào máy.',
  ),
  handover: L('The first machine is back. Another one behaves strangely: its pods do not stay.', 'Máy đầu tiên đã trở lại. Một máy khác lại cư xử lạ: pod không ở lại được trên đó.'),
  debrief: L(
    'Two nodes, two kinds of trouble. One had stopped talking while its containers went on running. The other spoke clearly and said that its disk was full. Conditions tell you which of the two you have.',
    'Hai node, hai kiểu rắc rối. Một máy ngừng lên tiếng trong khi container trên đó vẫn chạy. Máy kia nói rất rõ rằng ổ đĩa đã đầy. Phần Conditions cho biết bạn đang gặp kiểu nào.',
  ),
  pages: [kubeletConfig, diskPressure],
});

export const silentCluster = shift({
  id: 'silent-cluster',
  brief: L(
    'Something is wrong with Kubernetes itself. The shop still runs, but the cluster has stopped doing one of its jobs, and it does not complain about it.',
    'Có gì đó sai với chính Kubernetes. Shop vẫn chạy, nhưng cluster đã ngừng làm một trong các việc của nó, và nó không hề kêu ca.',
  ),
  handover: L('Now it is loud: everything fails at the same moment. When all of them fail together, look for what all of them share.', 'Giờ thì ồn ào: mọi thứ hỏng cùng một lúc. Khi tất cả cùng hỏng, hãy tìm thứ mà tất cả dùng chung.'),
  debrief: L(
    'The cluster is a set of programs like any other: with flags, files and logs. You have repaired the one that finds a place for pods, and the one that gives them names.',
    'Cluster cũng là một tập hợp chương trình như mọi chương trình khác: có cờ, có file, có log. Bạn đã sửa chương trình tìm chỗ cho pod, và chương trình đặt tên cho chúng.',
  ),
  pages: [deadScheduler, brokenDns],
});

export const blackFriday = shift({
  id: 'black-friday',
  brief: L(
    'The busiest hour of the year. Sixteen times the usual visitors, and every minute costs real money. The autoscaler was meant to take care of this.',
    'Giờ bận nhất trong năm. Khách đông gấp mười sáu lần ngày thường, và mỗi phút đều tốn tiền thật. Đáng lẽ autoscaler phải lo việc này.',
  ),
  handover: L('The first wave is over and the autoscaler has gone back to three pods. Now comes the evening, and it is short of pods again, although it can see perfectly well.', 'Đợt đầu đã qua và autoscaler quay về ba pod. Giờ tới buổi tối, và lại thiếu pod, dù lần này nó nhìn thấy mọi thứ rất rõ.'),
  debrief: L(
    'Scaling is a chain: metrics, autoscaler, ReplicaSet, quota, scheduler, nodes. You have found it broken in two places. Try it out before the sale and not during it: a load test on a quiet morning finds both.',
    'Co giãn là một chuỗi: số liệu, autoscaler, ReplicaSet, quota, scheduler, node. Bạn đã tìm thấy nó đứt ở hai chỗ. Hãy thử trước đợt khuyến mãi chứ đừng thử trong đợt: một bài kiểm tra tải vào buổi sáng vắng khách sẽ lộ ra cả hai.',
  ),
  pages: [blindScaler, quota],
  between(lab) {
    // The crowd goes home, and with it the pods that served it.
    rush(lab, 1 / 16);
    const api = deployment(lab, 'api');
    if (api) {
      api.spec.replicas = 3;
      lab.cluster.api.touch(api);
    }
    pass(lab, 90);
  },
});

/** Orders in the database this evening: last night's, and those of a good day. */
const TODAY = 20_458;

/** The same accident with a better backup at hand: only the one written tonight has the orders of today. */
const lostToday: Incident = {
  ...lostOrders,
  fixed: (lab) => ordersIn(lab) >= TODAY && serving(lab),
  remedy: L(
    'The backups lie on the volume `db-backups`; ~/runbooks/restore-pod.yaml starts a pod that sees them. This evening there were 20,458 orders, and last night’s file has only 20,417: take the one you wrote yourself. And do not run the backup job now, it would write the empty table over that very file.',
    'Các bản sao lưu nằm trên volume `db-backups`; ~/runbooks/restore-pod.yaml khởi động một pod thấy được chúng. Tối nay đã có 20.458 đơn, còn file đêm qua chỉ có 20.417: hãy lấy file do chính bạn ghi. Và đừng chạy job sao lưu lúc này, nó sẽ ghi đè bảng rỗng lên đúng file đó.',
  ),
  fix: lostOrders.fix.map((line) => line.replace('2026-12-23', '2026-12-24')),
  lesson: L(
    'Kubernetes keeps programs alive, not data. Nothing is missing this time, because somebody had taken a backup by hand earlier in the night. Practise the restore before you need it, and keep production passwords away from laptops.',
    'Kubernetes giữ cho chương trình sống, không giữ dữ liệu. Lần này không mất gì, vì đầu đêm đã có người tự tay sao lưu. Hãy tập khôi phục trước khi cần tới nó, và đừng để mật khẩu production trên laptop.',
  ),
};

export const onCallNight = shift({
  id: 'on-call-night',
  brief: L(
    'Three pages in one night, and all of them are about the data. The first one looks harmless: a backup that did not run. Do it properly, you may need it.',
    'Ba báo động trong một đêm, và tất cả đều liên quan tới dữ liệu. Cái đầu trông vô hại: một bản sao lưu không chạy. Hãy làm cho đàng hoàng, biết đâu bạn sẽ cần tới nó.',
  ),
  handover: L('The night goes on. Nobody has gone to bed yet, and everybody is changing something.', 'Đêm vẫn tiếp tục. Chưa ai đi ngủ, và ai cũng đang thay đổi thứ gì đó.'),
  debrief: L(
    'The dull work of the first hour saved the third: the backup you ran by hand holds every order up to this evening, not only up to last night. That is what the quiet pages are for.',
    'Việc tẻ nhạt của giờ đầu đã cứu giờ thứ ba: bản sao lưu bạn tự chạy có đủ đơn hàng tới tận tối nay, chứ không chỉ tới đêm qua. Những báo động yên ắng sinh ra là để cho điều đó.',
  ),
  pages: [failedBackup, halfRotation, lostToday],
  before(lab) {
    const data = database(lab);
    if (data) data['table:shop:orders'] = String(TODAY);
  },
});
