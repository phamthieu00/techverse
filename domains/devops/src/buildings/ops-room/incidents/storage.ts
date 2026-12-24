import { L } from '@techverse/i18n';
import { pass } from '../../../ops/lab';
import { RESTORE_POD } from '../../../ops/production/runbooks';
import { asSomebody, database, dataSafe, ORDERS, put, rolledOut, serving } from '../../../ops/room/checks';
import type { Incident } from './types';

const REPORTS = `# The sales reports of the finance team
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: reports-data
  namespace: shop
spec:
  accessModes: ["ReadWriteOnce"]
  storageClassName: fast-sdd
  resources:
    requests:
      storage: 5Gi
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: reports
  namespace: shop
spec:
  replicas: 1
  selector:
    matchLabels:
      app: reports
  template:
    metadata:
      labels:
        app: reports
    spec:
      containers:
        - name: reports
          image: nginx:1.29-alpine
          volumeMounts:
            - name: data
              mountPath: /usr/share/nginx/html/reports
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: reports-data
`;

export const storageClass: Incident = {
  id: 'storage-class',
  area: 'storage',
  page: L('Finance wants its sales reports today. The new deployment `reports` is Pending, and so is its volume.', 'Phòng tài chính cần báo cáo bán hàng trong hôm nay. Deployment mới `reports` đang Pending, volume của nó cũng vậy.'),
  causes: [
    L('The claim names a storage class that does not exist.', 'Claim nêu một storage class không tồn tại.'),
    L('The storage driver is not running.', 'Trình điều khiển lưu trữ không chạy.'),
    L('The quota for storage is used up.', 'Quota lưu trữ đã dùng hết.'),
    L('The volume is still attached to another node.', 'Volume vẫn đang gắn vào node khác.'),
  ],
  inject(lab) {
    put(lab, 'reports/reports.yaml', REPORTS);
    asSomebody(lab, 'kubectl apply -f reports/reports.yaml');
    pass(lab, 100);
  },
  fixed: (lab) => rolledOut(lab, 'reports') && serving(lab),
  look: L('The pod waits for its claim, so ask the claim: `kubectl describe pvc reports-data`. Then compare with `kubectl get storageclass`.', 'Pod đang chờ claim của nó, vậy hãy hỏi claim: `kubectl describe pvc reports-data`. Rồi so với `kubectl get storageclass`.'),
  remedy: L('The class of a claim cannot be changed afterwards. Correct ~/reports/reports.yaml, delete what is there, and apply it again. Nothing is lost: this volume has never existed.', 'Class của một claim không đổi được về sau. Hãy sửa ~/reports/reports.yaml, xoá những gì đang có rồi apply lại. Không mất gì cả: volume này chưa từng tồn tại.'),
  find: ['kubectl get pods,pvc', 'kubectl describe pvc reports-data', 'kubectl get storageclass'],
  fix: ["sed -i 's/fast-sdd/fast-ssd/' reports/reports.yaml", 'kubectl delete -f reports/reports.yaml', 'kubectl apply -f reports/reports.yaml', 'kubectl rollout status deploy/reports', 'sleep 20'],
  lesson: L('Most of a claim is written in stone. That is harmless on the first day and serious later, so check a new claim with `kubectl get pvc` before anything writes to it.', 'Phần lớn nội dung của một claim là bất biến. Ngày đầu thì vô hại, về sau thì nghiêm trọng, nên hãy kiểm tra claim mới bằng `kubectl get pvc` trước khi có gì ghi vào đó.'),
};

