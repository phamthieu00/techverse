import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { facts, say, screen } from '../../text';
import { duration, HOUR, transitDecrypt, vaultStage, versionOf, type TransitKey } from './leases';

/**
 * Three sides of Vault as a running service: handing over the first secret
 * in a wrapper that can be opened once, a restart that leaves it sealed, and
 * encryption without giving the key away.
 */

const WRAP_TTL = 2;

/** A wrapping token works once. Who came first is all that Vault knows. */
function unwrapInOrder(callers: readonly string[]): { caller: string; ok: boolean }[] {
  return callers.map((caller, index) => ({ caller, ok: index === 0 }));
}

export function wrappedHandover(): Trace {
  const attempts = unwrapInOrder(['thief', 'app']);
  const t = traceBuilder({ id: 'security-vault-wrapping', title: L('A first secret that shows if it was opened', 'Secret đầu tiên biết tố cáo ai đã mở nó'), ...vaultStage(['platform', 'app', 'thief', 'vault']) });
  t.phase(L('Hand over a wrapper, not a secret', 'Giao lớp bọc, không giao secret'));
  t.hop('platform', 'vault', { title: same(`vault write -wrap-ttl=${WRAP_TTL}m -f auth/approle/role/orders/secret-id`), detail: L('This server runs outside Kubernetes and outside a cloud, so no platform can vouch for it. It needs a first secret. The tool may create one, but it asks Vault to put the answer into a wrapper.', 'Server này chạy ngoài Kubernetes và ngoài cloud, nên không nền tảng nào làm chứng cho nó. Nó cần một secret đầu tiên. Công cụ được phép tạo ra secret đó, nhưng yêu cầu Vault bỏ câu trả lời vào một lớp bọc.') });
  t.hop('vault', 'platform', { title: L('A wrapping token, valid for two minutes', 'Một wrapping token, có hiệu lực hai phút'), detail: L('The SecretID stays in Vault. The tool never sees it, so its logs cannot contain it.', 'SecretID ở lại trong Vault. Công cụ không hề thấy nó, nên log của công cụ cũng không thể chứa nó.'), state: [facts('wrap', 'platform', L('What the tool holds', 'Công cụ đang giữ gì'), [['wrapping_token', 'hvs.CAES…'], ['wrapping_token_ttl', `${WRAP_TTL}m`], ['wrapping_token_creation_path', 'auth/approle/role/orders/secret-id']])] });
  t.hop('platform', 'app', { title: L('Pass the wrapping token on', 'Chuyển wrapping token đi'), detail: L('It travels through SSH, a job log and a file in `/run`. Somebody can read one of the three.', 'Nó đi qua SSH, một log của job và một tệp trong `/run`. Ai đó đọc được một trong ba nơi ấy.') });
  t.phase(L('Somebody else was faster', 'Có kẻ nhanh tay hơn'));
  t.hop('thief', 'vault', { status: attempts[0]?.ok ? 'error' : 'success', title: same('vault unwrap hvs.CAES…'), detail: L('The wrapper opens for whoever comes first. Response wrapping does not prevent this theft.', 'Lớp bọc mở ra cho người đến trước. Response wrapping không ngăn được vụ trộm này.') });
  t.hop('app', 'vault', { title: same('vault unwrap hvs.CAES…'), detail: L('Seconds later the real server tries, as it always does on its first start.', 'Vài giây sau server thật thử mở, như mọi lần khởi động đầu tiên.') });
  t.hop('vault', 'app', { status: 'error', title: same('400: wrapping token is not valid or does not exist'), detail: L('A second opening is impossible. For the client this message has one meaning: **stop and raise an alarm**, never "ask for another one and carry on".', 'Không thể mở lần thứ hai. Với client, thông báo này chỉ có một nghĩa: **dừng lại và báo động**, không bao giờ là "xin cái khác rồi làm tiếp".') });
  t.phase(L('The theft is visible', 'Vụ trộm lộ ra'));
  t.local('vault', { title: L('The audit log has the other address', 'Audit log có địa chỉ kia'), detail: L('It names the time and the client of the first unwrap. Without wrapping, the copied SecretID would have worked for both sides, and nobody would have noticed.', 'Nó ghi thời điểm và client của lần mở đầu tiên. Nếu không bọc, bản sao SecretID sẽ dùng được cho cả hai bên và không ai nhận ra.'), state: [screen('audit', 'vault', L('Two calls to sys/wrapping/unwrap', 'Hai lời gọi tới sys/wrapping/unwrap'), attempts.map((attempt, index) => `03:12:0${index * 4 + 1}Z  ${attempt.caller === 'app' ? '10.0.3.21' : '10.0.9.77'}  ${attempt.ok ? 'ok' : 'error'}`))] });
  t.hop('platform', 'vault', { status: 'success', title: same('vault write auth/approle/role/orders/secret-id/destroy secret_id=-'), detail: L('The operator destroys the SecretID, revokes the tokens made with it and starts the handover again.', 'Người vận hành huỷ SecretID, thu hồi các token tạo từ nó rồi làm lại việc bàn giao.') });
  return t.build({ ok: false, code: 'intercepted', summary: L('The first secret was stolen, and it took seconds to know. That is what a wrapper buys: evidence, not prevention.', 'Secret đầu tiên bị đánh cắp, và chỉ mất vài giây để biết. Đó là thứ lớp bọc mang lại: bằng chứng, không phải sự ngăn chặn.') }, { opened: attempts.filter((attempt) => attempt.ok).length });
}

