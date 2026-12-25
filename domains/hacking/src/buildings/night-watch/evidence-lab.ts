import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace } from '@techverse/lab-engine';

/**
 * Lab: two hours between the alarm and the rebuild. Evidence has a lifetime,
 * collecting it takes time, and the shop wants its server back. Two of the
 * settings are decided weeks before the alarm.
 */

type Isolation = 'none' | 'network' | 'power';
type First = 'disk' | 'volatile';
type Disk = 'files' | 'full' | 'snapshot';
type Proof = 'none' | 'later' | 'now';

interface Settings {
  isolation: Isolation;
  first: First;
  disk: Disk;
  proof: Proof;
  central: boolean;
  retention: number;
}

function read(config: LabConfig): Settings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
  return {
    isolation: pick(config.isolation, ['none', 'network', 'power'], 'power'),
    first: pick(config.first, ['disk', 'volatile'], 'disk'),
    disk: pick(config.disk, ['files', 'full', 'snapshot'], 'full'),
    proof: pick(config.proof, ['none', 'later', 'now'], 'none'),
    central: config.central === true,
    retention: Math.max(1, Number(config.retention)),
  };
}

/** Minutes each step takes. */
const VOLATILE_MINUTES = 15;
const DISK_MINUTES: Record<Disk, number> = { files: 20, full: 170, snapshot: 6 };
/** Connections time out and short-lived processes end. */
export const VOLATILE_LIFETIME = 5;
export const DEADLINE = 120;
/** The first foreign login lies this many days back. */
export const FIRST_ACCESS_DAYS = 62;
/** Login records contain personal data, and the company has promised to delete them after half a year. */
export const LONGEST_RETENTION = 180;

export interface Collected {
  minutes: number;
  volatileFrom?: number;
  spreads: boolean;
  deletedFiles: boolean;
  provable: boolean;
  beginning: boolean;
  withinPolicy: boolean;
}

export function collect(config: LabConfig): Collected {
  const settings = read(config);
  const start = settings.first === 'volatile' ? 0 : DISK_MINUTES[settings.disk];
  const alive = settings.isolation !== 'power' && start <= VOLATILE_LIFETIME;
  return {
    minutes: (settings.isolation === 'power' ? 0 : VOLATILE_MINUTES) + DISK_MINUTES[settings.disk],
    ...(alive ? { volatileFrom: start } : {}),
    spreads: settings.isolation === 'none',
    deletedFiles: settings.disk !== 'files',
    provable: settings.proof === 'now',
    beginning: settings.central && settings.retention >= FIRST_ACCESS_DAYS,
    withinPolicy: settings.retention <= LONGEST_RETENTION,
  };
}

const DISK_LABEL: Record<Disk, LocalizedText> = {
  files: L('copy the interesting files', 'chép những file đáng chú ý'),
  full: L('image the whole disk over the network', 'tạo ảnh toàn bộ đĩa qua mạng'),
  snapshot: L('take a storage snapshot and image that later', 'chụp snapshot ở tầng lưu trữ rồi tạo ảnh từ đó sau'),
};

