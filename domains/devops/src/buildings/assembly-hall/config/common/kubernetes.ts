import { L } from '@techverse/i18n';
import { CPU, TARGET } from '../../engine/flow';
import { has, type Plan } from '../../model/plan';
import { doc, file, type ConfigFile } from '../file';
import { cores, most, num, partitions, pods, RELEASE } from '../net';

/** The application and the workers as Kubernetes objects. The same on both sides. */

type Job = 'app' | 'worker';
const NAME: Record<Job, string> = { app: 'shop', worker: 'shop-worker' };
/** One folder for everything, because Argo CD and kustomize look at one folder. */
const PATH: Record<Job, string> = { app: 'k8s/shop/web', worker: 'k8s/shop/worker' };
const POOL: Record<Job, string> = { app: 'web', worker: 'jobs' };

export function deployment(plan: Plan, id: Job, registry: string): ConfigFile {
  const { cpu, memory } = pods(plan, id);
  const web = id === 'app';
  const text = doc`
    # ${PATH[id]}.yaml
    apiVersion: apps/v1
    kind: Deployment
    metadata:
      name: ${NAME[id]}
      namespace: shop
    spec:
      # no "replicas" here: the autoscaler decides
      strategy:
        rollingUpdate: { maxSurge: 25%, maxUnavailable: 0 }
      selector:
        matchLabels: { app: ${NAME[id]} }
      template:
        metadata:
          labels: { app: ${NAME[id]} }
        spec:
          terminationGracePeriodSeconds: ${web ? 45 : 120}
          nodeSelector: { pool: ${POOL[id]} }
          topologySpreadConstraints:
            - maxSkew: 1
              topologyKey: ${plan.zones > 1 ? 'topology.kubernetes.io/zone' : 'kubernetes.io/hostname'}
              whenUnsatisfiable: ScheduleAnyway
              labelSelector:
                matchLabels: { app: ${NAME[id]} }
          containers:
            - name: ${web ? 'web' : 'worker'}
              image: ${registry}/shop/web:${RELEASE}
              ${!web && 'args: [worker, --topic, orders.paid]'}
              ${web && 'ports: [{ containerPort: 8080 }]'}
              envFrom:
                - configMapRef: { name: shop-env }
                - secretRef: { name: shop-secrets }
              resources:
                requests: { cpu: "${cpu}", memory: ${memory}Gi }
                limits: { memory: ${memory}Gi }
              ${
                web && [
                  'readinessProbe:',
                  '  httpGet: { path: /healthz, port: 8080 }',
                  '  periodSeconds: 5',
                  'livenessProbe:',
                  '  httpGet: { path: /livez, port: 8080 }',
                  '  failureThreshold: 5',
                  'lifecycle:',
                  '  preStop: { sleep: { seconds: 10 } }',
                ]
              }
  `;
  return file(`${PATH[id]}.yaml`, 'yaml', text, [
    ['rollingUpdate', L('A new version starts beside the old one. No old pod stops before a new one is ready.', 'Phiên bản mới khởi động bên cạnh bản cũ. Pod cũ chỉ dừng khi pod mới đã sẵn sàng.')],
    [
      'topologyKey',
      plan.zones > 1
        ? L('Spreads the pods evenly over the rooms or zones. One of them may fail without taking all pods along.', 'Rải đều pod ra các phòng máy hoặc zone. Mất một nơi thì không mất hết pod.')
        : L('Spreads the pods evenly over the machines, so that one broken machine does not take all pods along.', 'Rải đều pod ra các máy, để một máy hỏng không kéo theo toàn bộ pod.'),
    ],
    ['requests:', L(`Each pod reserves ${cpu === 1 ? 'one core' : `${cpu} cores`}. That decides how many fit on a machine.`, `Mỗi pod giữ chỗ ${cpu} nhân. Con số này quyết định một máy chứa được bao nhiêu pod.`)],
    web && ['readinessProbe', L('Only a pod that answers here gets requests. This is not a reason to restart it.', 'Chỉ pod trả lời ở đây mới nhận request. Không trả lời thì bị tạm bỏ qua, chưa bị khởi động lại.')],
    web && ['preStop', L('Ten seconds between "you will be stopped" and the stop. In that time the load balancer forgets the pod.', 'Có mười giây giữa lúc báo dừng và lúc dừng thật. Trong thời gian đó load balancer kịp quên pod này.')],
    !web && ['terminationGracePeriodSeconds', L('A worker may finish its current job before it is stopped.', 'Worker được làm xong việc đang dở rồi mới bị dừng.')],
  ]);
}

/** What the queue may hold for each pod: the work of ten seconds. */
export const backlog = (cpus: number): number => Math.round((cpus * 1000 * 10) / CPU.chores);

