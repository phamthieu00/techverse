import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceBuilder } from '@techverse/lab-engine';
import { AES_ONLY, ALL_KEYS, durationText, guessable, MODERN, secondsToGuess, serviceTicket, TICKET_TYPE, type Etype, type ServiceAccount } from './kdc';

/**
 * How a service ticket is made, and why its encryption decides whether a
 * service account can be guessed. The request itself is the same in all three
 * scenarios, because every signed-in user may make it.
 */

const REPORT: ServiceAccount = { name: 'svc-report', spn: 'HTTP/reports.corp.paperboat.example', keys: ALL_KEYS, supported: AES_ONLY, password: 'human', passwordSet: '2025-02-11' };
const FORGOTTEN: ServiceAccount = { ...REPORT, keys: ['RC4'], supported: 0x4, password: 'old', passwordSet: '2009-06-02' };
const MANAGED: ServiceAccount = { ...REPORT, name: 'gmsa-report$', password: 'managed', passwordSet: '2026-10-28' };

function builder(id: string, title: LocalizedText, account: ServiceAccount, who: LocalizedText): TraceBuilder {
  return traceBuilder({
    id: `hacking-service-ticket-${id}`,
    title,
    nodes: [
      { id: 'pc', kind: 'client', label: who, caption: 'PC-017', position: { x: 0, y: 110 } },
      { id: 'dc', kind: 'service', label: L('Domain controller', 'Domain controller'), caption: L('issues tickets', 'cấp vé'), position: { x: 330, y: 0 } },
      { id: 'web', kind: 'server', label: L('Report server', 'Máy chủ báo cáo'), caption: account.name, position: { x: 330, y: 220 } },
      { id: 'elsewhere', kind: 'process', label: L('A machine elsewhere', 'Một máy ở nơi khác'), caption: L('not in the domain', 'không thuộc domain'), position: { x: 0, y: 300 } },
    ],
    links: [
      { id: 'pc-dc', a: 'pc', b: 'dc', label: 'Kerberos' },
      { id: 'pc-web', a: 'pc', b: 'web', label: 'HTTP' },
      { id: 'pc-elsewhere', a: 'pc', b: 'elsewhere' },
      { id: 'elsewhere-web', a: 'elsewhere', b: 'web' },
    ],
    lanes: ['pc', 'dc', 'web', 'elsewhere'],
  });
}

const accountPanel = (account: ServiceAccount): StatePanel => ({
  id: 'account',
  nodeId: 'dc',
  title: L('What the directory knows about the service', 'Thư mục biết gì về dịch vụ này'),
  rows: [
    { label: L('account', 'tài khoản'), value: account.name },
    { label: 'SPN', value: account.spn },
    { label: L('keys', 'khoá'), value: account.keys.join(', ') },
    { label: L('password set', 'đặt mật khẩu'), value: account.passwordSet },
    { label: L('chosen by', 'do ai chọn'), value: account.password === 'managed' ? L('the domain, at random', 'domain, ngẫu nhiên') : L('a person', 'một người') },
  ],
});

const eventPanel = (account: ServiceAccount, user: string, etype: Etype): StatePanel => ({
  id: 'event',
  nodeId: 'dc',
  title: L('Security log, event 4769', 'Log Security, event 4769'),
  rows: [
    { label: 'Account Name', value: `${user}@CORP.PAPERBOAT.EXAMPLE` },
    { label: 'Service Name', value: account.name },
    { label: 'Client Address', value: '::ffff:10.20.0.17' },
    { label: 'Ticket Encryption Type', value: TICKET_TYPE[etype], changed: etype === 'RC4' },
    { label: 'Failure Code', value: '0x0' },
  ],
});

function signIn(t: TraceBuilder, detail: LocalizedText): void {
  t.phase(L('Morning: sign in', 'Buổi sáng: đăng nhập'));
  t.hop('pc', 'dc', { title: L('Request for a TGT', 'Xin một TGT'), detail: L('The password stays on the PC. It proves itself with the current time, encrypted with a key made from the password.', 'Mật khẩu ở lại trên PC. Nó tự chứng minh bằng giờ hiện tại, mã hoá bằng một khoá tạo từ mật khẩu.') });
  t.hop('dc', 'pc', { title: L('A TGT, valid for the day', 'Một TGT, dùng được trong ngày'), detail });
}

