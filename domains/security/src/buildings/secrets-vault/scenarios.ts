import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';

/**
 * Three paths a secret takes. The first: a pod proves who it is to Vault and
 * gets a database user that exists only for the length of a lease. The other
 * two: the same Kubernetes Secret written to etcd, first with no encryption
 * at rest, then with the KMS v2 provider wrapping its data key.
 */

/** 2026-12-24T10:00:00Z, written out so nothing reads a clock. */
const ISSUED_UNIX = 1798106400;
const VAULT_USER = `v-kubernet-orders-EXAMPLExxxxxxxxxxxxx-${ISSUED_UNIX}`;
const LEASE_ID = 'database/creds/orders/EXAMPLExxxxxxxxxxxxxxxxx';
const FAKE_PASSWORD = 'EXAMPLE-v2-xxxxxxxx';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Plain base64 of an ASCII string, so the lesson's point is visible: it is an encoding, not encryption. */
export function base64(text: string): string {
  let out = '';
  for (let index = 0; index < text.length; index += 3) {
    const a = text.charCodeAt(index);
    const b = index + 1 < text.length ? text.charCodeAt(index + 1) : NaN;
    const c = index + 2 < text.length ? text.charCodeAt(index + 2) : NaN;
    const n = (a << 16) | ((Number.isNaN(b) ? 0 : b) << 8) | (Number.isNaN(c) ? 0 : c);
    out += B64[(n >> 18) & 63] ?? '';
    out += B64[(n >> 12) & 63] ?? '';
    out += Number.isNaN(b) ? '=' : (B64[(n >> 6) & 63] ?? '');
    out += Number.isNaN(c) ? '=' : (B64[n & 63] ?? '');
  }
  return out;
}

// --- Vault: workload login, a dynamic database user, its lease -----------------------------

