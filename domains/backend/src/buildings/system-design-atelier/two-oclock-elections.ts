import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type ChallengeDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { seeded, terminal } from '../kafka-junction/kafka';
import { majorityOf } from './raft';

/**
 * Challenge: an etcd group elects new leaders every night at two. A job
 * writes archives to the disk that also holds the write-ahead log, on every
 * member at the same time, so the flush that Raft waits for takes seconds.
 *
 * Simplified: the leader handles one write a second and sends no heartbeat
 * while its disk is flushing. Every member draws its own flush times.
 */

export type ElectionFix = 'longer-timeout' | 'five-members' | 'move-leader' | 'ionice' | 'own-disk';

interface Setup {
  members: number;
  electionMs: number;
  firstLeader: number;
  sharedDisk: boolean;
}

const HEARTBEAT_MS = 100;
/** What `orders-app` allows for the write that renews its leader record. */
export const DEADLINE_MS = 2_000;
const BACKUP = { from: 120, to: 600 };
const END_S = 720;
const RAFT_IDS = ['8e9e05c52164694d', '91bc3c398fb3c146', 'fd422379fda50e48', 'a8266ecf031671f3', 'ade526d28b1f92f7'];

const BASE: Setup = { members: 3, electionMs: 1_000, firstLeader: 0, sharedDisk: true };
const SETUPS: Record<ElectionFix, Setup> = {
  'longer-timeout': { ...BASE, electionMs: 5_000 },
  'five-members': { ...BASE, members: 5 },
  'move-leader': { ...BASE, firstLeader: 1 },
  // The block device has no I/O scheduler, so nobody reads the priority.
  ionice: BASE,
  'own-disk': { ...BASE, sharedDisk: false },
};

/** Duration of one flush of the write-ahead log on a member, in ms. */
export function fsyncMs(member: number, second: number, sharedDisk: boolean): number {
  const random = seeded(member * 7_919 + second * 31 + 5);
  random();
  const busy = sharedDisk && second >= BACKUP.from && second < BACKUP.to;
  if (!busy) return Math.round(20 + random() * 30) / 10;
  return random() < 0.06 ? Math.round(700 + random() * 3_000) : Math.round(15 + random() * 220);
}

export interface Night {
  elections: { second: number; from: number; to: number; term: number; silentMs: number }[];
  /** Seconds whose write took longer than the deadline of the client. */
  late: number[];
  slowest: number;
}

export function playNight(setup: Setup): Night {
  const random = seeded(202);
  const night: Night = { elections: [], late: [], slowest: 0 };
  let leader = setup.firstLeader;
  let term = 41;
  for (let second = 0; second < END_S; second += 1) {
    const flushes = Array.from({ length: setup.members }, (_, member) => fsyncMs(member, second, setup.sharedDisk));
    const own = flushes[leader] ?? 0;
    const others = flushes.filter((_, member) => member !== leader).sort((a, b) => a - b);
    let took = Math.max(own, others[majorityOf(setup.members) - 2] ?? 0);
    const silentMs = own + HEARTBEAT_MS;
    const patience = setup.electionMs * (1 + random());
    if (silentMs > patience) {
      const from = leader;
      leader = (leader + 1 + Math.floor(random() * (setup.members - 1))) % setup.members;
      term += 1;
      // A write that is under way when the leader changes gets no answer before the server gives up.
      took = 5_000 + 2 * setup.electionMs;
      night.elections.push({ second, from, to: leader, term, silentMs: Math.round(silentMs) });
    }
    night.slowest = Math.max(night.slowest, took);
    if (took > DEADLINE_MS) night.late.push(second);
  }
  return night;
}