/** Vault restarts at 02:00 and is unsealed at 06:10. Two applications hold credentials of different length. */
export function sealedNight(): Trace {
  const outage = 4 * HOUR + 10;
  const pods = [
    { name: 'orders-app', left: 5 * HOUR + 20 },
    { name: 'reports', left: 50 },
  ];
  const lost = pods.filter((pod) => pod.left < outage);
  const t = traceBuilder({ id: 'security-vault-sealed', title: L('Vault wakes up sealed', 'Vault thức dậy trong trạng thái niêm phong'), ...vaultStage(['app', 'fresh', 'vault', 'db', 'operators']) });
  t.phase(L('02:00, a routine reboot', '02:00, một lần khởi động lại định kỳ'));
  t.local('vault', { status: 'error', title: L('Sealed after the restart', 'Bị niêm phong sau khi khởi động lại'), detail: L('Everything on disk is encrypted, and the key that opens it lived only in memory. The process runs, but it cannot read its own data.', 'Mọi thứ trên đĩa đều được mã hoá, còn khoá mở nó chỉ nằm trong bộ nhớ. Tiến trình vẫn chạy nhưng không đọc nổi dữ liệu của chính nó.'), state: [screen('status', 'vault', same('vault status'), ['Seal Type       shamir', 'Sealed          true', 'Total Shares    5', 'Threshold       3', 'Unseal Progress 0/3'])] });
  t.hop('app', 'vault', { status: 'error', title: same('503 Vault is sealed'), detail: L('Vault Agent wanted to renew the lease. It will keep trying.', 'Vault Agent muốn gia hạn lease. Nó sẽ tiếp tục thử.') });
  t.hop('app', 'db', { status: 'success', title: L('Orders are still taken', 'Đơn hàng vẫn được nhận'), detail: L('Vault is not in the path between the application and Postgres. The credential works until the date that Postgres itself knows.', 'Vault không nằm trên đường giữa ứng dụng và Postgres. Thông tin xác thực còn dùng được tới thời điểm mà chính Postgres ghi nhớ.'), state: [facts('left', 'app', L('Time left on the lease at 02:00', 'Thời gian còn lại của lease lúc 02:00'), pods.map((pod) => [pod.name, duration(pod.left), pod.left < outage]))] });
  t.phase(L('The night goes on', 'Đêm còn dài'));
  t.hop('fresh', 'vault', { status: 'error', wait: 1000, title: same('POST auth/kubernetes/login → 503'), detail: L('A node is replaced and its pods start elsewhere. They have no credential yet, so they cannot start at all.', 'Một node bị thay và các pod của nó khởi động ở chỗ khác. Chúng chưa có thông tin xác thực nào nên không khởi động nổi.') });
  t.local('db', { status: 'error', wait: 1000, title: say('{n}: VALID UNTIL has passed', '{n}: VALID UNTIL đã qua', { n: lost.map((pod) => pod.name).join(', ') }), detail: L('Vault cannot drop the user while it is sealed, but Postgres refuses the login anyway, because the expiry date was written into the role when it was created.', 'Vault đang niêm phong nên không xoá được user, nhưng Postgres vẫn từ chối đăng nhập, vì ngày hết hạn đã được ghi vào role ngay lúc tạo.'), state: [screen('pglog', 'db', L('Postgres log', 'Log của Postgres'), ['FATAL:  password authentication failed for user "v-kubernet-reports-…"', 'DETAIL:  User "v-kubernet-reports-…" has an expired password.'])] });
  t.phase(L('06:10, three people are awake', '06:10, ba người đã thức'));
  t.hop('operators', 'vault', { wait: 1000, title: same('vault operator unseal   # 1/3, 2/3, 3/3'), detail: L('Each holder enters one share, on **every** node of the cluster. No single person can open Vault, and no single person can rescue the night either.', 'Mỗi người nhập phần khoá của mình, trên **từng** node của cluster. Không ai mở được Vault một mình, và cũng không ai một mình cứu được đêm nay.') });
  t.hop('app', 'vault', { status: 'success', title: L('Renewed', 'Đã gia hạn'), detail: say('orders-app had {l} left and needed {o}.', 'orders-app còn {l} và cần {o}.', { l: duration(pods[0]?.left ?? 0), o: duration(outage) }) });
  return t.build({ ok: lost.length === 0, code: lost.length === 0 ? 'rode-it-out' : 'some-lost', summary: say('One application did not notice, one was down for {h} and nothing new could start. The difference is the time that was left when Vault went away.', 'Một ứng dụng không hay biết gì, một ứng dụng ngừng {h}, và không thứ gì mới khởi động được. Khác biệt nằm ở thời gian còn lại lúc Vault biến mất.', { h: duration(outage - (lost[0]?.left ?? outage)) }) }, { lost: lost.length });
}

