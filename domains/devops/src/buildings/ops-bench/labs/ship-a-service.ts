import { L } from '@techverse/i18n';
import type { Pod } from '../../../ops/cluster/types';
import { memMi } from '../../../ops/cluster/units';
import type { OpsLab } from '../../../ops/lab';
import { deployment, envOf, podsOf, rolledOut, SHOP } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { heard, oneOf, ready, wall } from '../../../ops/room/network-checks';
import { GOOD_DOCKERFILE, isLean, REMOTE } from './docker-images';
import { bench, typed } from './lab';

const NAME = 'notify';
const FILE = 'shop/k8s/notify.yaml';

const MANIFEST = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: notify
  namespace: shop
  labels:
    app: notify
spec:
  replicas: 2
  selector:
    matchLabels:
      app: notify
  template:
    metadata:
      labels:
        app: notify
    spec:
      imagePullSecrets:
        - name: regcred
      containers:
        - name: notify
          image: ${REMOTE}
          ports:
            - name: http
              containerPort: 8080
          env:
            - name: MAIL_TOKEN
              valueFrom:
                secretKeyRef:
                  name: notify-secrets
                  key: MAIL_TOKEN
          readinessProbe:
            httpGet:
              path: /healthz
              port: http
            periodSeconds: 5
          livenessProbe:
            httpGet:
              path: /healthz
              port: http
            initialDelaySeconds: 10
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              memory: 128Mi
---
apiVersion: v1
kind: Service
metadata:
  name: notify
  namespace: shop
spec:
  selector:
    app: notify
  ports:
    - name: http
      port: 80
      targetPort: http
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-worker-to-notify
  namespace: shop
spec:
  podSelector:
    matchLabels:
      app: notify
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: worker
      ports:
        - port: 8080
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: notify
  namespace: shop
spec:
  minAvailable: 1
  selector:
    matchLabels:
      app: notify
