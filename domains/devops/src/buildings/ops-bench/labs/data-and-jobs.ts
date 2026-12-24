import { L } from '@techverse/i18n';
import { memMi } from '../../../ops/cluster/units';
import type { OpsLab } from '../../../ops/lab';
import { RESTORE_POD } from '../../../ops/production/runbooks';
import { database, dataSafe, did, fileOf, looked, ORDERS, podsOf, serving, SHOP } from '../../../ops/room/checks';
import { labOf, step } from '../../../ops/room/job';
import { bench } from './lab';

/** 00:30, 06:30 and so on, or any other minute: four times a day, evenly. */
const SIX_HOURLY = /^\d{1,2} (\*\/6|0-23\/6|(0,6,12,18|1,7,13,19|2,8,14,20|3,9,15,21|4,10,16,22|5,11,17,23)) \* \* \*$/;

/** A backup that somebody started by hand and that has been written to the end. */
const ownBackup = (lab: OpsLab): boolean =>
  lab.cluster.api.list('Job', SHOP).some((job) => (job.metadata.annotations?.['cronjob.kubernetes.io/instantiate'] === 'manual' || !job.metadata.ownerReferences?.length) && job.spec.template.spec.containers[0].command?.join(' ').includes('pg_dump') && job.status.conditions?.some(({ type, status }) => type === 'Complete' && status === 'True'));

const postgres = (lab: OpsLab) => podsOf(lab, { app: 'postgres' })[0];

