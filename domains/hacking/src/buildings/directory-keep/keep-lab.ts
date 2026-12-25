import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { AES_AND_RC4, AES_ONLY, ALL_KEYS, durationText, guessable, LEGACY, MODERN, secondsToGuess, serviceTicket, type Password, type ServiceAccount } from './kdc';

/**
 * Lab: one workstation is already lost. The settings of the domain decide
 * whether it stays at one. The work that has to go on includes a scanner so
 * old that it knows no AES.
 */

type Passwords = 'old' | 'policy' | 'managed';
type Rc4 = 'everywhere' | 'exception' | 'nowhere';
type LocalAdmin = 'same' | 'laps';
type Admins = 'daily' | 'second' | 'tiered';
type Protected = 'nobody' | 'admins' | 'everybody';

interface Settings {
  passwords: Passwords;
  rc4: Rc4;
  localAdmin: LocalAdmin;
  admins: Admins;
  protectedUsers: Protected;
  serviceIsAdmin: boolean;
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    passwords: pick(config.passwords, ['old', 'policy', 'managed'], 'old'),
    rc4: pick(config.rc4, ['everywhere', 'exception', 'nowhere'], 'everywhere'),
    localAdmin: pick(config.localAdmin, ['same', 'laps'], 'same'),
    admins: pick(config.admins, ['daily', 'second', 'tiered'], 'daily'),
    protectedUsers: pick(config.protectedUsers, ['nobody', 'admins', 'everybody'], 'nobody'),
    serviceIsAdmin: config.serviceIsAdmin === true,
  };
}

const WORKSTATIONS = 40;

function accounts(settings: Settings): { report: ServiceAccount; scan: ServiceAccount } {
  const password: Record<Passwords, Password> = { old: 'old', policy: 'human', managed: 'managed' };
  const own = settings.rc4 === 'everywhere' ? { supported: AES_AND_RC4 } : { supported: AES_ONLY };
  return {
    report: { name: 'svc-report', spn: 'HTTP/reports', keys: ALL_KEYS, password: password[settings.passwords], passwordSet: '', ...own },
    // The scanner cannot use a managed account, so it gets a long random password that is typed in once.
    scan: { name: 'svc-scan', spn: 'cifs/scanner', keys: ALL_KEYS, password: settings.passwords === 'managed' ? 'random' : password[settings.passwords], passwordSet: '', supported: settings.rc4 === 'nowhere' ? AES_ONLY : AES_AND_RC4 },
  };
}

export interface DomainResult {
  guessed: string[];
  slowest: { account: string; seconds: number }[];
  workstations: number;
  adminExposed: boolean;
  adminDelegated: boolean;
  serviceIsAdmin: boolean;
  scans: boolean;
  reports: boolean;
  rc4Visible: boolean;
}

export function judgeDomain(config: LabConfig): DomainResult {
  const settings = read(config);
  const { report, scan } = accounts(settings);
  const times = [report, scan].map((account) => {
    // An attacker names RC4 as the only type they can handle, and takes AES if that is refused.
    const weak = serviceTicket(account, LEGACY, AES_ONLY);
    const etype = weak.ok ? weak.etype : 'AES256';
    return { account: account.name, seconds: secondsToGuess(account.password, etype), guessed: guessable(account.password, etype) };
  });
  return {
    guessed: times.filter((entry) => entry.guessed).map((entry) => entry.account),
    slowest: times.map(({ account, seconds }) => ({ account, seconds })),
    workstations: settings.localAdmin === 'same' ? WORKSTATIONS : 1,
    adminExposed: settings.admins !== 'tiered',
    adminDelegated: settings.protectedUsers === 'nobody',
    serviceIsAdmin: settings.serviceIsAdmin,
    scans: serviceTicket(scan, LEGACY, AES_ONLY).ok,
    // The report page fetches data in the name of its visitor. Members of Protected Users cannot be delegated.
    reports: settings.protectedUsers !== 'everybody' && serviceTicket(report, MODERN, AES_ONLY).ok,
    rc4Visible: settings.rc4 !== 'everywhere',
  };
}

