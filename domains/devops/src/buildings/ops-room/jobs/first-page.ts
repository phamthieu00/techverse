import { L } from '@techverse/i18n';
import { did, envOf, podsOf, rolledOut, serving, tagOf } from '../../../ops/room/checks';
import { OPS_PHASES, step, type OpsJob } from '../../../ops/room/job';
import { missingEnv } from '../incidents/release';
import { choices } from '../incidents/types';
import { pageOf } from '../pager';
import { onCall } from './shift';

const NEW = '1.9.0';
const IMAGE = 'registry.paperboat.example/shop/api';
const page = (lab: Parameters<typeof pageOf>[0]) => pageOf(lab, missingEnv.id);

/** The first night on call, step by step: what is hurt, why, stop it, repair it, write it down. */
export const firstPage: OpsJob = {
  id: 'first-page',
  scored: false,
  phases: OPS_PHASES,
  brief: L(
    'Your first page: a release hangs. Before you touch anything, find out three things, always in this order: who is hurt, what has changed, and what the program itself says.',
    'Báo động đầu tiên của bạn: một bản phát hành đang treo. Trước khi chạm vào thứ gì, hãy tìm hiểu ba điều, luôn theo thứ tự này: ai đang bị ảnh hưởng, cái gì vừa thay đổi, và chính chương trình nói gì.',
  ),
  handover: L(
    'You know enough to act. Stop the damage first, then repair at leisure: going back to the last good version is no defeat, it is the fastest safe step there is.',
    'Bạn đã biết đủ để hành động. Chặn thiệt hại trước, rồi hãy thong thả sửa: quay về bản tốt gần nhất không phải thất bại, đó là bước an toàn nhanh nhất.',
  ),
  debrief: L(
    'That is the whole craft in small: look, name the cause, stop, repair, write it down. The new version is live, its setting is in the file, and nobody outside noticed anything. In the drill range the pages come without steps.',
    'Đó là cả nghề này thu nhỏ: quan sát, chỉ ra nguyên nhân, chặn lại, sửa, ghi lại. Phiên bản mới đã chạy, thiết lập của nó nằm trong file, và bên ngoài không ai nhận ra gì. Ở bãi diễn tập, báo động đến mà không có các bước hướng dẫn.',
  ),
  start: () => onCall(missingEnv),
  objectives: [
    step(
      'detect',
      'ack',
      L('Read the page, and take it with `pager ack`', 'Đọc báo động, rồi nhận nó bằng `pager ack`'),
      L('`pager` alone shows the page and every alert. Taking it tells the others that they can go on sleeping.', 'Chỉ gõ `pager` sẽ thấy báo động và mọi cảnh báo. Nhận nó là báo cho người khác biết họ có thể ngủ tiếp.'),
      ['pager', 'pager ack'],
      (lab) => page(lab)?.acked === true,
    ),
    step(
      'detect',
      'customers',
      L('Are customers hurt? Ask the shop itself for `/api/products`', 'Khách có bị ảnh hưởng không? Hãy hỏi thẳng shop ở `/api/products`'),
      L('Call the shop from outside, the way a customer does: `https://shop.paperboat.example/api/products`.', 'Gọi shop từ bên ngoài, như một khách hàng: `https://shop.paperboat.example/api/products`.'),
      ['curl -i https://shop.paperboat.example/api/products'],
      (lab) => did(lab, 'http:shop.paperboat.example:443/api/products*'),
    ),
    step(
      'detect',
      'pods',
      L('What is different? List the pods and compare their ages', 'Có gì khác? Liệt kê các pod và so tuổi của chúng'),
      L('One pod is minutes old while the others are days old. The state behind READY says what it is doing.', 'Có một pod mới vài phút tuổi trong khi các pod khác đã nhiều ngày. Trạng thái sau cột READY cho biết nó đang làm gì.'),
      ['kubectl get pods', 'kubectl rollout history deploy/api'],
      (lab) => did(lab, 'look:Pod:*', 'describe:Pod/*'),
    ),
    step(
      'detect',
      'logs',
      L('Read the last words of the new pod', 'Đọc những lời cuối của pod mới'),
      L('A crashed container leaves its log behind: `kubectl logs POD --previous`. The newest pod is the last one when you sort by creation time.', 'Container bị crash để lại log của nó: `kubectl logs POD --previous`. Khi sắp theo thời điểm tạo, pod mới nhất nằm cuối cùng.'),
      ["POD=$(kubectl get pods -l app=api --sort-by=.metadata.creationTimestamp -o name | tail -n 1)", 'kubectl logs $POD --previous'],
      (lab) => podsOf(lab, { app: 'api' }).some((pod) => !lab.cluster.isReady(pod) && did(lab, `logs:shop/${pod.metadata.name}`)),
    ),
    step(
      'detect',
      'cause',
      L('Name the cause with `pager cause N`', 'Chỉ ra nguyên nhân bằng `pager cause N`'),
      L('`pager causes` lists four. Only one fits what the log said.', '`pager causes` liệt kê bốn khả năng. Chỉ một cái khớp với điều log nói.'),
      ['pager causes', `pager cause ${choices(missingEnv).answer}`],
      (lab) => page(lab)?.explained === true,
    ),
    step(
      'stop',
      'undo',
      L('Bring the api back to the version that works', 'Đưa api về lại phiên bản chạy được'),
      L('Every rollout leaves a revision behind, and `kubectl rollout undo` goes back to the one before. Then `kubectl rollout status` waits until it is done.', 'Mỗi lần rollout để lại một revision, và `kubectl rollout undo` quay về revision ngay trước. Sau đó `kubectl rollout status` đợi tới khi xong.'),
      ['kubectl rollout undo deploy/api', 'kubectl rollout status deploy/api'],
      (lab) => tagOf(lab, 'api') !== NEW && rolledOut(lab, 'api'),
    ),
    step(
      'repair',
      'setting',
      L('Put `CHECKOUT_TIMEOUT_MS: "3000"` into the ConfigMap `api-config`, in the file and in the cluster', 'Thêm `CHECKOUT_TIMEOUT_MS: "3000"` vào ConfigMap `api-config`, cả trong file lẫn trong cluster'),
      L('The file is ~/shop/k8s/api.yaml. Open it with `nano`, add the line under `data:`, and apply it. A number needs quotes: values of a ConfigMap are text.', 'File là ~/shop/k8s/api.yaml. Mở bằng `nano`, thêm dòng đó dưới `data:`, rồi apply. Số phải có dấu nháy: giá trị trong ConfigMap là chữ.'),
      [`sed -i 's/^  LOG_LEVEL: info/  LOG_LEVEL: info\\n  CHECKOUT_TIMEOUT_MS: "3000"/' shop/k8s/api.yaml`, 'kubectl diff -f shop/k8s/api.yaml', 'kubectl apply -f shop/k8s/api.yaml'],
      (lab) => (lab.cluster.api.get('ConfigMap', 'api-config', 'shop')?.data?.CHECKOUT_TIMEOUT_MS ?? '') !== '' && lab.bastion.fs.read('/home/ops/shop/k8s/api.yaml').includes('CHECKOUT_TIMEOUT_MS'),
    ),
    step(
      'repair',
      'again',
      L('Roll out api 1.9.0 once more, this time to the end', 'Rollout api 1.9.0 lần nữa, lần này cho tới cùng'),
      L('Set the image with `kubectl set image` and watch with `kubectl rollout status`. New pods read the ConfigMap when they start.', 'Đặt image bằng `kubectl set image` và theo dõi bằng `kubectl rollout status`. Pod mới đọc ConfigMap lúc khởi động.'),
      [`kubectl set image deploy/api api=${IMAGE}:${NEW}`, 'kubectl rollout status deploy/api'],
      (lab) => tagOf(lab, 'api') === NEW && rolledOut(lab, 'api') && podsOf(lab, { app: 'api' }).every((pod) => (envOf(lab, pod).CHECKOUT_TIMEOUT_MS ?? '') !== '') && serving(lab),
    ),
    step(
      'repair',
      'resolve',
      L('Close the page with `pager resolve`', 'Đóng báo động bằng `pager resolve`'),
      L('Let twenty seconds pass with `sleep 20`, so that the pager can see that it lasts.', 'Cho hai mươi giây trôi qua bằng `sleep 20`, để pager thấy rằng nó bền.'),
      ['sleep 20', 'pager resolve'],
      (lab) => page(lab)?.closed === true,
      { once: true },
    ),
  ],
  enter(session, phase) {
    if (phase === 'stop') session.tell(L('You know the cause. Now stop the release.', 'Bạn đã biết nguyên nhân. Giờ hãy dừng bản phát hành.'));
  },
};

