import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type Label, type StatePanel, type Trace } from '@techverse/lab-engine';

/**
 * One intrusion, played twice. The intruder follows the same plan both times.
 * What differs is where the log lines go and whether anybody is paged, and
 * from that alone follows how far the plan gets.
 */

export const INTRUDER = '203.0.113.66';
const DROP = '198.51.100.77';
const SHOP = '10.10.5.20';
/** In a network of its own: whoever owns the shop server should not be next door to the evidence. */
const LOG_SERVER = '10.10.6.40';
const ACCOUNT = 'maint';

const time = (hours: number, minutes: number) => hours * 60 + minutes;
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

type StepId = 'scan' | 'guess' | 'login' | 'root' | 'collect' | 'upload' | 'erase';

interface IntruderStep {
  id: StepId;
  /** Minutes since midnight. */
  at: number;
  title: LocalizedText;
  detail: LocalizedText;
  /** What the shop writes down about it. */
  log: string;
  /** MITRE ATT&CK technique. */
  technique: string;
  /** Leaves the shop for the outside, so it is drawn as a hop back. */
  outbound?: boolean;
  /** Needs a working session on the shop. */
  needsAccess: boolean;
}

export const PLAN: IntruderStep[] = [
  {
    id: 'scan',
    at: time(1, 12),
    title: L('Port scan', 'Quét cổng'),
    detail: L('A thousand ports in a few seconds. On its own this is background noise: every public address is scanned many times a day.', 'Một nghìn cổng trong vài giây. Riêng chuyện này chỉ là tiếng ồn nền: địa chỉ công khai nào cũng bị quét nhiều lần mỗi ngày.'),
    log: `kernel: [UFW BLOCK] IN=eth0 SRC=${INTRUDER} DST=${SHOP} PROTO=TCP DPT=3306 SYN`,
    technique: 'T1595 Active Scanning',
    needsAccess: false,
  },
  {
    id: 'guess',
    at: time(1, 40),
    title: L('340 failed SSH logins', '340 lần đăng nhập SSH thất bại'),
    detail: L(`Passwords from a word list, all against the account ${ACCOUNT}.`, `Mật khẩu lấy từ một từ điển, tất cả nhắm vào tài khoản ${ACCOUNT}.`),
    log: `sshd[8120]: Failed password for ${ACCOUNT} from ${INTRUDER} port 51512 ssh2`,
    technique: 'T1110 Brute Force',
    needsAccess: false,
  },
  {
    id: 'login',
    at: time(1, 52),
    title: L('One login succeeds', 'Một lần đăng nhập thành công'),
    detail: L('The most important line of the night looks completely ordinary. It only means something next to the 340 lines before it.', 'Dòng log quan trọng nhất trong đêm trông hoàn toàn bình thường. Nó chỉ có ý nghĩa khi đặt cạnh 340 dòng phía trước.'),
    log: `sshd[8561]: Accepted password for ${ACCOUNT} from ${INTRUDER} port 52044 ssh2`,
    technique: 'T1078 Valid Accounts',
    needsAccess: false,
  },
  {
    id: 'root',
    at: time(2, 9),
    title: L('sudo opens a root shell', 'sudo mở một shell root'),
    detail: L(`${ACCOUNT} may run everything with sudo, so the intruder may too.`, `${ACCOUNT} được chạy mọi thứ bằng sudo, nên kẻ xâm nhập cũng vậy.`),
    log: `sudo: ${ACCOUNT} : TTY=pts/1 ; PWD=/home/${ACCOUNT} ; USER=root ; COMMAND=/bin/bash`,
    technique: 'T1548.003 Sudo and Sudo Caching',
    needsAccess: true,
  },
  {
    id: 'collect',
    at: time(2, 20),
    title: L('The customer table is copied to a file', 'Bảng khách hàng được chép ra file'),
    detail: L('A database dump by root at twenty past two. Nobody at Paperboat does that at this hour.', 'Một bản dump cơ sở dữ liệu do root chạy lúc hai giờ hai mươi sáng. Ở Paperboat không ai làm việc đó vào giờ này.'),
    log: 'audit: type=EXECVE argc=4 a0="pg_dump" a1="-t" a2="customers" a3="shop"',
    technique: 'T1005 Data from Local System',
    needsAccess: true,
  },
  {
    id: 'upload',
    at: time(2, 31),
    title: L('48 MB leave the network', '48 MB rời khỏi mạng'),
    detail: L(`The shop never talks to ${DROP}. Outgoing connections are worth recording too.`, `Cửa hàng chưa bao giờ nói chuyện với ${DROP}. Kết nối đi ra cũng đáng được ghi lại.`),
    log: `flow: ${SHOP} -> ${DROP}:443 bytes_out=48211904 duration=96s`,
    technique: 'T1048 Exfiltration Over Alternative Protocol',
    outbound: true,
    needsAccess: true,
  },
  {
    id: 'erase',
    at: time(2, 34),
    title: L('The local logs are deleted', 'Log trên máy bị xoá'),
    detail: L('Root can delete any file on the machine, and that includes the evidence. This is why a copy has to leave the machine as it is written.', 'Root xoá được mọi file trên máy, kể cả bằng chứng. Vì thế bản sao của log phải rời khỏi máy ngay khi được ghi.'),
    log: 'audit: type=EXECVE argc=3 a0="rm" a1="-f" a2="/var/log/auth.log"',
    technique: 'T1070.002 Clear Linux or Mac System Logs',
    needsAccess: true,
  },
];