export function dynamicCredentials(): Trace {
  const t = traceBuilder({
    id: 'security-vault-dynamic-db',
    title: L('A database user that lives for one lease', 'Một user database chỉ sống trong một lease'),
    nodes: [
      { id: 'pod', kind: 'process', label: L('orders pod + Vault Agent', 'Pod orders + Vault Agent'), caption: 'orders/orders-6d9f8b7c5-7xk2p', position: { x: 0, y: 120 } },
      { id: 'vault', kind: 'service', label: L('Vault', 'Vault'), caption: 'vault.vault.svc:8200', position: { x: 300, y: 120 } },
      { id: 'apiserver', kind: 'service', label: L('kube-apiserver', 'kube-apiserver'), caption: 'TokenReview', position: { x: 600, y: 0 } },
      { id: 'db', kind: 'database', label: L('Postgres', 'Postgres'), caption: 'orders-db:5432', position: { x: 600, y: 240 } },
    ],
    links: [
      { id: 'pod-vault', a: 'pod', b: 'vault', label: 'HTTPS' },
      { id: 'vault-apiserver', a: 'vault', b: 'apiserver', label: 'HTTPS' },
      { id: 'vault-db', a: 'vault', b: 'db', label: 'SQL (vault_admin)' },
      { id: 'pod-db', a: 'pod', b: 'db', label: 'TCP 5432' },
    ],
    lanes: ['pod', 'vault', 'apiserver', 'db'],
  });

  t.phase(L('10:00 · Prove who the workload is', '10:00 · Chứng minh workload là ai'));
  t.local('pod', {
    title: L('Read the service-account token', 'Đọc token service account'),
    detail: L('The agent sidecar has no secret to start from. What it has is the projected service-account token Kubernetes mounts into every pod: a short-lived JWT that says which namespace and service account the pod runs as.', 'Sidecar agent không có secret nào để bắt đầu. Thứ nó có là token service account mà Kubernetes mount vào mọi pod: một JWT ngắn hạn nói pod chạy dưới namespace và service account nào.'),
    state: [{ id: 'jwt', nodeId: 'pod', title: L('Token claims', 'Các claim của token'), rows: [{ label: 'iss', value: 'https://kubernetes.default.svc.cluster.local' }, { label: 'sub', value: 'system:serviceaccount:orders:orders' }, { label: 'exp', value: L('in 1h; the kubelet refreshes it', 'sau 1h; kubelet sẽ làm mới') }] }],
  });
  t.hop('pod', 'vault', { title: same('POST /v1/auth/kubernetes/login {"role":"orders","jwt":"eyJhbGciOiJSUzI1NiIs…"}'), detail: L('The same call as `vault write auth/kubernetes/login role=orders jwt=@token`.', 'Cùng lời gọi với `vault write auth/kubernetes/login role=orders jwt=@token`.') });
  t.hop('vault', 'apiserver', { title: same('POST /apis/authentication.k8s.io/v1/tokenreviews'), detail: L('Vault does not verify the JWT itself here: it asks the cluster whether the token is genuine and still valid.', 'Ở đây Vault không tự kiểm tra JWT: nó hỏi cluster xem token có thật và còn hiệu lực hay không.') });
  t.hop('apiserver', 'vault', { status: 'success', title: same('authenticated: true · system:serviceaccount:orders:orders'), detail: L('The pod is who it says it is.', 'Pod đúng là cái mà nó tự nhận.') });
  t.local('vault', {
    title: L('Map the identity to policies', 'Ánh xạ danh tính sang policy'),
    detail: L('The Vault role binds this service account in this namespace to the `orders-db` policy, which may read exactly one path.', 'Vault role gắn service account này trong namespace này với policy `orders-db`, policy này chỉ được đọc đúng một path.'),
    state: [{ id: 'role', nodeId: 'vault', title: L('auth/kubernetes/role/orders', 'auth/kubernetes/role/orders'), rows: [{ label: 'bound_service_account_names', value: 'orders' }, { label: 'bound_service_account_namespaces', value: 'orders' }, { label: 'token_policies', value: 'orders-db' }, { label: 'token_ttl', value: '1h' }, { label: 'policy', value: 'path "database/creds/orders" { capabilities = ["read"] }' }] }],
  });
  t.hop('vault', 'pod', { title: same('client_token hvs.CAES…  ·  policies [default orders-db]  ·  ttl 1h'), detail: L('A Vault token, held only in the agent\'s memory. The agent renews it, and logs in again with a fresh JWT when it cannot.', 'Một Vault token, chỉ nằm trong bộ nhớ của agent. Agent gia hạn nó, và đăng nhập lại bằng JWT mới khi không gia hạn được nữa.') });

  t.phase(L('10:00 · A credential made on demand', '10:00 · Một thông tin xác thực tạo theo yêu cầu'));
  t.hop('pod', 'vault', { title: same('GET /v1/database/creds/orders'), detail: L('A read on a dynamic secrets path does not return a stored value. It asks Vault to create one.', 'Một lần đọc trên path secret động không trả về giá trị có sẵn. Nó yêu cầu Vault tạo ra một giá trị.') });
  t.hop('vault', 'db', {
    title: same(`CREATE ROLE "${VAULT_USER}" …`),
    detail: L('Vault logs in with its own admin role and runs the role\'s creation statements. `VALID UNTIL` makes Postgres itself refuse the user after the lease, even if Vault were gone.', 'Vault đăng nhập bằng role quản trị riêng của nó và chạy các câu lệnh tạo của role. `VALID UNTIL` khiến chính Postgres từ chối user sau khi hết lease, kể cả khi Vault không còn.'),
    state: [{ id: 'create', nodeId: 'db', title: L('creation_statements', 'creation_statements'), rows: [{ label: '1', value: `CREATE ROLE "${VAULT_USER}" WITH LOGIN PASSWORD '…' VALID UNTIL '2026-12-24 11:00:00+00';` }, { label: '2', value: `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO "${VAULT_USER}";` }] }],
  });
  t.hop('vault', 'pod', {
    title: same('lease_duration 3600 · renewable true'),
    detail: L('Every pod gets a different user, so the Postgres log and `pg_stat_activity` show which pod did what, and one pod\'s credential can be revoked alone.', 'Mỗi pod nhận một user khác nhau, nên log Postgres và `pg_stat_activity` cho biết pod nào làm gì, và có thể thu hồi riêng thông tin xác thực của một pod.'),
    state: [{ id: 'lease', nodeId: 'pod', title: L('vault read database/creds/orders', 'vault read database/creds/orders'), columns: ['Key', 'Value'], rows: [['lease_id', LEASE_ID], ['lease_duration', '1h'], ['lease_renewable', 'true'], ['password', '(redacted)'], ['username', VAULT_USER]] }],
  });
  t.local('pod', {
    title: same('render /vault/secrets/db'),
    detail: L('The agent writes the credential into a shared in-memory volume. It never appears in the pod spec, in an environment variable, or on the node\'s disk.', 'Agent ghi thông tin xác thực vào một volume dùng chung nằm trong bộ nhớ. Nó không bao giờ xuất hiện trong pod spec, trong biến môi trường hay trên đĩa của node.'),
  });
  t.hop('pod', 'db', { status: 'success', title: L(`login as ${VAULT_USER}`, `đăng nhập với ${VAULT_USER}`), detail: L('The application reads the file and connects.', 'Ứng dụng đọc file và kết nối.') });

  t.phase(L('10:40 → next day · Renew, then let it die', '10:40 → hôm sau · Gia hạn, rồi để nó chết'));
  t.hop('pod', 'vault', { title: same(`10:40 PUT /v1/sys/leases/renew {"lease_id":"${LEASE_ID}"}`), detail: L('The agent renews at about two thirds of the TTL. Vault extends the lease by another hour and runs `ALTER ROLE … VALID UNTIL` to match.', 'Agent gia hạn ở khoảng hai phần ba TTL. Vault kéo dài lease thêm một giờ và chạy `ALTER ROLE … VALID UNTIL` cho khớp.') });
  t.local('vault', {
    title: L('max_ttl caps every renewal', 'max_ttl giới hạn mọi lần gia hạn'),
    detail: L('Renewals continue until the lease reaches the role\'s `max_ttl` of 24 hours. Then Vault answers with the TTL capped, and the agent asks for a brand-new credential and re-renders the file. The application must re-read it.', 'Việc gia hạn tiếp tục cho tới khi lease chạm `max_ttl` 24 giờ của role. Khi đó Vault trả về TTL đã bị cắt bớt, và agent xin một thông tin xác thực hoàn toàn mới rồi render lại file. Ứng dụng phải đọc lại nó.'),
    state: [{ id: 'cap', nodeId: 'vault', title: L('The warning on the last renewal', 'Cảnh báo ở lần gia hạn cuối'), rows: [{ label: 'WARNING', value: 'TTL of "1h0m0s" exceeded the effective max_ttl of "20m0s"; TTL value is capped accordingly' }] }],
  });
  t.hop('vault', 'db', {
    status: 'success',
    title: L(`10:00 next day: DROP ROLE "${VAULT_USER}"`, `10:00 hôm sau: DROP ROLE "${VAULT_USER}"`),
    detail: L('At expiry Vault runs the revocation statements: the user\'s privileges are revoked and the role dropped. A copy of the password that leaked into a heap dump yesterday is worthless today, and nobody had to remember to rotate it.', 'Khi hết hạn, Vault chạy các câu lệnh thu hồi: quyền của user bị thu hồi và role bị xoá. Một bản sao mật khẩu lỡ lọt vào heap dump hôm qua thì hôm nay vô giá trị, và không ai phải nhớ đi xoay vòng nó.'),
  });
  return t.build({ ok: true, code: 'leased', summary: L('The pod proved its identity, got a user of its own for one lease, renewed it up to max_ttl, and Vault dropped it at the end.', 'Pod chứng minh danh tính, nhận một user riêng trong một lease, gia hạn tới max_ttl, và Vault xoá nó khi kết thúc.') }, { ttl: 3600, maxTtl: 86400 });
}