function askForTicket(t: TraceBuilder, account: ServiceAccount, user: string): Etype | undefined {
  const result = serviceTicket(account, MODERN, AES_ONLY);
  if (!result.ok) return undefined;
  t.hop('pc', 'dc', { title: { en: `A ticket for ${account.spn}, please`, vi: `Cho xin một vé tới ${account.spn}` }, detail: L('The domain controller looks up which account runs this service. It does not ask whether the user is allowed to use the service. That is for the service to decide.', 'Domain controller tra xem tài khoản nào chạy dịch vụ này. Nó không hỏi người dùng có được phép dùng dịch vụ hay không. Việc đó do dịch vụ quyết định.'), state: [accountPanel(account)] });
  t.hop('dc', 'pc', { status: result.etype === 'RC4' ? 'info' : 'delivered', title: { en: `A service ticket, encrypted with ${result.etype}`, vi: `Một vé dịch vụ, mã hoá bằng ${result.etype}` }, detail: L('The key is made from the password of the **service account**. Whoever knows that password can open the ticket, and whoever can open the ticket has found the password.', 'Khoá được tạo từ mật khẩu của **tài khoản dịch vụ**. Ai biết mật khẩu đó thì mở được vé, và ai mở được vé thì đã tìm ra mật khẩu.'), state: [eventPanel(account, user, result.etype)] });
  return result.etype;
}

export function ordinaryTicket(): Trace {
  const account = REPORT;
  const t = builder('ordinary', L('Linh opens a report', 'Linh mở một báo cáo'), account, same('Linh'));
  signIn(t, L('Only the domain controllers can read it, because it is encrypted with the key of the account `krbtgt`. Linh’s PC keeps it and shows it whenever it needs something.', 'Chỉ domain controller đọc được nó, vì nó được mã hoá bằng khoá của tài khoản `krbtgt`. PC của Linh giữ nó và xuất trình mỗi khi cần thứ gì.'));
  t.phase(L('Ten o’clock: open a report', 'Mười giờ: mở một báo cáo'));
  const etype = askForTicket(t, account, 'linh');
  t.hop('pc', 'web', { title: L('The ticket is shown to the server', 'Xuất trình vé cho máy chủ'), detail: L('Without asking the domain controller again. That is why Kerberos scales so well.', 'Không cần hỏi lại domain controller. Vì vậy Kerberos mới chịu tải tốt đến thế.') });
  t.local('web', { title: L('Opened with the server’s own key', 'Mở bằng khoá của chính máy chủ'), detail: L('Inside are the name, the groups and the validity. Apart from this server, only the domain controller knows the key, so the content can be trusted.', 'Bên trong có tên, các nhóm và thời hạn. Ngoài máy chủ này, chỉ domain controller biết khoá đó, nên nội dung bên trong đáng tin.') });
  t.hop('web', 'pc', { status: 'success', title: L('Linh is in sales, so she sees the sales report', 'Linh thuộc nhóm bán hàng nên thấy báo cáo bán hàng'), detail: L('No password was typed, and none went over the network.', 'Không ai phải gõ mật khẩu, và không mật khẩu nào đi qua mạng.') });
  return t.build({ ok: true, code: 'served', summary: L('One sign-in in the morning, one ticket per service, no password on the wire.', 'Một lần đăng nhập buổi sáng, mỗi dịch vụ một vé, không mật khẩu nào trên đường truyền.') }, { etype: etype ?? '' });
}