/** `02:05:07`; second 0 is 01:58:00, so the job starts at two sharp. */
function clock(second: number): string {
  const at = 118 * 60 + second;
  return [Math.floor(at / 3_600), Math.floor((at % 3_600) / 60), at % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

const NODES: TraceNode[] = [
  { id: 'app', kind: 'server', label: same('orders-app'), caption: L('renews its leader record', 'gia hạn bản ghi leader'), position: { x: 0, y: 120 } },
  { id: 'leader', kind: 'database', label: L('etcd leader', 'Leader của etcd'), caption: L('whoever it is', 'dù đang là ai'), position: { x: 300, y: 120 } },
  { id: 'followers', kind: 'database', label: L('etcd followers', 'Follower của etcd'), caption: L('with their own disks', 'mỗi máy một đĩa'), position: { x: 600, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'a-l', a: 'app', b: 'leader', label: 'gRPC' },
  { id: 'l-f', a: 'leader', b: 'followers', label: 'raft' },
];

const electionLine = (event: Night['elections'][number]): string => `{"level":"info","ts":"2026-12-21T${clock(event.second)}Z","msg":"raft.node: ${RAFT_IDS[event.to]} elected leader ${RAFT_IDS[event.to]} at term ${event.term}"}`;

function simulate(fix?: ElectionFix): Trace {
  const setup = fix ? SETUPS[fix] : BASE;
  const night = playNight(setup);
  const t = traceBuilder({ id: fix ? `backend-raft-night-${fix}` : 'backend-raft-night', title: L('Twelve minutes around two o’clock', 'Mười hai phút quanh hai giờ sáng'), nodes: NODES, links: LINKS, lanes: ['app', 'leader', 'followers'] });
  t.phase(same('01:58'));
  t.hop('app', 'leader', { title: same('Put /leader/export'), detail: say('Every second, with a deadline of {d} ms. Before two o’clock the slowest answer takes a few milliseconds.', 'Mỗi giây một lần, hạn chót {d} ms. Trước hai giờ, câu trả lời chậm nhất cũng chỉ vài mili giây.', { d: digits(DEADLINE_MS) }) });
  t.phase(same('02:00 - 02:08'));
  const first = night.elections[0];
  if (first) {
    t.local('leader', { status: 'error', title: say('Silent for {ms} ms', 'Im lặng {ms} ms', { ms: digits(first.silentMs) }), detail: say('At {t} no heartbeat leaves the leader, although the process is alive.', 'Lúc {t} không heartbeat nào rời khỏi leader, dù tiến trình vẫn sống.', { t: clock(first.second) }) });
    t.hop('followers', 'leader', { status: 'error', title: say('An election, term {n}', 'Một cuộc bầu cử, term {n}', { n: first.term }), detail: L('A follower lost patience. Writes that were on their way have to be tried again.', 'Một follower đã hết kiên nhẫn. Những lượt ghi đang dở phải được thử lại.') });
  } else {
    t.hop('leader', 'followers', { title: L('Heartbeats arrive in time', 'Heartbeat tới kịp'), detail: L('No follower starts an election.', 'Không follower nào mở cuộc bầu cử.') });
  }
  t.hop('leader', 'app', { duration: Math.max(1, Math.round(night.slowest)), status: night.late.length > 0 ? 'error' : 'success', title: say('{n} renewals too late', '{n} lượt gia hạn bị muộn', { n: night.late.length }), detail: say('The slowest write of the night took {ms} ms. After a late renewal `orders-app` has to assume that it lost the leadership, and it stops its export.', 'Lượt ghi chậm nhất trong đêm mất {ms} ms. Sau một lượt gia hạn muộn, `orders-app` buộc phải coi như đã mất vai trò leader và dừng việc export.', { ms: digits(night.slowest) }) });
  const ok = night.elections.length === 0 && night.late.length === 0;
  const summary = say('{e} elections and {l} renewals over the deadline in twelve minutes.', '{e} cuộc bầu cử và {l} lượt gia hạn quá hạn trong mười hai phút.', { e: night.elections.length, l: night.late.length });
  t.phase(L('Result', 'Kết quả'));
  t.local('leader', { status: ok ? 'success' : 'error', title: L('The night in numbers', 'Đêm đó qua các con số'), detail: summary, state: [terminal('terms', 'leader', L('Elections', 'Các cuộc bầu cử'), "journalctl -u etcd --since 01:58 | grep 'elected leader'", night.elections.slice(0, 8).map(electionLine))] });
  return t.build({ ok, code: ok ? 'quiet' : night.elections.length > 0 ? 'elections' : 'slow-writes', summary }, { elections: night.elections.length, late: night.late.length });
}

// --- Diagnostics ------------------------------------------------------------------------------

const names = Array.from({ length: BASE.members }, (_, member) => `etcd-${member + 1}`);

/** Exact quantiles of the samples; Prometheus would interpolate within its buckets. */
function fsyncP99(): string {
  const at = (second: number) =>
    names.map((name, member) => {
      const values = Array.from({ length: 118 }, (_, i) => fsyncMs(member, second - 118 + i, true)).sort((a, b) => a - b);
      return `${name}  ${((values[Math.floor(values.length * 0.99)] ?? 0) / 1_000).toFixed(4)}`;
    });
  return ['# seconds, over the two minutes before 02:00', ...at(118), '# seconds, over the two minutes before 02:06', ...at(480)].join('\n');
}

function slowFlushes(): string {
  const lines: string[] = [];
  for (let second = 0; second < END_S && lines.length < 6; second += 1) {
    const took = fsyncMs(0, second, true);
    if (took > 1_000) lines.push(`{"level":"warn","ts":"2026-12-21T${clock(second)}Z","msg":"slow fdatasync","took":"${took / 1_000}s","expected-duration":"1s"}`);
  }
  return lines.join('\n');
}

const FEEDBACK: Record<ElectionFix, LocalizedText> = {
  'longer-timeout': L(
    'The elections are gone, because no follower waits less than 5 s now. The flushes are as slow as before, and a write is committed only after a majority has flushed it, so renewals still miss their deadline. You also pay for it on the day a leader really dies: the group then stays without one for 5 to 10 s instead of 1 to 2 s.',
    'Các cuộc bầu cử đã hết, vì giờ không follower nào chờ dưới 5 giây. Nhưng các lần flush vẫn chậm như cũ, mà một lượt ghi chỉ được commit sau khi đa số đã flush, nên các lượt gia hạn vẫn lỡ hạn chót. Bạn còn phải trả giá vào ngày leader chết thật: nhóm sẽ thiếu leader từ 5 tới 10 giây thay vì 1 tới 2 giây.',
  ),
  'five-members': L(
    'Two more members come from the same template, with the same disk layout and the same job at two. A larger group helps when a **minority** is slow, and here all of them are slow together. The leader now also sends every entry to four followers.',
    'Hai thành viên mới được dựng từ cùng một template, với cùng cách chia đĩa và cùng job lúc hai giờ. Nhóm lớn hơn chỉ giúp khi một **thiểu số** bị chậm, còn ở đây tất cả cùng chậm. Leader giờ còn phải gửi mỗi entry cho bốn follower.',
  ),
  'move-leader': L(
    'The leadership goes to a machine that does the same work at the same time, and the first slow flush sends it on again. Moving the leader away from a busy member is right if only one member is busy.',
    'Vai trò leader được chuyển tới một máy làm đúng công việc đó vào đúng lúc đó, và lần flush chậm đầu tiên lại đẩy nó đi tiếp. Chuyển leader khỏi một thành viên đang bận là đúng nếu chỉ một thành viên bận.',
  ),
  ionice: L(
    'Nothing changes. I/O priorities are carried out by the I/O scheduler of the kernel, and this disk uses `none`, which passes requests straight to the device. Even with a scheduler that respects them, a flush can still have to wait for data of the other process that is already in the queue of the device.',
    'Không có gì thay đổi. Độ ưu tiên I/O do I/O scheduler của kernel thực hiện, mà đĩa này dùng `none`, tức là đẩy thẳng yêu cầu xuống thiết bị. Kể cả với scheduler biết tôn trọng độ ưu tiên, một lần flush vẫn có thể phải chờ dữ liệu của tiến trình kia đã nằm trong hàng đợi của thiết bị.',
  ),
  'own-disk': L(
    'The archive can now fill its disk as fast as it likes. The write-ahead log is alone on the other one, every flush takes a few milliseconds again, heartbeats leave on time and no renewal is late.',
    'Giờ việc nén lưu trữ muốn ghi đĩa của nó nhanh tới đâu cũng được. Write-ahead log nằm một mình trên đĩa kia, mỗi lần flush lại chỉ mất vài mili giây, heartbeat đi đúng giờ và không lượt gia hạn nào bị muộn.',
  ),
};

export const twoOclockElections: ChallengeDefinition = {
  brief: L(
    'Shortly after two o’clock at night `orders-app` stops its export, on some nights several times: "lost leadership". Its instances elect one worker through a record in etcd, which that worker has to rewrite every second. The etcd group has three members in three zones, each on its own virtual machine, with etcd 3.6 and default timers. CPU and memory are nearly idle, no process restarts, and by 02:10 everything is healthy again. The network team has found nothing.',
    'Cứ sau hai giờ sáng một chút, `orders-app` lại dừng việc export, có đêm vài lần: "lost leadership". Các instance của nó chọn ra một worker qua một bản ghi trong etcd, và worker đó phải ghi lại bản ghi này mỗi giây. Nhóm etcd có ba thành viên ở ba zone, mỗi thành viên một máy ảo riêng, chạy etcd 3.6 với các bộ đếm giờ mặc định. CPU và bộ nhớ gần như rảnh, không tiến trình nào khởi động lại, và tới 02:10 mọi thứ lại khoẻ. Đội mạng không tìm thấy gì.',
  ),
  objective: L('No election and no renewal over its deadline during the night, without making the group slower to replace a dead leader.', 'Cả đêm không có cuộc bầu cử nào và không lượt gia hạn nào quá hạn, mà không làm nhóm thay một leader đã chết chậm hơn.'),
  symptom: () => simulate(),
  diagnostics: [
    { id: 'elections', label: L('List the elections of the night', 'Liệt kê các cuộc bầu cử trong đêm'), command: "journalctl -u etcd --since 01:58 | grep 'elected leader'", run: () => playNight(BASE).elections.map(electionLine).join('\n') },
    { id: 'warnings', label: L('Read the warnings of etcd-1', 'Đọc các cảnh báo của etcd-1'), command: 'journalctl -u etcd -o cat --since 01:58 | grep \'"level":"warn"\' | head -6', run: slowFlushes },
    { id: 'fsync', label: L('p99 of etcd_disk_wal_fsync_duration_seconds', 'p99 của etcd_disk_wal_fsync_duration_seconds'), command: './etcd-p99.sh wal_fsync_duration_seconds 02:00 02:06', run: fsyncP99 },
    { id: 'network', label: L('Measure the round trip between the members at 02:05', 'Đo thời gian khứ hồi giữa các thành viên lúc 02:05'), command: 'ping -c 100 -i 0.2 -q etcd-2.shop.example | tail -2', run: () => ['100 packets transmitted, 100 received, 0% packet loss, time 19985ms', 'rtt min/avg/max/mdev = 0.981/1.214/1.902/0.143 ms'].join('\n') },
    { id: 'jobs', label: L('Which jobs run on the members?', 'Những job nào chạy trên các thành viên?'), command: 'for h in etcd-1 etcd-2 etcd-3; do ssh $h cat /etc/cron.d/*; done', run: () => names.map((name) => `# ${name}\n17 * * * *  root  /usr/local/bin/rotate-logs\n0 2 * * *   root  /usr/local/bin/archive-dumps --to /var/lib/archive`).join('\n') },
    { id: 'disks', label: L('Where are the directories, and which I/O scheduler is active?', 'Các thư mục nằm ở đâu, và I/O scheduler nào đang bật?'), command: 'df -h /var/lib/etcd /var/lib/archive; cat /sys/block/nvme0n1/queue/scheduler', run: () => ['Filesystem      Size  Used Avail Use% Mounted on', '/dev/nvme0n1p2  194G  121G   73G  63% /', '/dev/nvme0n1p2  194G  121G   73G  63% /', '[none] mq-deadline kyber bfq'].join('\n') },
  ],
  fixes: [
    { id: 'longer-timeout', label: L('Raise `--election-timeout` from 1000 to 5000 ms on all members', 'Tăng `--election-timeout` từ 1000 lên 5000 ms trên mọi thành viên') },
    { id: 'five-members', label: L('Grow the group from three to five members', 'Mở rộng nhóm từ ba lên năm thành viên') },
    { id: 'move-leader', label: L('Run `etcdctl move-leader` to etcd-2 at 01:55 every night', 'Mỗi đêm lúc 01:55, chạy `etcdctl move-leader` sang etcd-2') },
    { id: 'ionice', label: L('Run the 02:00 job with `ionice -c 3` (idle class)', 'Chạy job lúc 02:00 bằng `ionice -c 3` (lớp idle)') },
    { id: 'own-disk', label: L('Give the data directory of etcd, with its write-ahead log, a disk of its own on every member', 'Cho thư mục dữ liệu của etcd, cùng write-ahead log, một đĩa riêng trên mọi thành viên') },
  ],
  attempt(fixId) {
    const known = (Object.keys(FEEDBACK) as ElectionFix[]).find((id) => id === fixId);
    const trace = simulate(known);
    return { solved: trace.outcome.ok, trace, feedback: known ? FEEDBACK[known] : L('Nothing changed.', 'Không có gì thay đổi.') };
  },
  hints: [
    L('The leader never crashed. What else can keep a living leader from sending a heartbeat every 100 ms?', 'Leader chưa từng sập. Còn điều gì có thể khiến một leader vẫn sống không gửi được heartbeat mỗi 100 ms?'),
    L('Compare the p99 of the log flush before 02:00 and at 02:06, then look for something that starts at two on **all** members.', 'So p99 của việc flush log trước 02:00 và lúc 02:06, rồi tìm thứ gì bắt đầu lúc hai giờ trên **mọi** thành viên.'),
    L('Two directories, one device. Which of the fixes changes how long a flush takes, and not only how long the others wait for it?', 'Hai thư mục, một thiết bị. Cách sửa nào thay đổi thời gian của một lần flush, chứ không chỉ thời gian mà các bên khác chờ nó?'),
  ],
  solution: L(
    'Raft may only acknowledge what is on disk, so the time of a flush is part of every write, and a leader that hangs in a flush looks dead. The archive job filled the queue of the shared device on all members at once. The election itself was correct: the followers could not know better. Keep the log of a consensus group on a device that nobody else writes to, alert on `etcd_disk_wal_fsync_duration_seconds` (the etcd documentation wants its p99 under 10 ms), and question the job as well: an archive of dumps does not belong on these machines at all.',
    'Raft chỉ được xác nhận những gì đã nằm trên đĩa, nên thời gian flush là một phần của mọi lượt ghi, và một leader mắc kẹt trong lần flush trông y như đã chết. Job lưu trữ đã làm đầy hàng đợi của thiết bị dùng chung trên mọi thành viên cùng lúc. Bản thân cuộc bầu cử thì đúng: các follower không có cách nào biết hơn. Hãy đặt log của một nhóm đồng thuận trên thiết bị mà không ai khác ghi vào, cảnh báo theo `etcd_disk_wal_fsync_duration_seconds` (tài liệu etcd muốn p99 dưới 10 ms), và xem lại cả cái job: kho lưu trữ bản dump vốn không nên nằm trên những máy này.',
  ),
};