/** At least this many failures from one address, followed by a success, pages the analyst. */
export const PAGE_AFTER_FAILURES = 10;
const FAILURES = 340;
/** From the page to the account being closed. */
export const RESPONSE_MINUTES = 12;
const DISCOVERED_AFTER_DAYS = 19;

export interface Ending {
  done: StepId[];
  prevented: StepId[];
  detectedAt?: number;
  containedAt?: number;
  /** Log lines still readable the next morning. */
  evidence: number;
}

/** Works out how far the plan gets. `shipped` sends every line to the log server as it is written. */
export function play(shipped: boolean): Ending {
  let detectedAt: number | undefined;
  const done: StepId[] = [];
  const prevented: StepId[] = [];
  let evidence = 0;
  for (const step of PLAN) {
    const containedAt = detectedAt === undefined ? undefined : detectedAt + RESPONSE_MINUTES;
    if (step.needsAccess && containedAt !== undefined && step.at >= containedAt) {
      prevented.push(step.id);
      continue;
    }
    done.push(step.id);
    evidence += 1;
    if (shipped && step.id === 'login' && done.includes('guess') && FAILURES >= PAGE_AFTER_FAILURES) detectedAt = step.at;
    // Deleting the logs only destroys the copies on the machine itself.
    if (step.id === 'erase' && !shipped) evidence = 0;
  }
  return { done, prevented, evidence, ...(detectedAt === undefined ? {} : { detectedAt, containedAt: detectedAt + RESPONSE_MINUTES }) };
}

