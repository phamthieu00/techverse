import { L } from '@techverse/i18n';
import { nginxConfig } from '../../../ops/cluster/apps';
import type { OpsLab } from '../../../ops/lab';
import { DB_PASSWORD } from '../../../ops/production/seed';
import { database, dataSafe, deployment, did, envOf, fileOf, looked, podsOf, rolledOut, secretOf, serving, SHOP } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench } from './lab';

const bannerOf = (lab: OpsLab): string => lab.cluster.api.get('ConfigMap', 'api-config', SHOP)?.data?.BANNER ?? '';
const NEW_PASSWORD = 'paper-crane-19';

/** The pods of `web` whose nginx really answers for robots.txt by now. */
const robots = (lab: OpsLab): boolean => {
  const pods = podsOf(lab, { app: 'web' });
  return (
    pods.length > 0 &&
    pods.every((pod) => {
      const process = lab.cluster.runs.get(pod.metadata.uid)?.main[0]?.process;
      const config = process && nginxConfig(process);
      return config !== undefined && config !== null && !('error' in config) && config.replies.some(({ path, status }) => path.startsWith('/robots.txt') && status === 200);
    })
  );
};

export const configAndSecrets = bench({
  id: 'config-and-secrets',
  brief: L(
    'Most changes in production are not new versions but new settings. Change some of them today, and learn the question that matters each time: when do the running programs notice?',
    'Phần lớn thay đổi trên production không phải phiên bản mới mà là thiết lập mới. Hôm nay hãy đổi vài thứ, và học câu hỏi quan trọng mỗi lần: khi nào chương trình đang chạy mới nhận ra?',
  ),
  handover: L('Now the serious one: a password that has to go, while customers are paying.', 'Giờ tới việc nghiêm túc: một mật khẩu phải bị thay, trong lúc khách đang thanh toán.'),
  debrief: L(
    'Environment variables are read once, at the start. Mounted files follow within a minute, but the program has to read them again. And a password is changed without a gap when old and new are both valid for a while.',
    'Biến môi trường chỉ được đọc một lần, lúc khởi động. File được mount sẽ theo kịp trong khoảng một phút, nhưng chương trình phải tự đọc lại. Còn mật khẩu thì thay được mà không gián đoạn khi cả cũ lẫn mới cùng dùng được trong một thời gian.',
  ),
  objectives: [
    step(
      'learn',
      'where',
      L('Where does the api get its settings from? Read the ConfigMap, then the environment inside a pod', 'api lấy thiết lập từ đâu? Đọc ConfigMap, rồi đọc biến môi trường bên trong pod'),
      L('`kubectl get configmap api-config -o yaml`, and `kubectl exec deploy/api -- env`.', '`kubectl get configmap api-config -o yaml`, và `kubectl exec deploy/api -- env`.'),
      ['kubectl get configmap api-config -o yaml', 'kubectl exec deploy/api -- env'],
      (lab) => looked(lab, 'ConfigMap') && did(lab, `exec:${SHOP}/api-*`),
    ),
    step(
      'learn',
      'secret',
      L('Is a Secret secret? Read the database password out of `api-secrets`', 'Secret có bí mật không? Đọc mật khẩu database trong `api-secrets`'),
      L('The value is only written in base64, which is no encryption: `-o jsonpath` and `base64 -d` undo it. What protects it is who may read Secrets.', 'Giá trị chỉ được viết dưới dạng base64, vốn không phải mã hoá: `-o jsonpath` và `base64 -d` giải ra ngay. Thứ bảo vệ nó là ai được quyền đọc Secret.'),
      ['kubectl describe secret api-secrets', "kubectl get secret api-secrets -o jsonpath='{.data.DB_PASSWORD}' | base64 -d"],
      (lab) => looked(lab, 'Secret') && lab.session.lines.some((line) => line.kind === 'out' && typeof line.text === 'string' && line.text.includes(DB_PASSWORD)),
    ),
    step(
      'practice',
      'banner',
      L('Announce the sale: give `BANNER` in `api-config` a text, in the file and in the cluster', 'Thông báo khuyến mãi: đặt nội dung cho `BANNER` trong `api-config`, cả trong file lẫn trong cluster'),
      L('Change ~/shop/k8s/api.yaml and apply it. Then ask `https://shop.paperboat.example/api/products`: the banner in the answer is still empty.', 'Sửa ~/shop/k8s/api.yaml rồi apply. Sau đó hỏi `https://shop.paperboat.example/api/products`: banner trong câu trả lời vẫn trống.'),
      [`sed -i 's/BANNER: ""/BANNER: "Winter sale until Sunday"/' shop/k8s/api.yaml`, 'kubectl apply -f shop/k8s/api.yaml', 'curl https://shop.paperboat.example/api/products'],
      (lab) => bannerOf(lab) !== '' && fileOf(lab, 'shop/k8s/api.yaml').includes(bannerOf(lab)),
    ),
    step(
      'practice',
      'reread',
      L('Make every api pod show the new banner, without a gap', 'Làm cho mọi pod api hiện banner mới, không gián đoạn'),
      L('The pods have read their environment when they started. `kubectl rollout restart deploy/api` gives you new ones, one at a time.', 'Các pod đã đọc biến môi trường lúc khởi động. `kubectl rollout restart deploy/api` cho bạn pod mới, từng cái một.'),
      ['kubectl rollout restart deploy/api', 'kubectl rollout status deploy/api', 'curl https://shop.paperboat.example/api/products'],
      (lab) => bannerOf(lab) !== '' && rolledOut(lab, 'api') && podsOf(lab, { app: 'api' }).every((pod) => envOf(lab, pod).BANNER === bannerOf(lab)),
    ),
    step(
      'practice',
      'mounted',
      L('`web` mounts its nginx configuration as a file. Add a `/robots.txt` that answers 200, and make every web pod use it', '`web` mount cấu hình nginx dưới dạng file. Thêm `/robots.txt` trả về 200, và làm cho mọi pod web dùng nó'),
      L('Add `location = /robots.txt { return 200 "User-agent: *"; }` to `web-nginx` in ~/shop/k8s/web.yaml and apply. The file in the pods follows within a minute; then test it with `nginx -t` and load it with `nginx -s reload` in each pod.', 'Thêm `location = /robots.txt { return 200 "User-agent: *"; }` vào `web-nginx` trong ~/shop/k8s/web.yaml rồi apply. File trong pod theo kịp trong vòng một phút; sau đó kiểm tra bằng `nginx -t` và nạp bằng `nginx -s reload` trong từng pod.'),
      [
        String.raw`sed -i 's|^      location /healthz {|      location = /robots.txt {\n        return 200 "User-agent: *";\n      }\n      location /healthz {|' shop/k8s/web.yaml`,
        'kubectl apply -f shop/k8s/web.yaml',
        'sleep 70',
        'kubectl exec deploy/web -- nginx -t',
        'for POD in $(kubectl get pods -l app=web -o name); do kubectl exec $POD -- nginx -s reload; done',
        'curl https://shop.paperboat.example/robots.txt',
      ],
      robots,
    ),
    step(
      'practice',
      'create',
      L('Create a Secret `mail-token` with a key `TOKEN`', 'Tạo Secret `mail-token` với khoá `TOKEN`'),
      L('`kubectl create secret generic NAME --from-literal=KEY=VALUE`. With `--dry-run=client -o yaml` you see the file instead. Never commit that file.', '`kubectl create secret generic TÊN --from-literal=KHOÁ=GIÁ_TRỊ`. Thêm `--dry-run=client -o yaml` để xem file thay vì tạo. Đừng bao giờ commit file đó.'),
      ['kubectl create secret generic mail-token --from-literal=TOKEN=paper-mail-2026', 'kubectl describe secret mail-token'],
      (lab) => (secretOf(lab, 'mail-token', 'TOKEN') ?? '') !== '',
    ),
    step(
      'practice',
      'use',
      L('Give it to the worker as `MAIL_TOKEN`, as a reference and not as plain text', 'Đưa nó cho worker dưới tên `MAIL_TOKEN`, bằng tham chiếu chứ không ghi thẳng giá trị'),
      L('`kubectl set env deploy/worker --from=secret/mail-token --prefix=MAIL_` writes a `secretKeyRef` for each key.', '`kubectl set env deploy/worker --from=secret/mail-token --prefix=MAIL_` ghi một `secretKeyRef` cho mỗi khoá.'),
      ['kubectl set env deploy/worker --from=secret/mail-token --prefix=MAIL_', 'kubectl rollout status deploy/worker', 'kubectl set env deploy/worker --list'],
      (lab) => {
        const token = secretOf(lab, 'mail-token', 'TOKEN') ?? '';
        const plain = deployment(lab, 'worker')?.spec.template.spec.containers[0].env?.some((entry) => entry.name === 'MAIL_TOKEN' && entry.value !== undefined);
        return token !== '' && !plain && rolledOut(lab, 'worker') && podsOf(lab, { app: 'worker' }).every((pod) => envOf(lab, pod).MAIL_TOKEN === token);
      },
    ),
    step(
      'build',
      'second',
      L('The database password has leaked. Prepare a second login: the database role `shop_b`, with a new password and the rights of `shop`', 'Mật khẩu database đã bị lộ. Chuẩn bị tài khoản thứ hai: role database `shop_b`, có mật khẩu mới và quyền của `shop`'),
      L(`In psql on postgres-0: \`CREATE ROLE shop_b LOGIN PASSWORD '…' IN ROLE shop;\`. The old login goes on working, so nobody notices anything yet.`, `Trong psql trên postgres-0: \`CREATE ROLE shop_b LOGIN PASSWORD '…' IN ROLE shop;\`. Tài khoản cũ vẫn dùng được, nên chưa ai nhận ra gì.`),
      [`kubectl exec postgres-0 -- psql -U shop -c "CREATE ROLE shop_b LOGIN PASSWORD '${NEW_PASSWORD}' IN ROLE shop"`],
      (lab) => (database(lab)?.['role:shop_b'] ?? '') !== '',
    ),
    step(
      'build',
      'rotate',
      L('Move `api` and `worker` over to it. No customer may see an error', 'Chuyển `api` và `worker` sang tài khoản đó. Không khách nào được gặp lỗi'),
      L('`DB_USER` is in the ConfigMap `api-config`, `DB_PASSWORD` in the Secret `api-secrets`. Change both, then restart both deployments and let a minute pass with `sleep 60`. A Secret can be patched with `stringData`, which needs no base64.', '`DB_USER` nằm trong ConfigMap `api-config`, `DB_PASSWORD` trong Secret `api-secrets`. Đổi cả hai, rồi restart cả hai deployment và cho một phút trôi qua bằng `sleep 60`. Có thể patch Secret bằng `stringData`, không cần base64.'),
      [
        `kubectl patch secret api-secrets -p '{"stringData":{"DB_PASSWORD":"${NEW_PASSWORD}"}}'`,
        "sed -i 's/DB_USER: shop$/DB_USER: shop_b/' shop/k8s/api.yaml",
        'kubectl apply -f shop/k8s/api.yaml',
        'kubectl rollout restart deploy/api deploy/worker',
        'kubectl rollout status deploy/api',
        'kubectl rollout status deploy/worker',
        'sleep 60',
        'kubectl logs deploy/api --tail=3',
      ],
      (lab) => {
        const pods = [...podsOf(lab, { app: 'api' }), ...podsOf(lab, { app: 'worker' })];
        return pods.length > 0 && pods.every((pod) => envOf(lab, pod).DB_USER === 'shop_b' && envOf(lab, pod).DB_PASSWORD !== DB_PASSWORD) && rolledOut(lab, 'api') && rolledOut(lab, 'worker') && serving(lab, 60) && dataSafe(lab);
      },
    ),
  ],
});