export const volumeFull: Incident = {
  id: 'volume-full',
  area: 'storage',
  page: L('The database restarts in a loop, and the shop is down with it.', 'Database restart liên tục, và shop sập theo.'),
  causes: [
    L('The volume of the database is full.', 'Volume của database đã đầy.'),
    L('The database is killed at its memory limit.', 'Database bị giết khi chạm memory limit.'),
    L('The password of the database was changed.', 'Mật khẩu của database đã bị đổi.'),
    L('The node of the database has lost its connection.', 'Node của database bị mất kết nối.'),
  ],
  inject(lab) {
    const data = database(lab);
    if (data) data.full = 'yes';
    pass(lab, 100);
  },
  fixed: (lab) => database(lab)?.full === undefined && dataSafe(lab) && serving(lab),
  look: L('`kubectl logs postgres-0 --previous` has the last line before the end. PANIC is as serious as it sounds, and it names its reason.', '`kubectl logs postgres-0 --previous` có dòng cuối trước khi kết thúc. PANIC nghiêm trọng đúng như tên gọi, và nó nêu rõ lý do.'),
  remedy: L('The storage class allows expansion: ask for more in the claim `data-postgres-0`, and the volume grows while everything stays in place. Never delete the claim; it is the data.', 'Storage class cho phép mở rộng: hãy xin thêm dung lượng trong claim `data-postgres-0`, volume sẽ lớn lên mà dữ liệu vẫn nguyên chỗ. Đừng bao giờ xoá claim; nó chính là dữ liệu.'),
  find: ['kubectl get pods -l app=postgres', 'kubectl logs postgres-0 --previous', 'kubectl get pvc', 'kubectl get storageclass'],
  fix: [`kubectl patch pvc data-postgres-0 -p '{"spec":{"resources":{"requests":{"storage":"40Gi"}}}}'`, 'sleep 10', 'kubectl delete pod postgres-0', 'kubectl wait --for=condition=ready pod/postgres-0 --timeout=120s', 'sleep 30'],
  lesson: L('A volume grows online but never shrinks. The template of the StatefulSet still says 20Gi and cannot be edited: note the difference, and set an alert at eighty per cent, when there is still time to think.', 'Volume mở rộng được khi đang chạy nhưng không bao giờ thu nhỏ. Template của StatefulSet vẫn ghi 20Gi và không sửa được: hãy ghi chú lại chỗ lệch này, và đặt cảnh báo ở mức tám mươi phần trăm, khi vẫn còn thời gian để nghĩ.'),
};

export const failedBackup: Incident = {
  id: 'failed-backup',
  area: 'storage',
  page: L('Last night there was no database backup. The job says Failed, and tonight it will run again just the same.', 'Đêm qua không có bản sao lưu database nào. Job báo Failed, và tối nay nó sẽ lại chạy y như thế.'),
  causes: [
    L('The backup asks for a database host that does not exist.', 'Bản sao lưu gọi tới một host database không tồn tại.'),
    L('The volume for the backups is full.', 'Volume chứa bản sao lưu đã đầy.'),
    L('The schedule of the job is wrong.', 'Lịch chạy của job bị sai.'),
    L('A NetworkPolicy keeps the job away from the database.', 'Một NetworkPolicy ngăn job tới database.'),
  ],
  inject(lab) {
    asSomebody(lab, "sed 's/pg_dump -h postgres /pg_dump -h postgres-primary /' shop/k8s/backup.yaml > /tmp/backup.yaml", 'kubectl apply -f /tmp/backup.yaml', 'rm /tmp/backup.yaml', 'kubectl create job db-backup-nightly --from=cronjob/db-backup');
    pass(lab, 120);
  },
  fixed(lab) {
    const { api } = lab.cluster;
    const command = api.get('CronJob', 'db-backup', 'shop')?.spec.jobTemplate.spec.template.spec.containers[0].command?.join(' ') ?? '';
    const broken = api.get('Job', 'db-backup-nightly', 'shop');
    const fresh = api.list('Job', 'shop').some((job) => job.spec.template.spec.containers[0].command?.join(' ') === command && job.status.conditions?.some((condition) => condition.type === 'Complete') && job.metadata.creationTimestamp > (broken?.metadata.creationTimestamp ?? '2026-12-24T07:05:00Z'));
    return command.includes('pg_dump') && !command.includes('postgres-primary') && fresh && serving(lab);
  },
  look: L('A failed job keeps its pods, and their logs with them: `kubectl logs job/db-backup-nightly`. Which host does it call, and which services are there?', 'Job thất bại vẫn giữ các pod và log của chúng: `kubectl logs job/db-backup-nightly`. Nó gọi host nào, và có những service nào?'),
  remedy: L('Correct the CronJob, then do not wait for tonight: `kubectl create job --from=cronjob/db-backup` runs it now. A backup counts only when it has been written.', 'Sửa CronJob, rồi đừng đợi tới tối: `kubectl create job --from=cronjob/db-backup` chạy nó ngay. Một bản sao lưu chỉ có giá trị khi đã được ghi xong.'),
  find: ['kubectl get jobs', 'kubectl logs job/db-backup-nightly', 'kubectl get svc', 'kubectl diff -f shop/k8s/backup.yaml'],
  fix: ['kubectl apply -f shop/k8s/backup.yaml', 'kubectl create job backup-now --from=cronjob/db-backup', 'kubectl wait --for=condition=complete job/backup-now --timeout=120s', 'kubectl logs job/backup-now', 'kubectl delete job db-backup-nightly'],
  lesson: L('Changing a CronJob changes the next job, not the ones that already exist. And nobody misses a backup until the day it is needed: alert when the last success is older than a day, not only when a job fails.', 'Sửa CronJob chỉ đổi job kế tiếp, không đổi những job đã có. Và không ai nhớ tới bản sao lưu cho tới ngày cần nó: hãy cảnh báo khi lần thành công gần nhất đã quá một ngày, đừng chỉ cảnh báo khi job thất bại.'),
};

