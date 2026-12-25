import { L, same, type LocalizedText } from '@techverse/i18n';
import { traceBuilder, type LabCheckResult, type LabConfig, type LabDefinition, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { decimal, digits, say } from '../../text';
import { seeded, terminal } from '../kafka-junction/kafka';
import { majorityOf } from './raft';

/**
 * Lab: lay out a Raft group like etcd for one bad week. Round trips, disk
 * times and the bad events are fixed; what is computed is who can still form
 * a majority, how long a write waits for one, when a follower loses patience
 * and what a read may return.
 *
 * Simplified: every member has the same disk, the leader sits in the first
 * site, and the first follower whose timer runs out wins the election.
 */

type Sites = 'one-zone' | 'three-zones' | 'three-regions';
type Reads = 'local' | 'lease' | 'read-index';

export interface Layout {
  members: number;
  sites: Sites;
  heartbeatMs: number;
  electionMs: number;
  reads: Reads;
}

export const LIMITS = { writeMs: 20, recoveryMs: 3_000, trafficMB: 12 };
const FSYNC_MS = 4;
/** Longest pause of the leader in an ordinary week: a slow disk flush. */
const STALL_MS = 700;
/** 1,500 writes a second of 2 KB, sent to every follower. */
const WRITE_MB = 3;
/** Round trip from the first site to each site. */
const RTT: Record<Sites, number[]> = { 'one-zone': [0.3], 'three-zones': [0.3, 1.2, 1.4], 'three-regions': [0.3, 35, 80] };

export interface LayoutVerdict {
  majority: number;
  perSite: number[];
  /** etcd refuses to start. */
  refused: boolean;
  writeMs: number;
  /** One member down for an upgrade while another one crashes. */
  survivesTwo: boolean;
  survivesSite: boolean;
  needlessElection: boolean;
  recoveryMs: number;
  staleRead: boolean;
  trafficMB: number;
}

export function judgeLayout(layout: Layout): LayoutVerdict {
  const rtt = RTT[layout.sites];
  const perSite = rtt.map((_, site) => Array.from({ length: layout.members }, (__, i) => i % rtt.length).filter((s) => s === site).length);
  const majority = majorityOf(layout.members);
  // Follower i sits in site i % sites; the leader is member 0.
  const answers = Array.from({ length: layout.members - 1 }, (_, i) => (rtt[(i + 1) % rtt.length] ?? 0) + FSYNC_MS).sort((a, b) => a - b);
  const writeMs = majority === 1 ? FSYNC_MS : (answers[majority - 2] ?? 0);
  const survivesTwo = layout.members - 2 >= majority;
  const random = seeded(2_026);
  const timers = Array.from({ length: Math.max(0, layout.members - 1) }, () => layout.electionMs * (1 + random()));
  const canElect = layout.members - 1 >= majority;
  return {
    majority,
    perSite,
    refused: layout.electionMs < 5 * layout.heartbeatMs,
    writeMs: Math.round(writeMs * 10) / 10,
    survivesTwo,
    survivesSite: layout.members - Math.max(...perSite) >= majority,
    needlessElection: layout.members > 1 && layout.heartbeatMs + STALL_MS >= layout.electionMs,
    recoveryMs: canElect ? Math.round(Math.min(...timers) + writeMs) : Number.POSITIVE_INFINITY,
    staleRead: layout.reads !== 'read-index' && layout.members > 1,
    trafficMB: (layout.members - 1) * WRITE_MB,
  };
}

function read(config: LabConfig): Layout {
  const number = (value: unknown, fallback: number, min: number, max: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback);
  const sites: Sites[] = ['one-zone', 'three-zones', 'three-regions'];
  const reads: Reads[] = ['local', 'lease', 'read-index'];
  return {
    members: number(config.members, 4, 1, 7),
    sites: sites.find((id) => id === config.sites) ?? 'one-zone',
    heartbeatMs: number(config.heartbeat, 100, 50, 1_000),
    electionMs: number(config.election, 500, 100, 10_000),
    reads: reads.find((id) => id === config.reads) ?? 'local',
  };
}

const NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Clients', 'Các client'), caption: L('config, locks, leases', 'cấu hình, lock, lease'), position: { x: 0, y: 120 } },
  { id: 'leader', kind: 'database', label: L('Leader', 'Leader'), caption: L('first site', 'địa điểm đầu tiên'), position: { x: 300, y: 120 } },
  { id: 'followers', kind: 'database', label: L('Followers', 'Các follower'), caption: L('the other members', 'các thành viên còn lại'), position: { x: 620, y: 120 } },
];
const LINKS: TraceLink[] = [
  { id: 'c-l', a: 'client', b: 'leader', label: 'gRPC' },
  { id: 'l-f', a: 'leader', b: 'followers', label: 'AppendEntries' },
];