export const beforeTheRebuildLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L('Give the shop its server back within two hours, and still be able to say, and to prove, what happened.', 'Trả máy chủ cho cửa hàng trong vòng hai tiếng, mà vẫn nói được, và chứng minh được, chuyện gì đã xảy ra.'),
  brief: L(
    `The alarm is real: somebody is on the shop server as root. The shop wants it reinstalled and running within ${DEADLINE} minutes. After that everything on the machine is gone, so whatever you want to know later has to be collected now, in the right order. Two settings concern the time before the alarm: where logs go and how long they are kept. Nobody knows yet how long the intruder has been here.`,
    `Báo động là thật: có kẻ đang ở trên máy chủ cửa hàng với quyền root. Cửa hàng muốn máy được cài lại và chạy trong vòng ${DEADLINE} phút. Sau đó mọi thứ trên máy sẽ mất, nên điều gì sau này bạn muốn biết thì phải thu thập ngay bây giờ, theo đúng thứ tự. Có hai thiết lập thuộc về thời gian trước báo động: log được gửi đi đâu và giữ bao lâu. Chưa ai biết kẻ xâm nhập đã ở đây từ bao giờ.`,
  ),
  params: [
    {
      id: 'isolation',
      kind: 'select',
      label: L('First move', 'Việc đầu tiên'),
      options: [
        { value: 'power', label: L('switch the machine off', 'tắt máy') },
        { value: 'network', label: L('cut it off from the network, except for the evidence server', 'cắt máy khỏi mạng, chỉ chừa máy chủ bằng chứng') },
        { value: 'none', label: L('leave everything as it is and watch', 'để nguyên và theo dõi') },
      ],
      default: 'power',
    },
    {
      id: 'first',
      kind: 'select',
      label: L('Collect first', 'Thu thập trước'),
      options: [
        { value: 'disk', label: L('the disk, because it holds the most', 'ổ đĩa, vì chứa nhiều thứ nhất') },
        { value: 'volatile', label: L('connections, processes and memory', 'kết nối, tiến trình và bộ nhớ') },
      ],
      default: 'disk',
    },
    { id: 'disk', kind: 'select', label: L('The disk', 'Ổ đĩa'), options: (['full', 'files', 'snapshot'] as const).map((value) => ({ value, label: DISK_LABEL[value] })), default: 'full' },
    {
      id: 'proof',
      kind: 'select',
      label: L('Hashes', 'Hash'),
      options: [
        { value: 'none', label: L('none, the files are on our own server', 'không cần, file nằm trên máy của mình') },
        { value: 'later', label: L('hash the original once the analysis is done', 'hash bản gốc sau khi phân tích xong') },
        { value: 'now', label: L('hash at once, store the hash elsewhere, analyse a copy', 'hash ngay, cất hash ở nơi khác, phân tích trên bản sao') },
      ],
      default: 'none',
    },
    { id: 'central', kind: 'toggle', label: L('Logs are copied to a central server as they are written', 'Log được chép sang máy chủ trung tâm ngay khi ghi'), default: true },
    { id: 'retention', kind: 'number', label: L('Login records are kept for', 'Bản ghi đăng nhập được giữ trong'), help: L('The privacy notice promises deletion after 180 days.', 'Thông báo quyền riêng tư cam kết xoá sau 180 ngày.'), min: 7, max: 400, step: 1, unit: 'd', default: 30 },
  ],
  simulate(config): Trace {
    const settings = read(config);
    const result = collect(config);
    const t = traceBuilder({
      id: 'hacking-before-the-rebuild',
      title: L('Two hours until the rebuild', 'Hai tiếng trước khi cài lại'),
      nodes: [
        { id: 'team', kind: 'client', label: L('Response team', 'Nhóm ứng phó'), position: { x: 0, y: 110 } },
        { id: 'shop', kind: 'server', label: L('Shop server', 'Máy chủ cửa hàng'), caption: '10.10.5.20', position: { x: 300, y: 0 } },
        { id: 'neighbour', kind: 'server', label: L('Next server', 'Máy bên cạnh'), caption: '10.10.5.21', position: { x: 600, y: 0 } },
        { id: 'evidence', kind: 'storage', label: L('Evidence store', 'Kho bằng chứng'), caption: '10.10.6.50', position: { x: 300, y: 220 } },
        { id: 'logs', kind: 'database', label: L('Log server', 'Máy chủ log'), caption: `${settings.retention} d`, position: { x: 600, y: 220 } },
      ],
      links: [
        { id: 'team-shop', a: 'team', b: 'shop' },
        { id: 'team-evidence', a: 'team', b: 'evidence' },
        { id: 'shop-neighbour', a: 'shop', b: 'neighbour' },
        { id: 'shop-evidence', a: 'shop', b: 'evidence' },
        { id: 'team-logs', a: 'team', b: 'logs' },
      ],
      lanes: ['team', 'shop', 'neighbour', 'evidence', 'logs'],
    });

    t.phase(L('Minute 0', 'Phút 0'));
    t.hop('team', 'shop', {
      status: settings.isolation === 'network' ? 'success' : 'error',
      title: { none: L('Watching', 'Theo dõi'), network: L('Off the network, still running', 'Rời mạng, vẫn chạy'), power: L('Switched off', 'Tắt máy') }[settings.isolation],
      detail: {
        none: L('Watching can be a deliberate choice, with a plan, a person at every exit and a decision by those responsible. Here it only means that the intruder keeps working.', 'Theo dõi có thể là lựa chọn có chủ đích, khi có kế hoạch, có người canh mọi lối ra và có quyết định của người chịu trách nhiệm. Còn ở đây nó chỉ có nghĩa là kẻ xâm nhập cứ thế làm tiếp.'),
        network: L('A rule at the switch lets only the evidence server through. The machine keeps its memory and its processes.', 'Một quy tắc ở switch chỉ cho máy chủ bằng chứng đi qua. Máy vẫn giữ nguyên bộ nhớ và các tiến trình.'),
        power: L('The spread has stopped. So has everything that existed only in memory: processes, connections, keys, a program that was never written to disk.', 'Việc lan rộng đã dừng. Mọi thứ chỉ tồn tại trong bộ nhớ cũng vậy: tiến trình, kết nối, khoá, chương trình chưa từng ghi xuống đĩa.'),
      }[settings.isolation],
    });
    t.hop('shop', 'neighbour', { status: result.spreads ? 'error' : 'dropped', title: L('A login on the next server', 'Một lần đăng nhập sang máy bên cạnh'), detail: result.spreads ? L('Two machines to rebuild now.', 'Giờ phải cài lại hai máy.') : L('Nothing gets out of the machine any more.', 'Không gì ra khỏi máy này được nữa.') });

    const volatile = () => {
      if (settings.isolation === 'power') return;
      const start = settings.first === 'volatile' ? 0 : DISK_MINUTES[settings.disk];
      t.phase({ en: `Minute ${start}`, vi: `Phút ${start}` });
      t.hop('shop', 'evidence', {
        duration: VOLATILE_MINUTES * 60_000,
        status: result.volatileFrom === undefined ? 'error' : 'success',
        title: result.volatileFrom === undefined ? L('Memory: the traces are gone', 'Bộ nhớ: dấu vết đã mất') : L('Connections, processes, memory', 'Kết nối, tiến trình, bộ nhớ'),
        detail: result.volatileFrom === undefined ? { en: `Connections close and short programs end within about ${VOLATILE_LIFETIME} minutes in this lab. The disk would have waited.`, vi: `Trong lab này, kết nối đóng và chương trình ngắn kết thúc trong khoảng ${VOLATILE_LIFETIME} phút. Ổ đĩa thì chờ được.` } : L('An open connection to an unknown address, and the process that holds it. Neither exists anywhere on the disk.', 'Một kết nối đang mở tới địa chỉ lạ, và tiến trình đang giữ nó. Cả hai đều không có ở đâu trên đĩa.'),
      });
    };
    const disk = () => {
      const start = settings.first === 'disk' || settings.isolation === 'power' ? 0 : VOLATILE_MINUTES;
      t.phase({ en: `Minute ${start}`, vi: `Phút ${start}` });
      t.hop('shop', 'evidence', {
        duration: DISK_MINUTES[settings.disk] * 60_000,
        status: result.deletedFiles ? 'success' : 'error',
        title: { en: `Disk: ${DISK_LABEL[settings.disk].en}`, vi: `Ổ đĩa: ${DISK_LABEL[settings.disk].vi}` },
        detail: {
          files: L('You get what you thought of. The deleted archive of the customer table is in free space, and nobody copied that.', 'Bạn lấy được những gì bạn nghĩ tới. File nén chứa bảng khách hàng đã bị xoá thì nằm ở vùng trống, và không ai chép vùng đó.'),
          full: L('Every block, including deleted files. It takes as long as the disk is large.', 'Mọi block, gồm cả file đã xoá. Mất thời gian tương ứng với dung lượng đĩa.'),
          snapshot: L('The state of the whole disk is frozen in minutes. The image is made from the snapshot, while the server is already being reinstalled on other storage.', 'Trạng thái cả ổ đĩa được đóng băng trong vài phút. Ảnh đĩa được tạo từ snapshot, trong lúc máy chủ đã được cài lại trên vùng lưu trữ khác.'),
        }[settings.disk],
      });
    };
    if (settings.first === 'volatile') {
      volatile();
      disk();
    } else {
      disk();
      volatile();
    }

    t.phase({ en: `Minute ${result.minutes}`, vi: `Phút ${result.minutes}` });
    t.hop('team', 'shop', { status: result.minutes <= DEADLINE ? 'success' : 'error', title: result.minutes <= DEADLINE ? L('Released for the rebuild', 'Bàn giao để cài lại') : L('The shop has been waiting', 'Cửa hàng vẫn đang chờ'), detail: result.minutes <= DEADLINE ? L('The new installation can begin.', 'Có thể bắt đầu cài mới.') : { en: `The deadline was minute ${DEADLINE}. Next time somebody will reinstall without asking.`, vi: `Hạn chót là phút ${DEADLINE}. Lần sau sẽ có người cài lại luôn mà không thèm hỏi.` } });

    t.phase(L('Three weeks later', 'Ba tuần sau'));
    t.hop('team', 'evidence', {
      status: result.provable ? 'success' : 'error',
      title: L('"How do we know nobody changed this?"', '"Làm sao biết chưa ai sửa thứ này?"'),
      detail: {
        none: L('You do not. The file has been opened by four people since.', 'Không biết được. Từ đó tới nay đã có bốn người mở file.'),
        later: L('The hash proves the state after the analysis, not the state on the night. Whatever was changed in between is covered by it.', 'Hash này chứng minh trạng thái sau khi phân tích, không phải trạng thái của đêm đó. Mọi thay đổi ở giữa đều được nó che lại.'),
        now: L('The hash was noted at the moment of collection, by a second person, in a place the analysts cannot write to. It still matches.', 'Hash được ghi ngay lúc thu thập, bởi người thứ hai, ở nơi người phân tích không ghi vào được. Tới giờ vẫn khớp.'),
      }[settings.proof],
    });
    t.hop('team', 'logs', {
      status: result.beginning ? 'success' : 'error',
      title: { en: `The first foreign login was ${FIRST_ACCESS_DAYS} days ago`, vi: `Lần đăng nhập lạ đầu tiên là ${FIRST_ACCESS_DAYS} ngày trước` },
      detail: result.beginning
        ? L('It is in the central log, with the address and the account. Backups made since then are suspect, and the older ones are not.', 'Nó nằm trong log trung tâm, có địa chỉ và tài khoản. Các bản sao lưu từ đó về sau đều đáng ngờ, còn những bản cũ hơn thì không.')
        : settings.central
          ? { en: `The log goes back ${settings.retention} days. The intruder was already there on its first page.`, vi: `Log chỉ lùi lại được ${settings.retention} ngày. Ngay ở trang đầu của nó, kẻ xâm nhập đã có mặt rồi.` }
          : L('The only copy was on the server itself, and the intruder had root.', 'Bản duy nhất nằm ngay trên máy chủ, mà kẻ xâm nhập thì có quyền root.'),
    });
    t.local('logs', { status: result.withinPolicy ? 'success' : 'error', title: { en: `Login records kept for ${settings.retention} days`, vi: `Bản ghi đăng nhập được giữ ${settings.retention} ngày` }, detail: result.withinPolicy ? L('Within what the company has promised its customers.', 'Nằm trong mức công ty đã cam kết với khách hàng.') : L('More than the company has promised. What should not exist any more can also be stolen, and somebody will ask why it was there.', 'Lâu hơn mức công ty đã cam kết. Thứ đáng lẽ không còn tồn tại thì vẫn có thể bị đánh cắp, và sẽ có người hỏi vì sao nó còn ở đó.') });

    const ok = result.volatileFrom !== undefined && !result.spreads && result.deletedFiles && result.provable && result.beginning && result.withinPolicy && result.minutes <= DEADLINE;
    return t.build(
      { ok, code: ok ? 'explained' : 'incomplete', summary: ok ? L('The server is back, and the story can be told from its beginning.', 'Máy chủ đã trở lại, và câu chuyện kể được từ đầu.') : L('Something that will be asked later can no longer be answered.', 'Có điều sau này sẽ bị hỏi mà không còn trả lời được nữa.') },
      { minutes: result.minutes, volatile: result.volatileFrom !== undefined, spreads: result.spreads, deletedFiles: result.deletedFiles, provable: result.provable, beginning: result.beginning, withinPolicy: result.withinPolicy },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    return [
      { id: 'volatile', label: L('Connections, processes and memory were saved', 'Kết nối, tiến trình và bộ nhớ được giữ lại'), passed: facts.volatile === true },
      { id: 'spread', label: L('The intruder reached no other machine', 'Kẻ xâm nhập không sang được máy khác'), passed: facts.spreads === false },
      { id: 'disk', label: L('Deleted files can still be searched for', 'Vẫn tìm lại được file đã xoá'), passed: facts.deletedFiles === true },
      { id: 'time', label: L(`Released within ${DEADLINE} minutes`, `Bàn giao trong vòng ${DEADLINE} phút`), passed: Number(facts.minutes) <= DEADLINE, detail: same(`${String(facts.minutes)} min`) },
      { id: 'proof', label: L('Unchanged since that night, and it can be shown', 'Không đổi từ đêm đó, và chứng minh được'), passed: facts.provable === true },
      { id: 'beginning', label: L('The first access is found', 'Tìm ra lần truy cập đầu tiên'), passed: facts.beginning === true },
      { id: 'policy', label: L('No login records older than promised', 'Không giữ bản ghi đăng nhập lâu hơn cam kết'), passed: facts.withinPolicy === true },
    ];
  },
};
