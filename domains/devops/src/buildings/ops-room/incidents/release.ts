import { L } from '@techverse/i18n';
import { pass } from '../../../ops/lab';
import { asSomebody, deployment, rolledOut, serving, tagOf } from '../../../ops/room/checks';
import type { Incident } from './types';

const IMAGE = 'registry.paperboat.example/shop';

export const missingEnv: Incident = {
  id: 'missing-env',
  area: 'release',
  page: L('The pipeline released api 1.9.0 and has been waiting for it ever since. Customers notice nothing yet.', 'Pipeline đã phát hành api 1.9.0 và từ đó tới giờ vẫn đang chờ. Khách hàng chưa nhận ra gì.'),
  causes: [
    L('The new version needs an environment variable that nobody has set.', 'Phiên bản mới cần một biến môi trường mà chưa ai đặt.'),
    L('The image of the new version does not exist in the registry.', 'Image của phiên bản mới không có trong registry.'),
    L('No node has room for one more pod.', 'Không node nào còn chỗ cho thêm một pod.'),
    L('The new version uses more memory than its limit.', 'Phiên bản mới dùng nhiều bộ nhớ hơn limit của nó.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl set image deploy/api api=${IMAGE}/api:1.9.0`, 'kubectl annotate deploy/api kubernetes.io/change-cause="api 1.9.0" --overwrite');
    pass(lab, 130);
  },
  fixed: (lab) => rolledOut(lab, 'api') && serving(lab),
  look: L('One pod is new and never becomes ready. `kubectl get pods` names its state, and its log holds the last words of the program: `--previous` shows the run before the restart.', 'Có một pod mới và nó không bao giờ sẵn sàng. `kubectl get pods` cho biết trạng thái, còn log chứa những lời cuối của chương trình: `--previous` cho xem lần chạy trước khi restart.'),
  remedy: L('Going back is always allowed: `kubectl rollout undo`. Or give the new version what it asks for with `kubectl set env`.', 'Quay lại lúc nào cũng được: `kubectl rollout undo`. Hoặc cho phiên bản mới thứ nó đòi bằng `kubectl set env`.'),
  find: ['kubectl get pods -l app=api', 'kubectl rollout status deploy/api --timeout=10s', "kubectl logs $(kubectl get pods -l app=api --sort-by=.metadata.creationTimestamp -o name | tail -n 1) --previous"],
  fix: ['kubectl rollout undo deploy/api', 'kubectl rollout status deploy/api', 'sleep 20'],
  lesson: L('The rolling update did its job: with maxUnavailable 0 the old pods stay until a new one is ready, so a release that cannot start hurts nobody. Ship new required settings before the version that needs them.', 'Rolling update đã làm đúng việc của nó: với maxUnavailable 0, pod cũ ở lại cho tới khi pod mới sẵn sàng, nên một bản không khởi động được chẳng làm hại ai. Hãy đưa thiết lập bắt buộc mới lên trước phiên bản cần nó.'),
};

export const imageTypo: Incident = {
  id: 'image-typo',
  area: 'release',
  page: L('web 3.5.0 was announced an hour ago with a new front page. Customers still get 3.4.1.', 'web 3.5.0 đã được thông báo từ một giờ trước, kèm trang chủ mới. Khách hàng vẫn nhận bản 3.4.1.'),
  causes: [
    L('The deployment asks for a tag that does not exist.', 'Deployment đòi một tag không tồn tại.'),
    L('The registry refuses the login of the cluster.', 'Registry từ chối thông tin đăng nhập của cluster.'),
    L('The browser cache of the customers shows the old page.', 'Cache trình duyệt của khách đang hiện trang cũ.'),
    L('The new pods crash because of the nginx configuration.', 'Pod mới bị crash vì cấu hình nginx.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl set image deploy/web web=${IMAGE}/web:3.50`);
    pass(lab, 110);
  },
  fixed: (lab) => tagOf(lab, 'web') === '3.5.0' && rolledOut(lab, 'web') && serving(lab),
  look: L('Look at the pods of `web`. The events at the end of `kubectl describe pod` quote the answer of the registry word for word.', 'Hãy xem các pod của `web`. Các event ở cuối `kubectl describe pod` trích nguyên văn câu trả lời của registry.'),
  remedy: L('Compare the tag with the version in the announcement, and set the right one with `kubectl set image`.', 'So tag với phiên bản trong thông báo, rồi đặt lại cho đúng bằng `kubectl set image`.'),
  find: ['kubectl get pods -l app=web', 'kubectl describe pods -l app=web | grep -i failed', 'kubectl get deploy web -o wide'],
  fix: [`kubectl set image deploy/web web=${IMAGE}/web:3.5.0`, 'kubectl rollout status deploy/web', 'sleep 20'],
  lesson: L('NotFound means the name is wrong, Unauthorized means the login is wrong: the two look alike in the pod list and need different people. A pipeline that writes the tag itself cannot mistype it.', 'NotFound nghĩa là sai tên, Unauthorized nghĩa là sai đăng nhập: trong danh sách pod chúng trông giống nhau nhưng cần những người khác nhau. Để pipeline tự ghi tag thì không thể gõ nhầm.'),
};

export const pullSecret: Incident = {
  id: 'pull-secret',
  area: 'release',
  page: L('web 3.5.0 does not come up. The tag is in the registry, somebody has checked. The registry team changed passwords this morning.', 'web 3.5.0 không lên được. Tag có trong registry, đã có người kiểm tra. Sáng nay đội registry vừa đổi mật khẩu.'),
  causes: [
    L('The pull secret of the namespace holds a login the registry no longer accepts.', 'Pull secret của namespace giữ một thông tin đăng nhập mà registry không còn chấp nhận.'),
    L('The tag of the new version is misspelled.', 'Tag của phiên bản mới bị gõ sai.'),
    L('A NetworkPolicy keeps the nodes away from the registry.', 'Một NetworkPolicy ngăn các node tới registry.'),
    L('The disk of the nodes is too full for another image.', 'Ổ đĩa của các node quá đầy, không chứa thêm image được.'),
  ],
  inject(lab) {
    asSomebody(
      lab,
      'kubectl create secret docker-registry regcred --docker-server=registry.paperboat.example --docker-username=deployer --docker-password=boat-pull-2025 --dry-run=client -o yaml | kubectl apply -f -',
      `kubectl set image deploy/web web=${IMAGE}/web:3.5.0`,
    );
    pass(lab, 110);
  },
  fixed: (lab) => tagOf(lab, 'web') === '3.5.0' && rolledOut(lab, 'web') && serving(lab),
  look: L('The events of the new pod say what the registry answered. Then ask which secret the pod uses, and whether the same secret works in another namespace: staging pulls without trouble.', 'Event của pod mới cho biết registry đã trả lời gì. Sau đó xem pod dùng secret nào, và secret đó ở namespace khác có dùng được không: staging vẫn pull bình thường.'),
  remedy: L('Bring the good secret over from staging, or create it again with `kubectl create secret docker-registry`. A pod that is backing off tries again by itself, or at once after `kubectl rollout restart`.', 'Đem secret tốt từ staging sang, hoặc tạo lại bằng `kubectl create secret docker-registry`. Pod đang back-off sẽ tự thử lại, hoặc thử ngay sau `kubectl rollout restart`.'),
  find: ['kubectl get pods -l app=web', 'kubectl describe pods -l app=web | grep -i unauthorized', "kubectl get secret regcred -o jsonpath='{.data.\\.dockerconfigjson}' | base64 -d", "kubectl get secret regcred -n staging -o jsonpath='{.data.\\.dockerconfigjson}' | base64 -d"],
  fix: ["kubectl get secret regcred -n staging -o yaml | sed 's/namespace: staging/namespace: shop/' | grep -v -e uid: -e resourceVersion: -e creationTimestamp: | kubectl apply -f -", 'kubectl rollout restart deploy/web', 'kubectl rollout status deploy/web', 'sleep 20'],
  lesson: L('A changed registry password is silent until the next pull: running pods have their image already. That is why it shows up during a release, or worse, when a node dies at night.', 'Đổi mật khẩu registry không gây tiếng động gì cho tới lần pull kế tiếp: pod đang chạy đã có image rồi. Vì thế nó lộ ra lúc phát hành, hoặc tệ hơn, khi một node chết giữa đêm.'),
};

export const readinessPath: Incident = {
  id: 'readiness-path',
  area: 'release',
  page: L('api 2.0.0 is stuck. The developers say that the program starts and logs no error at all.', 'api 2.0.0 bị kẹt. Đội phát triển nói chương trình khởi động được và không ghi lỗi nào.'),
  causes: [
    L('The readiness probe asks for a path that the new version no longer has.', 'Readiness probe hỏi một đường dẫn mà phiên bản mới không còn.'),
    L('The new version cannot reach the database.', 'Phiên bản mới không tới được database.'),
    L('The new version needs an environment variable that nobody has set.', 'Phiên bản mới cần một biến môi trường mà chưa ai đặt.'),
    L('The rolling update is paused.', 'Rolling update đang bị tạm dừng.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl set image deploy/api api=${IMAGE}/api:2.0.0`);
    pass(lab, 140);
  },
  fixed: (lab) => rolledOut(lab, 'api') && serving(lab),
  look: L('The pod is Running but 0/1. Something asks it whether it is ready and does not like the answer: the events have the status code.', 'Pod đang Running nhưng 0/1. Có thứ hỏi nó đã sẵn sàng chưa và không vừa ý với câu trả lời: event có ghi mã trạng thái.'),
  remedy: L('Either go back, or correct the probe: in 2.0.0 the path is /health/ready. `kubectl edit deploy api` or a patch does it.', 'Hoặc quay lại, hoặc sửa probe: ở 2.0.0 đường dẫn là /health/ready. Dùng `kubectl edit deploy api` hoặc một lệnh patch.'),
  find: ['kubectl get pods -l app=api', 'kubectl describe pods -l app=api | grep -i unhealthy'],
  fix: [
    `kubectl patch deploy api --type=json -p '[{"op":"replace","path":"/spec/template/spec/containers/0/readinessProbe/httpGet/path","value":"/health/ready"}]'`,
    'kubectl rollout status deploy/api',
    'sleep 20',
  ],
  lesson: L('Running says the process lives, Ready says it may have customers. A probe is a contract between the program and its manifest: when one side changes, change both in the same release.', 'Running nghĩa là tiến trình còn sống, Ready nghĩa là nó được nhận khách. Probe là hợp đồng giữa chương trình và manifest: khi một bên đổi, hãy đổi cả hai trong cùng một bản phát hành.'),
};

export const livenessPath: Incident = {
  id: 'liveness-path',
  area: 'release',
  page: L('Since the last change to payments, checkout fails in waves: good for half a minute, then errors, then good again.', 'Từ lần thay đổi gần nhất của payments, thanh toán lỗi theo từng đợt: ổn nửa phút, rồi lỗi, rồi lại ổn.'),
  causes: [
    L('A liveness probe with a wrong path restarts healthy containers.', 'Một liveness probe sai đường dẫn cứ restart những container đang khoẻ.'),
    L('payments leaks memory and is killed at its limit.', 'payments rò rỉ bộ nhớ và bị giết khi chạm limit.'),
    L('The payment provider answers slowly.', 'Nhà cung cấp thanh toán trả lời chậm.'),
    L('The nodes are out of CPU and throttle payments.', 'Các node hết CPU nên payments bị bóp lại.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch deploy payments -p '{"spec":{"template":{"spec":{"containers":[{"name":"payments","livenessProbe":{"httpGet":{"path":"/health","port":"http"},"initialDelaySeconds":10,"periodSeconds":5,"failureThreshold":3}}]}}}}'`);
    pass(lab, 170);
  },
  fixed(lab) {
    const probe = deployment(lab, 'payments')?.spec.template.spec.containers[0].livenessProbe;
    return (!probe || probe.httpGet === undefined || probe.httpGet.path === '/healthz') && rolledOut(lab, 'payments') && serving(lab);
  },
  look: L('Count the restarts, and see how the last run ended. A container that is told to stop leaves a different trace from one that crashes: read the events of the pod.', 'Hãy đếm số lần restart và xem lần chạy trước kết thúc thế nào. Container bị yêu cầu dừng để lại dấu vết khác với container tự crash: đọc event của pod.'),
  remedy: L('payments answers on /healthz. Correct the path, or take the probe out until it has been thought through. `kubectl rollout undo` brings back the version without it.', 'payments trả lời ở /healthz. Hãy sửa đường dẫn, hoặc bỏ probe cho tới khi nghĩ kỹ. `kubectl rollout undo` đưa về bản chưa có nó.'),
  find: ['kubectl get pods -l app=payments', 'kubectl describe pods -l app=payments | grep -i -e liveness -e killing'],
  fix: ['kubectl rollout undo deploy/payments', 'kubectl rollout status deploy/payments', 'sleep 30'],
  lesson: L('A liveness probe is the only probe that kills. It should ask one question: would a restart help? Point it at the cheapest check there is, never at a dependency, and give it more patience than the readiness probe.', 'Liveness probe là probe duy nhất biết giết. Nó chỉ nên hỏi một câu: restart có giúp được gì không? Hãy trỏ nó vào phép kiểm tra rẻ nhất, đừng bao giờ vào một phụ thuộc, và cho nó kiên nhẫn hơn readiness probe.'),
};

export const memoryLeak: Incident = {
  id: 'memory-leak',
  area: 'release',
  page: L('api 1.9.1 went out cleanly twenty minutes ago. Now its pods restart every few minutes, and single requests fail.', 'api 1.9.1 đã lên êm ái cách đây hai mươi phút. Giờ các pod của nó cứ vài phút lại restart, và lác đác có yêu cầu bị lỗi.'),
  causes: [
    L('The new version keeps taking memory until the kernel kills it at its limit.', 'Phiên bản mới cứ lấy thêm bộ nhớ cho tới khi bị kernel giết ở limit.'),
    L('A liveness probe restarts healthy containers.', 'Một liveness probe restart những container đang khoẻ.'),
    L('A node loses its connection from time to time.', 'Một node thỉnh thoảng mất kết nối.'),
    L('The new version cannot reach the database.', 'Phiên bản mới không tới được database.'),
  ],
  inject(lab) {
    asSomebody(lab, 'kubectl set env deploy/api CHECKOUT_TIMEOUT_MS=3000', `kubectl set image deploy/api api=${IMAGE}/api:1.9.1`);
    pass(lab, 330);
  },
  fixed: (lab) => tagOf(lab, 'api') !== '1.9.1' && rolledOut(lab, 'api') && serving(lab),
  look: L('`kubectl describe pod` keeps the reason and exit code of the last run. Then watch `kubectl top pods` twice, with a `sleep 30` in between.', '`kubectl describe pod` giữ lý do và mã thoát của lần chạy trước. Rồi xem `kubectl top pods` hai lần, cách nhau một `sleep 30`.'),
  remedy: L('A higher limit only buys time. Roll back, or go forward to 1.9.2, which no longer leaks.', 'Nâng limit chỉ câu thêm giờ. Hãy rollback, hoặc tiến lên 1.9.2, bản không còn rò rỉ.'),
  find: ['kubectl get pods -l app=api', "kubectl describe pods -l app=api | grep -A 4 'Last State'", 'kubectl top pods -l app=api', 'sleep 30', 'kubectl top pods -l app=api'],
  fix: ['kubectl rollout undo deploy/api', 'kubectl rollout status deploy/api', 'sleep 20'],
  lesson: L('Exit code 137 with the reason OOMKilled is the kernel, not Kubernetes. A leak passes every probe and every test that lasts a minute, so compare the memory of a new version with the old one some time after the release.', 'Mã thoát 137 kèm lý do OOMKilled là do kernel, không phải Kubernetes. Rò rỉ vượt qua mọi probe và mọi bài test dài một phút, nên hãy so bộ nhớ của bản mới với bản cũ một thời gian sau khi phát hành.'),
};