export function transitRotation(): Trace {
  const first = 'vault:v1:8SDd3WHDOjf7mq69…';
  const rewrapped = 'vault:v2:0VHTTBb2EyyNYHsa…';
  const rotated: TransitKey = { latest: 2, minDecryption: 1 };
  const strict: TransitKey = { latest: 2, minDecryption: 2 };
  const row = (value: string, key: TransitKey) => facts('row', 'db', L('customers.tax_id', 'customers.tax_id'), [[L('stored value', 'giá trị đang lưu'), value, true], [L('key version', 'phiên bản khoá'), String(versionOf(value))], [L('can be decrypted', 'giải mã được'), String(transitDecrypt(key, value).ok), true]]);
  const t = traceBuilder({ id: 'security-vault-transit', title: L('Encrypt without holding the key', 'Mã hoá mà không giữ khoá'), ...vaultStage(['app', 'vault', 'db']) });
  t.phase(L('Encrypt', 'Mã hoá'));
  t.hop('app', 'vault', { title: same('vault write transit/encrypt/customers plaintext=$(base64 <<< "0312345678")'), detail: L('The transit engine is a calculator with a key inside. It stores nothing. The plaintext must be base64, because JSON cannot carry arbitrary bytes.', 'Transit engine là một chiếc máy tính có khoá nằm bên trong. Nó không lưu gì cả. Plaintext phải là base64 vì JSON không chở được byte tuỳ ý.') });
  t.hop('vault', 'app', { title: same(first), detail: L('The prefix names the key version. That small detail makes rotation possible.', 'Tiền tố nêu phiên bản khoá. Chi tiết nhỏ này làm cho việc xoay vòng trở nên khả thi.') });
  t.hop('app', 'db', { title: L('Store the ciphertext', 'Lưu ciphertext'), detail: L('A stolen database backup now contains nothing readable. A stolen application can still ask for decryption, but every request is logged and can be stopped.', 'Bản sao lưu database bị đánh cắp giờ không có gì đọc được. Ứng dụng bị chiếm vẫn xin giải mã được, nhưng mọi yêu cầu đều vào log và có thể bị chặn.'), state: [row(first, { latest: 1, minDecryption: 1 })] });
  t.phase(L('Rotate', 'Xoay vòng'));
  t.local('vault', { title: same('vault write -f transit/keys/customers/rotate'), detail: L('New data is encrypted with version 2. Version 1 stays available for reading, so nothing breaks today.', 'Dữ liệu mới được mã hoá bằng phiên bản 2. Phiên bản 1 vẫn còn để đọc, nên hôm nay không có gì hỏng.'), state: [facts('key', 'vault', same('transit/keys/customers'), [['latest_version', String(rotated.latest), true], ['min_decryption_version', String(rotated.minDecryption)]])] });
  t.hop('app', 'vault', { title: same(`vault write transit/rewrap/customers ciphertext=${first}`), detail: L('A job sends the old ciphertexts through `rewrap`. Vault decrypts and encrypts inside, so the job never sees a tax number and needs no permission to decrypt.', 'Một job gửi các ciphertext cũ qua `rewrap`. Vault giải mã rồi mã hoá lại ngay bên trong, nên job không hề thấy mã số thuế nào và không cần quyền giải mã.') });
  t.hop('app', 'db', { title: L('Store the new ciphertext', 'Lưu ciphertext mới'), detail: L('Row after row, at any speed. Old and new values live side by side.', 'Từng dòng một, nhanh chậm tuỳ ý. Giá trị cũ và mới cùng tồn tại.'), state: [row(rewrapped, rotated)] });
  t.phase(L('Close the old version', 'Khép phiên bản cũ'));
  t.local('vault', { title: same('vault write transit/keys/customers/config min_decryption_version=2'), detail: L('Only now, when no row carries `vault:v1:` any more, is the old key worth nothing to a thief.', 'Chỉ lúc này, khi không còn dòng nào mang `vault:v1:`, khoá cũ mới thành vô giá trị với kẻ trộm.'), state: [facts('key', 'vault', same('transit/keys/customers'), [['latest_version', String(strict.latest)], ['min_decryption_version', String(strict.minDecryption), true]])] });
  t.hop('app', 'vault', { status: transitDecrypt(strict, first).ok ? 'success' : 'error', title: L('A value from last month\'s backup', 'Một giá trị từ bản sao lưu tháng trước'), detail: say('`{e}`. Restoring an old backup means lowering the limit for a while, on purpose.', '`{e}`. Khôi phục một bản sao lưu cũ nghĩa là phải chủ động hạ giới hạn này xuống một thời gian.', { e: transitDecrypt(strict, first).error ?? '' }) });
  return t.build({ ok: transitDecrypt(strict, rewrapped).ok, code: 'rotated', summary: L('The key changed, every row followed, and neither the application nor the job ever held it.', 'Khoá đã đổi, mọi dòng đã theo kịp, và cả ứng dụng lẫn job đều chưa từng cầm khoá.') }, { oldReadable: transitDecrypt(strict, first).ok, newReadable: transitDecrypt(strict, rewrapped).ok });
}