export const lostOrders: Incident = {
  id: 'lost-orders',
  area: 'storage',
  page: L('The warehouse sees no orders at all. Everything is green. A developer admits to having tried out a clean-up script this afternoon, on staging of course.', 'Kho hàng không thấy đơn nào cả. Mọi thứ đều xanh. Một lập trình viên thú nhận chiều nay có thử một script dọn dẹp, tất nhiên là trên staging.'),
  causes: [
    L('The orders table in production has been emptied.', 'Bảng orders ở production đã bị xoá sạch dữ liệu.'),
    L('The worker no longer confirms orders.', 'worker không còn xác nhận đơn hàng.'),
    L('The api writes to the database of staging.', 'api đang ghi vào database của staging.'),
    L('The volume of the database is full.', 'Volume của database đã đầy.'),
  ],
  inject(lab) {
    const data = database(lab);
    if (data) data['table:shop:orders'] = '0';
    put(lab, 'runbooks/restore-pod.yaml', RESTORE_POD);
    pass(lab, 60);
  },
  fixed: (lab) => dataSafe(lab) && serving(lab),
  look: L('Pods and probes know nothing about rows. Ask the database itself: `kubectl exec -it postgres-0 -- psql -U shop`, then count the tables.', 'Pod và probe không biết gì về các dòng dữ liệu. Hãy hỏi thẳng database: `kubectl exec -it postgres-0 -- psql -U shop`, rồi đếm từng bảng.'),
  remedy: L(`The backups lie on the volume \`db-backups\`. ~/runbooks/restore-pod.yaml starts a pod that sees them and may talk to the database. Feed the newest file to psql, then count again: there were ${ORDERS.toLocaleString('en')} orders last night.`, `Các bản sao lưu nằm trên volume \`db-backups\`. ~/runbooks/restore-pod.yaml khởi động một pod thấy được chúng và được phép nói chuyện với database. Nạp file mới nhất vào psql, rồi đếm lại: đêm qua có ${ORDERS.toLocaleString('vi')} đơn.`),
  find: ['kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM orders"', 'kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM customers"', 'kubectl get pvc,cronjob'],
  fix: ['kubectl apply -f runbooks/restore-pod.yaml', 'kubectl wait --for=condition=ready pod/restore --timeout=120s', 'kubectl exec restore -- ls -l /backup', "kubectl exec restore -- sh -c 'psql shop < /backup/shop-2026-12-23.sql'", 'kubectl exec postgres-0 -- psql -U shop -c "SELECT count(*) FROM orders"', 'kubectl delete pod restore'],
  lesson: L('Kubernetes keeps programs alive, not data. What was ordered since last night is still missing: how much you may lose is decided by how often you back up, long before the accident. Practise the restore, and keep production passwords away from laptops.', 'Kubernetes giữ cho chương trình sống, không giữ dữ liệu. Những đơn đặt từ đêm qua tới giờ vẫn thiếu: mất bao nhiêu là do tần suất sao lưu quyết định, từ rất lâu trước tai nạn. Hãy tập khôi phục, và đừng để mật khẩu production trên laptop.'),
};
