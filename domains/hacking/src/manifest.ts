import { DEFAULT_PROGRESS, type DomainManifest, type UnitKind, type UnitMeta } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { scene } from './scene';

const DOMAIN = 'hacking';

function unit(building: string, slug: string, kind: UnitKind, minutes: number, title: LocalizedText, summary: LocalizedText): UnitMeta {
  return { id: `${DOMAIN}.${building}.${slug}`, kind, minutes, title, summary };
}

export const manifest: DomainManifest = {
  id: DOMAIN,
  kind: 'island',
  status: 'live',
  name: L('Hacking Island', 'Đảo Hacking'),
  tagline: L('Break it in the lab, so that nobody breaks it in production.', 'Phá nó trong phòng lab, để không ai phá được nó ngoài đời thật.'),
  description: L(
    'You defend a system better once you have attacked one. Here you follow an intrusion from the first port scan to root, and close each door behind you: every attack comes with the control that stops it. In the Hacker Room you sit down at a terminal, break into a small simulated company with its permission, then switch sides and fix what you used. Nothing leaves your browser, and nothing here may be tried on a system you are not authorised to test.',
    'Bạn phòng thủ một hệ thống tốt hơn khi đã từng tấn công nó. Ở đây bạn đi theo một cuộc xâm nhập từ lần quét cổng đầu tiên tới quyền root, và đóng lại từng cánh cửa đã đi qua: mỗi đòn tấn công đều đi kèm biện pháp chặn nó. Trong Phòng Hacker, bạn ngồi trước terminal, đột nhập một công ty mô phỏng nhỏ với sự cho phép của họ, rồi đổi phe và vá chính những gì mình vừa lợi dụng. Không có gì rời khỏi trình duyệt của bạn, và không được thử những thứ này trên hệ thống mà bạn chưa được phép kiểm thử.',
  ),
  palette: { primary: '#e3ff4f', accent: '#ff4f6d', glow: '#b8e63d' },
  map: { x: 480, y: 1650 },
  scene,
  progress: DEFAULT_PROGRESS,
  learningPath: ['scout-tower', 'phishing-pier', 'breach-dock', 'password-forge', 'root-stairs', 'night-watch', 'hacker-room'],
  districts: [
    {
      id: 'red-shore',
      name: L('Red Shore', 'Bờ Đỏ'),
      description: L(
        'How attackers get in: looking for open doors, asking a person to open one, or forcing the web application.',
        'Kẻ tấn công vào bằng cách nào: tìm cánh cửa đang mở, nhờ một người mở giúp, hoặc phá cửa ứng dụng web.',
      ),
      buildings: [
        {
          id: 'scout-tower',
          site: 'scout-tower',
          status: 'open',
          load: () => import('./buildings/scout-tower').then((m) => m.content),
          name: L('Scout Tower', 'Tháp Trinh sát'),
          summary: L('What a system reveals to anyone who looks, and how to show less.', 'Một hệ thống để lộ gì cho bất kỳ ai nhìn vào, và làm sao để lộ ít hơn.'),
          topics: [
            L('Scope and written permission', 'Phạm vi và giấy phép bằng văn bản'),
            L('Passive and active reconnaissance', 'Trinh sát thụ động và chủ động'),
            L('Port states: open, closed, filtered', 'Trạng thái cổng: open, closed, filtered'),
            L('Service versions and banners', 'Phiên bản dịch vụ và banner'),
            L('Attack surface and asset inventory', 'Bề mặt tấn công và kiểm kê tài sản'),
          ],
          units: [
            unit('scout-tower', 'recon-primer', 'theory', 13, L('Looking before touching', 'Quan sát trước khi chạm vào'), L('Permission and scope, what public records give away, how a port answers a probe, why version numbers matter, and how to shrink what a stranger can see.', 'Giấy phép và phạm vi, hồ sơ công khai để lộ những gì, một cổng trả lời gói thăm dò ra sao, vì sao số phiên bản quan trọng, và cách thu nhỏ những gì người lạ nhìn thấy.')),
            unit('scout-tower', 'port-scan', 'visualization', 8, L('How a port scan reads a server', 'Quét cổng đọc một máy chủ thế nào'), L('One probe per port, three kinds of answer. Then the same server after its owner closed what nobody needed.', 'Mỗi cổng một gói thăm dò, ba kiểu trả lời. Rồi vẫn máy chủ đó sau khi chủ của nó đóng những gì không ai cần.')),
            unit('scout-tower', 'shrink-surface', 'lab', 14, L('Shrink the attack surface', 'Thu nhỏ bề mặt tấn công'), L('Five services listen on one server. Decide which address each one binds to and what the firewall lets through, until a scan from outside finds only the shop.', 'Năm dịch vụ đang lắng nghe trên một máy chủ. Hãy quyết định mỗi dịch vụ gắn vào địa chỉ nào và tường lửa cho gì đi qua, tới khi quét từ bên ngoài chỉ còn thấy cửa hàng.')),
            unit('scout-tower', 'forgotten-server', 'challenge', 15, L('The server nobody remembers', 'Máy chủ không ai còn nhớ'), L('The inventory lists four hosts, the certificate logs list five. Find out what the fifth one gives away and close it for good.', 'Bảng kiểm kê ghi bốn máy, log chứng chỉ lại ghi năm. Hãy tìm xem máy thứ năm đang để lộ gì và đóng nó lại hẳn.')),
          ],
        },
        {
          id: 'phishing-pier',
          site: 'phishing-pier',
          status: 'open',
          load: () => import('./buildings/phishing-pier').then((m) => m.content),
          name: L('Phishing Pier', 'Cầu tàu Phishing'),
          summary: L('Attacks on people: forged senders, stolen sessions, and the controls that do not depend on anyone being careful.', 'Tấn công vào con người: người gửi giả mạo, phiên đăng nhập bị đánh cắp, và những biện pháp không phụ thuộc vào việc ai đó phải cẩn thận.'),
          topics: [
            L('Anatomy of a phishing message', 'Giải phẫu một thư phishing'),
            L('SPF, DKIM and DMARC alignment', 'SPF, DKIM và sự khớp miền trong DMARC'),
            L('Lookalike domains', 'Tên miền trông giống thật'),
            L('MFA fatigue and adversary-in-the-middle proxies', 'Dội thông báo MFA và proxy đứng giữa'),
            L('Passkeys and reporting culture', 'Passkey và văn hoá báo cáo'),
          ],
          units: [
            unit('phishing-pier', 'phishing-primer', 'theory', 14, L('The attack that asks nicely', 'Đòn tấn công biết nói lời ngon ngọt'), L('Why urgency works, what SPF, DKIM and DMARC each prove, what none of them can, how one-time codes are stolen live, and why passkeys are different.', 'Vì sao sự gấp gáp có tác dụng, SPF, DKIM và DMARC mỗi thứ chứng minh điều gì, điều gì không cái nào chứng minh được, mã dùng một lần bị đánh cắp trực tiếp ra sao, và vì sao passkey thì khác.')),
            unit('phishing-pier', 'spoofed-sender', 'visualization', 8, L('Who really sent this?', 'Thư này thật ra do ai gửi?'), L('Three messages from the same boss: a real one, a forged one, and one from a domain that differs by a single character.', 'Ba lá thư từ cùng một vị sếp: một thư thật, một thư giả mạo, và một thư từ tên miền chỉ khác đúng một ký tự.')),
            unit('phishing-pier', 'dmarc-rollout', 'lab', 15, L('Roll out DMARC without losing mail', 'Triển khai DMARC mà không mất thư'), L('Publish SPF, DKIM and a DMARC policy so that forged invoices are rejected while the newsletter and the ticket system still arrive.', 'Công bố SPF, DKIM và chính sách DMARC sao cho hoá đơn giả bị từ chối còn bản tin và hệ thống ticket vẫn tới nơi.')),
            unit('phishing-pier', 'stolen-session', 'challenge', 15, L('MFA was on, and they still got in', 'Đã bật MFA mà chúng vẫn vào được'), L('A colleague typed the right code into the wrong page. The password has been changed, yet the mailbox is still being read.', 'Một đồng nghiệp đã gõ đúng mã vào sai trang. Mật khẩu đã đổi, vậy mà hộp thư vẫn đang bị đọc.')),
          ],
        },
        {
          id: 'breach-dock',
          site: 'breach-dock',
          status: 'open',
          load: () => import('./buildings/breach-dock').then((m) => m.content),
          name: L('Breach Dock', 'Bến Đột nhập'),
          summary: L('When a web request reaches the operating system: injected commands, escaped paths, and files that should never have been accepted.', 'Khi một request web chạm tới hệ điều hành: lệnh bị chèn, đường dẫn thoát ra ngoài, và những file đáng lẽ không bao giờ được nhận.'),
          topics: [
            L('Command injection', 'Command injection'),
            L('Path traversal and web server misconfiguration', 'Path traversal và cấu hình sai web server'),
            L('Dangerous file uploads', 'Upload file nguy hiểm'),
            L('What a web shell is', 'Web shell là gì'),
            L('Limiting what a compromised application can do', 'Giới hạn những gì một ứng dụng bị chiếm có thể làm'),
          ],
          units: [
            unit('breach-dock', 'server-side-primer', 'theory', 14, L('From a web request to a shell', 'Từ một request web tới shell'), L('How data becomes a command or a path, why block lists fail, how uploads turn into code, and what limits the damage once the application is lost.', 'Dữ liệu trở thành lệnh hay đường dẫn ra sao, vì sao danh sách chặn thất bại, file upload biến thành mã thực thi thế nào, và điều gì giới hạn thiệt hại khi ứng dụng đã thất thủ.')),
            unit('breach-dock', 'injected-command', 'visualization', 9, L('One field, two commands', 'Một ô nhập, hai câu lệnh'), L('A “check this address” tool, a visitor who adds a semicolon, and the same tool once it stops calling a shell.', 'Một công cụ “kiểm tra địa chỉ này”, một vị khách thêm dấu chấm phẩy, và vẫn công cụ đó khi nó thôi gọi shell.')),
            unit('breach-dock', 'upload-gauntlet', 'lab', 15, L('Run the upload gauntlet', 'Vượt ải upload'), L('Six files arrive at an avatar form, two of them harmless. Choose the checks, the file name and where it is stored so that only pictures ever come back.', 'Sáu file gửi tới form ảnh đại diện, chỉ hai file vô hại. Hãy chọn cách kiểm tra, tên file và nơi lưu sao cho thứ trả về luôn chỉ là ảnh.')),
            unit('breach-dock', 'filter-bypass', 'challenge', 15, L('The filter that removes ../', 'Bộ lọc xoá ../'), L('The download page strips every ../ and was signed off as fixed. The configuration file leaked again last night.', 'Trang tải file đã xoá mọi ../ và được xác nhận là đã vá. Đêm qua file cấu hình lại bị lộ.')),
          ],
        },
      ],
    },
    {
      id: 'the-climb',
      name: L('The Climb', 'Đường lên Đỉnh'),
      description: L(
        'What happens after the first foothold: turning one weak password into many accounts, and one account into root.',
        'Chuyện xảy ra sau chỗ đứng chân đầu tiên: biến một mật khẩu yếu thành nhiều tài khoản, và một tài khoản thành root.',
      ),
      buildings: [
        {
          id: 'password-forge',
          site: 'password-forge',
          status: 'open',
          load: () => import('./buildings/password-forge').then((m) => m.content),
          name: L('Password Forge', 'Lò rèn Mật khẩu'),
          summary: L('How passwords are guessed online and cracked offline, and what makes both too expensive.', 'Mật khẩu bị đoán trực tuyến và bị bẻ ngoại tuyến ra sao, và điều gì khiến cả hai trở nên quá đắt.'),
          topics: [
            L('Online guessing versus offline cracking', 'Đoán trực tuyến và bẻ khoá ngoại tuyến'),
            L('Hashes, salts and work factors', 'Hash, salt và hệ số công việc'),
            L('Word lists and mangling rules', 'Từ điển và quy tắc biến đổi'),
            L('Credential stuffing and password spraying', 'Credential stuffing và password spraying'),
            L('Password policies that help', 'Chính sách mật khẩu thực sự có ích'),
          ],
          units: [
            unit('password-forge', 'password-primer', 'theory', 14, L('Why passwords fall', 'Vì sao mật khẩu thất thủ'), L('Guessing against a login form and against a stolen file, what salt does and does not do, why slow hashes win, and the policy advice that changed.', 'Đoán trên form đăng nhập và đoán trên file bị đánh cắp, salt làm được và không làm được gì, vì sao hash chậm lại thắng, và những lời khuyên về chính sách đã thay đổi.')),
            unit('password-forge', 'cracking-a-dump', 'visualization', 9, L('A stolen table, three ways', 'Một bảng bị đánh cắp, ba kết cục'), L('The same six users and the same word list against plain MD5, salted SHA-256 and Argon2id.', 'Vẫn sáu người dùng và một từ điển, đối đầu với MD5 trần, SHA-256 có salt và Argon2id.')),
            unit('password-forge', 'tune-the-hash', 'lab', 15, L('Tune the password hash', 'Tinh chỉnh hash mật khẩu'), L('Pick the algorithm, its cost and the sign-up rules so that a stolen table is worth little, while Monday morning logins stay fast.', 'Chọn thuật toán, chi phí và quy tắc đăng ký sao cho bảng bị đánh cắp gần như vô giá trị, mà đăng nhập sáng thứ Hai vẫn nhanh.')),
            unit('password-forge', 'low-and-slow', 'challenge', 15, L('Low and slow', 'Chậm mà chắc'), L('No account was ever locked, no alarm rang, and eleven accounts were opened overnight. Work out how, and stop it without locking out the staff.', 'Không tài khoản nào bị khoá, không cảnh báo nào vang lên, vậy mà mười một tài khoản bị mở trong một đêm. Hãy tìm ra cách chúng làm, và chặn lại mà không khoá nhầm nhân viên.')),
          ],
        },
        {
          id: 'root-stairs',
          site: 'root-stairs',
          status: 'open',
          load: () => import('./buildings/root-stairs').then((m) => m.content),
          name: L('Root Stairs', 'Bậc thang Root'),
          summary: L('Privilege escalation on Linux: the small conveniences that add up to root.', 'Leo thang đặc quyền trên Linux: những tiện lợi nhỏ cộng lại thành quyền root.'),
          topics: [
            L('sudo rules and programs that can start a shell', 'Quy tắc sudo và những chương trình mở được shell'),
            L('SUID binaries and capabilities', 'File SUID và capability'),
            L('Scheduled jobs and writable scripts', 'Tác vụ định kỳ và script ai cũng ghi được'),
            L('Groups that equal root', 'Những nhóm ngang với root'),
            L('Finding and removing escalation paths', 'Tìm và gỡ bỏ các đường leo quyền'),
          ],
          units: [
            unit('root-stairs', 'privesc-primer', 'theory', 14, L('Five steps to root', 'Năm bậc lên root'), L('What an intruder checks first after logging in, why an editor in sudoers is a root shell, and how each step is removed.', 'Kẻ xâm nhập kiểm tra gì đầu tiên sau khi đăng nhập, vì sao một trình soạn thảo trong sudoers chính là shell root, và từng bậc thang bị gỡ đi thế nào.')),
            unit('root-stairs', 'sudo-to-root', 'visualization', 9, L('From a harmless rule to root', 'Từ một quy tắc vô hại tới root'), L('A log viewer, a SUID helper and a nightly script: three ways up, and the same three after the fix.', 'Một công cụ xem log, một chương trình SUID và một script chạy đêm: ba lối lên, và vẫn ba lối đó sau khi vá.')),
            unit('root-stairs', 'tame-sudoers', 'lab', 15, L('Tame the sudoers file', 'Thuần hoá file sudoers'), L('The deploy account needs four things from root. Grant exactly those, in a way that cannot be turned into a shell.', 'Tài khoản deploy cần bốn việc từ root. Hãy cấp đúng bốn việc đó, theo cách không thể biến thành một shell.')),
            unit('root-stairs', 'account-without-sudo', 'challenge', 15, L('The account without sudo', 'Tài khoản không có sudo'), L('The intern account is not in sudoers and never was. The audit log says it read /etc/shadow anyway.', 'Tài khoản thực tập không có trong sudoers và chưa bao giờ có. Audit log vẫn cho thấy nó đã đọc /etc/shadow.')),
          ],
        },
      ],
    },
    {
      id: 'the-range',
      name: L('The Range', 'Trường tập'),
      description: L(
        'Where both sides practise: watching for an intruder, and being one, on machines made to be broken.',
        'Nơi cả hai phe luyện tập: canh kẻ xâm nhập, và đóng vai kẻ xâm nhập, trên những cỗ máy sinh ra để bị phá.',
      ),
      buildings: [
        {
          id: 'night-watch',
          site: 'night-watch',
          status: 'open',
          load: () => import('./buildings/night-watch').then((m) => m.content),
          name: L('Night Watch', 'Trạm Gác đêm'),
          summary: L('Seeing an attack in the logs, deciding which alarms are worth waking up for, and getting the intruder out for good.', 'Nhìn ra cuộc tấn công trong log, quyết định báo động nào đáng để thức dậy, và đuổi hẳn kẻ xâm nhập ra ngoài.'),
          topics: [
            L('Which logs show which attack', 'Log nào cho thấy đòn tấn công nào'),
            L('Detection rules, false positives and base rates', 'Quy tắc phát hiện, báo động giả và tỷ lệ nền'),
            L('MITRE ATT&CK as a map', 'MITRE ATT&CK như một tấm bản đồ'),
            L('Incident response: contain, eradicate, recover', 'Ứng phó sự cố: khoanh vùng, loại bỏ, khôi phục'),
            L('Persistence and evidence', 'Cơ chế bám trụ và bằng chứng'),
          ],
          units: [
            unit('night-watch', 'detection-primer', 'theory', 14, L('Reading the night', 'Đọc màn đêm'), L('What each attacker step leaves behind, why a precise rule still drowns you in false alarms, and the order in which an incident is handled.', 'Mỗi bước của kẻ tấn công để lại gì, vì sao một quy tắc chính xác vẫn nhấn chìm bạn trong báo động giả, và thứ tự xử lý một sự cố.')),
            unit('night-watch', 'intrusion-timeline', 'visualization', 10, L('One intrusion, two endings', 'Một cuộc xâm nhập, hai kết thúc'), L('The same attacker, the same steps: once with logs that stay on the server, once with someone watching.', 'Vẫn kẻ tấn công đó, vẫn những bước đó: một lần log chỉ nằm trên máy chủ, một lần có người đang trông.')),
            unit('night-watch', 'tune-the-alarm', 'lab', 15, L('Tune the login alarm', 'Tinh chỉnh chuông báo đăng nhập'), L('Choose what to count, over how long, and grouped by what, so that both attacks ring and Monday morning does not.', 'Chọn đếm cái gì, trong bao lâu, gom theo tiêu chí nào, để cả hai đòn tấn công đều làm chuông reo còn sáng thứ Hai thì không.')),
            unit('night-watch', 'back-again', 'challenge', 15, L('Thrown out, and back again', 'Bị đuổi đi rồi lại quay về'), L('The stolen password was reset on Friday. On Sunday the same intruder is exporting customers again, without logging in.', 'Mật khẩu bị đánh cắp đã được đặt lại hôm thứ Sáu. Chủ nhật, vẫn kẻ đó lại đang xuất dữ liệu khách hàng mà không hề đăng nhập.')),
          ],
        },
        {
          id: 'hacker-room',
          site: 'hacker-room',
          status: 'open',
          load: () => import('./buildings/hacker-room').then((m) => m.content),
          name: L('Hacker Room', 'Phòng Hacker'),
          summary: L('A desk, a terminal and a company that asked to be tested. Break in, then fix what let you in.', 'Một chiếc bàn, một terminal và một công ty nhờ bạn kiểm thử. Hãy đột nhập, rồi vá chính thứ đã để bạn vào.'),
          topics: [
            L('Rules of engagement', 'Quy tắc tham chiến'),
            L('Working in a terminal: ssh, nmap, curl, grep', 'Làm việc trong terminal: ssh, nmap, curl, grep'),
            L('Exploiting and then fixing a service', 'Khai thác rồi vá một dịch vụ'),
            L('Hardening SSH, nginx, Redis and sudo', 'Gia cố SSH, nginx, Redis và sudo'),
            L('Reading logs after an intrusion', 'Đọc log sau một cuộc xâm nhập'),
          ],
          units: [
            unit('hacker-room', 'rules-of-engagement', 'theory', 11, L('Rules of engagement', 'Quy tắc tham chiến'), L('What makes a penetration test legal, how a finding is reported, how the room works, and a cheat sheet for its terminal.', 'Điều gì khiến một cuộc kiểm thử xâm nhập là hợp pháp, một phát hiện được báo cáo thế nào, căn phòng hoạt động ra sao, và bảng tra nhanh cho terminal.')),
            unit('hacker-room', 'the-whole-chain', 'visualization', 9, L('The whole chain', 'Trọn cả chuỗi tấn công'), L('The five jobs in this room as one intrusion, from scan to root, and then with one control in place at each link.', 'Năm nhiệm vụ trong phòng này ghép thành một cuộc xâm nhập, từ quét cổng tới root, rồi lặp lại khi mỗi mắt xích đã có một biện pháp chặn.')),
            unit('hacker-room', 'first-contact', 'lab', 20, L('Job 1: First contact', 'Nhiệm vụ 1: Lần chạm đầu tiên'), L('Map the lab network, find the service that should not be there, read what it holds, then take it off the network without breaking the shop.', 'Vẽ bản đồ mạng lab, tìm dịch vụ không nên có mặt ở đó, đọc những gì nó giữ, rồi đưa nó ra khỏi mạng mà không làm hỏng cửa hàng.')),
            unit('hacker-room', 'missing-slash', 'lab', 20, L('Job 2: The missing slash', 'Nhiệm vụ 2: Dấu gạch chéo bị thiếu'), L('One character is missing from the nginx configuration, and with it the shop hands out its own secrets. Take them, then put the character back.', 'Cấu hình nginx thiếu đúng một ký tự, và vì thế cửa hàng tự trao đi bí mật của mình. Hãy lấy chúng, rồi thêm lại ký tự đó.')),
            unit('hacker-room', 'weak-password', 'lab', 20, L('Job 3: Same password twice', 'Nhiệm vụ 3: Một mật khẩu dùng hai nơi'), L('Crack a leaked hash, log in to the backup server with it, then make sure no password opens that door again.', 'Bẻ một hash bị lộ, dùng nó đăng nhập máy sao lưu, rồi bảo đảm không mật khẩu nào mở được cánh cửa ấy nữa.')),
            unit('hacker-room', 'climb-to-root', 'challenge', 25, L('Job 4: Climb to root', 'Nhiệm vụ 4: Leo lên root'), L('You have an ordinary account on the backup server. There are two ways up. Find one, then remove both and keep the nightly backup working.', 'Bạn có một tài khoản thường trên máy sao lưu. Có hai lối lên. Hãy tìm một lối, rồi gỡ bỏ cả hai mà việc sao lưu hằng đêm vẫn chạy.')),
            unit('hacker-room', 'night-shift', 'challenge', 25, L('Job 5: The night shift', 'Nhiệm vụ 5: Ca trực đêm'), L('This time somebody else broke in. Work out from the logs who it was and what they left behind, then get them out without cutting off the deploy pipeline.', 'Lần này kẻ khác đã đột nhập. Hãy đọc log để biết đó là ai và chúng để lại gì, rồi đuổi chúng ra mà không cắt mất pipeline triển khai.')),
          ],
        },
      ],
    },
  ],
  links: [
    {
      to: 'security',
      title: L('Two sides of one wall', 'Hai mặt của một bức tường'),
      relation: L(
        'The fortress builds controls; this island tests whether they hold. An attack you have carried out yourself tells you which control matters, where it has to sit, and how to notice when it fails.',
        'Pháo đài dựng các biện pháp kiểm soát; hòn đảo này thử xem chúng có trụ được không. Một đòn tấn công do chính tay bạn thực hiện sẽ cho bạn biết biện pháp nào quan trọng, phải đặt ở đâu, và làm sao nhận ra khi nó thất bại.',
      ),
      concepts: [L('Injection flaws', 'Lỗ hổng injection'), L('Least privilege', 'Đặc quyền tối thiểu'), L('Leaked secrets and rotation', 'Secret bị lộ và việc xoay vòng'), L('Defence in depth', 'Phòng thủ nhiều lớp')],
    },
    {
      to: 'ai',
      title: L('New targets, old tricks', 'Mục tiêu mới, mánh cũ'),
      relation: L(
        'An agent that reads untrusted text and can call tools repeats a familiar mistake: data treated as instructions. Prompt injection is to a language model what command injection is to a shell, and the answer is the same, which is to limit what the program may do rather than to hope that the input is polite.',
        'Một agent đọc văn bản không đáng tin và gọi được công cụ lặp lại một sai lầm quen thuộc: coi dữ liệu là chỉ thị. Prompt injection đối với mô hình ngôn ngữ cũng như command injection đối với shell, và câu trả lời vẫn vậy: giới hạn những gì chương trình được làm, thay vì trông chờ đầu vào sẽ tử tế.',
      ),
      concepts: [L('Prompt injection', 'Prompt injection'), L('Tool permissions', 'Quyền của công cụ'), L('Data exfiltration', 'Tuồn dữ liệu ra ngoài')],
    },
  ],
};
