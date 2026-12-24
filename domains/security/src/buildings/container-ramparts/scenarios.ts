import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace } from '@techverse/lab-engine';
import { linesPanel } from '../owasp-proving-ground/panels';
import { admissionError, admissionWarning, podSecurity, procStatus, relabelWarnings, RESTRICTED, securityYaml, startContainer, type PodSpec, type StartResult } from './pod-security';
import { authorize, bind, forbiddenMessage, httpLine, rulesYaml, STOREFRONT, type ApiRequest, type PolicyRule, type RoleBinding } from './rbac';
import { BRANCH_BUILD, BRANCH_SUBJECT, DIGEST, LOOSE_POLICY, PUBLISHED, RELEASE_POLICY, RELEASE_SUBJECT, REPOSITORY, TAG_MOVED, verifyImage, type ImagePolicy, type ImageVerdict, type Registry } from './signatures';

/**
 * Three gates in front of, and around, one container: the fields of its pod
 * spec, the permissions of its service account, and the origin of its image.
 * Every refusal and every error below is computed by the evaluators next to
 * this file.
 */

// --- 1. From a manifest to a running process ------------------------------------------------

const CACHE = '/tmp/render-cache';

const storefrontPod = (name: string, imageUser: string, changes: Partial<PodSpec> = {}): PodSpec => ({
  name,
  namespace: 'shop',
  container: 'storefront',
  imageUser,
  security: {},
  emptyDirs: [],
  writesTo: CACHE,
  ...changes,
});

