import { L } from '@techverse/i18n';
import type { OpsLab } from '../../../ops/lab';
import { revisionsOf, type Release } from '../../../ops/helm/release';
import { deployment, did, rolledOut, SHOP } from '../../../ops/room/checks';
import { step } from '../../../ops/room/job';
import { bench } from './lab';

const CHART = 'notify/chart';
const live = (lab: OpsLab, name: string, namespace: string): Release | undefined => revisionsOf(lab.cluster.api, name, namespace).findLast((release) => release.status === 'deployed');

export const helmReleases = bench({
  id: 'helm-releases',
  brief: L(
    'Redis came into the shop as a Helm chart: one package with templates, one set of values, one number for each release. Upgrade it, take it back, and then install a chart of your own.',
    'Redis vào shop dưới dạng một Helm chart: một gói gồm template, một bộ values, mỗi lần phát hành một con số. Hãy nâng cấp nó, rút lại, rồi cài một chart của chính bạn.',
  ),
  handover: L('Your chart runs. Now change it the way a pipeline does, and leave staging as you found it.', 'Chart của bạn đang chạy. Giờ hãy thay đổi nó theo cách một pipeline làm, và trả staging về như lúc đầu.'),
  debrief: L(
    'Helm keeps every release with its values and its manifests, so a rollback brings back everything together: images, settings, services. What it does not bring back is data. And whatever somebody changes by hand is overwritten by the next upgrade.',
    'Helm giữ mọi release cùng values và manifest của nó, nên một lần rollback đưa về tất cả cùng lúc: image, thiết lập, service. Thứ nó không đưa về được là dữ liệu. Và những gì ai đó sửa bằng tay sẽ bị lần upgrade sau ghi đè.',
  ),
  objectives: [
    step(
      'learn',
      'list',
      L('Which releases are installed, and what is their history?', 'Đang cài những release nào, và lịch sử của chúng ra sao?'),
      L('`helm list -A` for all namespaces, `helm history redis` for one release.', '`helm list -A` cho mọi namespace, `helm history redis` cho một release.'),
      ['helm list -A', 'helm history redis'],
      (lab) => did(lab, 'helm:list') && did(lab, 'helm:history:redis'),
    ),
    step(
      'learn',
      'values',
      L('Is there a newer redis chart, and what can be set in it?', 'Có chart redis nào mới hơn không, và đặt được những gì trong đó?'),
      L('`helm search repo redis -l` lists the versions, `helm show values paperboat/redis` the settings with their defaults, `helm get values redis` only what somebody has changed here.', '`helm search repo redis -l` liệt kê các phiên bản, `helm show values paperboat/redis` cho xem thiết lập cùng giá trị mặc định, `helm get values redis` chỉ cho xem những gì đã bị đổi ở đây.'),
      ['helm repo list', 'helm search repo redis -l', 'helm show values paperboat/redis', 'helm get values redis'],
      (lab) => did(lab, 'helm:search') && did(lab, 'helm:show'),
    ),
    step(
      'practice',
      'upgrade',
      L('Upgrade redis in the shop to chart 1.5.0, with a memory limit of 128mb of its own', 'Nâng cấp redis trong shop lên chart 1.5.0, với giới hạn bộ nhớ riêng 128mb'),
      L('`helm upgrade redis paperboat/redis --version 1.5.0 --set maxmemory=128mb`. Add `--dry-run` first to read what would be sent, and `--atomic` to go back by itself if it fails.', '`helm upgrade redis paperboat/redis --version 1.5.0 --set maxmemory=128mb`. Thêm `--dry-run` trước để đọc những gì sẽ được gửi, và `--atomic` để tự quay lại nếu thất bại.'),
      ['helm upgrade redis paperboat/redis --version 1.5.0 --set maxmemory=128mb', 'kubectl rollout status deploy/redis', 'helm get values redis', 'kubectl exec deploy/redis -- redis-cli config get maxmemory'],
      (lab) => live(lab, 'redis', SHOP)?.chart.version === '1.5.0' && live(lab, 'redis', SHOP)?.config.maxmemory === '128mb' && rolledOut(lab, 'redis'),
    ),
    step(
      'practice',
      'rollback',
      L('Take the upgrade back with Helm', 'Rút lại lần nâng cấp bằng Helm'),
      L('`helm rollback redis` goes to the revision before, `helm rollback redis 1` to a certain one. The history does not get shorter: going back is a new revision, too.', '`helm rollback redis` về revision ngay trước, `helm rollback redis 1` về đúng một revision. Lịch sử không ngắn đi: quay lại cũng là một revision mới.'),
      ['helm rollback redis', 'kubectl rollout status deploy/redis', 'helm history redis'],
      (lab) => live(lab, 'redis', SHOP)?.chart.version === '1.4.2' && (live(lab, 'redis', SHOP)?.revision ?? 0) >= 3 && rolledOut(lab, 'redis'),
    ),
    step(
      'practice',
      'check',
      L('Your own chart lies in ~/notify/chart. Check it, and look at the YAML it makes', 'Chart của bạn nằm trong ~/notify/chart. Kiểm tra nó, và xem YAML mà nó tạo ra'),
      L('`helm lint` finds mistakes in the chart, `helm template NAME FOLDER` prints the finished manifests and touches no cluster.', '`helm lint` tìm lỗi trong chart, `helm template TÊN THƯ_MỤC` in ra manifest hoàn chỉnh mà không chạm vào cluster nào.'),
      [`helm lint ${CHART}`, `helm template notify ${CHART}`],
      (lab) => did(lab, 'helm:lint') && did(lab, 'helm:template'),
    ),
    step(
      'practice',
      'install',
      L('Install it in staging as `notify`, and wait until its pods run', 'Cài nó vào staging với tên `notify`, và đợi tới khi các pod chạy'),
      L('`helm install notify notify/chart -n staging`, then `kubectl rollout status deploy/notify -n staging`. A name with a slash is a folder here because the folder exists.', '`helm install notify notify/chart -n staging`, rồi `kubectl rollout status deploy/notify -n staging`. Tên có dấu gạch chéo ở đây là thư mục, vì thư mục đó tồn tại.'),
      [`helm install notify ${CHART} -n staging`, 'kubectl rollout status deploy/notify -n staging', 'helm status notify -n staging'],
      (lab) => live(lab, 'notify', 'staging') !== undefined && rolledOut(lab, 'notify', 'staging'),
    ),
    step(
      'build',
      'production',
      L('Try the production values in staging: three replicas, channel sms', 'Thử bộ values của production trên staging: ba replica, kênh sms'),
      L('`helm upgrade --install notify notify/chart -n staging -f notify/chart/values-production.yaml`. With `--install` the same line works the first time and every time after: that is what pipelines run.', '`helm upgrade --install notify notify/chart -n staging -f notify/chart/values-production.yaml`. Có `--install`, cùng một dòng này dùng được cho lần đầu và mọi lần sau: đó là thứ pipeline chạy.'),
      [`helm upgrade --install notify ${CHART} -n staging -f ${CHART}/values-production.yaml`, 'kubectl rollout status deploy/notify -n staging', 'kubectl get deploy,configmap -n staging'],
      (lab) => (deployment(lab, 'notify', 'staging')?.spec.replicas ?? 0) === 3 && rolledOut(lab, 'notify', 'staging') && (live(lab, 'notify', 'staging')?.values.config as Record<string, unknown> | undefined)?.CHANNEL === 'sms',
      { once: true },
    ),
    step(
      'build',
      'gone',
      L('Remove the release, and make sure that nothing of it is left', 'Gỡ release, và bảo đảm không còn sót lại gì'),
      L('`helm uninstall notify -n staging` deletes everything the chart has made. Volumes of a StatefulSet would stay.', '`helm uninstall notify -n staging` xoá mọi thứ chart đã tạo. Riêng volume của StatefulSet thì ở lại.'),
      ['helm uninstall notify -n staging', 'sleep 10', 'kubectl get all -n staging', 'helm list -A'],
      (lab) => live(lab, 'notify', 'staging') === undefined && deployment(lab, 'notify', 'staging') === undefined,
      { final: true },
    ),
  ],
});