const ADMIN_LABEL: Record<Admins, LocalizedText> = {
  daily: L('their everyday account, on any machine', 'tài khoản dùng hằng ngày, trên máy bất kỳ'),
  second: L('a second account, on any machine', 'một tài khoản thứ hai, trên máy bất kỳ'),
  tiered: L('a second account, only from admin workstations', 'một tài khoản thứ hai, chỉ từ máy quản trị riêng'),
};

const GUESS_DETAIL: Record<Passwords, LocalizedText> = {
  old: L('Early on every word list.', 'Nằm ngay đầu mọi danh sách từ.'),
  policy: L('Twelve characters satisfy the policy. They were still chosen by a person, and people choose alike. An AES ticket slows the search down, but here it does not stop it.', 'Mười hai ký tự là đạt chính sách. Nhưng vẫn do người đặt, mà người ta thì đặt giống nhau. Vé AES làm việc dò chậm lại, nhưng ở đây không chặn được.'),
  managed: L('Random and long. For passwords like these it hardly matters any more which key the ticket uses.', 'Ngẫu nhiên và dài. Với mật khẩu như thế này, vé dùng khoá nào gần như không còn quan trọng.'),
};

export const holdTheKeepLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('One workstation is lost. Keep it at one, without stopping the reports, the scanner or the administrators.', 'Một máy trạm đã mất. Hãy giữ con số ở mức một, mà không làm dừng báo cáo, máy scan hay công việc của quản trị viên.'),
  brief: L(
    `An intruder controls \`PC-017\`, with the rights of an intern and of the local administrator. The domain has ${WORKSTATIONS} workstations, a report page that fetches data in the name of its visitors, and a document scanner that only knows RC4 and will be replaced next year. The help desk visits PCs that behave strangely, and that includes \`PC-017\`. The lab assumes an attacker who guesses for 30 days.`,
    `Kẻ xâm nhập kiểm soát \`PC-017\`, với quyền của một thực tập sinh và của quản trị viên cục bộ. Domain có ${WORKSTATIONS} máy trạm, một trang báo cáo lấy dữ liệu dưới danh nghĩa người xem, và một máy scan tài liệu chỉ biết RC4, sang năm mới được thay. Bộ phận hỗ trợ sẽ ghé những PC có biểu hiện lạ, và \`PC-017\` nằm trong số đó. Lab giả định kẻ tấn công kiên trì đoán trong 30 ngày.`,
  ),
  params: [
    {
      id: 'passwords',
      kind: 'select',
      label: L('Service accounts', 'Tài khoản dịch vụ'),
      options: [
        { value: 'old', label: L('keep their passwords from years ago', 'giữ mật khẩu từ nhiều năm trước') },
        { value: 'policy', label: L('get new 12-character passwords chosen by the teams', 'đổi mật khẩu mới 12 ký tự do các nhóm tự đặt') },
        { value: 'managed', label: L('become gMSAs; the scanner gets 25 random characters', 'chuyển thành gMSA; máy scan nhận 25 ký tự ngẫu nhiên') },
      ],
      default: 'old',
    },
    {
      id: 'rc4',
      kind: 'select',
      label: L('RC4 tickets are issued', 'Vé RC4 được cấp'),
      options: [
        { value: 'everywhere', label: L('for every account', 'cho mọi tài khoản') },
        { value: 'exception', label: L('for the scanner only, set on its account', 'chỉ cho máy scan, đặt ngay trên tài khoản của nó') },
        { value: 'nowhere', label: L('for nobody', 'không cho ai') },
      ],
      default: 'everywhere',
    },
    {
      id: 'localAdmin',
      kind: 'select',
      label: L('Local administrator password', 'Mật khẩu quản trị viên cục bộ'),
      options: [
        { value: 'same', label: L('the same on all workstations', 'giống nhau trên mọi máy trạm') },
        { value: 'laps', label: L('Windows LAPS: one per machine, changed regularly', 'Windows LAPS: mỗi máy một mật khẩu, thay định kỳ') },
      ],
      default: 'same',
    },
    { id: 'admins', kind: 'select', label: L('Domain administrators sign in with', 'Quản trị viên domain đăng nhập bằng'), options: (['daily', 'second', 'tiered'] as const).map((value) => ({ value, label: ADMIN_LABEL[value] })), default: 'daily' },
    {
      id: 'protectedUsers',
      kind: 'select',
      label: L('Members of Protected Users', 'Thành viên nhóm Protected Users'),
      options: [
        { value: 'nobody', label: L('nobody', 'không có ai') },
        { value: 'admins', label: L('the administrators, after a test', 'các quản trị viên, sau khi thử nghiệm') },
        { value: 'everybody', label: L('all employees and all service accounts', 'toàn bộ nhân viên và mọi tài khoản dịch vụ') },
      ],
      default: 'nobody',
    },
    { id: 'serviceIsAdmin', kind: 'toggle', label: L('svc-report is a member of Domain Admins', 'svc-report là thành viên Domain Admins'), help: L('The installation guide of 2014 asked for it.', 'Tài liệu cài đặt năm 2014 yêu cầu như vậy.'), default: true },
  ],
  simulate(config): Trace {
    const settings = read(config);
    const result = judgeDomain(config);
    const t = traceBuilder({
      id: 'hacking-hold-the-keep',
      title: L('Thirty days after the first PC', 'Ba mươi ngày sau chiếc PC đầu tiên'),
      nodes: [
        { id: 'intruder', kind: 'client', label: L('Intruder on PC-017', 'Kẻ xâm nhập trên PC-017'), caption: L('rights of an intern', 'quyền của thực tập sinh'), position: { x: 0, y: 130 } },
        { id: 'pcs', kind: 'client', label: L('Other workstations', 'Các máy trạm khác'), caption: { en: `${WORKSTATIONS - 1} machines`, vi: `${WORKSTATIONS - 1} máy` }, position: { x: 320, y: 0 } },
        { id: 'services', kind: 'server', label: L('Reports and scanner', 'Báo cáo và máy scan'), caption: 'svc-report · svc-scan', position: { x: 320, y: 260 } },
        { id: 'dc', kind: 'service', label: same('Domain controller'), caption: 'corp.paperboat.example', position: { x: 640, y: 130 } },
        { id: 'admin', kind: 'user', label: L('Administrator', 'Quản trị viên'), caption: ADMIN_LABEL[settings.admins], position: { x: 640, y: 320 } },
      ],
      links: [
        { id: 'intruder-pcs', a: 'intruder', b: 'pcs' },
        { id: 'intruder-services', a: 'intruder', b: 'services' },
        { id: 'intruder-dc', a: 'intruder', b: 'dc' },
        { id: 'services-dc', a: 'services', b: 'dc' },
        { id: 'admin-services', a: 'admin', b: 'services' },
        { id: 'admin-dc', a: 'admin', b: 'dc' },
        { id: 'admin-intruder', a: 'admin', b: 'intruder' },
      ],
      lanes: ['intruder', 'pcs', 'services', 'dc', 'admin'],
    });

    t.phase(L('Service accounts', 'Tài khoản dịch vụ'));
    t.hop('intruder', 'dc', {
      status: result.rc4Visible ? 'info' : 'error',
      title: L('Tickets for both services', 'Xin vé tới cả hai dịch vụ'),
      detail: result.rc4Visible ? L('Every member of the domain may ask. An RC4 ticket for anything but the scanner would ring the bell now, and so do tickets for many services at once.', 'Thành viên nào của domain cũng được hỏi. Giờ thì vé RC4 cho bất cứ thứ gì ngoài máy scan sẽ làm chuông reo, và xin vé tới nhiều dịch vụ cùng lúc cũng vậy.') : L('Every member of the domain may ask. The log shows two more RC4 tickets among hundreds, and nobody could tell which ones to look at.', 'Thành viên nào của domain cũng được hỏi. Log có thêm hai vé RC4 giữa hàng trăm vé khác, và chẳng ai biết phải xem cái nào.'),
      state: [{ id: 'guess', nodeId: 'intruder', title: L('Time to guess the password', 'Thời gian đoán ra mật khẩu'), rows: result.slowest.map((entry) => ({ label: entry.account, value: durationText(entry.seconds) })) }],
    });
    const taken = result.guessed.length > 0;
    t.local('intruder', { status: taken ? 'error' : 'success', title: taken ? { en: `Guessed: ${result.guessed.join(', ')}`, vi: `Đoán ra: ${result.guessed.join(', ')}` } : L('Thirty days of guessing, no password', 'Ba mươi ngày đoán, không ra mật khẩu nào'), detail: GUESS_DETAIL[settings.passwords] });
    t.hop('services', 'dc', { status: result.serviceIsAdmin ? 'error' : 'success', title: result.serviceIsAdmin ? L('svc-report is an administrator of the domain', 'svc-report là quản trị viên của domain') : L('svc-report may read the report database', 'svc-report được đọc cơ sở dữ liệu báo cáo'), detail: result.serviceIsAdmin ? L('Then the report server is as valuable as a domain controller, and nobody guards it like one.', 'Vậy thì máy chủ báo cáo cũng đáng giá như domain controller, mà chẳng ai canh nó như thế.') : L('And nothing else. Should it be lost one day, the damage has a size.', 'Ngoài ra không gì khác. Lỡ một ngày bị mất, thiệt hại vẫn có giới hạn.') });

    t.phase(L('From PC to PC', 'Từ PC này sang PC khác'));
    t.hop('intruder', 'pcs', { status: result.workstations > 1 ? 'error' : 'dropped', title: result.workstations > 1 ? { en: `The local password opens ${result.workstations} machines`, vi: `Mật khẩu cục bộ mở được ${result.workstations} máy` } : L('The local password opens nothing else', 'Mật khẩu cục bộ không mở được gì khác'), detail: result.workstations > 1 ? L('It was set once, in the installation image. The hash is enough, it does not even have to be guessed.', 'Nó được đặt một lần, trong image cài đặt. Chỉ cần có hash là đủ, thậm chí không phải đoán.') : L('Each machine has its own password, stored in the directory, where only the help desk may read it.', 'Mỗi máy có mật khẩu riêng, cất trong thư mục, nơi chỉ bộ phận hỗ trợ được đọc.') });

    t.phase(L('The administrators', 'Các quản trị viên'));
    t.hop('admin', settings.admins === 'tiered' ? 'dc' : 'intruder', {
      status: result.adminExposed ? 'error' : 'success',
      title: result.adminExposed ? L('A domain administrator signs in on PC-017', 'Một quản trị viên domain đăng nhập trên PC-017') : L('Domain administrators sign in only on tier 0', 'Quản trị viên domain chỉ đăng nhập ở tier 0'),
      detail: result.adminExposed
        ? settings.admins === 'second'
          ? L('The second account protects against mail and web. It does not help if it is used on a machine that somebody else controls: during the session, its tickets are there for the taking.', 'Tài khoản thứ hai che chắn trước mail và web. Nó không giúp gì khi được dùng trên một máy do kẻ khác kiểm soát: trong lúc phiên còn mở, vé của nó nằm sẵn đó.')
          : L('To help with a slow PC. What the intruder needed was in the memory a minute later.', 'Để xem giúp một chiếc PC chạy chậm. Một phút sau, thứ kẻ xâm nhập cần đã nằm trong bộ nhớ.')
        : L('PC-017 is visited by the help desk, with an account that is administrator on workstations and nowhere else.', 'PC-017 do bộ phận hỗ trợ ghé, bằng một tài khoản chỉ là quản trị viên trên máy trạm và không ở đâu khác.'),
    });
    t.hop('admin', 'services', { status: result.adminDelegated ? 'error' : 'success', title: L('An administrator account opens the report page', 'Một tài khoản quản trị mở trang báo cáo'), detail: result.adminDelegated ? L('Nobody planned it, it simply happens. The page may act in the name of its visitors, so whoever controls the page is an administrator of the domain for that moment.', 'Không ai chủ định, chuyện cứ thế xảy ra. Trang này được phép hành động dưới danh nghĩa người xem, nên ai kiểm soát trang thì trong khoảnh khắc đó là quản trị viên domain.') : L('Members of Protected Users cannot be delegated, so the page gets no rights from this visit.', 'Thành viên Protected Users không thể bị uỷ quyền thay, nên trang không nhận được quyền gì từ lượt ghé này.') });

    t.phase(L('The working day', 'Ngày làm việc'));
    t.local('services', { status: result.reports && result.scans ? 'success' : 'error', title: result.reports ? (result.scans ? L('Reports and scans arrive', 'Báo cáo và bản scan đều tới') : L('The scanner gets no ticket', 'Máy scan không xin được vé')) : L('The report page shows no data', 'Trang báo cáo không có dữ liệu'), detail: result.reports ? (result.scans ? L('Nobody noticed that anything had changed.', 'Không ai nhận ra có gì đã thay đổi.') : L('It offers only RC4 and is refused with `0xE`. Until it is replaced, it needs an exception on its own account.', 'Nó chỉ biết RC4 và bị từ chối với mã `0xE`. Cho tới khi được thay, nó cần một ngoại lệ trên chính tài khoản của nó.')) : L('It works in the name of its visitors, and now nobody may be delegated any more. The group is meant for administrators, not for everybody, and never for service accounts.', 'Trang này làm việc dưới danh nghĩa người xem, mà giờ không ai được uỷ quyền nữa. Nhóm này dành cho quản trị viên, không phải cho tất cả, và không bao giờ dành cho tài khoản dịch vụ.') });

    const domainLost = result.adminExposed || result.adminDelegated || (result.serviceIsAdmin && result.guessed.includes('svc-report'));
    const ok = !taken && result.workstations === 1 && !domainLost && !result.serviceIsAdmin && result.reports && result.scans && result.rc4Visible;
    return t.build(
      { ok, code: ok ? 'held' : domainLost ? 'domain-lost' : 'open-doors', summary: ok ? L('Thirty days later the intruder still has one PC and an intern’s rights.', 'Ba mươi ngày sau, kẻ xâm nhập vẫn chỉ có một PC và quyền của thực tập sinh.') : domainLost ? L('The intruder has become an administrator of the domain.', 'Kẻ xâm nhập đã thành quản trị viên của domain.') : L('The domain still stands, but something is open or something has stopped working.', 'Domain vẫn đứng, nhưng còn chỗ hở hoặc có thứ đã ngừng chạy.') },
      { guessed: result.guessed.length, workstations: result.workstations, adminExposed: result.adminExposed, adminDelegated: result.adminDelegated, serviceIsAdmin: result.serviceIsAdmin, reports: result.reports, scans: result.scans, rc4Visible: result.rc4Visible },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'guess', label: L('No service password is guessed within 30 days', 'Không mật khẩu dịch vụ nào bị đoán ra trong 30 ngày'), passed: facts.guessed === 0 },
      { id: 'blast', label: L('No service account is an administrator of the domain', 'Không tài khoản dịch vụ nào là quản trị viên của domain'), passed: facts.serviceIsAdmin === false },
      { id: 'spread', label: L('The intruder reaches no second workstation', 'Kẻ xâm nhập không sang được máy trạm thứ hai'), passed: facts.workstations === 1 },
      { id: 'admins', label: L('No administrator signs in where the intruder is waiting', 'Không quản trị viên nào đăng nhập ở nơi kẻ xâm nhập đang chờ'), passed: facts.adminExposed === false },
      { id: 'delegation', label: L('No service can act as an administrator', 'Không dịch vụ nào hành động được dưới danh nghĩa quản trị viên'), passed: facts.adminDelegated === false },
      { id: 'alarm', label: L('An unexpected RC4 ticket would stand out in the log', 'Một vé RC4 bất ngờ sẽ nổi bật trong log'), passed: facts.rc4Visible === true },
      { id: 'work', label: L('Reports and scanner go on working', 'Báo cáo và máy scan vẫn hoạt động'), passed: facts.reports === true && facts.scans === true },
    ];
  },
};
