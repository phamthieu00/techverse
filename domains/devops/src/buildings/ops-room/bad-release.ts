import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace } from '@techverse/lab-engine';
import { openLab, pass, type OpsLab } from '../../ops/lab';
import { deployment } from '../../ops/room/checks';

/**
 * One broken release, twice. Every line of output and every number comes from
 * the simulated cluster of the ops room: the commands are typed into a real
 * lab, once with the shop as it is and once without its safety net.
 */
const NEW = 'registry.paperboat.example/shop/api:1.9.0';

/** Types a line at the bastion and returns what it printed. */
function type(lab: OpsLab, line: string): string[] {
  const from = lab.session.lines.at(-1)?.id ?? 0;
  lab.session.send({ kind: 'line', text: line });
  return lab.session.lines
    .filter((entry) => entry.id > from && (entry.kind === 'out' || entry.kind === 'err'))
    .flatMap((entry) => (typeof entry.text === 'string' ? entry.text.split('\n') : []))
    .filter((entry) => entry.trim() !== '');
}

const screen = (nodeId: string, title: string, rows: string[]): StatePanel[] => [{ id: `${nodeId}-screen`, nodeId, title: same(title), rows: rows.map((row) => [row]) }];
const squeeze = (rows: string[]): string[] => rows.map((row) => row.replace(/ {3,}/g, '  '));

/** How the calls of customers went in the last seconds. */
function customers(lab: OpsLab, seconds: number): { share: number; panel: StatePanel[] } {
  const names: Record<string, LocalizedText> = { home: L('Front page', 'Trang chủ'), products: L('Products', 'Sản phẩm'), checkout: L('Checkout', 'Thanh toán') };
  const percent = (value: number | null) => `${Math.round((value ?? 0) * 100)}%`;
  return {
    share: lab.cluster.success(seconds) ?? 0,
    panel: [{ id: 'customers-screen', nodeId: 'customers', title: L('Successful requests', 'Request thành công'), rows: Object.entries(names).map(([id, name]) => [name, percent(lab.cluster.success(seconds, id))]) }],
  };
}

function builder(id: string, title: LocalizedText) {
  return traceBuilder({
    id: `ops-bad-release-${id}`,
    title,
    nodes: [
      { id: 'operator', kind: 'user', label: L('You', 'Bạn'), caption: 'bastion', position: { x: 0, y: 40 } },
      { id: 'api-server', kind: 'server', label: same('kube-apiserver'), caption: 'cp-1, cp-2, cp-3', position: { x: 250, y: 40 } },
      { id: 'old', kind: 'server', label: L('Old pods', 'Pod cũ'), caption: 'api:1.8.2', position: { x: 500, y: 130 } },
      { id: 'new', kind: 'server', label: L('New pods', 'Pod mới'), caption: 'api:1.9.0', position: { x: 500, y: 0 } },
      { id: 'service', kind: 'loadbalancer', label: L('Service api', 'Service api'), caption: L('sends to ready pods', 'chỉ gửi tới pod sẵn sàng'), position: { x: 250, y: 260 } },
      { id: 'customers', kind: 'client', label: L('Customers', 'Khách hàng'), caption: same('shop.paperboat.example'), position: { x: 0, y: 260 } },
    ],
    links: [
      { id: 'operator-api', a: 'operator', b: 'api-server', label: 'kubectl' },
      { id: 'api-old', a: 'api-server', b: 'old', logical: true },
      { id: 'api-new', a: 'api-server', b: 'new', logical: true },
      { id: 'service-old', a: 'service', b: 'old' },
      { id: 'service-new', a: 'service', b: 'new' },
      { id: 'customers-service', a: 'customers', b: 'service', label: 'https' },
    ],
    lanes: ['operator', 'api-server', 'new', 'old', 'service', 'customers'],
  });
}

const PHASES = {
  release: L('The release', 'Phát hành'),
  crash: L('The new version fails', 'Phiên bản mới gặp lỗi'),
  customers: L('What customers see', 'Khách thấy gì'),
  back: L('The way back', 'Đường quay về'),
};

const replicas = (lab: OpsLab): string[] => squeeze(type(lab, 'kubectl get replicasets -l app=api --sort-by=.metadata.creationTimestamp'));
const newest = (lab: OpsLab): string => type(lab, 'kubectl get pods -l app=api --sort-by=.metadata.creationTimestamp -o name').at(-1)?.replace('pod/', '') ?? '';