// --- Kubernetes Secrets in etcd ---------------------------------------------------------

function secretTopology(kms: boolean) {
  return {
    nodes: [
      { id: 'admin', kind: 'user' as const, label: L('Operator with kubectl', 'Người vận hành dùng kubectl'), caption: 'kubectl', position: { x: 0, y: 120 } },
      { id: 'apiserver', kind: 'service' as const, label: L('kube-apiserver', 'kube-apiserver'), caption: kms ? '--encryption-provider-config' : L('no encryption config', 'không cấu hình mã hoá'), position: { x: 260, y: 120 } },
      { id: 'etcd', kind: 'database' as const, label: L('etcd', 'etcd'), caption: '/registry/secrets/…', position: { x: 520, y: 120 } },
      ...(kms
        ? [
            { id: 'plugin', kind: 'process' as const, label: L('KMS plugin', 'KMS plugin'), caption: 'unix:///var/run/kms-plugin/socket.sock', position: { x: 260, y: 280 } },
            { id: 'kms', kind: 'service' as const, label: L('Cloud KMS', 'Cloud KMS'), caption: L('KEK k8s-secrets · non-exportable', 'KEK k8s-secrets · không xuất được'), position: { x: 520, y: 280 } },
          ]
        : [{ id: 'backup', kind: 'storage' as const, label: L('etcd backup', 'Bản sao lưu etcd'), caption: 's3://ops-backups/etcd/', position: { x: 780, y: 120 } }]),
    ],
    links: [
      { id: 'admin-apiserver', a: 'admin', b: 'apiserver', label: 'HTTPS' },
      { id: 'apiserver-etcd', a: 'apiserver', b: 'etcd', label: 'gRPC' },
      ...(kms ? [{ id: 'apiserver-plugin', a: 'apiserver', b: 'plugin', label: 'gRPC (KMS v2)' }, { id: 'plugin-kms', a: 'plugin', b: 'kms', label: 'HTTPS' }] : [{ id: 'etcd-backup', a: 'etcd', b: 'backup', label: 'snapshot' }]),
    ],
  };
}