export const dataAndJobs = bench({
  id: 'data-and-jobs',
  options: { files: { 'runbooks/restore-pod.yaml': RESTORE_POD } },
  brief: L(
    'Pods come and go, orders must not. See how the database keeps its data, make a backup when you want one, and give the volume more room before it is full.',
    'Pod đến rồi đi, đơn hàng thì không được phép. Hãy xem database giữ dữ liệu ra sao, tạo bản sao lưu khi bạn cần, và mở rộng volume trước khi nó đầy.',
  ),
  handover: L(
    'The phone rings: a script that was meant for staging has emptied the table `orders` in production. Your backup is minutes old. Bring the orders back.',
    'Điện thoại reo: một script dành cho staging đã xoá sạch bảng `orders` trên production. Bản sao lưu của bạn mới vài phút tuổi. Hãy đưa các đơn hàng trở lại.',
  ),
  debrief: L(
    'The volume survived the pod, and the backup survived the mistake. These are two different protections, and only the second one helps against people. A backup that has never been restored is a hope; yours is proven now.',
    'Volume sống qua cái chết của pod, còn bản sao lưu sống qua sai lầm. Đó là hai lớp bảo vệ khác nhau, và chỉ lớp thứ hai cứu được khi con người gây lỗi. Bản sao lưu chưa từng được khôi phục chỉ là niềm hy vọng; của bạn thì đã được chứng minh.',
  ),
  objectives: [
    step(
      'learn',
      'volume',
      L('Find the disk of the database: its StatefulSet, the claim, and the volume', 'Tìm ổ đĩa của database: StatefulSet, claim, và volume'),
      L('`kubectl get statefulset,pvc,pv`. The claim `data-postgres-0` belongs to the name of the pod and not to the pod itself.', '`kubectl get statefulset,pvc,pv`. Claim `data-postgres-0` thuộc về tên của pod chứ không thuộc về chính pod đó.'),
      ['kubectl get statefulset,pvc,pv', 'kubectl describe pvc data-postgres-0'],
      (lab) => looked(lab, 'StatefulSet') && looked(lab, 'PersistentVolumeClaim'),
    ),
    step(
      'learn',
      'count',
      L('Count the orders, so that you know what must still be there later', 'Đếm số đơn hàng, để biết về sau phải còn lại những gì'),
      L('`kubectl exec -it postgres-0 -- psql -U shop` opens the database, `\\dt` lists the tables, and `SELECT count(*) FROM orders;` counts.', '`kubectl exec -it postgres-0 -- psql -U shop` mở database, `\\dt` liệt kê các bảng, và `SELECT count(*) FROM orders;` để đếm.'),
      ['kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM orders"'],
      (lab) => did(lab, 'sql:select:orders'),
    ),
    step(
      'learn',
      'return',
      L('Delete the pod `postgres-0`, wait for it, and count again', 'Xoá pod `postgres-0`, đợi nó trở lại, rồi đếm lần nữa'),
      L('It returns with the same name and the same volume. There is only one database, though: while it is away, customers get errors. Look at the screen on the left while it happens.', 'Nó trở lại với cùng tên và cùng volume. Nhưng chỉ có một database: trong lúc nó vắng mặt, khách sẽ gặp lỗi. Hãy nhìn màn hình cluster khi việc đó xảy ra.'),
      ['kubectl delete pod postgres-0', 'kubectl wait --for=condition=ready pod/postgres-0 --timeout=120s', 'kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM orders"'],
      (lab) => did(lab, `delete:Pod/${SHOP}/postgres-0`) && postgres(lab) !== undefined && lab.cluster.isReady(postgres(lab)) && dataSafe(lab),
    ),
    step(
      'practice',
      'backup',
      L('Do not wait for tonight: run the backup now, and read what it says', 'Đừng đợi tới tối: chạy sao lưu ngay, và đọc xem nó nói gì'),
      L('`kubectl create job NAME --from=cronjob/db-backup` makes a job from the template of the CronJob. `kubectl wait --for=condition=complete job/NAME`, then `kubectl logs job/NAME`.', '`kubectl create job TÊN --from=cronjob/db-backup` tạo job từ khuôn mẫu của CronJob. `kubectl wait --for=condition=complete job/TÊN`, rồi `kubectl logs job/TÊN`.'),
      ['kubectl create job backup-now --from=cronjob/db-backup', 'kubectl wait --for=condition=complete job/backup-now --timeout=120s', 'kubectl logs job/backup-now'],
      ownBackup,
    ),
    step(
      'practice',
      'schedule',
      L('Once a night is not enough any more. Back up every six hours, in the file and in the cluster', 'Mỗi đêm một lần không còn đủ. Hãy sao lưu sáu giờ một lần, cả trong file lẫn trong cluster'),
      L('The five fields are minute, hour, day, month, weekday: `30 */6 * * *`. The times are UTC. The file is ~/shop/k8s/backup.yaml.', 'Năm trường là phút, giờ, ngày, tháng, thứ: `30 */6 * * *`. Giờ tính theo UTC. File là ~/shop/k8s/backup.yaml.'),
      [`sed -i 's|schedule: .*|schedule: "30 */6 * * *"|' shop/k8s/backup.yaml`, 'kubectl apply -f shop/k8s/backup.yaml', 'kubectl get cronjobs'],
      (lab) => {
        const schedule = lab.cluster.api.get('CronJob', 'db-backup', SHOP)?.spec.schedule ?? '';
        return SIX_HOURLY.test(schedule) && fileOf(lab, 'shop/k8s/backup.yaml').includes(schedule);
      },
    ),
    step(
      'practice',
      'grow',
      L('Give the database 30Gi of room while it is running', 'Cho database 30Gi dung lượng trong lúc nó đang chạy'),
      L(`Raise the request of the claim \`data-postgres-0\` with \`kubectl patch pvc\` or \`kubectl edit pvc\`. The storage class allows it (\`ALLOWVOLUMEEXPANSION\`), but only upwards.`, `Tăng request của claim \`data-postgres-0\` bằng \`kubectl patch pvc\` hoặc \`kubectl edit pvc\`. Storage class cho phép (\`ALLOWVOLUMEEXPANSION\`), nhưng chỉ tăng được, không giảm được.`),
      ['kubectl get storageclass', `kubectl patch pvc data-postgres-0 -p '{"spec":{"resources":{"requests":{"storage":"30Gi"}}}}'`, 'sleep 30', 'kubectl get pvc'],
      (lab) => memMi(lab.cluster.api.get('PersistentVolumeClaim', 'data-postgres-0', SHOP)?.status.capacity?.storage ?? '0') >= 30 * 1024,
    ),
    step(
      'repair',
      'restore',
      L(`Restore the orders from your backup: all ${ORDERS.toLocaleString('en')} of them`, `Khôi phục đơn hàng từ bản sao lưu của bạn: đủ ${ORDERS.toLocaleString('vi')} đơn`),
      L('~/runbooks/restore-pod.yaml starts a pod that sees the backups in /backup and may talk to the database. List the files, then feed the newest one to `psql shop` inside that pod: `kubectl exec restore -- sh -c \'psql shop < /backup/FILE\'`.', '~/runbooks/restore-pod.yaml khởi động một pod thấy được các bản sao lưu trong /backup và được phép nói chuyện với database. Liệt kê file, rồi nạp file mới nhất vào `psql shop` bên trong pod đó: `kubectl exec restore -- sh -c \'psql shop < /backup/FILE\'`.'),
      ['kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM orders"', 'kubectl apply -f runbooks/restore-pod.yaml', 'kubectl wait --for=condition=ready pod/restore --timeout=120s', 'kubectl exec restore -- ls -l /backup', "kubectl exec restore -- sh -c 'psql shop < /backup/shop-2026-12-24.sql'"],
      dataSafe,
    ),
    step(
      'repair',
      'after',
      L('Count once more, and take the restore pod away', 'Đếm lại lần nữa, và xoá pod khôi phục'),
      L('Trust the number, not the output of the restore. The pod holds the password of the database, so it should not stay.', 'Hãy tin con số, đừng tin những gì lệnh khôi phục in ra. Pod này giữ mật khẩu database, nên không nên để nó ở lại.'),
      ['kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM orders"', 'kubectl delete pod restore', 'sleep 20'],
      (lab) => did(lab, 'sql:select:orders') && lab.cluster.api.get('Pod', 'restore', SHOP) === undefined && serving(lab),
      { final: true },
    ),
  ],
  enter(session, phase) {
    if (phase !== 'repair') return;
    const data = database(labOf(session));
    if (data) data['table:shop:orders'] = '0';
  },
});
