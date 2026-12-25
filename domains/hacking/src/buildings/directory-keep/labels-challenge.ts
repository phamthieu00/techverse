import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace } from '@techverse/lab-engine';
import { AES_AND_RC4, AES_ONLY, ALL_KEYS, MODERN, rc4Obtainable, serviceTicket, TICKET_TYPE, type ServiceAccount } from './kdc';

/**
 * Challenge: the label printers stop on the day the domain controllers stop
 * assuming RC4. The account of the label service is so old that the directory
 * holds no AES key for it, and only a new password creates one.
 */

export type LabelFix = 'old-switch' | 'domain-default' | 'aes-only' | 'rc4-on-account' | 'new-password';

export interface Directory {
  accounts: ServiceAccount[];
  /** DefaultDomainSupportedEncTypes. */
  assumed: number;
}

const LABELS: ServiceAccount = { name: 'svc-labels', spn: 'HTTP/labels.corp.paperboat.example', keys: ['RC4'], password: 'old', passwordSet: '2007-03-19' };
const OTHERS: ServiceAccount[] = [
  { name: 'svc-report', spn: 'HTTP/reports.corp.paperboat.example', keys: ALL_KEYS, supported: AES_ONLY, password: 'random', passwordSet: '2026-02-11' },
  { name: 'svc-backup', spn: 'backup/files.corp.paperboat.example', keys: ALL_KEYS, password: 'human', passwordSet: '2019-08-30' },
  { name: 'svc-stock', spn: 'HTTP/stock.corp.paperboat.example', keys: ALL_KEYS, password: 'human', passwordSet: '2021-05-04' },
  { name: 'gmsa-intranet$', spn: 'HTTP/intranet.corp.paperboat.example', keys: ALL_KEYS, supported: AES_ONLY, password: 'managed', passwordSet: '2026-07-01' },
];

export function directoryAfter(fix?: string): Directory {
  const change = (labels: Partial<ServiceAccount>): Directory => ({ accounts: [{ ...LABELS, ...labels }, ...OTHERS], assumed: AES_ONLY });
  switch (fix) {
    case 'domain-default':
      return { ...change({}), assumed: AES_AND_RC4 };
    case 'aes-only':
      return change({ supported: AES_ONLY });
    case 'rc4-on-account':
      return change({ supported: AES_AND_RC4 });
    case 'new-password':
      return change({ keys: ALL_KEYS, password: 'random', passwordSet: '2026-07-15' });
    default:
      // The old switch belongs here too: since July 2026 nothing reads it.
      return change({});
  }
}

export interface Morning {
  prints: boolean;
  exposed: string[];
}

const labelsOf = (directory: Directory): ServiceAccount => directory.accounts.find((account) => account.name === LABELS.name) ?? LABELS;

export function replayMorning(directory: Directory): Morning {
  return {
    prints: serviceTicket(labelsOf(directory), MODERN, directory.assumed).ok,
    exposed: directory.accounts.filter((account) => rc4Obtainable(account, directory.assumed)).map((account) => account.name),
  };
}

const hex = (mask?: number): string => (mask === undefined ? '-' : `0x${mask.toString(16).toUpperCase()}`);