export function intrusion(shipped: boolean): Trace {
  const ending = play(shipped);
  const t = traceBuilder({
    id: shipped ? 'hacking-intrusion-watched' : 'hacking-intrusion-alone',
    title: shipped ? L('Somebody is watching', 'Có người đang trông') : L('Nobody is watching', 'Không ai trông'),
    nodes: [
      { id: 'intruder', kind: 'user', label: L('Intruder', 'Kẻ xâm nhập'), caption: INTRUDER, position: { x: 0, y: 60 } },
      { id: 'shop', kind: 'server', label: L('Shop server', 'Máy chủ cửa hàng'), caption: SHOP, position: { x: 260, y: 60 } },
      { id: 'siem', kind: 'database', label: L('Log server', 'Máy chủ log'), caption: shipped ? LOG_SERVER : L('not connected', 'chưa kết nối'), position: { x: 520, y: 60 } },
      { id: 'analyst', kind: 'client', label: L('Analyst on call', 'Người trực'), caption: shipped ? L('on duty', 'đang trực') : L('asleep', 'đang ngủ'), position: { x: 390, y: 230 } },
    ],
    links: [
      { id: 'intruder-shop', a: 'intruder', b: 'shop', label: 'SSH' },
      { id: 'shop-siem', a: 'shop', b: 'siem', label: L('log lines', 'các dòng log'), logical: true },
      { id: 'siem-analyst', a: 'siem', b: 'analyst', label: L('page', 'báo động') },
      { id: 'analyst-shop', a: 'analyst', b: 'shop', label: L('response', 'xử lý') },
    ],
    lanes: ['intruder', 'shop', 'siem', 'analyst'],
  });

  const start = PLAN[0]?.at ?? 0;
  let last = start;
  const until = (minute: number) => {
    const wait = Math.max(0, minute - last) * 60_000;
    last = Math.max(last, minute);
    return wait;
  };
  const written: Label[][] = [];
  const logPanel = (local: boolean): StatePanel => ({
    id: local ? 'local-log' : 'central-log',
    nodeId: local ? 'shop' : 'siem',
    title: local ? L('Log on the shop server', 'Log trên máy chủ cửa hàng') : L('Copy on the log server', 'Bản sao trên máy chủ log'),
    rows: written.length > 0 ? [...written] : [[L('(empty)', '(trống)')]],
  });

  for (const step of PLAN) {
    const outside = ending.prevented.includes(step.id);
    t.phase(same(clock(step.at)));
    if (outside) {
      t.hop('intruder', 'shop', { wait: until(step.at), status: 'dropped', title: step.title, detail: L('The account is disabled and the address is blocked. This step of the plan never happens.', 'Tài khoản đã bị khoá và địa chỉ đã bị chặn. Bước này của kế hoạch không bao giờ diễn ra.') });
      continue;
    }
    const [from, to] = step.outbound ? (['shop', 'intruder'] as const) : (['intruder', 'shop'] as const);
    t.hop(from, to, { wait: until(step.at), status: step.id === 'erase' && !shipped ? 'error' : 'delivered', title: step.title, detail: step.detail });
    if (step.id === 'erase' && !shipped) written.length = 0;
    else written.push([`${clock(step.at)} ${step.log}`]);
    if (shipped) {
      t.hop('shop', 'siem', { title: L('The log line is copied away', 'Dòng log được chép đi nơi khác'), detail: L(`MITRE ATT&CK lists this step as ${step.technique}.`, `MITRE ATT&CK xếp bước này vào ${step.technique}.`), state: [logPanel(false)] });
    } else {
      t.local('shop', {
        status: step.id === 'erase' ? 'error' : 'info',
        title: step.id === 'erase' ? L('The evidence is gone', 'Bằng chứng không còn') : L('One more line that nobody reads', 'Thêm một dòng không ai đọc'),
        detail: L(`MITRE ATT&CK lists this step as ${step.technique}.`, `MITRE ATT&CK xếp bước này vào ${step.technique}.`),
        state: [logPanel(true)],
      });
    }
    if (step.id === 'guess' && shipped) {
      t.local('siem', { title: L('A ticket for the morning', 'Một ticket để sáng mai xem'), detail: L('Guessing alone is common and mostly fails, so this rule does not wake anyone up.', 'Riêng việc dò mật khẩu thì xảy ra thường xuyên và phần lớn thất bại, nên quy tắc này không đánh thức ai.') });
    }
    if (step.at === ending.detectedAt) {
      t.local('siem', { status: 'success', title: L('Many failures, then a success', 'Thất bại hàng loạt, rồi thành công'), detail: L(`The rule: at least ${PAGE_AFTER_FAILURES} failures from one address, followed by a success from the same address. That is rare and it is bad, so it rings at once.`, `Quy tắc: ít nhất ${PAGE_AFTER_FAILURES} lần thất bại từ một địa chỉ, rồi một lần thành công từ chính địa chỉ đó. Chuyện này hiếm và nghiêm trọng, nên chuông reo ngay.`) });
      t.hop('siem', 'analyst', { title: L(`Page: ${ACCOUNT} from ${INTRUDER}`, `Báo động: ${ACCOUNT} từ ${INTRUDER}`), detail: L('A useful alert says who, from where, on which machine, and what to check first.', 'Một cảnh báo có ích cho biết ai, từ đâu, trên máy nào, và cần kiểm tra gì trước.') });
      t.phase(same(clock(ending.containedAt ?? 0)));
      t.hop('analyst', 'shop', { wait: until(ending.containedAt ?? 0), status: 'success', title: L('Contain: disable, disconnect, block', 'Khoanh vùng: khoá, ngắt, chặn'), detail: L(`The owner of ${ACCOUNT} confirms on the phone that it is not them. The account is disabled, its sessions are ended and the address is blocked. The machine stays on, because its memory is evidence.`, `Chủ tài khoản ${ACCOUNT} xác nhận qua điện thoại rằng không phải họ. Tài khoản bị khoá, các phiên bị ngắt và địa chỉ bị chặn. Máy vẫn để chạy, vì bộ nhớ của nó cũng là bằng chứng.`) });
    }
  }

  const facts = { stepsDone: ending.done.length, stepsPrevented: ending.prevented.length, dataLeft: ending.done.includes('upload'), evidence: ending.evidence };
  if (!shipped) {
    t.phase(L(`${DISCOVERED_AFTER_DAYS} days later`, `${DISCOVERED_AFTER_DAYS} ngày sau`));
    t.local('analyst', { wait: DISCOVERED_AFTER_DAYS * 86_400_000, status: 'error', title: L('A customer calls', 'Một khách hàng gọi tới'), detail: L('They received a message that quotes their last order. Nobody can say what was taken, when it started or whether the intruder is still there.', 'Họ nhận được một tin nhắn trích đúng đơn hàng gần nhất của mình. Không ai trả lời được dữ liệu nào bị lấy, chuyện bắt đầu từ bao giờ, và kẻ xâm nhập còn ở đó hay không.'), state: [logPanel(true)] });
    return t.build({ ok: false, code: 'data-lost', summary: L(`All ${PLAN.length} steps succeed, the customer table is gone and no log line is left to explain how.`, `Cả ${PLAN.length} bước đều thành công, bảng khách hàng đã mất, và không còn dòng log nào để giải thích vì sao.`) }, facts);
  }
  t.phase(L('In the morning', 'Buổi sáng'));
  t.hop('siem', 'analyst', { wait: until(time(9, 0)), status: 'success', title: L('The whole night can be read back', 'Đọc lại được trọn vẹn cả đêm'), detail: L(`Now the slower work begins: remove whatever is left, replace the password with a key, and take away the sudo rule that gave ${ACCOUNT} everything.`, `Giờ mới tới phần việc chậm rãi: gỡ những gì còn sót lại, thay mật khẩu bằng khoá, và bỏ quy tắc sudo đã trao cho ${ACCOUNT} mọi quyền.`), state: [logPanel(false)] });
  return t.build(
    { ok: true, code: 'contained', summary: L(`Noticed at ${clock(ending.detectedAt ?? 0)}, contained at ${clock(ending.containedAt ?? 0)}. ${ending.prevented.length} of ${PLAN.length} steps never happen, and no data leaves.`, `Phát hiện lúc ${clock(ending.detectedAt ?? 0)}, khoanh vùng lúc ${clock(ending.containedAt ?? 0)}. ${ending.prevented.length}/${PLAN.length} bước không bao giờ xảy ra, và không dữ liệu nào bị lấy đi.`) },
    facts,
  );
}