const CREATE = `kubectl create secret generic orders-db -n orders --from-literal=password=${FAKE_PASSWORD}`;

export function secretPlaintext(): Trace {
  const encoded = base64(FAKE_PASSWORD);
  const t = traceBuilder({ id: 'security-k8s-secret-plain', title: L('A Secret with no encryption at rest', 'Một Secret không mã hoá khi lưu trữ'), ...secretTopology(false) });
  t.phase(L('Write', 'Ghi'));
  t.hop('admin', 'apiserver', {
    title: same(`POST /api/v1/namespaces/orders/secrets · data.password: ${encoded}`),
    detail: { en: `\`${CREATE}\`. The value travels base64-encoded because \`data\` holds bytes in JSON. \`${encoded}\` is not a protection: \`base64 -d\` turns it back in one step.`, vi: `\`${CREATE}\`. Giá trị đi dưới dạng base64 vì \`data\` chứa byte trong JSON. \`${encoded}\` không phải là lớp bảo vệ: \`base64 -d\` đổi nó lại chỉ trong một bước.` },
  });
  t.local('apiserver', {
    title: L('No EncryptionConfiguration', 'Không có EncryptionConfiguration'),
    detail: L('Without `--encryption-provider-config`, the API server uses the `identity` provider: it stores the object exactly as it is.', 'Không có `--encryption-provider-config`, API server dùng provider `identity`: nó lưu object y nguyên như vậy.'),
  });
  t.hop('apiserver', 'etcd', { title: same('Put /registry/secrets/orders/orders-db'), detail: L('The Secret goes into etcd as protobuf, the password bytes included.', 'Secret được ghi vào etcd dưới dạng protobuf, kèm cả các byte của mật khẩu.') });
  t.local('etcd', {
    status: 'error',
    title: L('Readable by anyone with etcd access', 'Ai truy cập được etcd cũng đọc được'),
    detail: L('Reading the key directly, bypassing the API server and its RBAC, shows the password in the clear.', 'Đọc thẳng key, bỏ qua API server và RBAC của nó, sẽ thấy mật khẩu ở dạng rõ.'),
    state: [{ id: 'hexdump', nodeId: 'etcd', title: same('etcdctl get /registry/secrets/orders/orders-db | hexdump -C'), rows: [{ label: '00000000', value: '2f 72 65 67 69 73 74 72  79 2f 73 65 63 72 65 74  |/registry/secret|' }, { label: '00000030', value: '6b 38 73 00 0a 0c 0a 02  76 31 12 06 53 65 63 72  |k8s.....v1..Secr|' }, { label: '000000d0', value: `… password ${FAKE_PASSWORD} …`, changed: true }] }],
  });
  t.hop('etcd', 'backup', { status: 'error', title: same('etcdctl snapshot save'), detail: L('Every backup of etcd is now a file containing every Secret in the cluster, in the clear. So is the disk of every control-plane node.', 'Mỗi bản sao lưu etcd giờ là một file chứa mọi Secret của cluster ở dạng rõ. Đĩa của mọi node control plane cũng vậy.') });
  t.phase(L('Read', 'Đọc'));
  t.hop('admin', 'apiserver', { title: same("kubectl get secret orders-db -o jsonpath='{.data.password}' | base64 -d"), detail: L('Through the API, the boundary is RBAC. `get` on Secrets returns the value, and so does `list`: a role that may list Secrets in a namespace can read all of them.', 'Qua API, ranh giới là RBAC. `get` trên Secret trả về giá trị, và `list` cũng vậy: một role được list Secret trong một namespace thì đọc được tất cả chúng.') });
  t.hop('apiserver', 'admin', { title: same(FAKE_PASSWORD), detail: L('Decoded in one step.', 'Giải mã chỉ trong một bước.') });
  return t.build({ ok: true, code: 'stored-plaintext', summary: L('base64 in the API, plaintext in etcd and in every backup.', 'base64 trong API, văn bản rõ trong etcd và trong mọi bản sao lưu.') }, { encoded });
}