function run(fix?: string): Trace {
  const directory = directoryAfter(fix);
  const labels = labelsOf(directory);
  const result = serviceTicket(labels, MODERN, directory.assumed);
  const { prints, exposed } = replayMorning(directory);
  const t = traceBuilder({
    id: fix ? `hacking-labels-${fix}` : 'hacking-labels',
    title: fix ? L('The packing hall after your change', 'Khu đóng gói sau thay đổi của bạn') : L('Wednesday, 06:10, in the packing hall', 'Thứ Tư, 06:10, tại khu đóng gói'),
    nodes: [
      { id: 'desk', kind: 'client', label: L('Packing desk', 'Bàn đóng gói'), caption: 'PACK-03', position: { x: 0, y: 110 } },
      { id: 'dc', kind: 'service', label: same('Domain controller'), caption: L('updated on Tuesday', 'cập nhật hôm thứ Ba'), position: { x: 340, y: 0 } },
      { id: 'labels', kind: 'server', label: L('Label service', 'Dịch vụ in nhãn'), caption: labels.name, position: { x: 340, y: 220 } },
      { id: 'other', kind: 'user', label: L('Any member of the domain', 'Thành viên bất kỳ của domain'), caption: L('asks for RC4 tickets', 'xin vé RC4'), position: { x: 680, y: 0 } },
    ],
    links: [
      { id: 'desk-dc', a: 'desk', b: 'dc', label: 'Kerberos' },
      { id: 'desk-labels', a: 'desk', b: 'labels', label: 'HTTP' },
      { id: 'other-dc', a: 'other', b: 'dc', label: 'Kerberos' },
    ],
    lanes: ['desk', 'dc', 'labels', 'other'],
  });
  const account = {
    id: 'account',
    nodeId: 'dc',
    title: { en: `The account ${labels.name}`, vi: `Tài khoản ${labels.name}` },
    rows: [
      { label: L('keys', 'khoá'), value: labels.keys.join(', '), changed: labels.keys.length > 1 },
      { label: 'msDS-SupportedEncryptionTypes', value: hex(labels.supported), changed: labels.supported !== undefined },
      { label: L('domain default', 'mặc định của domain'), value: hex(directory.assumed), changed: directory.assumed !== AES_ONLY },
    ],
  };

  t.phase(L('A parcel needs a label', 'Một gói hàng cần nhãn'));
  t.hop('desk', 'dc', { title: L('A ticket for the label service', 'Xin vé tới dịch vụ in nhãn'), detail: L('The desk runs a current Windows and offers AES and RC4.', 'Máy ở bàn dùng Windows đời mới, đề nghị cả AES lẫn RC4.') });
  if (result.ok) {
    t.hop('dc', 'desk', { status: result.etype === 'RC4' ? 'info' : 'delivered', title: { en: `A ticket, encrypted with ${result.etype}`, vi: `Một vé, mã hoá bằng ${result.etype}` }, detail: L('Permitted by the settings, and the directory holds the key for it.', 'Thiết lập cho phép, và thư mục có khoá tương ứng.'), state: [account] });
    t.hop('desk', 'labels', { status: 'success', title: L('The label is printed', 'Nhãn được in ra'), detail: L('The parcel leaves on time.', 'Gói hàng lên đường đúng giờ.') });
  } else {
    t.hop('dc', 'desk', { status: 'error', title: { en: `Refused with ${result.code}`, vi: `Bị từ chối với mã ${result.code}` }, detail: L('There is no encryption type that is permitted and for which a key exists.', 'Không có kiểu mã hoá nào vừa được phép vừa có sẵn khoá.'), state: [account] });
    t.hop('desk', 'labels', { status: 'dropped', title: L('No ticket, no label', 'Không vé, không nhãn'), detail: L('The label service itself is running and knows nothing of all this.', 'Bản thân dịch vụ in nhãn vẫn chạy và không hay biết gì.') });
  }

  t.phase(L('Somebody else asks', 'Một người khác hỏi'));
  t.hop('other', 'dc', { title: L('Tickets for all services, RC4 only', 'Vé tới mọi dịch vụ, chỉ RC4'), detail: L('Any signed-in user may ask this, and an intruder is one after the first stolen password.', 'Người dùng nào đã đăng nhập cũng hỏi được, và kẻ xâm nhập chỉ cần một mật khẩu trộm được là thành người dùng.') });
  t.hop('dc', 'other', {
    status: exposed.length > 0 ? 'error' : 'success',
    title: exposed.length > 0 ? { en: `RC4 tickets for ${exposed.join(', ')}`, vi: `Vé RC4 cho ${exposed.join(', ')}` } : L('Refused for every account', 'Từ chối với mọi tài khoản'),
    detail: exposed.length > 0 ? L('Each of them can be carried away and guessed at, very fast and without another trace.', 'Vé nào cũng mang đi được để đoán, rất nhanh và không để lại dấu vết nào nữa.') : L('This is what the update was for.', 'Bản cập nhật ra đời chính vì điều này.'),
  });

  const ok = prints && exposed.length === 0;
  return t.build(
    { ok, code: ok ? 'aes' : prints ? 'exposed' : 'no-ticket', summary: ok ? L('Labels are printed, and no RC4 ticket is to be had.', 'Nhãn vẫn in, và không ai xin được vé RC4.') : prints ? L('Labels are printed, with tickets that are quick to guess at.', 'Nhãn vẫn in, nhưng bằng những tấm vé đoán rất nhanh.') : L('The packing hall still has no labels.', 'Khu đóng gói vẫn chưa có nhãn.') },
    { prints, exposed: exposed.length },
  );
}

// --- Diagnostics, computed from the directory as it stands -------------------------

const now = directoryAfter();
const table = (rows: string[][]): string => {
  const widths = (rows[0] ?? []).map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
  return rows.map((row) => row.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0))).join('  ')).join('\n');
};