function takenPc(id: string, title: LocalizedText, account: ServiceAccount): Trace {
  const t = builder(id, title, account, L('Intruder on the PC of an intern', 'Kẻ xâm nhập trên PC của thực tập sinh'));
  signIn(t, L('The account of the intern has no rights worth mentioning. It is a member of the domain, though, and that is enough for what follows.', 'Tài khoản thực tập không có quyền gì đáng kể. Nhưng nó là thành viên của domain, và chừng đó đủ cho những gì sắp tới.'));
  t.phase(L('An ordinary request', 'Một yêu cầu bình thường'));
  const etype = askForTicket(t, account, 'intern') ?? 'RC4';
  t.phase(L('Out of sight', 'Ngoài tầm mắt'));
  t.hop('pc', 'elsewhere', { title: L('The ticket is carried away', 'Mang tấm vé đi'), detail: L('It is never shown to the report server. From here on nobody at Paperboat can see anything: no failed sign-in, no locked account, no traffic.', 'Nó không bao giờ được đưa cho máy chủ báo cáo. Từ đây không ai ở Paperboat thấy được gì nữa: không lần đăng nhập sai, không tài khoản bị khoá, không lưu lượng mạng.') });
  const lost = guessable(account.password, etype);
  const time = durationText(secondsToGuess(account.password, etype));
  t.local('elsewhere', {
    status: lost ? 'error' : 'success',
    title: { en: `Guessing the password: ${time.en}`, vi: `Đoán mật khẩu: ${time.vi}` },
    detail: lost
      ? L('One guess after another is turned into a key and tried on the ticket. RC4 makes each try cheap, and a password a person chose many years ago is early on the list. The speed is an assumption of this lab.', 'Từng phỏng đoán được biến thành khoá rồi thử trên tấm vé. RC4 khiến mỗi lần thử rất rẻ, mà mật khẩu do người chọn từ nhiều năm trước thì nằm ngay đầu danh sách. Tốc độ ở đây là giả định của lab.')
      : L('The password is long and random, no person ever chose it or typed it, and the domain replaces it every 30 days by default. There is no list on which it could appear.', 'Mật khẩu dài và ngẫu nhiên, chưa từng có ai chọn hay gõ nó, và mặc định cứ 30 ngày domain lại thay một lần. Không danh sách nào có thể chứa nó.'),
  });
  t.hop('elsewhere', 'web', lost
    ? { status: 'error', title: { en: `A sign-in as ${account.name}`, vi: `Một lần đăng nhập với tên ${account.name}` }, detail: L('With the right password, at the first attempt. Everything this account may do, somebody else may do now. In many domains that is far more than reports.', 'Đúng mật khẩu ngay lần đầu. Mọi thứ tài khoản này được làm thì giờ kẻ khác cũng làm được. Ở nhiều domain, đó không chỉ là báo cáo.') }
    : { status: 'dropped', title: L('Nothing to sign in with', 'Không có gì để đăng nhập'), detail: L('The ticket stays an encrypted ticket.', 'Tấm vé vẫn chỉ là một tấm vé đã mã hoá.') });
  t.local('dc', lost
    ? { status: 'info', title: L('The only trace: one line', 'Dấu vết duy nhất: một dòng'), detail: L('Event 4769 with encryption type `0x17`. In a domain where everything else uses AES, that line stands out. In one that is full of RC4 it drowns.', 'Event 4769 với kiểu mã hoá `0x17`. Trong một domain mà mọi thứ khác đều dùng AES thì dòng này nổi bật. Còn ở nơi đầy rẫy RC4 thì nó chìm nghỉm.'), state: [eventPanel(account, 'intern', etype)] }
    : { status: 'success', title: L('The request is still in the log', 'Yêu cầu vẫn nằm trong log'), detail: L('Why does an intern’s PC ask for this service, and for eleven others in the same second? Unusual numbers of tickets are worth an alert even when the tickets are strong.', 'Vì sao PC của thực tập sinh lại xin vé tới dịch vụ này, và tới mười một dịch vụ khác trong cùng một giây? Số lượng vé bất thường đáng để cảnh báo, kể cả khi vé rất chắc.'), state: [eventPanel(account, 'intern', etype)] });
  return t.build({ ok: !lost, code: lost ? 'guessed' : 'not-guessed', summary: lost ? L('A request that anybody may make has given away the password of a service.', 'Một yêu cầu ai cũng được gửi đã làm lộ mật khẩu của một dịch vụ.') : L('The same request, and nothing to gain from it.', 'Vẫn yêu cầu đó, mà không thu được gì.') }, { etype, guessed: lost });
}

export const forgottenAccount = (): Trace => takenPc('forgotten', L('A service account from 2009', 'Một tài khoản dịch vụ từ năm 2009'), FORGOTTEN);
export const managedAccount = (): Trace => takenPc('managed', L('The same service with a managed account', 'Vẫn dịch vụ đó, với tài khoản được quản lý'), MANAGED);