export function secretKms(): Trace {
  const t = traceBuilder({ id: 'security-k8s-secret-kms', title: L('The same Secret with the KMS v2 provider', 'Cùng Secret đó với provider KMS v2'), ...secretTopology(true) });
  t.phase(L('API server start-up', 'API server khởi động'));
  t.local('apiserver', {
    title: same('--encryption-provider-config=/etc/kubernetes/enc/config.yaml'),
    detail: L('The first provider in the list encrypts new writes. The others can still decrypt, which is how you migrate from one provider to the next.', 'Provider đầu tiên trong danh sách mã hoá các lần ghi mới. Các provider còn lại vẫn giải mã được, đó là cách chuyển từ provider này sang provider khác.'),
    state: [{ id: 'config', nodeId: 'apiserver', title: same('EncryptionConfiguration'), rows: [{ label: '1', value: 'resources: [{ resources: [secrets], providers: [' }, { label: '2', value: '  { kms: { apiVersion: v2, name: cloud-kms, endpoint: unix:///var/run/kms-plugin/socket.sock } },' }, { label: '3', value: L('  { identity: {} } ] }]   # still reads Secrets written before', '  { identity: {} } ] }]   # vẫn đọc được các Secret đã ghi trước đó') }] }],
  });
  t.hop('apiserver', 'plugin', { title: same('Encrypt(DEK seed)'), detail: L('The API server generates a random seed for its data-encryption keys and asks the plugin to wrap it. This happens when the KEK changes, not on every write.', 'API server sinh một seed ngẫu nhiên cho các khoá mã hoá dữ liệu và nhờ plugin bọc nó lại. Việc này xảy ra khi KEK thay đổi, chứ không phải ở mỗi lần ghi.') });
  t.hop('plugin', 'kms', { title: same('Encrypt · cryptoKeys/k8s-secrets'), detail: L('The key-encryption key never leaves the KMS. The plugin sends the seed in and gets ciphertext back, and the call is logged.', 'Khoá mã hoá khoá (KEK) không bao giờ rời KMS. Plugin gửi seed vào và nhận lại bản mã, và lời gọi được ghi log.') });
  t.hop('kms', 'plugin', { title: same('ciphertext · key version 3'), detail: L('The wrapped seed, and which KEK version wrapped it.', 'Seed đã được bọc, và phiên bản KEK nào đã bọc nó.') });
  t.hop('plugin', 'apiserver', { title: same('EncryptResponse{ciphertext, keyID}'), detail: L('The API server keeps the plaintext seed in memory and the wrapped seed to store next to every object.', 'API server giữ seed dạng rõ trong bộ nhớ và giữ seed đã bọc để lưu cạnh mọi object.') });

  t.phase(L('Write', 'Ghi'));
  t.hop('admin', 'apiserver', { title: same(`POST /api/v1/namespaces/orders/secrets · data.password: ${base64(FAKE_PASSWORD)}`), detail: { en: `\`${CREATE}\`, exactly as before.`, vi: `\`${CREATE}\`, y hệt như trước.` } });
  t.local('apiserver', {
    title: L('Encrypt locally with a data key', 'Mã hoá tại chỗ bằng data key'),
    detail: L('A data-encryption key derived from the seed encrypts the object with AES-GCM inside the API server. Only a few bytes of key material ever went to the KMS: this is **envelope encryption**.', 'Một khoá mã hoá dữ liệu (DEK) dẫn xuất từ seed mã hoá object bằng AES-GCM ngay trong API server. Chỉ vài byte vật liệu khoá từng được gửi tới KMS: đây là **envelope encryption**.'),
  });
  t.hop('apiserver', 'etcd', { title: same('Put /registry/secrets/orders/orders-db'), detail: L('etcd receives ciphertext plus the wrapped seed. It has no way to decrypt either.', 'etcd nhận bản mã cùng seed đã bọc. Nó không có cách nào giải mã thứ nào.') });
  t.local('etcd', {
    status: 'success',
    title: L('Ciphertext at rest', 'Bản mã khi lưu trữ'),
    detail: L('A stolen snapshot is useless without permission to call Decrypt on the KEK, and that permission can be revoked and audited.', 'Một snapshot bị đánh cắp là vô dụng nếu không có quyền gọi Decrypt trên KEK, và quyền đó có thể thu hồi và kiểm toán được.'),
    state: [{ id: 'hexdump', nodeId: 'etcd', title: same('etcdctl get /registry/secrets/orders/orders-db | hexdump -C'), rows: [{ label: '00000030', value: '6b 38 73 3a 65 6e 63 3a  6b 6d 73 3a 76 32 3a 63  |k8s:enc:kms:v2:c|' }, { label: '00000040', value: '6c 6f 75 64 2d 6b 6d 73  3a 0a a8 01 f3 9c 2e 71  |loud-kms:......q|' }, { label: 'fields', value: 'EncryptedObject{encryptedData, keyID, encryptedDEKSource, annotations}', changed: true }] }],
  });

  t.phase(L('Read', 'Đọc'));
  t.hop('admin', 'apiserver', { title: same('kubectl get secret orders-db -n orders -o yaml'), detail: L('RBAC still decides who may read it. Encryption at rest protects the disk and the backups, not the API.', 'RBAC vẫn quyết định ai được đọc nó. Mã hoá khi lưu trữ bảo vệ đĩa và bản sao lưu, không bảo vệ API.') });
  t.local('apiserver', {
    title: L('Decrypt with the cached seed', 'Giải mã bằng seed trong cache'),
    detail: L('The wrapped seed matches the one in memory, so no KMS call is needed. After a restart, the first read sends one Decrypt to the KMS. Secrets written before encryption was enabled stay in plaintext until they are rewritten: `kubectl get secrets -A -o json | kubectl replace -f -`.', 'Seed đã bọc khớp với seed trong bộ nhớ, nên không cần gọi KMS. Sau khi khởi động lại, lần đọc đầu tiên gửi một lệnh Decrypt tới KMS. Các Secret được ghi trước khi bật mã hoá vẫn ở dạng rõ cho tới khi được ghi lại: `kubectl get secrets -A -o json | kubectl replace -f -`.'),
  });
  t.hop('apiserver', 'admin', { title: same(`data.password: ${base64(FAKE_PASSWORD)}`), detail: L('The client sees exactly what it saw before. Nothing changed for anyone allowed to read the Secret.', 'Client thấy y hệt những gì nó thấy trước đây. Không gì thay đổi với những ai được phép đọc Secret.') });
  return t.build({ ok: true, code: 'envelope-encrypted', summary: L('Data encrypted locally with a DEK, the DEK seed wrapped by a KEK that never leaves the KMS, ciphertext in etcd.', 'Dữ liệu được mã hoá tại chỗ bằng DEK, seed của DEK được bọc bằng một KEK không bao giờ rời KMS, bản mã nằm trong etcd.') }, { prefix: 'k8s:enc:kms:v2:cloud-kms:' });
}