const security = () =>
  table([
    ['TIME', 'EVENT', 'SERVICE NAME', 'TICKET ENC TYPE', 'FAILURE CODE'],
    ...now.accounts.map((account, index) => {
      const result = serviceTicket(account, MODERN, now.assumed);
      return [`06:1${index}:07`, '4769', account.name, result.ok ? TICKET_TYPE[result.etype] : '0xFFFFFFFF', result.ok ? '0x0' : result.code];
    }),
  ]);

const system = () =>
  table([
    ['TIME', 'SOURCE', 'EVENT', 'ACCOUNT'],
    ...now.accounts.flatMap((account) => {
      const result = serviceTicket(account, MODERN, now.assumed);
      return !result.ok && result.event ? [['06:10:07', 'Kdcsvc', String(result.event), account.name]] : [];
    }),
  ]);

const attributes = () => table([['ACCOUNT', 'SUPPORTED ENC TYPES', 'PASSWORD SET'], ...now.accounts.map((account) => [account.name, hex(account.supported), account.passwordSet])]);
const keys = () => table([['ACCOUNT', 'KEYS IN THE DIRECTORY'], ...now.accounts.map((account) => [account.name, account.keys.join(', ')])]);
const changes = () =>
  table([
    ['DATE', 'WHERE', 'CHANGE'],
    ['2026-04-16', 'domain controllers', 'April update; RC4DefaultDisablementPhase set to roll back'],
    ['2026-07-14', 'domain controllers', 'July update installed'],
    ['2026-07-14', 'packing desks', 'none'],
    ['2026-07-14', 'label service', 'none'],
  ]);

const FEEDBACK: Record<LabelFix, LocalizedText> = {
  'old-switch': L('That value bought time between April and July. Since the July updates the domain controllers no longer read it, so it is still set and does nothing.', 'Giá trị đó mua được thời gian từ tháng 4 tới tháng 7. Từ bản cập nhật tháng 7, domain controller không đọc nó nữa, nên nó vẫn nằm đó mà không có tác dụng.'),
  'domain-default': L('Labels are printed. But the default holds for every account without a value of its own, so other services can be asked for RC4 tickets again as well. One old account has lowered the protection of the whole domain.', 'Nhãn in được rồi. Nhưng giá trị mặc định áp dụng cho mọi tài khoản không có giá trị riêng, nên các dịch vụ khác cũng lại bị xin vé RC4. Một tài khoản cũ đã kéo tụt mức bảo vệ của cả domain.'),
  'aes-only': L('The attribute says what is permitted. It does not create a key. The directory still holds nothing but the RC4 key, so there is still no match, and the log now shows event 209 instead of 204.', 'Thuộc tính này nói điều gì được phép. Nó không tạo ra khoá. Thư mục vẫn chỉ có khoá RC4, nên vẫn không khớp, và log giờ ghi event 209 thay vì 204.'),
  'rc4-on-account': L('Much better than changing the default, because only one account is affected. As a bridge of a few days it is defensible. But this account has a password from 2007, and anybody in the domain can now fetch a ticket that is quick to guess at.', 'Tốt hơn hẳn việc đổi mặc định, vì chỉ một tài khoản bị ảnh hưởng. Làm cầu tạm vài ngày thì còn chấp nhận được. Nhưng tài khoản này mang mật khẩu từ năm 2007, và giờ ai trong domain cũng lấy được một tấm vé đoán rất nhanh.'),
  'new-password': L('Setting the password makes the domain controller compute all keys afresh, this time including AES. The attribute can stay empty, because the default already asks for AES. Enter the new password in the label service in the same minute, or it cannot open the new tickets.', 'Khi đặt mật khẩu, domain controller tính lại toàn bộ khoá, lần này có cả AES. Thuộc tính có thể để trống, vì mặc định đã là AES. Hãy nhập mật khẩu mới vào dịch vụ in nhãn ngay lúc đó, nếu không nó sẽ không mở được vé mới.'),
};

