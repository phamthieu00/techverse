import { L } from '@techverse/i18n';
import { pass } from '../../../ops/lab';
import { asSomebody, database, envOf, podsOf, rolledOut, secretOf, serving } from '../../../ops/room/checks';
import type { Incident } from './types';

const BANNER = 'Free delivery until 31 December';

export const halfRotation: Incident = {
  id: 'half-rotation',
  area: 'config',
  page: L('The whole shop is down: every product page and every checkout answers 503. Security rotated the database password a few minutes ago.', 'Cả shop sập: mọi trang sản phẩm và mọi lần thanh toán đều trả 503. Vài phút trước, đội bảo mật vừa đổi mật khẩu database.'),
  causes: [
    L('The database has the new password, the secret of the api still holds the old one.', 'Database đã dùng mật khẩu mới, secret của api vẫn giữ mật khẩu cũ.'),
    L('The database pod is down.', 'Pod của database đã sập.'),
    L('A NetworkPolicy blocks the way to the database.', 'Một NetworkPolicy chặn đường tới database.'),
    L('The database has reached its limit of connections.', 'Database đã chạm giới hạn số kết nối.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl exec postgres-0 -- psql -U shop -c "ALTER USER shop PASSWORD 'crane-orbit-41'"`, 'kubectl create secret generic postgres-auth --from-literal=password=crane-orbit-41 --dry-run=client -o yaml | kubectl apply -f -');
    pass(lab, 70);
  },
  fixed(lab) {
    const role = database(lab)?.['role:shop'];
    return role !== undefined && secretOf(lab, 'api-secrets', 'DB_PASSWORD') === role && secretOf(lab, 'postgres-auth', 'password') === role && serving(lab);
  },
  look: L('No pod restarts, but none is ready. The log of the api quotes the database. Two secrets hold this password: compare them.', 'Không pod nào restart, nhưng cũng không pod nào sẵn sàng. Log của api trích lời database. Có hai secret giữ mật khẩu này: hãy so chúng với nhau.'),
  remedy: L('Bring `api-secrets` in line with the new password, then restart what reads it: a variable from a secret is read once, when the container starts. The worker uses it too.', 'Cập nhật `api-secrets` theo mật khẩu mới, rồi restart những gì đọc nó: biến môi trường lấy từ secret chỉ được đọc một lần, lúc container khởi động. worker cũng dùng nó.'),
  find: ['kubectl get pods', 'kubectl logs deploy/api --tail=5', "kubectl get secret postgres-auth -o jsonpath='{.data.password}' | base64 -d", "kubectl get secret api-secrets -o jsonpath='{.data.DB_PASSWORD}' | base64 -d"],
  fix: ['kubectl create secret generic api-secrets --from-literal=DB_PASSWORD=crane-orbit-41 --dry-run=client -o yaml | kubectl apply -f -', 'kubectl rollout restart deploy/api deploy/worker', 'kubectl rollout status deploy/api', 'sleep 20'],
  lesson: L('One password in two secrets is an outage that waits for its day. Keep it in one place, or rotate in steps: let the database accept both passwords, move the readers, then retire the old one.', 'Một mật khẩu nằm ở hai secret là một sự cố đang chờ ngày. Hãy giữ nó ở một chỗ, hoặc đổi theo từng bước: cho database nhận cả hai mật khẩu, chuyển bên đọc sang, rồi mới bỏ mật khẩu cũ.'),
};

export const staleConfig: Incident = {
  id: 'stale-config',
  area: 'config',
  page: L('Marketing asked for a delivery banner. The change is in the ConfigMap since this morning, and the shop still does not show it.', 'Marketing nhờ gắn banner giao hàng. Thay đổi đã nằm trong ConfigMap từ sáng, mà shop vẫn chưa hiện.'),
  causes: [
    L('The pods read the ConfigMap only when they start, and nobody restarted them.', 'Pod chỉ đọc ConfigMap lúc khởi động, và chưa ai restart chúng.'),
    L('The change was made in another namespace.', 'Thay đổi được làm ở namespace khác.'),
    L('The ConfigMap is immutable and was not changed at all.', 'ConfigMap là immutable nên thực ra chưa hề thay đổi.'),
    L('A cache in front of the shop serves the old answer.', 'Một lớp cache phía trước shop đang trả về câu trả lời cũ.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch configmap api-config -p '{"data":{"BANNER":"${BANNER}"}}'`);
    pass(lab, 60);
  },
  fixed(lab) {
    const pods = podsOf(lab, { app: 'api' });
    return pods.length >= 3 && pods.every((pod) => envOf(lab, pod).BANNER === BANNER) && serving(lab);
  },
  look: L('Ask three places for the same value: the ConfigMap, the environment of a running container, and the answer the shop gives to a customer.', 'Hỏi ba nơi về cùng một giá trị: ConfigMap, môi trường của container đang chạy, và câu trả lời shop đưa cho khách.'),
  remedy: L('The pods have to start anew, one after the other. There is a rollout command for exactly that.', 'Các pod phải khởi động lại, lần lượt từng cái. Có một lệnh rollout dành đúng cho việc này.'),
  find: ["kubectl get configmap api-config -o jsonpath='{.data.BANNER}'", 'kubectl exec deploy/api -- env | grep BANNER', 'curl -s https://shop.paperboat.example/api/products'],
  fix: ['kubectl rollout restart deploy/api', 'kubectl rollout status deploy/api', 'curl -s https://shop.paperboat.example/api/products'],
  lesson: L('Environment variables are read once. A mounted file follows its ConfigMap within a minute, but then the program has to read it again. Many teams put a hash of the config into the pod template, so that every change rolls out by itself.', 'Biến môi trường chỉ được đọc một lần. File được mount thì theo ConfigMap trong vòng một phút, nhưng chương trình cũng phải tự đọc lại. Nhiều đội ghi hash của cấu hình vào pod template để mỗi thay đổi tự rollout.'),
};

export const configTypo: Incident = {
  id: 'config-typo',
  area: 'config',
  page: L('Customers can fill their basket, but nobody can pay: checkout answers 502. A colleague tidied up the configuration of the api.', 'Khách bỏ hàng vào giỏ được, nhưng không ai thanh toán được: checkout trả 502. Một đồng nghiệp vừa dọn lại cấu hình của api.'),
  causes: [
    L('The address of the payments service is misspelled in the ConfigMap.', 'Địa chỉ của service payments trong ConfigMap bị viết sai.'),
    L('The payments pods are down.', 'Các pod payments đã sập.'),
    L('CoreDNS is down, so no name can be resolved.', 'CoreDNS đã sập nên không phân giải được tên nào.'),
    L('A NetworkPolicy blocks the api on its way to payments.', 'Một NetworkPolicy chặn api trên đường tới payments.'),
  ],
  inject(lab) {
    asSomebody(lab, `kubectl patch configmap api-config -p '{"data":{"PAYMENTS_URL":"http://payment:8080"}}'`, 'kubectl rollout restart deploy/api');
    pass(lab, 90);
  },
  fixed: (lab) => rolledOut(lab, 'api') && serving(lab),
  look: L('Only checkout fails, so the api and its database are fine. What does its log say about the next service in line? ENOTFOUND, ECONNREFUSED and ETIMEDOUT are three different stories.', 'Chỉ checkout lỗi, vậy api và database của nó vẫn ổn. Log của nó nói gì về service kế tiếp? ENOTFOUND, ECONNREFUSED và ETIMEDOUT là ba câu chuyện khác nhau.'),
  remedy: L('Compare the live ConfigMap with ~/shop/k8s/api.yaml: `kubectl diff -f` shows what somebody changed by hand. Apply the file, and restart the api.', 'So ConfigMap đang chạy với ~/shop/k8s/api.yaml: `kubectl diff -f` cho thấy ai đó đã sửa tay những gì. Apply file đó, rồi restart api.'),
  find: ['curl -i -X POST https://shop.paperboat.example/api/checkout', 'kubectl logs deploy/api --tail=5', 'kubectl get svc', 'kubectl diff -f shop/k8s/api.yaml'],
  fix: ['kubectl apply -f shop/k8s/api.yaml', 'kubectl rollout restart deploy/api', 'kubectl rollout status deploy/api', 'sleep 20'],
  lesson: L('ENOTFOUND: the name is wrong. ECONNREFUSED: the name is right, but nobody listens there. ETIMEDOUT: somebody drops the packets on the way. Reading the error first saves most of the search.', 'ENOTFOUND: sai tên. ECONNREFUSED: đúng tên nhưng không ai lắng nghe ở đó. ETIMEDOUT: có kẻ vứt gói tin dọc đường. Đọc kỹ lỗi trước sẽ tiết kiệm phần lớn công tìm kiếm.'),
};

export const nginxConfig: Incident = {
  id: 'nginx-config',
  area: 'config',
  page: L('The front page of the shop is gone: 503. The web pods were moved to other nodes a moment ago, nothing else was released today.', 'Trang chủ của shop biến mất: 503. Các pod web vừa được chuyển sang node khác, ngoài ra hôm nay không phát hành gì.'),
  causes: [
    L('The nginx configuration in the ConfigMap has a syntax error, which only counts at the next start.', 'Cấu hình nginx trong ConfigMap có lỗi cú pháp, và chỉ lộ ra ở lần khởi động kế tiếp.'),
    L('The new nodes cannot pull the image of web.', 'Các node mới không pull được image của web.'),
    L('The new nodes do not have enough memory.', 'Các node mới không đủ bộ nhớ.'),
    L('The Service of web has lost its selector.', 'Service của web bị mất selector.'),
  ],
  inject(lab) {
    const config = lab.cluster.api.get('ConfigMap', 'web-nginx', 'shop');
    if (config?.data) {
      config.data = { 'default.conf': config.data['default.conf'].replace('return 200 "ok";', 'return 200 "ok"') };
      lab.cluster.api.touch(config);
    }
    asSomebody(lab, 'kubectl delete pods -l app=web --wait=false');
    pass(lab, 90);
  },
  fixed: (lab) => rolledOut(lab, 'web') && serving(lab),
  look: L('The pods crash right after they start. nginx names the file and the line in its log, and that file comes from a ConfigMap.', 'Các pod crash ngay sau khi khởi động. nginx ghi rõ file và dòng trong log, mà file đó đến từ một ConfigMap.'),
  remedy: L('Put the missing character back with `kubectl edit configmap web-nginx`, or apply the good file from ~/shop/k8s/web.yaml. Crashing pods wait longer and longer: `kubectl rollout restart` starts fresh ones at once.', 'Trả lại ký tự bị thiếu bằng `kubectl edit configmap web-nginx`, hoặc apply file tốt ở ~/shop/k8s/web.yaml. Pod đang crash sẽ chờ ngày một lâu: `kubectl rollout restart` tạo pod mới ngay.'),
  find: ['kubectl get pods -l app=web', 'kubectl logs deploy/web', 'kubectl get configmap web-nginx -o yaml', 'kubectl diff -f shop/k8s/web.yaml'],
  fix: ['kubectl apply -f shop/k8s/web.yaml', 'kubectl rollout restart deploy/web', 'kubectl rollout status deploy/web', 'sleep 20'],
  lesson: L('A bad configuration can lie in a ConfigMap for weeks, until something quite harmless restarts the pods. Change the configuration and restart at once, while you still remember what you did, and test it with `nginx -t` in the pipeline.', 'Một cấu hình hỏng có thể nằm trong ConfigMap hàng tuần, cho tới khi một việc vô hại nào đó restart các pod. Hãy đổi cấu hình rồi restart ngay, khi còn nhớ mình vừa làm gì, và kiểm tra bằng `nginx -t` trong pipeline.'),
};