/** The line in which the program says why it gave up. */
const lastWords = (lab: OpsLab, pod: string): string[] => type(lab, `kubectl logs ${pod} --previous`).filter((line) => /error/i.test(line)).slice(-1);

/** As the shop is configured: one extra pod at a time, and never one less. */
export function heldBack(): Trace {
  const lab = openLab();
  const t = builder('held-back', L('A rolling update holds the line', 'Rolling update giữ vững phòng tuyến'));

  t.phase(PHASES.release);
  const [answer] = type(lab, `kubectl set image deploy/api api=${NEW}`);
  t.hop('operator', 'api-server', { title: L('Release api 1.9.0', 'Phát hành api 1.9.0'), detail: L('Nobody has read the release notes: this version needs a new setting, `CHECKOUT_TIMEOUT_MS`.', 'Chẳng ai đọc ghi chú phát hành: phiên bản này cần một thiết lập mới, `CHECKOUT_TIMEOUT_MS`.'), state: screen('operator', 'kubectl set image', [answer]) });
  pass(lab, 40);
  t.hop('api-server', 'new', { title: L('One extra pod', 'Thêm một pod'), detail: L('`maxSurge: 1` allows a fourth pod, `maxUnavailable: 0` forbids taking away one of the three that work.', '`maxSurge: 1` cho phép pod thứ tư, `maxUnavailable: 0` cấm lấy đi pod nào trong ba pod đang chạy tốt.'), state: screen('api-server', 'kubectl get replicasets', replicas(lab)) });

  t.phase(PHASES.crash);
  const pod = newest(lab);
  t.local('new', { status: 'error', duration: 40, title: same('CrashLoopBackOff'), detail: L('The program stops by itself before it has answered a single request. Its last words say what is missing.', 'Chương trình tự dừng trước khi trả lời được request nào. Những lời cuối của nó nói rõ còn thiếu gì.'), state: screen('new', 'kubectl logs --previous', lastWords(lab, pod)) });
  t.hop('new', 'service', { status: 'dropped', title: L('Never ready', 'Không bao giờ sẵn sàng'), detail: L('Without a passed readiness probe the Service does not send it anything, and the rollout does not go on.', 'Chưa qua readiness probe thì Service không gửi gì cho nó, và rollout cũng không đi tiếp.') });

  t.phase(PHASES.customers);
  t.hop('customers', 'service', { title: same('GET /api/products'), detail: L('Meanwhile, customers go on shopping. The Service decides which pod answers them.', 'Trong lúc đó khách vẫn mua sắm. Service quyết định pod nào trả lời họ.') });
  t.hop('service', 'old', { title: L('To the three old pods', 'Tới ba pod cũ'), detail: L('Its EndpointSlice marks the new pod as not ready, so every request goes to an old one.', 'EndpointSlice của nó đánh dấu pod mới là chưa sẵn sàng, nên mọi request đều đi tới pod cũ.') });
  const during = customers(lab, 30);
  t.hop('service', 'customers', { title: same('200 OK'), detail: L('A release has failed, and nobody outside knows it.', 'Một bản phát hành đã thất bại, mà bên ngoài không ai hay biết.'), state: during.panel });

  t.phase(PHASES.back);
  pass(lab, 90);
  t.local('api-server', { status: 'error', duration: 90, title: same('ProgressDeadlineExceeded'), detail: L('After two minutes without progress the deployment reports failure. A pipeline that waits with `rollout status` turns red here.', 'Sau hai phút không tiến triển, deployment báo thất bại. Pipeline nào đợi bằng `rollout status` sẽ chuyển đỏ ở đây.'), state: screen('api-server', 'kubectl rollout status', type(lab, 'kubectl rollout status deploy/api --timeout=5s').slice(-1)) });
  type(lab, 'kubectl rollout undo deploy/api');
  t.hop('operator', 'api-server', { title: same('kubectl rollout undo'), detail: L('The old ReplicaSet is still there with all its pods, so there is nothing to start.', 'ReplicaSet cũ vẫn còn nguyên cùng các pod của nó, nên chẳng phải khởi động gì.') });
  const [done] = type(lab, 'kubectl rollout status deploy/api').slice(-1);
  t.local('old', { status: 'success', title: L('Back within seconds', 'Trở lại sau vài giây'), detail: L('Only the broken pod is removed. The three others have been working all the time.', 'Chỉ pod hỏng bị gỡ đi. Ba pod kia vẫn làm việc suốt từ đầu.'), state: screen('operator', 'kubectl rollout status', [done]) });
  const after = customers(lab, 60);

  return t.build({ ok: after.share >= 0.99 && during.share >= 0.99, code: 'held-back', summary: L('The new version never got a customer, and the old one never let go of them. The error cost some minutes of the team and nothing else.', 'Phiên bản mới chưa từng nhận khách nào, và phiên bản cũ chưa từng buông họ ra. Lỗi này chỉ tốn vài phút của đội, ngoài ra không mất gì.') }, { success: Math.round(during.share * 100) });
}