`;

/** The pods of the deployment, whatever labels the learner has chosen. */
const pods = (lab: OpsLab): Pod[] => podsOf(lab, deployment(lab, NAME)?.spec.selector.matchLabels ?? { app: NAME });
const container = (lab: OpsLab) => deployment(lab, NAME)?.spec.template.spec.containers[0];

export const shipAService = bench({
  id: 'ship-a-service',
  scored: true,
  brief: L(
    'The warehouse wants an e-mail sent for every parcel. The program is finished and lies in ~/notify; nothing else exists. Bring it into production by yourself: image, secret, deployment, network, and protection. How you do it is up to you; what counts is what runs in the end.',
    'Kho hàng muốn gửi một e-mail cho mỗi kiện hàng. Chương trình đã viết xong, nằm trong ~/notify; ngoài ra chưa có gì. Hãy tự mình đưa nó lên production: image, secret, deployment, mạng và lớp bảo vệ. Làm cách nào tuỳ bạn; điều quan trọng là cuối cùng thứ gì đang chạy.',
  ),
  debrief: L(
    'From a folder with source code to a service that survives a drained node, and only the one program that needs it can reach it. That is the complete way to production, and you have walked it alone. The ops room next door is where it breaks.',
    'Từ một thư mục mã nguồn tới một dịch vụ sống được cả khi node bị drain, và chỉ đúng chương trình cần nó mới gọi được. Đó là trọn con đường lên production, và bạn đã tự đi một mình. Phòng trực bên cạnh là nơi mọi thứ hỏng hóc.',
  ),
  objectives: [
    step(
      'build',
      'image',
      L(`A lean image without secrets is in the registry as \`${REMOTE}\``, `Registry có một image gọn, không chứa bí mật, tên \`${REMOTE}\``),
      L('The Dockerfile in ~/notify is the hasty one. Small base, `npm ci --omit=dev`, `USER node`, CMD as a list, and a .dockerignore for `node_modules` and `.env`. The registry knows you as `deployer` with `boat-pull-7731`.', 'Dockerfile trong ~/notify là bản viết vội. Hãy dùng image nền nhỏ, `npm ci --omit=dev`, `USER node`, CMD dạng danh sách, và .dockerignore cho `node_modules` cùng `.env`. Registry biết bạn dưới tên `deployer`, mật khẩu `boat-pull-7731`.'),
      [
        "printf 'node_modules\\n.env\\n' > notify/.dockerignore",
        ...typed('notify/Dockerfile', GOOD_DOCKERFILE),
        `docker build -t ${REMOTE} notify`,
        'echo boat-pull-7731 | docker login registry.paperboat.example -u deployer --password-stdin',
        `docker push ${REMOTE}`,
      ],
      (lab) => {
        const found = lab.cluster.registry.find(REMOTE);
        return isLean(found) && !Object.keys(found?.files ?? {}).some((path) => /(^|\/)\.env$/.test(path));
      },
    ),
    step(
      'build',
      'token',
      L('The pods get their `MAIL_TOKEN` from a Secret', 'Các pod nhận `MAIL_TOKEN` từ một Secret'),
      L('Create the Secret first, and refer to it with `secretKeyRef` in the deployment. Without the token the program refuses to start.', 'Tạo Secret trước, rồi tham chiếu tới nó bằng `secretKeyRef` trong deployment. Không có token thì chương trình không chịu khởi động.'),
      ['kubectl create secret generic notify-secrets --from-literal=MAIL_TOKEN=paper-mail-2026', ...typed(FILE, MANIFEST), `kubectl apply -f ${FILE}`, 'kubectl rollout status deploy/notify'],
      (lab) => {
        const plain = container(lab)?.env?.some((entry) => entry.name === 'MAIL_TOKEN' && entry.value !== undefined) ?? true;
        return !plain && pods(lab).length > 0 && pods(lab).every((pod) => (envOf(lab, pod).MAIL_TOKEN ?? '') !== '');
      },
    ),
    step(
      'build',
      'running',
      L('A deployment `notify` runs this image in the shop with at least two pods, a readiness probe and a memory limit', 'Deployment `notify` chạy image này trong shop với ít nhất hai pod, có readiness probe và memory limit'),
      L('`kubectl create deployment … --dry-run=client -o yaml` gives you a first draft. The image is private, so the pods need `imagePullSecrets` with `regcred`. The program answers on port 8080 under `/healthz`.', '`kubectl create deployment … --dry-run=client -o yaml` cho bạn bản nháp đầu tiên. Image là private, nên pod cần `imagePullSecrets` với `regcred`. Chương trình trả lời ở cổng 8080, đường dẫn `/healthz`.'),
      ['kubectl get pods -l app=notify -o wide'],
      (lab) => container(lab)?.image === REMOTE && (deployment(lab, NAME)?.spec.replicas ?? 0) >= 2 && rolledOut(lab, NAME) && container(lab)?.readinessProbe !== undefined && memMi(container(lab)?.resources?.limits?.memory ?? '0') > 0,
    ),
    step(
      'build',
      'service',
      L('Inside the cluster it can be reached as `http://notify`', 'Bên trong cluster, gọi được nó bằng `http://notify`'),
      L('A Service on port 80 that leads to port 8080. Check with `kubectl get endpointslices` that it has found the pods.', 'Một Service ở cổng 80 dẫn tới cổng 8080. Kiểm tra bằng `kubectl get endpointslices` xem nó đã tìm thấy pod chưa.'),
      ['kubectl get endpointslices'],
      (lab) => ready(lab, NAME) >= 2 && lab.cluster.api.get('Service', NAME, SHOP)?.spec.ports?.some((port) => port.port === 80) === true,
    ),
    step(
      'build',
      'closed',
      L('The worker may call it, and nobody else in the shop', 'worker được gọi nó, ngoài ra không ai khác trong shop'),
      L('Everything is closed by `default-deny` already. You need one NetworkPolicy that lets pods with `app: worker` in on port 8080.', 'Mọi thứ đã bị `default-deny` đóng sẵn. Bạn cần một NetworkPolicy cho pod có `app: worker` đi vào cổng 8080.'),
      ['kubectl describe networkpolicy allow-worker-to-notify'],
      (lab) => wall(lab, oneOf(lab, 'worker'), pods(lab)[0], 8080) === null && ['web', 'api'].every((app) => typeof wall(lab, oneOf(lab, app), pods(lab)[0], 8080) === 'string'),
    ),
    step(
      'build',
      'budget',
      L('A drained node may never take all its pods at once', 'Khi drain một node, không bao giờ được mất hết pod của nó cùng lúc'),
      L('A PodDisruptionBudget with `minAvailable: 1`. With as many as there are pods it would block every drain.', 'Một PodDisruptionBudget với `minAvailable: 1`. Nếu đặt bằng đúng số pod, nó sẽ chặn mọi lần drain.'),
      ['kubectl get poddisruptionbudgets'],
      (lab) => {
        const count = pods(lab).length;
        const share = (value: string | number) => (String(value).endsWith('%') ? Math.ceil((count * Number.parseFloat(String(value))) / 100) : Number(value));
        return lab.cluster.api.list('PodDisruptionBudget', SHOP).some(({ spec }) => {
          const chosen = Object.entries(spec.selector.matchLabels ?? {});
          if (chosen.length === 0 || !chosen.every(([key, value]) => pods(lab)[0]?.metadata.labels?.[key] === value)) return false;
          const kept = spec.minAvailable !== undefined ? share(spec.minAvailable) : count - share(spec.maxUnavailable ?? 0);
          return kept >= 1 && kept < count;
        });
      },
    ),
    step(
      'build',
      'call',
      L('Prove it: call `http://notify/healthz` from a worker pod', 'Chứng minh: gọi `http://notify/healthz` từ một pod worker'),
      L('`kubectl exec deploy/worker -- curl -s http://notify/healthz`. Only a call from the right place proves the whole way.', '`kubectl exec deploy/worker -- curl -s http://notify/healthz`. Chỉ một cuộc gọi từ đúng chỗ mới chứng minh được cả con đường.'),
      ['kubectl exec deploy/worker -- curl -i http://notify/healthz'],
      (lab) => heard(lab, /^http:notify[\w.-]*:80\/.*:200$/),
      { final: true },
    ),
  ],
});