const READ_TEXT: Record<Reads, LocalizedText> = {
  local: L('A member that was cut off answers from its own copy. The value was replaced four seconds ago.', 'Một thành viên bị cô lập trả lời từ bản sao của chính nó. Giá trị đó đã bị thay bốn giây trước.'),
  lease: L('The machine of the old leader was moved to another host and its clock stood still for a moment. It believes that its lease is valid, while the others have already elected a new leader and accepted a write.', 'Máy của leader cũ vừa được chuyển sang host khác và đồng hồ của nó đứng lại một lúc. Nó tin lease của mình còn hiệu lực, trong khi các thành viên khác đã bầu leader mới và nhận một lượt ghi.'),
  'read-index': L('Before it answers, the leader asks a majority whether it still leads. The old one gets no confirmation and cannot answer.', 'Trước khi trả lời, leader hỏi đa số xem mình còn là leader không. Leader cũ không nhận được xác nhận nên không trả lời được.'),
};

export const consensusLab: LabDefinition = {
  driver: 'frontend-simulation',
  goal: L(
    `The group keeps working through a crash during an upgrade and through the loss of a whole site, writes commit within ${LIMITS.writeMs} ms, and no read is stale.`,
    `Nhóm vẫn chạy khi một thành viên sập giữa lúc nâng cấp và khi mất trọn một địa điểm, lượt ghi commit trong ${LIMITS.writeMs} ms, và không lượt đọc nào bị cũ.`,
  ),
  brief: L(
    `Your platform team keeps configuration, locks and leader leases in a Raft group like etcd. A colleague set it up with four members, "one more than three, to be safe". Every run plays the same week: 1,500 writes a second of 2 KB each, one flush of the leader’s disk that takes ${STALL_MS} ms, an upgrade that takes one member down while another crashes, the loss of the leader, the loss of the largest site, and a few seconds in which an old leader has not heard that it was replaced. The leader’s network share is ${LIMITS.trafficMB} MB/s. Members are spread evenly over the sites. Choose their number, where they run, the two timers and the way reads are answered.`,
    `Đội platform của bạn giữ cấu hình, lock và leader lease trong một nhóm Raft như etcd. Một đồng nghiệp đã dựng nó với bốn thành viên, "hơn ba một cái cho chắc". Mỗi lần chạy phát lại cùng một tuần: 1.500 lượt ghi mỗi giây, mỗi lượt 2 KB, một lần flush đĩa của leader mất ${STALL_MS} ms, một đợt nâng cấp khiến một thành viên ngừng đúng lúc thành viên khác sập, mất leader, mất địa điểm lớn nhất, và vài giây mà leader cũ chưa hay tin mình đã bị thay. Phần băng thông của leader là ${LIMITS.trafficMB} MB/s. Các thành viên được rải đều trên các địa điểm. Hãy chọn số thành viên, nơi chúng chạy, hai bộ đếm giờ và cách trả lời lượt đọc.`,
  ),
  params: [
    { id: 'members', kind: 'number', label: L('Members', 'Số thành viên'), min: 1, max: 7, step: 1, default: 4 },
    {
      id: 'sites',
      kind: 'select',
      label: L('Where they run', 'Nơi chúng chạy'),
      options: [
        { value: 'one-zone', label: L('one zone, 0.3 ms apart', 'một zone, cách nhau 0,3 ms') },
        { value: 'three-zones', label: L('three zones of one region, about 1 ms apart', 'ba zone của một region, cách nhau khoảng 1 ms') },
        { value: 'three-regions', label: L('three regions, 35 and 80 ms apart', 'ba region, cách nhau 35 và 80 ms') },
      ],
      default: 'one-zone',
    },
    { id: 'heartbeat', kind: 'number', label: same('--heartbeat-interval'), min: 50, max: 1_000, step: 50, unit: 'ms', default: 100 },
    { id: 'election', kind: 'number', label: same('--election-timeout'), min: 100, max: 10_000, step: 100, unit: 'ms', default: 500 },
    {
      id: 'reads',
      kind: 'select',
      label: L('How reads are answered', 'Lượt đọc được trả lời ra sao'),
      options: [
        { value: 'local', label: L('any member, from its own copy (serializable)', 'thành viên bất kỳ, từ bản sao của nó (serializable)') },
        { value: 'lease', label: L('the leader, as long as its lease is valid by its own clock', 'leader, miễn là lease còn hiệu lực theo đồng hồ của nó') },
        { value: 'read-index', label: L('after a majority has confirmed the leader (ReadIndex)', 'sau khi đa số xác nhận leader (ReadIndex)') },
      ],
      default: 'local',
    },
  ],
  simulate(config): Trace {
    const layout = read(config);
    const v = judgeLayout(layout);
    const t = traceBuilder({ id: 'backend-raft-lab', title: L('One week of a Raft group', 'Một tuần của một nhóm Raft'), nodes: NODES, links: LINKS, lanes: ['client', 'leader', 'followers'] });
    const command = `etcd --name=m1 --heartbeat-interval=${layout.heartbeatMs} --election-timeout=${layout.electionMs}`;
    t.phase(L('Start', 'Khởi động'));
    t.local('leader', {
      status: v.refused ? 'error' : 'info',
      title: v.refused ? L('etcd refuses the timers', 'etcd từ chối hai bộ đếm giờ') : say('{n} members, a majority is {m}', '{n} thành viên, đa số là {m}', { n: layout.members, m: v.majority }),
      detail: say('Members per site: {s}. The group can lose {f}.', 'Số thành viên mỗi địa điểm: {s}. Nhóm chịu được việc mất {f}.', { s: v.perSite.join(' + '), f: layout.members - v.majority }),
      state: [terminal('start', 'leader', L('Terminal', 'Terminal'), command, v.refused ? [`--election-timeout[${layout.electionMs}ms] should be at least as 5 times as --heartbeat-interval[${layout.heartbeatMs}ms]`] : [])],
    });
    if (v.refused) {
      const summary = L('The members do not start: followers would lose patience after a few missing heartbeats.', 'Các thành viên không khởi động: follower sẽ mất kiên nhẫn chỉ sau vài heartbeat bị thiếu.');
      return t.build({ ok: false, code: 'refused', summary }, { started: false });
    }
    const good = (ok: boolean) => (ok ? ('success' as const) : ('error' as const));
    t.phase(L('Ordinary days', 'Những ngày bình thường'));
    t.hop('client', 'leader', { title: same('Put /locks/export'), detail: L('A write goes to the leader, which appends it to its log.', 'Lượt ghi đi tới leader, và leader thêm nó vào log.') });
    t.hop('leader', 'followers', { duration: Math.max(1, Math.round(v.writeMs)), status: good(v.writeMs <= LIMITS.writeMs), title: say('Committed after {ms} ms', 'Commit sau {ms} ms', { ms: decimal(v.writeMs) }), detail: say('The write waits for the answer of the {k} fastest followers, each of which flushes to disk first. The leader sends {mb} MB/s in total.', 'Lượt ghi chờ câu trả lời của {k} follower nhanh nhất, mỗi follower phải flush xuống đĩa trước. Tổng cộng leader gửi {mb} MB/s.', { k: v.majority - 1, mb: v.trafficMB }) });
    t.local('followers', { wait: STALL_MS, status: good(!v.needlessElection), title: v.needlessElection ? L('An election nobody needed', 'Một cuộc bầu cử không ai cần') : L('The slow flush goes unnoticed', 'Lần flush chậm trôi qua êm thấm'), detail: say('The leader is silent for {g} ms. The most impatient follower waits {e} ms.', 'Leader im lặng {g} ms. Follower sốt ruột nhất chờ {e} ms.', { g: layout.heartbeatMs + STALL_MS, e: layout.electionMs }) });
    t.phase(L('Failures', 'Sự cố'));
    t.local('followers', { status: good(v.survivesTwo), title: L('A crash during the upgrade', 'Sập giữa lúc nâng cấp'), detail: say('{a} of {n} members are left, {m} are needed.', 'Còn {a} trên {n} thành viên, cần {m}.', { a: Math.max(0, layout.members - 2), n: layout.members, m: v.majority }) });
    const recovers = Number.isFinite(v.recoveryMs);
    t.local('followers', { wait: recovers ? v.recoveryMs : 0, status: good(v.recoveryMs <= LIMITS.recoveryMs), title: L('The leader dies', 'Leader chết'), detail: recovers ? say('A new leader accepts writes after {ms} ms.', 'Leader mới nhận ghi sau {ms} ms.', { ms: digits(v.recoveryMs) }) : L('The members that are left are no majority. Nobody can be elected.', 'Các thành viên còn lại không đủ đa số. Không ai được bầu.') });
    t.local('followers', { status: good(v.survivesSite), title: L('The largest site is lost', 'Mất địa điểm lớn nhất'), detail: say('It had {s} members, so {a} are left and {m} are needed.', 'Ở đó có {s} thành viên, nên còn {a} và cần {m}.', { s: Math.max(...v.perSite), a: layout.members - Math.max(...v.perSite), m: v.majority }) });
    t.hop('leader', 'client', { status: good(!v.staleRead), title: v.staleRead ? L('A stale read', 'Một lượt đọc cũ') : L('No stale read', 'Không lượt đọc nào cũ'), detail: READ_TEXT[layout.reads] });
    const ok = v.writeMs <= LIMITS.writeMs && !v.needlessElection && v.survivesTwo && v.survivesSite && v.recoveryMs <= LIMITS.recoveryMs && !v.staleRead && v.trafficMB <= LIMITS.trafficMB;
    const summary = say('Writes take {w} ms. After the loss of the leader the group was back after {r} ms. The leader sends {mb} MB/s.', 'Lượt ghi mất {w} ms. Sau khi mất leader, nhóm hoạt động lại sau {r} ms. Leader gửi {mb} MB/s.', { w: decimal(v.writeMs), r: recovers ? digits(v.recoveryMs) : '∞', mb: v.trafficMB });
    t.phase(L('Result', 'Kết quả'));
    t.local('leader', { status: good(ok), title: L('The week in numbers', 'Tuần đó qua các con số'), detail: summary });
    return t.build(
      { ok, code: ok ? 'steady' : 'fragile', summary },
      { started: true, writeMs: v.writeMs, needless: v.needlessElection, survivesTwo: v.survivesTwo, survivesSite: v.survivesSite, recoveryMs: recovers ? v.recoveryMs : -1, stale: v.staleRead, trafficMB: v.trafficMB },
    );
  },
  evaluate(trace): LabCheckResult[] {
    const facts = trace.facts ?? {};
    const on = facts.started === true;
    const recovery = Number(facts.recoveryMs ?? -1);
    return [
      { id: 'write', label: say('Writes commit within {n} ms', 'Lượt ghi commit trong {n} ms', { n: LIMITS.writeMs }), passed: on && Number(facts.writeMs) <= LIMITS.writeMs },
      { id: 'two', label: L('A crash during an upgrade does not stop the group', 'Một cú sập giữa lúc nâng cấp không làm nhóm dừng lại'), passed: on && facts.survivesTwo === true },
      { id: 'site', label: L('The loss of any one site does not stop the group', 'Mất bất kỳ một địa điểm nào cũng không làm nhóm dừng lại'), passed: on && facts.survivesSite === true },
      { id: 'calm', label: L('A slow flush does not cost the leader its job', 'Một lần flush chậm không làm leader mất chức'), passed: on && facts.needless === false },
      { id: 'recovery', label: say('A new leader within {n} s', 'Có leader mới trong {n} giây', { n: LIMITS.recoveryMs / 1000 }), passed: on && recovery >= 0 && recovery <= LIMITS.recoveryMs, ...(recovery >= 0 ? { detail: say('{n} ms', '{n} ms', { n: digits(recovery) }) } : {}) },
      { id: 'fresh', label: L('No read returns a replaced value', 'Không lượt đọc nào trả về giá trị đã bị thay'), passed: on && facts.stale === false },
      { id: 'traffic', label: say('The leader sends at most {n} MB/s', 'Leader gửi tối đa {n} MB/s', { n: LIMITS.trafficMB }), passed: on && Number(facts.trafficMB) <= LIMITS.trafficMB, detail: say('{n} MB/s', '{n} MB/s', { n: Number(facts.trafficMB ?? 0) }) },
    ];
  },
};