export function podAdmission(): Trace {
  const t = traceBuilder({
    id: 'security-ramparts-admission',
    title: L('Three places that can refuse a pod', 'Ba nơi có thể từ chối một pod'),
    nodes: [
      { id: 'dev', kind: 'user', label: L('Developer', 'Lập trình viên'), caption: 'kubectl', position: { x: 0, y: 120 } },
      { id: 'api', kind: 'server', label: L('API server', 'API server'), caption: 'PodSecurity admission', position: { x: 260, y: 120 } },
      { id: 'controller', kind: 'process', label: L('ReplicaSet controller', 'ReplicaSet controller'), caption: 'kube-controller-manager', position: { x: 260, y: 300 } },
      { id: 'kubelet', kind: 'server', label: L('kubelet', 'kubelet'), caption: 'worker-a', position: { x: 520, y: 120 } },
      { id: 'process', kind: 'process', label: L('Container', 'Container'), caption: 'node server.js', position: { x: 760, y: 120 } },
    ],
    links: [
      { id: 'dev-api', a: 'dev', b: 'api', label: 'HTTPS' },
      { id: 'controller-api', a: 'controller', b: 'api', label: 'HTTPS' },
      { id: 'api-kubelet', a: 'api', b: 'kubelet', label: 'watch' },
      { id: 'kubelet-process', a: 'kubelet', b: 'process', label: 'CRI' },
    ],
    lanes: ['dev', 'api', 'controller', 'kubelet', 'process'],
  });
  const facts: Record<string, string | number> = {};

  /** The controller creates the pod; if admitted, the kubelet tries to start it. */
  const rollOut = (key: string, pod: PodSpec, enforce: boolean, explain: LocalizedText, panels: StatePanel[] = []): StartResult | null => {
    const refused = enforce && podSecurity('restricted', pod).length > 0;
    t.hop('controller', 'api', { title: same(`POST /api/v1/namespaces/shop/pods · ${pod.name}`), detail: L('The Deployment is only a template. The pods are created by the ReplicaSet controller, in a request of its own.', 'Deployment chỉ là một khuôn mẫu. Pod do ReplicaSet controller tạo ra, trong một yêu cầu riêng.') });
    if (refused) {
      facts[key] = 'FailedCreate';
      t.hop('api', 'controller', {
        status: 'error',
        title: same('403 Forbidden · FailedCreate'),
        detail: explain,
        state: [linesPanel(`event-${key}`, 'controller', L('kubectl describe replicaset', 'kubectl describe replicaset'), ['Warning  FailedCreate  replicaset-controller', `Error creating: ${admissionError('restricted', pod)}`])],
      });
      return null;
    }
    const started = startContainer(pod);
    facts[key] = started.status;
    t.hop('api', 'kubelet', { title: same(`${pod.name} → worker-a`), detail: L('Admitted, stored and scheduled. The API server has judged the fields of the pod; it has not looked inside the image.', 'Được chấp nhận, lưu lại và xếp lịch. API server đã xét các trường của pod; nó chưa hề nhìn vào bên trong image.') });
    if (started.status === 'CreateContainerConfigError') {
      t.local('kubelet', { status: 'error', title: same(started.status), detail: explain, state: [linesPanel(`kubelet-${key}`, 'kubelet', L('kubectl describe pod', 'kubectl describe pod'), ['Warning  Failed  kubelet', started.error ?? '']), ...panels] });
    } else {
      t.hop('kubelet', 'process', {
        status: started.status === 'Running' ? 'success' : 'error',
        title: same(started.status === 'Running' ? `Running · uid ${started.uid}` : started.status),
        detail: explain,
        state: [started.error === undefined ? { id: `proc-${key}`, nodeId: 'process', title: L('Inside the container: /proc/self/status and the root mount', 'Bên trong container: /proc/self/status và mount gốc'), rows: procStatus(pod) } : linesPanel(`log-${key}`, 'process', L('kubectl logs --previous', 'kubectl logs --previous'), [started.error]), ...panels],
      });
    }
    return started;
  };

  const bare = storefrontPod('storefront-6b7f9c5d8-q4x7m', '');
  const violations = podSecurity('restricted', bare);
  facts.violations = violations.length;
  t.phase(L('Look first: warn and audit', 'Nhìn trước đã: warn và audit'));
  t.hop('dev', 'api', {
    title: same('kubectl apply -f storefront.yaml'),
    detail: L('The namespace carries two labels that refuse nothing. The manifest is the kind most teams start with: an image and a port, and no `securityContext`.', 'Namespace mang hai nhãn không từ chối bất cứ thứ gì. Manifest thuộc loại mà đa số nhóm bắt đầu: một image, một cổng, và không có `securityContext`.'),
    state: [linesPanel('labels', 'api', L('Labels on namespace shop', 'Nhãn trên namespace shop'), ['pod-security.kubernetes.io/warn: restricted', 'pod-security.kubernetes.io/audit: restricted'])],
  });
  t.hop('api', 'dev', {
    status: 'info',
    title: same('deployment.apps/storefront created'),
    detail: { en: `Created, with ${violations.length} complaints. \`warn\` prints them to whoever runs kubectl; \`audit\` writes the same list to the audit log, which is where you find the workloads that a pipeline deploys and nobody watches.`, vi: `Đã tạo, kèm ${violations.length} lời phàn nàn. \`warn\` in chúng ra cho người chạy kubectl; \`audit\` ghi cùng danh sách đó vào audit log, nơi bạn tìm ra những workload do pipeline triển khai mà không ai để mắt tới.` },
    state: [linesPanel('warning', 'dev', L('What kubectl prints', 'kubectl in ra gì'), [admissionWarning('restricted', bare), 'deployment.apps/storefront created'])],
  });
  rollOut('warned', bare, false, L('It runs exactly as before: as root, with the default capabilities, no seccomp filter and a writable root filesystem. Nothing broke, and now you have a list.', 'Nó chạy y như trước: bằng root, với các capability mặc định, không có bộ lọc seccomp và filesystem gốc ghi được. Không có gì hỏng, và giờ bạn có một danh sách.'));

  t.phase(L('Enforce, before the workload is ready', 'Bật enforce khi workload chưa sẵn sàng'));
  t.hop('dev', 'api', { title: same('kubectl label ns shop pod-security.kubernetes.io/enforce=restricted'), detail: L('Someone skips the list and turns enforcement on.', 'Ai đó bỏ qua danh sách và bật luôn enforce.') });
  t.hop('api', 'dev', {
    status: 'info',
    title: same('namespace/shop labeled'),
    detail: L('Existing pods are checked and reported, but never stopped, so everything still looks fine. With `--dry-run=server` you get the same warnings without changing anything.', 'Các pod đang chạy được kiểm tra và báo cáo, nhưng không bị dừng, nên mọi thứ trông vẫn ổn. Với `--dry-run=server`, bạn nhận đúng những cảnh báo này mà không thay đổi gì.'),
    state: [linesPanel('relabel', 'dev', L('What kubectl prints', 'kubectl in ra gì'), [...relabelWarnings('restricted', 'shop', [bare]), 'namespace/shop labeled'])],
  });
  t.hop('dev', 'api', { title: same(`kubectl delete pod ${bare.name}`), detail: L('Hours later, someone restarts the storefront by deleting its pod. That has always worked: the ReplicaSet brings a new one.', 'Vài giờ sau, ai đó khởi động lại storefront bằng cách xoá pod của nó. Cách này trước giờ vẫn ổn: ReplicaSet sẽ tạo pod mới.') });
  t.hop('api', 'dev', { status: 'info', title: same(`pod "${bare.name}" deleted`), detail: L('Success, as far as kubectl can tell.', 'Thành công, trong chừng mực kubectl biết được.') });
  rollOut('enforced', storefrontPod('storefront-6b7f9c5d8-t2w8z', ''), true, L('This is where it fails, and nobody is looking here. The old pod is gone, no new one comes, and the reason is an event on the ReplicaSet. Even applying the Deployment again would report success, because `enforce` judges pods and not the objects that create them.', 'Nó hỏng ở đây, mà chẳng ai nhìn vào đây. Pod cũ đã mất, pod mới không tới, và lý do nằm trong một event của ReplicaSet. Ngay cả khi apply lại Deployment thì lệnh vẫn báo thành công, vì `enforce` xét pod chứ không xét các object tạo ra chúng.'));

  t.phase(L('Add the four fields', 'Thêm bốn trường'));
  t.hop('dev', 'api', { title: same('kubectl apply -f storefront.yaml'), detail: L('The error text names every missing field, so the fix can be copied from it. The image is still the same.', 'Thông báo lỗi nêu tên từng trường còn thiếu, nên có thể chép bản sửa ngay từ đó. Image vẫn như cũ.'), state: [linesPanel('context', 'dev', L('Added to the manifest', 'Thêm vào manifest'), securityYaml(RESTRICTED))] });
  rollOut('root-image', storefrontPod('storefront-7f4b8d6c95-h9k2r', '', { security: RESTRICTED }), true, L('Admission is satisfied, and the kubelet is not. `runAsNonRoot: true` is a promise about the image, and only the kubelet can check it: this image has no `USER`, so it would start as root.', 'Admission đã hài lòng, còn kubelet thì không. `runAsNonRoot: true` là một lời hứa về image, và chỉ kubelet mới kiểm tra được: image này không có `USER`, nên nó sẽ khởi động bằng root.'), [linesPanel('dockerfile-root', 'dev', L('Dockerfile, last lines', 'Dockerfile, các dòng cuối'), ['COPY . /app', 'CMD ["node", "server.js"]'])]);

  t.phase(L('USER, by name and by number', 'USER, bằng tên và bằng số'));
  rollOut('named-user', storefrontPod('storefront-5c9d7f8b66-m3v5p', 'node', { security: RESTRICTED }), true, L('`node` is not root, but the kubelet sees only a name. The name is defined in `/etc/passwd` inside the image, which it does not read. Write the number: `USER 1000`, or set `runAsUser: 1000` in the pod.', '`node` không phải root, nhưng kubelet chỉ thấy một cái tên. Tên đó được định nghĩa trong `/etc/passwd` bên trong image, thứ mà nó không đọc. Hãy ghi con số: `USER 1000`, hoặc đặt `runAsUser: 1000` trong pod.'), [linesPanel('dockerfile-node', 'dev', L('Dockerfile, last lines', 'Dockerfile, các dòng cuối'), ['COPY . /app', 'USER node', 'CMD ["node", "server.js"]'])]);

  const readOnly = { ...RESTRICTED, readOnlyRootFilesystem: true };
  rollOut('read-only', storefrontPod('storefront-84b5f6d7c9-x6n4j', '1000', { security: readOnly }), true, L('The container starts now. The team also set `readOnlyRootFilesystem: true`, which `restricted` does not ask for, and the application wants to create a cache directory. Its error is honest: `EROFS`.', 'Giờ container đã khởi động. Nhóm còn đặt thêm `readOnlyRootFilesystem: true`, thứ mà `restricted` không đòi hỏi, và ứng dụng lại muốn tạo một thư mục cache. Lỗi của nó rất thẳng thắn: `EROFS`.'), [linesPanel('context-ro', 'dev', L('securityContext now', 'securityContext lúc này'), securityYaml(readOnly))]);

  t.phase(L('One writable directory', 'Một thư mục ghi được'));
  const final = rollOut('hardened', storefrontPod('storefront-9d8c6b5f77-c7r3w', '1000', { security: readOnly, emptyDirs: ['/tmp'] }), true, L('An `emptyDir` on `/tmp` gives back the one place the application needs. Not root, no capabilities, no way to gain privileges through a setuid program, a filtered set of system calls, and program files that cannot be replaced.', 'Một `emptyDir` ở `/tmp` trả lại đúng nơi mà ứng dụng cần. Không phải root, không có capability, không có đường giành thêm quyền qua chương trình setuid, tập system call đã được lọc, và các file chương trình không thể bị thay thế.'), [linesPanel('empty-dir', 'dev', L('Added to the manifest', 'Thêm vào manifest'), ['volumeMounts:', '- { name: tmp, mountPath: /tmp }', 'volumes:', '- { name: tmp, emptyDir: { sizeLimit: 64Mi } }'])]);
  return t.build(
    { ok: final?.status === 'Running', code: 'hardened', summary: L('The API server refused missing fields, the kubelet refused a root user and a name it could not check, and the application found the read-only disk. Each says so in a different place: ReplicaSet events, pod events, container logs.', 'API server từ chối vì thiếu trường, kubelet từ chối user root và một cái tên nó không kiểm tra được, còn ứng dụng thì vấp phải ổ đĩa chỉ đọc. Mỗi bên báo lỗi ở một nơi khác nhau: event của ReplicaSet, event của pod, log của container.') },
    facts,
  );
}