export const labelsStoppedPrinting: ChallengeDefinition = {
  brief: L(
    'It is Wednesday, 15 July 2026. Since this morning no packing desk can print shipping labels. The label service is running, its log is empty, and nobody has touched it for years. Reports, stock and intranet work as usual. The domain controllers received their monthly update last night.',
    'Hôm nay là thứ Tư, 15/7/2026. Từ sáng nay không bàn đóng gói nào in được nhãn vận chuyển. Dịch vụ in nhãn vẫn chạy, log của nó trống trơn, và nhiều năm rồi không ai động tới. Báo cáo, kho và intranet vẫn bình thường. Đêm qua các domain controller vừa nhận bản cập nhật hằng tháng.',
  ),
  objective: L('Labels are printed again, and nobody can obtain an RC4 ticket for any account.', 'Nhãn in lại được, và không ai xin được vé RC4 cho bất kỳ tài khoản nào.'),
  symptom: () => run(),
  diagnostics: [
    { id: 'security', label: L('Service tickets this morning', 'Vé dịch vụ sáng nay'), command: 'dc-report tickets --today', run: security },
    { id: 'system', label: L('What the ticket service itself reports', 'Dịch vụ cấp vé tự báo gì'), command: 'dc-report system-log --source Kdcsvc', run: system },
    { id: 'attributes', label: L('Settings of the service accounts', 'Thiết lập của các tài khoản dịch vụ'), command: 'dc-report service-accounts', run: attributes },
    { id: 'keys', label: L('Which keys the directory holds', 'Thư mục đang giữ những khoá nào'), command: 'dc-report account-keys', run: keys },
    { id: 'changes', label: L('Recent changes', 'Các thay đổi gần đây'), command: 'change-log --since 2026-04-01', run: changes },
  ],
  fixes: [
    { id: 'old-switch', label: L('Set RC4DefaultDisablementPhase again, as in April', 'Đặt lại RC4DefaultDisablementPhase như hồi tháng 4') },
    { id: 'domain-default', label: L('Allow RC4 in DefaultDomainSupportedEncTypes on the domain controllers', 'Cho phép RC4 trong DefaultDomainSupportedEncTypes trên các domain controller') },
    { id: 'aes-only', label: L('Set the encryption types of svc-labels to AES only (0x18)', 'Đặt kiểu mã hoá của svc-labels thành chỉ AES (0x18)') },
    { id: 'rc4-on-account', label: L('Allow RC4 on svc-labels only (0x1C)', 'Chỉ cho phép RC4 trên svc-labels (0x1C)') },
    { id: 'new-password', label: L('Give svc-labels a long random password and enter it in the label service', 'Đặt cho svc-labels một mật khẩu ngẫu nhiên dài và nhập nó vào dịch vụ in nhãn') },
  ],
  attempt(fixId) {
    const trace = run(fixId);
    return { solved: trace.outcome.ok, trace, feedback: FEEDBACK[fixId as LabelFix] ?? L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The label service is not involved yet when the error happens. Who refuses what, and with which code?', 'Lúc lỗi xảy ra, dịch vụ in nhãn còn chưa tham gia. Ai từ chối điều gì, và với mã nào?'),
    L('`svc-backup` and `svc-stock` have no encryption types set either, and they work. What do they have that `svc-labels` does not?', '`svc-backup` và `svc-stock` cũng không đặt kiểu mã hoá nào mà vẫn chạy. Chúng có gì mà `svc-labels` không có?'),
    L('Keys are computed when a password is set. Look at the year in which that last happened.', 'Khoá được tính vào lúc đặt mật khẩu. Hãy nhìn xem lần cuối là năm nào.'),
  ],
  solution: L(
    'For accounts that say nothing about encryption, domain controllers have assumed **AES only** since the April updates. A rollback switch hid that here until July. For most accounts nobody notices, because their AES keys were created with the last password change. `svc-labels` got its password in 2007, before the domain knew AES, so the directory holds **only an RC4 key**. A permission cannot replace a missing key. A **new password** creates it. Make it long and random, because nobody has to remember it, or move the service to a **gMSA**, which changes its password by itself. Then look for other accounts whose password is older than AES in your domain. The warnings in the System log had announced this one for months.',
    'Với những tài khoản không nói gì về mã hoá, từ bản cập nhật tháng 4 domain controller mặc định **chỉ AES**. Ở đây, một công tắc quay lui đã che điều đó tới tháng 7. Đa số tài khoản không ai nhận ra, vì khoá AES đã được tạo ở lần đổi mật khẩu gần nhất. `svc-labels` nhận mật khẩu năm 2007, trước khi domain biết tới AES, nên thư mục **chỉ có khoá RC4**. Cho phép không thay được một chiếc khoá không tồn tại. **Mật khẩu mới** sẽ tạo ra khoá. Hãy đặt thật dài và ngẫu nhiên, vì không ai phải nhớ nó, hoặc chuyển dịch vụ sang **gMSA**, loại tài khoản tự đổi mật khẩu. Sau đó tìm những tài khoản khác có mật khẩu cũ hơn AES trong domain của bạn. Các cảnh báo trong log System đã báo trước chuyện này từ nhiều tháng.',
  ),
};