export function scaling(plan: Plan, id: Job, source: { type: 'kafka'; brokers: string } | { type: 'sqs'; url: string; region: string } | null): ConfigFile {
  const { cpu, least, most: top } = pods(plan, id);
  const target = Math.round(TARGET * 100);
  // More readers than partitions would stand idle.
  const ceiling = source?.type === 'kafka' ? Math.min(top, partitions(plan)) : top;
  const length = backlog(cpu);
  const text = doc`
    # ${PATH[id]}-scaling.yaml
    ${
      source
        ? [
            'apiVersion: keda.sh/v1alpha1',
            'kind: ScaledObject',
            'metadata:',
            `  name: ${NAME[id]}`,
            '  namespace: shop',
            'spec:',
            `  scaleTargetRef: { name: ${NAME[id]} }`,
            `  minReplicaCount: ${Math.min(least, ceiling)}`,
            `  maxReplicaCount: ${ceiling}`,
            '  triggers:',
            ...(source.type === 'kafka'
              ? ['    - type: kafka', '      authenticationRef: { name: keda-kafka }', '      metadata:', `        bootstrapServers: ${source.brokers}`, '        consumerGroup: shop-workers', '        topic: orders.paid', `        lagThreshold: "${length}"`, '        tls: enable']
              : ['    - type: aws-sqs-queue', '      authenticationRef: { name: keda-aws }', '      metadata:', `        queueURL: ${source.url}`, `        awsRegion: ${source.region}`, `        queueLength: "${length}"`]),
          ]
        : [
            'apiVersion: autoscaling/v2',
            'kind: HorizontalPodAutoscaler',
            'metadata:',
            `  name: ${NAME[id]}`,
            '  namespace: shop',
            'spec:',
            `  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: ${NAME[id]} }`,
            `  minReplicas: ${least}`,
            `  maxReplicas: ${top}`,
            '  metrics:',
            '    - type: Resource',
            '      resource:',
            '        name: cpu',
            `        target: { type: Utilization, averageUtilization: ${target} }`,
            '  behavior:',
            '    scaleDown: { stabilizationWindowSeconds: 300 }',
          ]
    }
    ---
    apiVersion: policy/v1
    kind: PodDisruptionBudget
    metadata:
      name: ${NAME[id]}
      namespace: shop
    spec:
      maxUnavailable: ${top > 8 ? '25%' : 1}
      selector:
        matchLabels: { app: ${NAME[id]} }
  `;
  return file(`${PATH[id]}-scaling.yaml`, 'yaml', text, [
    source
      ? [source.type === 'kafka' ? 'lagThreshold' : 'queueLength', L(`One pod for every ${num(length).en} waiting messages. That is about ten seconds of work for it.`, `Cứ ${num(length).vi} thông điệp đang chờ thì có một pod. Đó là khoảng mười giây làm việc của nó.`)]
      : ['averageUtilization', L(`Pods are added until the average is ${target} percent of the reserved processor time.`, `Thêm pod cho tới khi mức dùng trung bình còn ${target} phần trăm CPU đã giữ chỗ.`)],
    source
      ? ['maxReplicaCount', source.type === 'kafka' && ceiling < top ? L('No more pods than partitions: each partition is read by one pod only.', 'Không nhiều pod hơn số partition: mỗi partition chỉ một pod đọc.') : L('More pods do not fit on the machines of this design.', 'Máy trong thiết kế này không chứa thêm pod được nữa.')]
      : ['maxReplicas', L(`That many fit on ${most(plan, id) === 1 ? 'the machine' : `the ${num(most(plan, id)).en} machines`} with ${cores(plan, id)} cores each. Beyond that, new pods stay pending.`, `${num(most(plan, id)).vi} máy, mỗi máy ${cores(plan, id)} nhân, chứa được ngần ấy pod. Nhiều hơn thì pod mới nằm ở trạng thái Pending.`)],
    !source && ['stabilizationWindowSeconds', L('Pods are added at once but removed only after five quiet minutes.', 'Thêm pod thì làm ngay, nhưng chỉ bớt sau năm phút yên ắng.')],
    ['maxUnavailable', L('When machines are emptied for an update, only this many pods may be missing at a time.', 'Khi dọn máy để cập nhật, chỉ được thiếu ngần này pod cùng lúc.')],
    source !== null && ['minReplicaCount', L('So many stay even when the queue is empty.', 'Hàng đợi có trống thì vẫn giữ lại ngần này pod.')],
  ]);
}

/** The settings every pod gets, and the door to the pods. */
export function service(plan: Plan, env: string[], nodePort: number): ConfigFile {
  const text = doc`
    # k8s/shop/service.yaml
    apiVersion: v1
    kind: Service
    metadata:
      name: shop
      namespace: shop
    spec:
      type: NodePort
      selector: { app: shop }
      ports:
        - port: 80
          targetPort: 8080
          nodePort: ${nodePort}
    ---
    apiVersion: v1
    kind: ConfigMap
    metadata:
      name: shop-env
      namespace: shop
    data:
      ${env}
  `;
  return file('k8s/shop/service.yaml', 'yaml', text, [
    ['selector', L('All ready pods with this label belong to the service. Pods come and go, the name stays.', 'Mọi pod sẵn sàng mang nhãn này đều thuộc service. Pod đến rồi đi, cái tên thì ở lại.')],
    [`nodePort: ${nodePort}`, L('Every machine of the cluster answers on this port. The load balancer uses it as the way in.', 'Máy nào trong cluster cũng trả lời ở cổng này. Load balancer dùng nó làm lối vào.')],
    ['kind: ConfigMap', L('Settings that are not secret. A change here needs a restart of the pods before it counts.', 'Các thiết lập không bí mật. Sửa ở đây thì phải khởi động lại pod mới có tác dụng.')],
    has(plan, 'pooler') && ['DB_HOST', L('The application only knows the connection pooler, not the database behind it.', 'Ứng dụng chỉ biết bộ gộp kết nối, không biết cơ sở dữ liệu phía sau.')],
  ]);
}