/** The same release after somebody has switched to the strategy that empties the stage first. */
export function noNet(): Trace {
  const lab = openLab({
    prepare(fresh) {
      const api = deployment(fresh, 'api');
      if (api) api.spec.strategy = { type: 'Recreate' };
    },
  });
  const t = builder('no-net', L('The same release with strategy Recreate', 'Vẫn bản phát hành đó với strategy Recreate'));

  t.phase(PHASES.release);
  const [answer] = type(lab, `kubectl set image deploy/api api=${NEW}`);
  t.hop('operator', 'api-server', { title: L('Release api 1.9.0', 'Phát hành api 1.9.0'), detail: L('The same command, the same broken version. Only one line in the deployment is different: `type: Recreate`.', 'Vẫn lệnh đó, vẫn phiên bản hỏng đó. Chỉ một dòng trong deployment là khác: `type: Recreate`.'), state: screen('operator', 'kubectl set image', [answer]) });
  pass(lab, 45);
  t.hop('api-server', 'old', { status: 'dropped', title: L('All old pods go first', 'Dọn hết pod cũ trước'), detail: L('Recreate stops everything that works, and only then tries the new version.', 'Recreate dừng mọi thứ đang chạy tốt, rồi mới thử phiên bản mới.') });
  t.hop('api-server', 'new', { title: L('Three new pods', 'Ba pod mới'), detail: L('Three pods start, and all of them run the same broken version.', 'Ba pod khởi động, và cả ba đều chạy cùng một phiên bản hỏng.'), state: screen('api-server', 'kubectl get replicasets', replicas(lab)) });

  t.phase(PHASES.crash);
  const pod = newest(lab);
  t.local('new', { status: 'error', duration: 40, title: L('CrashLoopBackOff, three times', 'CrashLoopBackOff, cả ba pod'), detail: L('The message is the same as before. What is missing is a pod that still works.', 'Thông báo vẫn như lần trước. Thứ còn thiếu là một pod vẫn chạy được.'), state: screen('new', 'kubectl logs --previous', lastWords(lab, pod)) });

  t.phase(PHASES.customers);
  t.hop('customers', 'service', { title: same('GET /api/products'), detail: L('Customers go on shopping, or try to.', 'Khách vẫn mua sắm, hoặc cố mua sắm.') });
  t.local('service', { status: 'error', title: L('Nobody to send it to', 'Không còn ai để gửi tới'), detail: L('The Service has no ready pod left.', 'Service không còn pod nào sẵn sàng.') });
  const during = customers(lab, 25);
  const [status] = type(lab, 'curl -i https://shop.paperboat.example/api/products');
  t.hop('service', 'customers', { status: 'dropped', title: same(status), detail: L('The front page still opens, but nothing on it can be bought.', 'Trang chủ vẫn mở được, nhưng không mua được gì.'), state: during.panel });

  t.phase(PHASES.back);
  type(lab, 'kubectl rollout undo deploy/api');
  t.hop('operator', 'api-server', { title: same('kubectl rollout undo'), detail: L('Now the undo has to start three pods from nothing while customers wait.', 'Giờ lệnh undo phải khởi động lại ba pod từ đầu trong khi khách chờ.') });
  const [done] = type(lab, 'kubectl rollout status deploy/api').slice(-1);
  pass(lab, 40);
  t.local('old', { status: 'success', title: L('The shop sells again', 'Shop bán hàng trở lại'), detail: L('Everything between the first command and this moment was an outage.', 'Toàn bộ quãng thời gian từ lệnh đầu tiên tới lúc này là một sự cố ngừng dịch vụ.'), state: [...screen('operator', 'kubectl rollout status', [done]), ...customers(lab, 20).panel] });

  return t.build({ ok: false, code: 'outage', summary: L('The same mistake, and this time everybody has seen it. The difference was decided long before the release, in a few lines of YAML.', 'Vẫn sai lầm đó, và lần này ai cũng thấy. Khác biệt đã được định đoạt từ lâu trước khi phát hành, trong vài dòng YAML.') }, { success: Math.round(during.share * 100) });
}