// --- 2. What a stolen service-account token can do -------------------------------------------

const FLAGS: ApiRequest = { verb: 'get', group: '', resource: 'configmaps', namespace: 'shop', name: 'storefront-flags' };
const SECRETS: ApiRequest = { verb: 'list', group: '', resource: 'secrets', namespace: 'shop' };
const NEW_POD: ApiRequest = { verb: 'create', group: '', resource: 'pods', namespace: 'shop' };
const OTHER_SECRETS: ApiRequest = { ...SECRETS, namespace: 'payments' };

const WILDCARD: PolicyRule[] = [{ apiGroups: ['*'], resources: ['*'], verbs: ['*'] }];
const READ_ALL: PolicyRule[] = [{ apiGroups: ['*'], resources: ['*'], verbs: ['get', 'list', 'watch'] }];
const ONE_CONFIGMAP: PolicyRule[] = [{ apiGroups: [''], resources: ['configmaps'], resourceNames: ['storefront-flags'], verbs: ['get', 'watch'] }];

export function stolenToken(): Trace {
  const t = traceBuilder({
    id: 'security-ramparts-token',
    title: L('One service-account token, four sets of permissions', 'Một token service account, bốn tập quyền'),
    nodes: [
      { id: 'pod', kind: 'process', label: L('Compromised storefront', 'Storefront đã bị chiếm quyền'), caption: 'shop · sa/storefront', position: { x: 0, y: 120 } },
      { id: 'api', kind: 'server', label: L('API server', 'API server'), caption: 'https://kubernetes.default.svc', position: { x: 380, y: 120 } },
      { id: 'kubelet', kind: 'server', label: L('kubelet', 'kubelet'), caption: 'worker-a', position: { x: 190, y: 300 } },
    ],
    links: [
      { id: 'pod-api', a: 'pod', b: 'api', label: 'HTTPS' },
      { id: 'kubelet-pod', a: 'kubelet', b: 'pod', label: 'volume' },
      { id: 'kubelet-api', a: 'kubelet', b: 'api', label: 'HTTPS' },
    ],
    lanes: ['kubelet', 'pod', 'api'],
  });
  const facts: Record<string, string> = {};

  const call = (stage: string, bindings: RoleBinding[], request: ApiRequest, wanted: boolean, ask: LocalizedText, onAllowed: LocalizedText, onDenied: LocalizedText, user = STOREFRONT) => {
    const allowed = authorize(bindings, user, request);
    const ok = request.verb === 'create' ? '201 Created' : '200 OK';
    facts[`${stage}:${request.verb}-${request.resource}${request.namespace === 'shop' ? '' : `@${request.namespace}`}`] = allowed ? 'allowed' : 'forbidden';
    t.hop('pod', 'api', { title: same(httpLine(request)), detail: ask });
    t.hop('api', 'pod', { status: allowed === wanted ? 'success' : 'error', title: same(allowed ? ok : '403 Forbidden'), detail: allowed ? onAllowed : onDenied, ...(allowed ? {} : { state: [linesPanel(`denied-${stage}-${request.resource}`, 'api', L('Response body, message', 'Body của response, trường message'), [forbiddenMessage(user, request)])] }) });
  };
  const askFlags = L('The application itself: it reads one ConfigMap with its feature flags.', 'Chính ứng dụng: nó đọc một ConfigMap chứa các feature flag của mình.');
  const flagsOk = L('The legitimate need. Every version of the Role has to keep this working.', 'Nhu cầu chính đáng. Phiên bản nào của Role cũng phải giữ cho việc này chạy được.');
  const flagsBroken = L('The application would lose its flags.', 'Ứng dụng sẽ mất các flag của mình.');
  const askSecrets = L('The intruder, with the same token: every Secret in the namespace.', 'Kẻ xâm nhập, với cùng token đó: mọi Secret trong namespace.');
  const refused = L('Refused. The message names the user, the verb, the resource and the namespace: everything you need to write the missing rule, if it is really needed.', 'Bị từ chối. Thông báo nêu rõ user, verb, resource và namespace: mọi thứ bạn cần để viết quy tắc còn thiếu, nếu nó thực sự cần thiết.');
  const role = (id: string, rules: PolicyRule[]) => linesPanel(`role-${id}`, 'api', L('Role bound to sa/storefront', 'Role gắn với sa/storefront'), rulesYaml(rules));

  t.phase(L('The Role that made the error go away', 'Cái Role làm cho lỗi biến mất'));
  t.local('pod', {
    title: same('/var/run/secrets/kubernetes.io/serviceaccount/token'),
    detail: L('Unless told otherwise, Kubernetes mounts a token for the pod\'s service account into every container. Whoever runs code in the container can read the file and is then, for the API server, the service account.', 'Trừ khi được bảo khác đi, Kubernetes mount một token của service account vào mọi container của pod. Ai chạy được mã trong container đều đọc được file này, và khi đó, với API server, họ chính là service account ấy.'),
    state: [role('wildcard', WILDCARD)],
  });
  const wildcard = [bind('storefront-all', WILDCARD)];
  call('wildcard', wildcard, FLAGS, true, askFlags, flagsOk, flagsBroken);
  call('wildcard', wildcard, SECRETS, false, askSecrets, L('All of them, values included. A `*` also covers resource types that do not exist yet: the next operator you install is already granted.', 'Toàn bộ, kèm cả giá trị. Dấu `*` còn bao cả những loại resource chưa tồn tại: operator bạn cài lần tới đã được cấp quyền sẵn.'), refused);
  call('wildcard', wildcard, NEW_POD, false, L('And a new pod.', 'Và một pod mới.'), L('Whoever may create pods in a namespace can run one as **any** service account there and mount **any** Secret there. Treat it as a permission on everything in the namespace.', 'Ai được tạo pod trong một namespace thì chạy được pod dưới danh nghĩa **bất kỳ** service account nào ở đó và mount **bất kỳ** Secret nào ở đó. Hãy coi nó là quyền trên mọi thứ trong namespace.'), refused);
  call('wildcard', wildcard, OTHER_SECRETS, false, L('The neighbouring namespace.', 'Namespace bên cạnh.'), L('A ClusterRoleBinding would have done this.', 'Một ClusterRoleBinding sẽ gây ra điều này.'), L('A Role ends at its namespace. The same rules in a ClusterRoleBinding would have opened this one too, and every other.', 'Role dừng lại ở ranh giới namespace của nó. Cùng những quy tắc ấy trong một ClusterRoleBinding thì đã mở luôn cả namespace này, và mọi namespace khác.'));

  t.phase(L('"Read-only" is not harmless', '"Chỉ đọc" không vô hại'));
  const readAll = [bind('storefront-read', READ_ALL)];
  t.local('api', { title: same('verbs: ["get", "list", "watch"]'), detail: L('The team removes every verb that changes something.', 'Nhóm bỏ hết các verb làm thay đổi dữ liệu.'), state: [role('read', READ_ALL)] });
  call('read-only', readAll, SECRETS, false, askSecrets, L('`list` returns whole objects, so it returns the values. For Secrets, being allowed to list is being allowed to read.', '`list` trả về nguyên các object, nên nó trả về cả giá trị. Với Secret, được phép liệt kê cũng là được phép đọc.'), refused);
  call('read-only', readAll, NEW_POD, false, L('And a new pod.', 'Và một pod mới.'), L('Created.', 'Đã tạo.'), refused);

  t.phase(L('What the application needs', 'Những gì ứng dụng cần'));
  const scoped = [bind('storefront-flags', ONE_CONFIGMAP)];
  t.local('api', { title: same('resourceNames: ["storefront-flags"]'), detail: L('One resource type, one object, two verbs. `resourceNames` cannot limit `create`, because the name is not known yet when the request is authorized.', 'Một loại resource, một object, hai verb. `resourceNames` không giới hạn được `create`, vì lúc yêu cầu được phân quyền thì tên vẫn chưa biết.'), state: [role('scoped', ONE_CONFIGMAP)] });
  call('scoped', scoped, FLAGS, true, askFlags, flagsOk, flagsBroken);
  call('scoped', scoped, SECRETS, false, askSecrets, L('Still readable.', 'Vẫn đọc được.'), refused);
  call('scoped', scoped, NEW_POD, false, L('And a new pod.', 'Và một pod mới.'), L('Created.', 'Đã tạo.'), refused);

  t.phase(L('No token at all', 'Không có token nào cả'));
  t.hop('kubelet', 'api', { title: same(httpLine(FLAGS)), detail: L('Most applications do not need the API. Here the ConfigMap becomes a volume, and the kubelet fetches it with its own identity.', 'Đa số ứng dụng không cần tới API. Ở đây ConfigMap trở thành một volume, và kubelet lấy nó về bằng danh tính của chính mình.') });
  t.hop('kubelet', 'pod', {
    status: 'success',
    title: same('/etc/storefront/flags.json'),
    detail: L('The application reads a file. With `automountServiceAccountToken: false`, there is no token to steal, and the RoleBinding can go.', 'Ứng dụng đọc một file. Với `automountServiceAccountToken: false`, không có token nào để đánh cắp, và RoleBinding có thể xoá đi.'),
    state: [linesPanel('no-token', 'pod', L('Pod spec', 'Pod spec'), ['automountServiceAccountToken: false', 'volumes:', '- { name: flags, configMap: { name: storefront-flags } }'])],
  });
  t.local('pod', { status: 'success', title: same('cat: /var/run/secrets/kubernetes.io/serviceaccount/token: No such file or directory'), detail: L('Set it on the ServiceAccount as well, so that the next pod starts without one. If both are set, the pod\'s value wins.', 'Hãy đặt nó cả trên ServiceAccount, để pod tiếp theo khởi động mà không có token. Nếu cả hai cùng đặt, giá trị ở pod được ưu tiên.') });
  call('no-token', [], SECRETS, false, L('The intruder can still reach the API server over the network, and asks without credentials.', 'Kẻ xâm nhập vẫn chạm được tới API server qua mạng, và hỏi mà không có thông tin xác thực.'), L('Still readable.', 'Vẫn đọc được.'), L('Anonymous requests become the user `system:anonymous`, who may do next to nothing. With anonymous access switched off, the answer is 401.', 'Yêu cầu ẩn danh trở thành user `system:anonymous`, gần như không được làm gì. Nếu tắt truy cập ẩn danh, câu trả lời là 401.'), 'system:anonymous');
  return t.build({ ok: true, code: 'least-privilege', summary: L('The same stolen file was worth the whole namespace, then every Secret in it, then one ConfigMap, then nothing. The application worked the same way every time.', 'Vẫn một file bị đánh cắp: lúc đầu đáng giá cả namespace, rồi mọi Secret trong đó, rồi một ConfigMap, rồi không còn gì. Ứng dụng thì lần nào cũng chạy như nhau.') }, facts);
}

