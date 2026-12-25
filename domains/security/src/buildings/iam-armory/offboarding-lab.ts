import { L, same } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';
import { facts, say } from '../../text';
import { aftermath, MIGRATION_HOURS, minutesText, OUTAGE, SESSION_AGE_HOURS, SYNC_MINUTES, THEFT_HOURS, type AccessPolicy } from './federation';

/**
 * Lab: single sign-on already works. Configure what happens afterwards: a
 * leaver, a mover, a night migration, a stolen laptop and an outage of the
 * identity provider.
 */

const LEAVER_LIMIT = 60;
const MOVER_LIMIT = 24 * 60;

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T => options.find((option) => option === value) ?? fallback;
const count = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback);

const read = (config: LabConfig): AccessPolicy => ({
  provisioning: pick(config.provisioning, ['jit', 'scim'] as const, 'jit'),
  onLeave: pick(config.onLeave, ['block', 'revoke', 'delete'] as const, 'block'),
  sessionHours: count(config.sessionHours, 720),
  groups: pick(config.groups, ['additive', 'authoritative'] as const, 'additive'),
  elevationHours: count(config.elevationHours, 0),
  breakGlass: pick(config.breakGlass, ['none', 'federated', 'local'] as const, 'none'),
});

export const offboardingLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('A leaver is out within an hour without losing the audit trail, a mover sheds the old role within a day, administrators are powerful only while they work, and an outage of the identity provider stops nobody who must act.', 'Người nghỉ việc mất quyền trong vòng một giờ mà không mất dấu vết kiểm toán, người chuyển đội mất role cũ trong vòng một ngày, quản trị viên chỉ có quyền lớn khi đang làm việc, và identity provider sập không chặn ai buộc phải hành động.'),
  brief: L(
    `The operations console of the shop signs people in through the company's identity provider. Everybody was pleased when that worked, and nobody looked at the rest. Each run plays one week. **Linh leaves**: HR disables her at the identity provider ${SESSION_AGE_HOURS} hours after she logged in. She has an open session, a personal API token and three scheduled reports under her name. **Minh moves** from platform to support. **An administrator** runs a ${MIGRATION_HOURS}-hour database migration, and ${THEFT_HOURS} hours after it began the laptop is stolen with the session open. **The identity provider goes down** ${OUTAGE.startsAt} hours into the working day, for ${OUTAGE.hours} hours, and the on-call engineer, who is not logged in, has to roll back a release. Provisioning runs every ${SYNC_MINUTES} minutes.`,
    `Bảng điều khiển vận hành của shop cho mọi người đăng nhập qua identity provider của công ty. Ai cũng vui khi nó chạy, và không ai xem tới phần còn lại. Mỗi lần chạy diễn lại một tuần. **Linh nghỉ việc**: nhân sự khoá tài khoản của cô ở identity provider ${SESSION_AGE_HOURS} giờ sau khi cô đăng nhập. Cô có một phiên đang mở, một API token cá nhân và ba báo cáo định kỳ đứng tên mình. **Minh chuyển** từ đội platform sang đội support. **Một quản trị viên** chạy migration database dài ${MIGRATION_HOURS} giờ, và ${THEFT_HOURS} giờ sau khi bắt đầu thì laptop bị trộm khi phiên còn mở. **Identity provider sập** sau ${OUTAGE.startsAt} giờ làm việc, kéo dài ${OUTAGE.hours} giờ, và kỹ sư trực, người đang chưa đăng nhập, phải rollback một bản phát hành. Provisioning chạy mỗi ${SYNC_MINUTES} phút một lần.`,
  ),
  params: [
    { id: 'provisioning', kind: 'select', label: L('How the console learns about people', 'Bảng điều khiển biết về nhân sự bằng cách nào'), options: [{ value: 'jit', label: L('at login only (just-in-time accounts)', 'chỉ lúc đăng nhập (tài khoản tạo đúng lúc)') }, { value: 'scim', label: L('SCIM: the identity provider pushes changes', 'SCIM: identity provider đẩy thay đổi sang') }], default: 'jit' },
    { id: 'onLeave', kind: 'select', label: L('When SCIM sends active: false', 'Khi SCIM gửi active: false'), options: [{ value: 'block', label: L('refuse new logins', 'từ chối lần đăng nhập mới') }, { value: 'revoke', label: L('refuse logins, end sessions, revoke API tokens', 'từ chối đăng nhập, đóng phiên, thu hồi API token') }, { value: 'delete', label: L('delete the user and everything they own', 'xoá người dùng và mọi thứ họ sở hữu') }], default: 'block' },
    { id: 'sessionHours', kind: 'number', label: L('Session lifetime in the console', 'Thời hạn phiên trong bảng điều khiển'), min: 1, max: 720, step: 1, unit: 'h', default: 720 },
    { id: 'groups', kind: 'select', label: L('Groups from the identity provider', 'Nhóm từ identity provider'), options: [{ value: 'additive', label: L('add roles, never remove any', 'thêm role, không bao giờ gỡ') }, { value: 'authoritative', label: L('replace the roles with the mapped ones', 'thay toàn bộ role bằng các role ánh xạ được') }], default: 'additive' },
    { id: 'elevationHours', kind: 'number', label: L('Administrator elevation (0 = permanent)', 'Nâng quyền quản trị (0 = vĩnh viễn)'), min: 0, max: 24, step: 1, unit: 'h', default: 0 },
    { id: 'breakGlass', kind: 'select', label: L('Break-glass access', 'Truy cập khẩn cấp (break-glass)'), options: [{ value: 'none', label: L('none', 'không có') }, { value: 'federated', label: L('an emergency group in the identity provider', 'một nhóm khẩn cấp trong identity provider') }, { value: 'local', label: L('two local accounts, hardware keys, alarm on use', 'hai tài khoản cục bộ, khoá phần cứng, báo động khi dùng') }], default: 'none' },
  ],
  simulate(config): Trace {
    const policy = read(config);
    const a = aftermath(policy);
    const t = traceBuilder({
      id: 'security-offboarding-lab',
      title: L('One week after single sign-on', 'Một tuần sau khi có đăng nhập một lần'),
      nodes: [
        { id: 'idp', kind: 'server', label: L('Identity provider', 'Identity provider'), caption: 'idp.shop.example', position: { x: 0, y: 40 } },
        { id: 'console', kind: 'service', label: L('Operations console', 'Bảng điều khiển vận hành'), caption: 'ops.shop.example', position: { x: 340, y: 130 } },
        { id: 'people', kind: 'user', label: L('Staff', 'Nhân viên'), caption: 'Linh, Minh, on-call', position: { x: 0, y: 220 } },
        { id: 'thief', kind: 'user', label: L('Thief', 'Kẻ trộm'), caption: '192.0.2.66', position: { x: 640, y: 130 } },
      ],
      links: [
        { id: 'idp-console', a: 'idp', b: 'console', label: policy.provisioning === 'scim' ? 'SCIM + SSO' : 'SSO' },
        { id: 'people-console', a: 'people', b: 'console', label: 'HTTPS' },
        { id: 'people-idp', a: 'people', b: 'idp', label: 'HTTPS' },
        { id: 'thief-console', a: 'thief', b: 'console', label: 'HTTPS' },
      ],
      lanes: ['people', 'idp', 'console', 'thief'],
    });
    t.phase(L('Linh leaves', 'Linh nghỉ việc'));
    t.local('idp', { title: L('Account disabled', 'Tài khoản bị khoá'), detail: L('From now on Linh cannot log in anywhere. That says nothing about where she already is.', 'Từ giờ Linh không đăng nhập được vào đâu nữa. Điều đó không nói gì về những nơi cô đang ở sẵn bên trong.') });
    if (policy.provisioning === 'scim') {
      t.hop('idp', 'console', { wait: SYNC_MINUTES * 60_000, title: same('PATCH /scim/v2/Users/8f3a → active: false'), detail: policy.onLeave === 'block' ? L('The console stores the flag and looks at it at the next login. The open session and the API token never pass a login.', 'Bảng điều khiển lưu lại cờ này và chỉ xem nó ở lần đăng nhập sau. Phiên đang mở và API token không bao giờ đi qua bước đăng nhập.') : policy.onLeave === 'revoke' ? L('The console sets the account inactive, deletes its sessions and revokes its tokens. The user record stays.', 'Bảng điều khiển đặt tài khoản thành không hoạt động, xoá phiên và thu hồi token. Bản ghi người dùng vẫn còn.') : L('The user row is deleted, and with it the reports and the name behind two years of audit entries.', 'Bản ghi người dùng bị xoá, kéo theo các báo cáo và cái tên đứng sau hai năm nhật ký kiểm toán.') });
    } else {
      t.local('console', { status: 'error', title: L('Nobody tells the console', 'Không ai báo cho bảng điều khiển'), detail: L('Just-in-time accounts are created by a login. There is no such thing as a login that says goodbye.', 'Tài khoản tạo đúng lúc sinh ra từ một lần đăng nhập. Không có lần đăng nhập nào dùng để nói lời tạm biệt.') });
    }
    t.hop('people', 'console', { status: a.leaverSession <= LEAVER_LIMIT && a.leaverToken <= LEAVER_LIMIT ? 'dropped' : 'error', title: L('What still works for Linh', 'Linh còn dùng được gì'), detail: L('The time from the moment HR disabled her until each way in stops working.', 'Thời gian từ lúc nhân sự khoá tài khoản tới khi từng lối vào ngừng hoạt động.'), state: [facts('leaver', 'console', L('Linh, after her last day', 'Linh, sau ngày cuối'), [[L('open session', 'phiên đang mở'), minutesText(a.leaverSession), true], [L('API token', 'API token'), minutesText(a.leaverToken), true], [L('reports and audit names', 'báo cáo và tên trong nhật ký'), a.historyKept ? L('kept', 'còn') : L('gone', 'mất'), true]])] });
    t.phase(L('Minh moves', 'Minh chuyển đội'));
    t.hop('idp', 'console', { status: a.moverRole <= MOVER_LIMIT ? 'success' : 'error', title: L('groups: support', 'groups: support'), detail: policy.groups === 'additive' ? L('The console adds `support-agent` and keeps `platform-admin`. After a few moves people own a bit of everything.', 'Bảng điều khiển thêm `support-agent` và giữ `platform-admin`. Sau vài lần chuyển đội, ai cũng có một chút của mọi thứ.') : say('`platform-admin` is gone after {m}.', '`platform-admin` biến mất sau {m}.', { m: minutesText(a.moverRole) }) });
    t.phase(L('The migration and the laptop', 'Migration và chiếc laptop'));
    t.hop('people', 'console', { status: a.migrationFinishes ? 'success' : 'error', title: a.migrationFinishes ? L('Migration finished', 'Migration hoàn tất') : L('Rights expire mid-migration', 'Hết quyền giữa lúc migration'), detail: policy.elevationHours === 0 ? L('The administrator is an administrator all day, every day.', 'Quản trị viên là quản trị viên suốt cả ngày, mọi ngày.') : say('The elevation was requested, approved and logged. It lasts {h} hours; the work needs {m}.', 'Việc nâng quyền có yêu cầu, có phê duyệt và có ghi log. Nó kéo dài {h} giờ; công việc cần {m}.', { h: policy.elevationHours, m: MIGRATION_HOURS }) });
    t.hop('thief', 'console', { status: a.thiefIsAdmin ? 'error' : 'dropped', title: a.thiefIsAdmin ? L('The thief is an administrator', 'Kẻ trộm là quản trị viên') : L('An ordinary session', 'Một phiên bình thường'), detail: a.thiefIsAdmin ? L('The stolen session still carries the role.', 'Phiên bị trộm vẫn mang role đó.') : L('The elevation is over. The thief can look around until the session is closed, but cannot change the platform.', 'Thời gian nâng quyền đã hết. Kẻ trộm có thể xem quanh cho tới khi phiên bị đóng, nhưng không thay đổi được nền tảng.') });
    t.phase(L('The identity provider is down', 'Identity provider sập'));
    t.hop('people', 'console', { status: a.staffKeepWorking ? 'success' : 'error', title: a.staffKeepWorking ? L('Open sessions carry on', 'Các phiên đang mở vẫn chạy') : L('Sessions run out during the outage', 'Phiên hết hạn giữa lúc sập'), detail: L('A running session needs no identity provider. A new one does.', 'Phiên đang chạy không cần identity provider. Phiên mới thì cần.') });
    t.hop('people', policy.breakGlass === 'local' ? 'console' : 'idp', { status: a.onCallGetsIn ? 'success' : 'error', title: a.onCallGetsIn ? L('On-call opens the sealed account', 'Kỹ sư trực mở tài khoản niêm phong') : L('On-call cannot log in', 'Kỹ sư trực không đăng nhập được'), detail: policy.breakGlass === 'local' ? L('A local account with a hardware key. Its use wakes the security team, which is the point.', 'Một tài khoản cục bộ với khoá phần cứng. Mỗi lần dùng đều đánh thức đội bảo mật, và đó chính là chủ ý.') : policy.breakGlass === 'federated' ? L('The emergency group lives inside the system that is down.', 'Nhóm khẩn cấp nằm ngay trong hệ thống đang sập.') : L('The only door is the one that is broken.', 'Cánh cửa duy nhất lại là cánh cửa đang hỏng.') });
    t.phase(undefined);
    const ok = a.leaverSession <= LEAVER_LIMIT && a.leaverToken <= LEAVER_LIMIT && a.historyKept && a.moverRole <= MOVER_LIMIT && a.migrationFinishes && !a.thiefIsAdmin && a.staffKeepWorking && a.onCallGetsIn;
    // Infinity does not survive JSON, so "never" is written as -1.
    const finite = (minutes: number) => (Number.isFinite(minutes) ? minutes : -1);
    return t.build(
      { ok, code: ok ? 'controlled' : 'gaps', summary: ok ? L('Access now follows the person: it arrives, changes and ends with the job.', 'Quyền truy cập giờ đi theo con người: đến, thay đổi và kết thúc cùng công việc.') : L('Logging in works. Something about losing access, or needing it in an emergency, does not.', 'Đăng nhập thì chạy. Chuyện mất quyền, hoặc cần quyền lúc khẩn cấp, thì chưa ổn.') },
      { leaverSession: finite(a.leaverSession), leaverToken: finite(a.leaverToken), historyKept: a.historyKept, moverRole: finite(a.moverRole), migrationFinishes: a.migrationFinishes, thiefIsAdmin: a.thiefIsAdmin, staffKeepWorking: a.staffKeepWorking, onCallGetsIn: a.onCallGetsIn },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const f = trace.facts ?? {};
    const within = (value: unknown, limit: number) => typeof value === 'number' && value >= 0 && value <= limit;
    return [
      { id: 'leaver-session', label: L("Linh's open session ends within 60 minutes", 'Phiên đang mở của Linh kết thúc trong vòng 60 phút'), passed: within(f.leaverSession, LEAVER_LIMIT) },
      { id: 'leaver-token', label: L('Her API token stops working within 60 minutes', 'API token của cô ngừng hoạt động trong vòng 60 phút'), passed: within(f.leaverToken, LEAVER_LIMIT) },
      { id: 'history', label: L('Her reports and the audit trail survive', 'Báo cáo của cô và dấu vết kiểm toán còn nguyên'), passed: f.historyKept === true },
      { id: 'mover', label: L('Minh loses platform-admin within a day', 'Minh mất platform-admin trong vòng một ngày'), passed: within(f.moverRole, MOVER_LIMIT) },
      { id: 'elevation', label: L('The migration finishes, and the stolen session is not an administrator', 'Migration hoàn tất, và phiên bị trộm không phải quản trị viên'), passed: f.migrationFinishes === true && f.thiefIsAdmin === false },
      { id: 'outage', label: L('In the outage, open sessions carry on and on-call can get in', 'Khi identity provider sập, phiên đang mở vẫn chạy và kỹ sư trực vào được'), passed: f.staffKeepWorking === true && f.onCallGetsIn === true },
    ];
  },
};
