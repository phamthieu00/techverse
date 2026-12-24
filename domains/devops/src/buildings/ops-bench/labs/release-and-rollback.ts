import { L } from '@techverse/i18n';
import { parseRef } from '../../../ops/cluster/registry';
import type { OpsLab } from '../../../ops/lab';
import { deployment, did, envOf, fileOf, looked, podsOf, rolledOut, serving, SHOP, tagOf } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench } from './lab';

const API = 'registry.paperboat.example/shop/api';
const FILE = 'shop/k8s/web.yaml';
const CAUSE = 'kubernetes.io/change-cause';

const setsOf = (lab: OpsLab, app: string) => lab.cluster.api.list('ReplicaSet', SHOP).filter((set) => set.metadata.labels?.app === app).map((set) => ({ set, tag: parseRef(set.spec.template.spec.containers[0].image).tag, ready: set.status.readyReplicas ?? 0 }));

export const releaseAndRollback = bench({
  id: 'release-and-rollback',
  brief: L(
    'Two releases today, with customers in the shop. The first one looks fine and has to be taken back all the same; the second one goes out carefully, one pod at a time.',
    'Hôm nay có hai bản phát hành, trong lúc khách vẫn đang mua hàng. Bản đầu trông ổn nhưng vẫn phải rút lại; bản thứ hai ra mắt cẩn thận, từng pod một.',
  ),
  handover: L('You can go forward and back. Now make the next release safer than this one.', 'Bạn đã biết tiến và lùi. Giờ hãy làm cho lần phát hành sau an toàn hơn lần này.'),
  debrief: L(
    'A rollout is a new ReplicaSet that grows while the old one shrinks, and a rollback is the same with the roles swapped. That is why both are quick, and why a readiness probe that tells the truth is worth more than any careful plan.',
    'Rollout là một ReplicaSet mới lớn dần trong khi cái cũ nhỏ lại, và rollback cũng vậy nhưng đổi vai. Vì thế cả hai đều nhanh, và một readiness probe nói đúng sự thật đáng giá hơn mọi kế hoạch cẩn thận.',
  ),
  objectives: [
    step(
      'learn',
      'history',
      L('What has been released of `web` so far? Look at the history and at its ReplicaSets', '`web` đã được phát hành những gì? Xem lịch sử và các ReplicaSet của nó'),
      L('`kubectl rollout history deploy/web` lists the revisions, `--revision=1` shows one of them. Each revision is a ReplicaSet that has been kept.', '`kubectl rollout history deploy/web` liệt kê các revision, `--revision=1` cho xem một trong số đó. Mỗi revision là một ReplicaSet được giữ lại.'),
      ['kubectl rollout history deploy/web', 'kubectl rollout history deploy/web --revision=1', 'kubectl get replicasets -l app=web -o wide'],
      (lab) => did(lab, 'kubectl:rollout') && looked(lab, 'ReplicaSet'),
    ),
    step(
      'learn',
      'diff',
      L('Set `web` to 3.5.0 in ~/shop/k8s/web.yaml, and see the difference before you apply it', 'Đổi `web` sang 3.5.0 trong ~/shop/k8s/web.yaml, và xem khác biệt trước khi apply'),
      L('Edit with `nano` or `sed -i`. `kubectl diff -f FILE` compares the file with the cluster and changes nothing.', 'Sửa bằng `nano` hoặc `sed -i`. `kubectl diff -f FILE` so file với cluster và không thay đổi gì.'),
      [`sed -i 's|shop/web:3.4.1|shop/web:3.5.0|' ${FILE}`, `kubectl diff -f ${FILE}`],
      (lab) => fileOf(lab, FILE).includes('shop/web:3.5.0') && did(lab, 'kubectl:diff'),
    ),
    step(
      'practice',
      'release',
      L('Release it, and wait until every pod runs the new version', 'Phát hành, và đợi tới khi mọi pod chạy phiên bản mới'),
      L('`kubectl apply -f FILE`, then `kubectl rollout status deploy/web`. The second one ends with an error if the rollout fails, so a pipeline can use it as well.', '`kubectl apply -f FILE`, rồi `kubectl rollout status deploy/web`. Lệnh thứ hai kết thúc bằng lỗi nếu rollout thất bại, nên pipeline cũng dùng được.'),
      [`kubectl apply -f ${FILE}`, 'kubectl rollout status deploy/web', 'kubectl get pods -l app=web'],
      (lab) => tagOf(lab, 'web') === '3.5.0' && rolledOut(lab, 'web'),
    ),
    step(
      'practice',
      'reason',
      L('Write down why: give the release a change-cause that shows up in the history', 'Ghi lại lý do: đặt change-cause cho bản phát hành để nó hiện trong lịch sử'),
      L(`The history reads the annotation \`${CAUSE}\` of the deployment: \`kubectl annotate deploy/web ${CAUSE}="…"\`.`, `Lịch sử đọc annotation \`${CAUSE}\` của deployment: \`kubectl annotate deploy/web ${CAUSE}="…"\`.`),
      [`kubectl annotate deploy/web ${CAUSE}="web 3.5.0: new front page"`, 'kubectl rollout history deploy/web'],
      (lab) => (deployment(lab, 'web')?.metadata.annotations?.[CAUSE] ?? '') !== '',
    ),
    step(
      'practice',
      'undo',
      L('Marketing wants the old front page back. Return to 3.4.1, in the cluster and in the file', 'Marketing muốn lấy lại trang chủ cũ. Quay về 3.4.1, cả trong cluster lẫn trong file'),
      L('`kubectl rollout undo deploy/web` takes the revision before; `--to-revision=N` takes a certain one. The file knows nothing about it: leave it as it is, and the next `apply` brings 3.5.0 back.', '`kubectl rollout undo deploy/web` lấy revision ngay trước; `--to-revision=N` lấy đúng một revision. File không hề biết chuyện này: nếu để nguyên, lần `apply` sau sẽ đưa 3.5.0 trở lại.'),
      ['kubectl rollout undo deploy/web', 'kubectl rollout status deploy/web', `sed -i 's|shop/web:3.5.0|shop/web:3.4.1|' ${FILE}`, `kubectl diff -f ${FILE}`],
      (lab) => tagOf(lab, 'web') === '3.4.1' && rolledOut(lab, 'web') && setsOf(lab, 'web').some(({ tag }) => tag === '3.5.0') && fileOf(lab, FILE).includes('shop/web:3.4.1'),
    ),
    step(
      'practice',
      'setting',
      L('api 1.9.2 needs a setting that 1.8.2 did not have. Put `CHECKOUT_TIMEOUT_MS: "3000"` into the ConfigMap `api-config` first', 'api 1.9.2 cần một thiết lập mà 1.8.2 không có. Hãy thêm `CHECKOUT_TIMEOUT_MS: "3000"` vào ConfigMap `api-config` trước'),
      L('In the file ~/shop/k8s/api.yaml and with `apply`, so that it lasts. Running pods do not notice: they have read their settings at the start.', 'Sửa trong file ~/shop/k8s/api.yaml rồi `apply`, để nó còn mãi. Pod đang chạy không nhận ra gì: chúng đã đọc thiết lập lúc khởi động.'),
      [`sed -i 's/^  LOG_LEVEL: info/  LOG_LEVEL: info\\n  CHECKOUT_TIMEOUT_MS: "3000"/' shop/k8s/api.yaml`, 'kubectl apply -f shop/k8s/api.yaml'],
      (lab) => (lab.cluster.api.get('ConfigMap', 'api-config', SHOP)?.data?.CHECKOUT_TIMEOUT_MS ?? '') !== '' && fileOf(lab, 'shop/k8s/api.yaml').includes('CHECKOUT_TIMEOUT_MS'),
    ),
    step(
      'practice',
      'canary',
      L('Release api 1.9.2 to a single pod: start the rollout, and pause it while old and new serve side by side', 'Phát hành api 1.9.2 cho đúng một pod: bắt đầu rollout, rồi tạm dừng khi cũ và mới cùng phục vụ'),
      L('`kubectl set image`, and right after it `kubectl rollout pause deploy/api`. The new pod gets real customers; read its log before you go on.', '`kubectl set image`, ngay sau đó `kubectl rollout pause deploy/api`. Pod mới nhận khách thật; hãy đọc log của nó trước khi đi tiếp.'),
      [`kubectl set image deploy/api api=${API}:1.9.2`, 'kubectl rollout pause deploy/api', 'sleep 30', 'kubectl get replicasets,pods -l app=api', 'kubectl logs -l app=api --tail=2 --prefix'],
      (lab) => deployment(lab, 'api')?.spec.paused === true && setsOf(lab, 'api').some(({ tag, ready }) => tag === '1.9.2' && ready > 0) && setsOf(lab, 'api').some(({ tag, ready }) => tag === '1.8.2' && ready > 0),
    ),
    step(
      'practice',
      'resume',
      L('It looks good. Let the rollout go on to the end', 'Trông ổn. Cho rollout chạy tiếp tới cùng'),
      L('`kubectl rollout resume deploy/api`, then `rollout status`. Had it looked bad: resume and undo.', '`kubectl rollout resume deploy/api`, rồi `rollout status`. Nếu trông không ổn thì: resume rồi undo.'),
      ['kubectl rollout resume deploy/api', 'kubectl rollout status deploy/api'],
      (lab) => tagOf(lab, 'api') === '1.9.2' && !deployment(lab, 'api')?.spec.paused && rolledOut(lab, 'api') && podsOf(lab, { app: 'api' }).every((pod) => (envOf(lab, pod).CHECKOUT_TIMEOUT_MS ?? '') !== ''),
    ),
    step(
      'build',
      'strategy',
      L('From now on `web` must never have fewer pods than wanted during a rollout: at most one more, never one less', 'Từ giờ, trong lúc rollout `web` không bao giờ được ít pod hơn mức mong muốn: nhiều nhất thêm một, không bao giờ bớt một'),
      L('Under `spec.strategy.rollingUpdate`: `maxSurge: 1` and `maxUnavailable: 0`. Use `kubectl patch`, `kubectl edit`, or the file.', 'Dưới `spec.strategy.rollingUpdate`: `maxSurge: 1` và `maxUnavailable: 0`. Dùng `kubectl patch`, `kubectl edit`, hoặc sửa file.'),
      [`kubectl patch deploy/web -p '{"spec":{"strategy":{"rollingUpdate":{"maxSurge":1,"maxUnavailable":0}}}}'`],
      (lab) => {
        const rolling = deployment(lab, 'web')?.spec.strategy?.rollingUpdate;
        return String(rolling?.maxUnavailable) === '0' && String(rolling?.maxSurge) === '1';
      },
    ),
    step(
      'build',
      'scale',
      L('A sale starts tonight. Bring `web` to five pods', 'Tối nay bắt đầu khuyến mãi. Tăng `web` lên năm pod'),
      L('`kubectl scale deploy/web --replicas=5`. The api does this by itself: its HorizontalPodAutoscaler follows the load, and would undo your number.', '`kubectl scale deploy/web --replicas=5`. api thì tự làm việc này: HorizontalPodAutoscaler của nó chạy theo tải, và sẽ ghi đè con số của bạn.'),
      ['kubectl scale deploy/web --replicas=5', 'kubectl rollout status deploy/web', 'kubectl get hpa'],
      (lab) => (deployment(lab, 'web')?.spec.replicas ?? 0) >= 5 && rolledOut(lab, 'web'),
    ),
    step(
      'build',
      'restart',
      L('Give `payments` fresh pods without a new version, and without a gap', 'Thay pod mới cho `payments` mà không đổi phiên bản, và không gián đoạn'),
      L('`kubectl rollout restart` changes only a time stamp in the template. That is enough for a normal rolling update. Deleting pods by hand has no such care.', '`kubectl rollout restart` chỉ đổi một dấu thời gian trong template. Thế là đủ để có một rolling update bình thường. Xoá pod bằng tay thì không được cẩn thận như vậy.'),
      ['kubectl rollout restart deploy/payments', 'kubectl rollout status deploy/payments', 'sleep 20'],
      (lab) => deployment(lab, 'payments')?.spec.template.metadata?.annotations?.['kubectl.kubernetes.io/restartedAt'] !== undefined && rolledOut(lab, 'payments') && serving(lab),
    ),
  ],
});