// --- 3. A tag, a digest and a signature ------------------------------------------------------

export function signedImage(): Trace {
  const t = traceBuilder({
    id: 'security-ramparts-signature',
    title: L('Is this the image we built?', 'Đây có phải image do chúng ta build không?'),
    nodes: [
      { id: 'ci', kind: 'stage', label: L('CI', 'CI'), caption: 'GitHub Actions', position: { x: 0, y: 40 } },
      { id: 'other', kind: 'user', label: L('Someone with push rights', 'Ai đó có quyền push'), caption: L('leaked registry password', 'mật khẩu registry bị lộ'), position: { x: 0, y: 240 } },
      { id: 'registry', kind: 'storage', label: L('Registry', 'Registry'), caption: 'registry.example.com', position: { x: 280, y: 140 } },
      { id: 'admission', kind: 'service', label: L('Image policy', 'Chính sách image'), caption: 'admission webhook', position: { x: 540, y: 140 } },
      { id: 'api', kind: 'server', label: L('API server', 'API server'), caption: 'namespace shop', position: { x: 780, y: 140 } },
    ],
    links: [
      { id: 'ci-registry', a: 'ci', b: 'registry', label: 'HTTPS' },
      { id: 'other-registry', a: 'other', b: 'registry', label: 'HTTPS' },
      { id: 'registry-admission', a: 'registry', b: 'admission', label: 'HTTPS' },
      { id: 'admission-api', a: 'admission', b: 'api', label: 'AdmissionReview' },
    ],
    lanes: ['ci', 'other', 'registry', 'admission', 'api'],
  });
  const image = `${REPOSITORY}:2.5.0`;
  const facts: Record<string, boolean | string> = {};
  const registryPanel = (id: string, registry: Registry): StatePanel => ({
    id: `registry-${id}`,
    nodeId: 'registry',
    title: L('What the registry holds', 'Registry đang giữ gì'),
    columns: [L('tag or signature', 'tag hoặc chữ ký'), 'digest', L('signed by', 'ký bởi')],
    rows: [...Object.entries(registry.tags).map(([tag, digest]) => [`:${tag}`, digest, '']), ...registry.signatures.map((signature) => [L('signature', 'chữ ký'), signature.digest, signature.subject.replace(/^.*\/workflows\//, '')])],
  });
  const review = (key: string, registry: Registry, policy: ImagePolicy, wanted: boolean, ask: LocalizedText, answer: LocalizedText): ImageVerdict => {
    const verdict = verifyImage(registry, policy, image);
    facts[key] = verdict.admitted;
    t.hop('api', 'admission', { title: same(`CREATE Pod · image: ${image}`), detail: ask });
    t.hop('admission', 'registry', { title: same(`HEAD /v2/shipfast/storefront/manifests/2.5.0 → ${verdict.digest}`), detail: L('The policy resolves the tag once, and from here on talks about the digest. It fetches the signatures stored for that digest.', 'Chính sách phân giải tag đúng một lần, và từ đây chỉ nói về digest. Nó lấy các chữ ký được lưu cho digest đó.') });
    t.hop('admission', 'api', {
      status: verdict.admitted === wanted ? 'success' : 'error',
      title: verdict.admitted ? L(`allowed · image: ${verdict.pinned}`, `được phép · image: ${verdict.pinned}`) : L('denied', 'bị từ chối'),
      detail: answer,
      state: [linesPanel(`verdict-${key}`, 'admission', L('The policy and its answer', 'Chính sách và câu trả lời'), [`issuer: ${policy.issuer}`, `subjectRegExp: ${policy.subjectRegExp}`, verdict.error ?? L('signature verified', 'chữ ký đã được xác minh')])],
    });
    return verdict;
  };

  t.phase(L('Build and sign', 'Build và ký'));
  t.hop('ci', 'registry', { title: same(`docker push ${image} → ${DIGEST.release}`), detail: L('The push returns a digest, the hash of the manifest. The tag is only a pointer to it.', 'Lệnh push trả về một digest, tức hash của manifest. Tag chỉ là một con trỏ tới nó.') });
  t.hop('ci', 'registry', {
    title: same(`cosign sign --yes ${REPOSITORY}@${DIGEST.release}`),
    detail: L('Keyless signing: the job shows its OIDC token to Sigstore\'s Fulcio, receives a certificate that is valid for ten minutes and names the workflow, signs the digest with a throw-away key, and records it in the Rekor transparency log. There is no long-lived key to steal.', 'Ký keyless: job đưa token OIDC của mình cho Fulcio của Sigstore, nhận một chứng chỉ có hạn mười phút ghi tên workflow, ký digest bằng một khoá dùng một lần, và ghi lại trong nhật ký minh bạch Rekor. Không có khoá dài hạn nào để đánh cắp.'),
    state: [registryPanel('signed', PUBLISHED)],
  });
  t.local('registry', { title: L('The certificate names the workflow', 'Chứng chỉ ghi tên workflow'), detail: { en: `The signer is \`${RELEASE_SUBJECT}\`. That sentence, not the word "signed", is what a policy should check.`, vi: `Bên ký là \`${RELEASE_SUBJECT}\`. Chính câu đó, chứ không phải chữ "đã ký", mới là thứ một chính sách nên kiểm tra.` } });

  t.phase(L('The release is deployed', 'Bản phát hành được triển khai'));
  const released = review('release', PUBLISHED, RELEASE_POLICY, true, L('The manifest still says `:2.5.0`.', 'Manifest vẫn ghi `:2.5.0`.'), L('The signature is valid and the signer is the release workflow. The policy also writes the digest into the pod, so the node pulls exactly what was verified.', 'Chữ ký hợp lệ và bên ký là workflow phát hành. Chính sách còn ghi digest vào pod, nên node kéo về đúng thứ đã được kiểm tra.'));

  t.phase(L('The tag is moved', 'Tag bị dời đi'));
  t.hop('other', 'registry', { status: 'error', title: same(`docker push ${image} → ${DIGEST.replaced}`), detail: L('The registry password leaked, and pushing an existing tag is an ordinary operation. The running pods do not notice: they hold the first digest. Immutable tags in the registry would have refused this.', 'Mật khẩu registry bị lộ, và push vào một tag có sẵn là thao tác bình thường. Các pod đang chạy không hề hấn gì: chúng giữ digest ban đầu. Nếu registry bật tag bất biến (immutable tag) thì đã từ chối việc này.'), state: [registryPanel('moved', TAG_MOVED)] });
  const moved = review('moved', TAG_MOVED, RELEASE_POLICY, false, L('That night the cluster adds a node, and a new pod is created from the same manifest.', 'Đêm đó cluster thêm một node, và một pod mới được tạo từ đúng manifest cũ.'), L('The tag now leads to a digest that nobody signed. Without the policy, this pod would have run somebody else\'s program under your name.', 'Giờ tag dẫn tới một digest không ai ký. Không có chính sách, pod này đã chạy chương trình của người khác dưới tên của bạn.'));

  t.phase(L('Signed, but by whom?', 'Đã ký, nhưng ai ký?'));
  t.hop('ci', 'registry', { status: 'error', title: same(`docker push ${image} → ${DIGEST.branch}`), detail: { en: `This time the image comes from a branch that nobody reviewed. Its preview workflow pushes and signs too, honestly, as \`${BRANCH_SUBJECT}\`.`, vi: `Lần này image đến từ một nhánh chưa ai review. Workflow preview của nó cũng push và ký, một cách trung thực, với danh tính \`${BRANCH_SUBJECT}\`.` }, state: [registryPanel('branch', BRANCH_BUILD)] });
  const loose = review('branch-loose', BRANCH_BUILD, LOOSE_POLICY, false, L('A policy that accepts every identity from the repository.', 'Một chính sách chấp nhận mọi danh tính từ repository.'), L('Admitted: the signature is real and the repository is right. Anyone who can push a branch can now ship to production without a review.', 'Được chấp nhận: chữ ký là thật và repository đúng. Giờ ai push được một nhánh là đưa được mã lên production mà không cần review.'));
  const strict = review('branch-strict', BRANCH_BUILD, RELEASE_POLICY, false, L('The same image, against the policy that names one workflow file and version tags only.', 'Vẫn image đó, đối chiếu với chính sách chỉ nêu một file workflow và chỉ các tag phiên bản.'), L('Refused, and the message shows who did sign. Combine this with a rule about who may push `v*` tags, or the reviewer has only moved.', 'Bị từ chối, và thông báo cho biết ai thực sự đã ký. Hãy kết hợp với quy tắc về việc ai được push tag `v*`, nếu không lỗ hổng chỉ dời sang chỗ khác.'));

  t.phase(L('What a signature does not say', 'Điều mà chữ ký không nói'));
  t.local('admission', { title: L('Origin is not quality', 'Nguồn gốc không phải chất lượng'), detail: L('The signed release can contain a vulnerable library, and next month it will contain ones that nobody knows about today. Signatures answer "is this ours and unchanged?". Scanning answers "is it still fine?". A provenance attestation adds which commit and which builder produced the digest.', 'Bản phát hành đã ký vẫn có thể chứa một thư viện có lỗ hổng, và tháng sau nó sẽ chứa những lỗ hổng mà hôm nay chưa ai biết. Chữ ký trả lời "đây có phải của ta và còn nguyên vẹn không?". Việc quét trả lời "nó còn ổn không?". Một attestation về nguồn gốc (provenance) bổ sung commit nào và builder nào đã tạo ra digest.') });
  return t.build(
    {
      ok: released.admitted && !moved.admitted && loose.admitted && !strict.admitted,
      code: 'verified',
      summary: L('A tag can be moved, and a valid signature can come from the wrong place. The policy that holds names the digest, the workflow and the ref.', 'Tag có thể bị dời, và một chữ ký hợp lệ có thể đến từ sai chỗ. Chính sách đứng vững là chính sách nêu rõ digest, workflow và ref.'),
    },
    { ...facts, 'moved-error': moved.error ?? '', pinned: released.pinned },
  );
}
