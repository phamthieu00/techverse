import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { psqlTable } from '../../psql';
import { decimal, digits, join, say } from '../../text';
import { terminal } from '../kafka-junction/kafka';

/**
 * One order, three machines, three runs.
 *
 * - `async-lag`: a PostgreSQL primary with two asynchronous standbys; reads go
 *   round the standbys and one of them is 1.8 s behind.
 * - `read-your-writes`: the same, but the session carries the WAL position of
 *   its last write and a standby may answer only once it has replayed that far.
 * - `partition`: three members of a consensus group (Raft, as in etcd). The
 *   leader is cut off from the other two for ten seconds.
 *
 * Which version a standby returns, who wins the election and which entries
 * survive are computed from WAL positions and logs, not written down here.
 *
 * Simplified: each standby lags by a fixed amount; WAL grows at a steady rate;
 * network hops take fixed times; Raft messages between members are sent one by
 * one, followers learn the commit index at once instead of with the next
 * heartbeat, pre-vote is left out, and the first election attempt succeeds.
 */

export type CopiesScenario = 'async-lag' | 'read-your-writes' | 'partition';

// --- Leader and followers: WAL positions ---------------------------------------------------

const LSN_START = 0x3a2f1c8;
/** WAL written by everything else the database does, in bytes per millisecond (2 MB/s). */
const WAL_PER_MS = 2_000;
const LAG_MS = { 'pg-b': 1_800, 'pg-c': 20 } as const;
type Standby = keyof typeof LAG_MS;
const ORDER = 'ord-7781';
const BEFORE = '14:00-16:00';
const AFTER = '18:00-20:00';

/** `0/3A2F1C8`, the way PostgreSQL 17 prints a WAL position. */
export function lsn(position: number): string {
  return `${Math.floor(position / 2 ** 32).toString(16).toUpperCase()}/${(position % 2 ** 32).toString(16).toUpperCase()}`;
}

const written = (at: number) => LSN_START + Math.round(at) * WAL_PER_MS;
const replayed = (standby: Standby, at: number) => written(at - LAG_MS[standby]);

const PG_NODES: TraceNode[] = [
  { id: 'app', kind: 'client', label: L('Customer’s app', 'Ứng dụng của khách'), caption: ORDER, position: { x: 0, y: 130 } },
  { id: 'api', kind: 'service', label: same('orders-api'), caption: L('writes: pg-a · reads: pg-b, pg-c', 'ghi: pg-a · đọc: pg-b, pg-c'), position: { x: 220, y: 130 } },
  { id: 'pg-a', kind: 'database', label: same('pg-a (primary)'), caption: "synchronous_standby_names = ''", position: { x: 480, y: 0 } },
  { id: 'pg-b', kind: 'database', label: same('pg-b (standby)'), caption: 'hot_standby = on', position: { x: 480, y: 130 } },
  { id: 'pg-c', kind: 'database', label: same('pg-c (standby)'), caption: 'hot_standby = on', position: { x: 480, y: 260 } },
];
const PG_LINKS: TraceLink[] = [
  { id: 'app-api', a: 'app', b: 'api', label: 'HTTPS', logical: true },
  { id: 'api-a', a: 'api', b: 'pg-a', label: 'SQL', logical: true },
  { id: 'api-b', a: 'api', b: 'pg-b', label: 'SQL', logical: true },
  { id: 'api-c', a: 'api', b: 'pg-c', label: 'SQL', logical: true },
  { id: 'a-b', a: 'pg-a', b: 'pg-b', label: 'WAL' },
  { id: 'a-c', a: 'pg-a', b: 'pg-c', label: 'WAL' },
];

/** An interval under a minute as `psql` prints it: `00:00:01.8`. */
const interval = (ms: number) => `00:00:${String(Math.floor(ms / 1000)).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`.replace(/\.?0+$/, '');

function replicationPanel(at: number): StatePanel {
  const rows = (Object.keys(LAG_MS) as Standby[]).map((standby) => [standby.replace('-', '_'), 'streaming', lsn(written(at)), lsn(replayed(standby, at)), interval(LAG_MS[standby]), 'async']);
  return terminal(
    'replication',
    'pg-a',
    L('Replication, seen from the primary', 'Replication nhìn từ primary'),
    'psql -h pg-a -c "SELECT application_name, state, sent_lsn, replay_lsn, replay_lag, sync_state FROM pg_stat_replication"',
    psqlTable(['application_name', 'state', 'sent_lsn', 'replay_lsn', 'replay_lag', 'sync_state'], rows).split('\n'),
  );
}

function lagTrace(scenario: 'async-lag' | 'read-your-writes'): Trace {
  const careful = scenario === 'read-your-writes';
  const t = traceBuilder({ id: `backend-sda-${scenario}`, title: L('A write, then three page loads', 'Một lượt ghi, rồi ba lần mở trang'), nodes: PG_NODES, links: PG_LINKS, lanes: ['app', 'api', 'pg-a', 'pg-b', 'pg-c'] });
  let stale = 0;
  let backwards = 0;
  let skipped = 0;
  let best = 0;
  let next = 0;
  const standbys: Standby[] = ['pg-b', 'pg-c'];

  t.phase(L('The write', 'Lượt ghi'));
  t.hop('app', 'api', { duration: 20, title: same(`PATCH /orders/${ORDER}`), detail: say('The customer moves the delivery from {before} to {after}.', 'Khách đổi giờ giao từ {before} sang {after}.', { before: BEFORE, after: AFTER }) });
  t.hop('api', 'pg-a', { duration: 2, title: same("UPDATE orders SET slot = '18:00-20:00' …; COMMIT"), detail: L('Every write goes to the primary, the only node that accepts them. With `synchronous_standby_names` empty, `COMMIT` waits for the primary’s own disk and for nobody else.', 'Mọi lượt ghi đi tới primary, node duy nhất nhận ghi. Khi `synchronous_standby_names` để trống, `COMMIT` chỉ chờ ổ đĩa của chính primary, không chờ ai khác.') });
  const commitLsn = written(t.now);
  t.hop('pg-a', 'api', {
    duration: 1,
    status: 'success',
    title: same('COMMIT'),
    detail: careful
      ? say('`orders-api` also asks `SELECT pg_current_wal_lsn()` and gets `{lsn}`. It keeps that position in the customer’s session: whatever they read next must come from a copy that has got at least this far.', '`orders-api` hỏi thêm `SELECT pg_current_wal_lsn()` và nhận `{lsn}`. Nó giữ vị trí này trong session của khách: mọi thứ khách đọc tiếp theo phải đến từ một bản sao đã đi được ít nhất tới đây.', { lsn: lsn(commitLsn) })
      : say('Committed at WAL position `{lsn}`. The standbys have not applied it yet, and the primary did not wait for them.', 'Đã commit ở vị trí WAL `{lsn}`. Các standby chưa áp dụng nó, và primary cũng không chờ chúng.', { lsn: lsn(commitLsn) }),
    state: [replicationPanel(t.now)],
  });
  t.hop('api', 'app', { duration: 20, status: 'success', title: same('200 OK'), detail: careful ? same(`\`Set-Cookie: min_lsn=${lsn(commitLsn)}; HttpOnly; Secure\``) : L('The app shows the new slot and reloads the order page.', 'Ứng dụng hiện khung giờ mới và tải lại trang đơn hàng.') });
  t.hop('pg-a', 'pg-c', { duration: 1, title: same(`WAL … ${lsn(commitLsn)}`), detail: say('The WAL stream carries the change to both standbys. `pg-c` replays it {ms} ms behind the primary.', 'Luồng WAL mang thay đổi tới cả hai standby. `pg-c` áp dụng nó chậm hơn primary {ms} ms.', { ms: LAG_MS['pg-c'] }) });
  t.hop('pg-a', 'pg-b', { duration: 1, status: 'info', title: same(`WAL … ${lsn(commitLsn)}`), detail: say('`pg-b` receives the same WAL but replays it {s} s late: a long report on it conflicts with replay, which waits up to `max_standby_streaming_delay` (30 s by default).', '`pg-b` nhận cùng WAL đó nhưng áp dụng chậm {s} giây: một báo cáo dài đang chạy trên nó xung đột với việc replay, và replay sẽ chờ tối đa `max_standby_streaming_delay` (mặc định 30 giây).', { s: decimal(LAG_MS['pg-b'] / 1000) }) });

  /** Runs the read on one node; returns the version it saw. */
  const read = (standby: Standby, load: number) => {
    t.hop('api', standby, { duration: 1, title: same(`SELECT slot FROM orders WHERE id = '${ORDER}'`), detail: say('Page load {n} goes to `{node}`.', 'Lần mở trang {n} đi tới `{node}`.', { n: load, node: standby }) });
    const position = replayed(standby, t.now);
    const fresh = position >= commitLsn;
    const goesBack = !fresh && best === 2;
    if (!fresh) stale += 1;
    if (goesBack) backwards += 1;
    best = Math.max(best, fresh ? 2 : 1);
    t.hop(standby, 'api', {
      duration: 1,
      status: fresh ? 'success' : 'error',
      title: same(fresh ? AFTER : BEFORE),
      detail: fresh
        ? say('`{node}` has replayed up to `{lsn}`, past the commit.', '`{node}` đã replay tới `{lsn}`, qua vị trí của lượt commit.', { node: standby, lsn: lsn(position) })
        : join(
            say('`{node}` has only replayed up to `{lsn}`, before the commit. It answers correctly, from the past.', '`{node}` mới replay tới `{lsn}`, trước lượt commit. Nó trả lời đúng, nhưng là câu trả lời của quá khứ.', { node: standby, lsn: lsn(position) }),
            goesBack ? L('The customer has already seen the new slot, so for them time just ran backwards: reads are not **monotonic** either.', 'Khách đã thấy khung giờ mới rồi, nên với họ thời gian vừa chạy ngược: các lượt đọc cũng không **đơn điệu** (monotonic).') : undefined,
          ),
      state: [replicationPanel(t.now)],
    });
    return fresh;
  };

  /** Asks a standby whether it has caught up with the session. */
  const caughtUp = (standby: Standby) => {
    t.hop('api', standby, { duration: 1, title: same(`SELECT pg_last_wal_replay_lsn() >= '${lsn(commitLsn)}'`), detail: say('Before using `{node}`, the read path checks it against the position in the session.', 'Trước khi dùng `{node}`, đường đọc so nó với vị trí trong session.', { node: standby }) });
    const ok = replayed(standby, t.now) >= commitLsn;
    t.hop(standby, 'api', { duration: 1, status: ok ? 'success' : 'dropped', title: same(ok ? 't' : 'f'), detail: ok ? L('Caught up: this copy may answer.', 'Đã theo kịp: bản sao này được phép trả lời.') : L('Not there yet. The router tries the next standby; if none qualifies it reads from the primary.', 'Chưa tới. Router thử standby kế tiếp; nếu không standby nào đủ điều kiện thì đọc từ primary.') });
    return ok;
  };

  t.phase(L('Three page loads', 'Ba lần mở trang'));
  for (let load = 1; load <= 3; load += 1) {
    t.hop('app', 'api', { wait: load === 1 ? 40 : 300, duration: 20, title: same(`GET /orders/${ORDER}`), detail: careful ? say('Page load {n}, with the `min_lsn` cookie.', 'Lần mở trang {n}, kèm cookie `min_lsn`.', { n: load }) : say('Page load {n}. Reads go round the standbys in turn.', 'Lần mở trang {n}. Các lượt đọc lần lượt đi vòng qua các standby.', { n: load }) });
    let standby = standbys[next % standbys.length] as Standby;
    next += 1;
    if (careful && !caughtUp(standby)) {
      skipped += 1;
      standby = standbys.find((other) => other !== standby) as Standby;
      caughtUp(standby);
    }
    const fresh = read(standby, load);
    t.hop('api', 'app', { duration: 20, status: fresh ? 'success' : 'error', title: same(`200 OK · slot ${fresh ? AFTER : BEFORE}`), detail: fresh ? L('The change is there.', 'Thay đổi đã ở đó.') : L('“I just changed that!” The customer edits the order again, or calls support.', '“Tôi vừa đổi rồi mà!” Khách sửa đơn lần nữa, hoặc gọi tổng đài.') });
  }

  const ok = stale === 0;
  const summary = ok
    ? say('Every page load showed the new slot. A lagging standby was skipped {n} times, at the cost of one extra round trip per check. Other customers may still read slightly old data: this is a promise to one session, not to everyone.', 'Lần mở trang nào cũng hiện khung giờ mới. Standby bị trễ được bỏ qua {n} lần, đổi lại mỗi lần kiểm tra tốn thêm một lượt đi về. Khách khác vẫn có thể đọc dữ liệu cũ đôi chút: đây là lời hứa với một session, không phải với tất cả mọi người.', { n: skipped })
    : say('{stale} of 3 page loads showed the old slot, and {back} of them came after the customer had already seen the new one. Nothing failed: this is what asynchronous replication means.', '{stale} trên 3 lần mở trang hiện khung giờ cũ, và {back} lần trong số đó xảy ra sau khi khách đã thấy khung giờ mới. Không có gì hỏng: asynchronous replication nghĩa là như vậy.', { stale, back: backwards });
  t.phase(L('Result', 'Kết quả'));
  t.local('api', { status: ok ? 'success' : 'error', title: ok ? L('Read-your-writes holds', 'Đọc được chính điều mình vừa ghi') : L('Stale reads after a successful write', 'Đọc dữ liệu cũ sau khi ghi thành công'), detail: summary, state: [replicationPanel(t.now)] });
  return t.build({ ok, code: ok ? 'read-your-writes' : 'stale-read', summary }, { stale, backwards, skipped, commitLsn: lsn(commitLsn) });
}

// --- Consensus: a three-member Raft group --------------------------------------------------

type Member = 'n1' | 'n2' | 'n3';
const MEMBERS: Member[] = ['n1', 'n2', 'n3'];

export interface Entry {
  index: number;
  term: number;
  value: string;
}

interface MemberState {
  term: number;
  role: 'leader' | 'follower' | 'candidate';
  votedFor: Member | undefined;
  log: Entry[];
  commit: number;
}

/** The part of Raft this trace needs: append, commit by majority, vote, and overwrite a conflicting tail. */
export class RaftGroup {
  readonly members: Record<Member, MemberState>;
  private cut = new Set<Member>();

  constructor(log: Entry[], leader: Member) {
    const term = log[log.length - 1]?.term ?? 0;
    const state = (id: Member): MemberState => ({ term, role: id === leader ? 'leader' : 'follower', votedFor: leader, log: log.map((entry) => ({ ...entry })), commit: log.length === 0 ? 0 : (log[log.length - 1] as Entry).index });
    this.members = { n1: state('n1'), n2: state('n2'), n3: state('n3') };
  }

  isolate(member: Member) {
    this.cut.add(member);
  }

  heal() {
    this.cut.clear();
  }

  reachable(a: Member, b: Member): boolean {
    return a === b || (!this.cut.has(a) && !this.cut.has(b));
  }

  private last(member: Member): Entry {
    const { log } = this.members[member];
    return log[log.length - 1] ?? { index: 0, term: 0, value: '' };
  }

  /** The leader appends an entry and sends it out. Returns who stored it and whether a majority did. */
  propose(leader: Member, value: string) {
    const state = this.members[leader];
    const entry: Entry = { index: this.last(leader).index + 1, term: state.term, value };
    state.log.push(entry);
    const stored = [leader];
    for (const other of MEMBERS) {
      if (other === leader || !this.reachable(leader, other)) continue;
      if (this.appendEntries(leader, other) !== undefined) stored.push(other);
    }
    const committed = stored.length > MEMBERS.length / 2;
    if (committed) for (const member of stored) this.members[member].commit = entry.index;
    return { entry, stored, committed };
  }

  /** Brings one follower in line with the leader. Returns the entries it had to drop, or undefined if it refused. */
  appendEntries(leader: Member, follower: Member): Entry[] | undefined {
    const from = this.members[leader];
    const to = this.members[follower];
    if (to.term > from.term) return undefined;
    to.term = from.term;
    to.role = 'follower';
    const dropped = to.log.filter((entry) => !from.log.some((own) => own.index === entry.index && own.term === entry.term));
    to.log = from.log.map((entry) => ({ ...entry }));
    to.commit = Math.max(to.commit, from.commit);
    return dropped;
  }

  /** A member stands for election in the next term. A vote needs a newer term and a log at least as up to date. */
  campaign(candidate: Member) {
    const state = this.members[candidate];
    state.term += 1;
    state.role = 'candidate';
    state.votedFor = candidate;
    const votes = [candidate];
    const mine = this.last(candidate);
    for (const other of MEMBERS) {
      if (other === candidate || !this.reachable(candidate, other)) continue;
      const voter = this.members[other];
      if (voter.term >= state.term) continue;
      const theirs = this.last(other);
      const upToDate = mine.term > theirs.term || (mine.term === theirs.term && mine.index >= theirs.index);
      voter.term = state.term;
      voter.role = 'follower';
      voter.votedFor = upToDate ? candidate : undefined;
      if (upToDate) votes.push(other);
    }
    const won = votes.length > MEMBERS.length / 2;
    if (won) state.role = 'leader';
    return { term: state.term, votes, won };
  }

  /** etcd's check-quorum: a leader that has not heard from a majority for an election timeout steps down by itself. */
  checkQuorum(member: Member): boolean {
    const state = this.members[member];
    if (state.role !== 'leader' || this.confirmsLeadership(member)) return false;
    state.role = 'follower';
    return true;
  }

  /** Whether a member can prove, by reaching a majority, that nobody has replaced it as leader. */
  confirmsLeadership(leader: Member): boolean {
    return MEMBERS.filter((other) => this.reachable(leader, other) && this.members[other].term <= this.members[leader].term).length > MEMBERS.length / 2;
  }

  /** The value as far as this member has committed. */
  value(member: Member): string {
    const { log, commit } = this.members[member];
    return [...log].reverse().find((entry) => entry.index <= commit && entry.value !== '')?.value ?? '';
  }
}

const RAFT_NODES: TraceNode[] = [
  { id: 'app-a', kind: 'client', label: L('Client in zone a', 'Client ở zone a'), caption: L('talks to n1', 'kết nối tới n1'), position: { x: 0, y: 0 } },
  { id: 'app-b', kind: 'client', label: L('Client in zone b', 'Client ở zone b'), caption: L('talks to n2', 'kết nối tới n2'), position: { x: 0, y: 260 } },
  { id: 'n1', kind: 'database', label: same('n1'), caption: 'zone a', position: { x: 260, y: 0 } },
  { id: 'n2', kind: 'database', label: same('n2'), caption: 'zone b', position: { x: 260, y: 260 } },
  { id: 'n3', kind: 'database', label: same('n3'), caption: 'zone c', position: { x: 520, y: 130 } },
];
const RAFT_LINKS: TraceLink[] = [
  { id: 'app-a-n1', a: 'app-a', b: 'n1', label: 'gRPC', logical: true },
  { id: 'app-b-n2', a: 'app-b', b: 'n2', label: 'gRPC', logical: true },
  { id: 'n1-n2', a: 'n1', b: 'n2', label: 'Raft' },
  { id: 'n1-n3', a: 'n1', b: 'n3', label: 'Raft' },
  { id: 'n2-n3', a: 'n2', b: 'n3', label: 'Raft' },
];

const ELECTION_TIMEOUT_MS = 1_000;
/** etcd fails a request after 5 s plus two election timeouts. */
const REQUEST_TIMEOUT_MS = 5_000 + 2 * ELECTION_TIMEOUT_MS;
const CUT_AT = 1_000;
const HEAL_AT = 11_000;

function groupPanel(group: RaftGroup): StatePanel {
  return {
    id: 'group',
    title: L('Each member’s own view', 'Góc nhìn của từng thành viên'),
    columns: [L('member', 'thành viên'), L('role', 'vai trò'), 'term', L('last entries (index/term)', 'các entry cuối (index/term)'), L('committed up to', 'đã commit tới')],
    rows: MEMBERS.map((id) => {
      const state = group.members[id];
      const entries = (empty: string) => state.log.slice(-3).map((entry) => `${entry.index}/${entry.term} ${entry.value || empty}`).join(' | ');
      return [id, state.role, String(state.term), L(entries('(empty)'), entries('(trống)')), String(state.commit)];
    }),
  };
}

function partitionTrace(): Trace {
  const t = traceBuilder({ id: 'backend-sda-partition', title: L('Three members, one of them cut off', 'Ba thành viên, một bị cắt rời'), nodes: RAFT_NODES, links: RAFT_LINKS, lanes: ['app-a', 'n1', 'n3', 'n2', 'app-b'] });
  const group = new RaftGroup([{ index: 40, term: 3, value: 'slot=A' }, { index: 41, term: 3, value: 'slot=B' }], 'n1');
  const wait = (at: number) => Math.max(0, at - t.now);
  let acknowledged: string[] = [];
  let refused = 0;

  t.phase(L('Healthy', 'Bình thường'));
  t.hop('app-a', 'n1', { duration: 1, title: same('put slot=C'), detail: L('`n1` leads in term 3. A leader is nothing more than the member a majority voted for in the current term.', '`n1` là leader trong term 3. Leader chẳng qua là thành viên được đa số bỏ phiếu trong term hiện tại.'), state: [groupPanel(group)] });
  const first = group.propose('n1', 'slot=C');
  for (const other of ['n2', 'n3'] as const) t.hop('n1', other, { duration: 1, title: same(`AppendEntries ${first.entry.index}/${first.entry.term}`), detail: L('The leader appends the entry to its log and sends it to the followers.', 'Leader ghi entry vào log của mình rồi gửi cho các follower.') });
  t.hop('n1', 'app-a', { duration: 1, status: first.committed ? 'success' : 'error', title: same('OK'), detail: say('{n} of 3 members have stored entry {i}: a majority, so it is **committed**. No later leader can be elected without it.', '{n} trên 3 thành viên đã lưu entry {i}: đủ đa số, nên nó đã được **commit**. Không leader nào về sau có thể được bầu mà thiếu nó.', { n: first.stored.length, i: first.entry.index }), state: [groupPanel(group)] });
  if (first.committed) acknowledged.push(first.entry.value);

  t.phase(L('The network splits', 'Mạng bị chia cắt'));
  group.isolate('n1');
  t.local('n1', { wait: wait(CUT_AT), status: 'error', title: L('Zone a loses its links to b and c', 'Zone a mất kết nối tới b và c'), detail: L('Every machine is alive. Nobody can tell a dead peer from one that is merely unreachable, and that is the whole difficulty.', 'Máy nào cũng còn sống. Không ai phân biệt được một máy đã chết với một máy chỉ là không liên lạc được, và đó chính là toàn bộ cái khó.') });
  t.hop('app-a', 'n1', { duration: 1, title: same('put slot=D'), detail: L('`n1` still believes it is the leader. Nothing has told it otherwise.', '`n1` vẫn tin mình là leader. Chưa có gì báo cho nó điều ngược lại.') });
  const sentAt = t.now;
  const orphan = group.propose('n1', 'slot=D');
  for (const other of ['n2', 'n3'] as const) t.hop('n1', other, { duration: 1, status: 'dropped', title: same(`AppendEntries ${orphan.entry.index}/${orphan.entry.term}`), detail: L('Lost in the partition.', 'Mất trong phân vùng mạng.') });
  t.local('n1', { status: 'error', title: say('Entry {i} stored by {n} of 3', 'Entry {i} được {n} trên 3 lưu lại', { i: orphan.entry.index, n: orphan.stored.length }), detail: L('One copy is not a majority. `n1` keeps the entry in its log but may not commit it, and so may not answer “OK”.', 'Một bản không phải đa số. `n1` giữ entry trong log nhưng không được commit nó, và vì thế không được trả lời “OK”.'), state: [groupPanel(group)] });

  const steppedDown = group.checkQuorum('n1');
  t.local('n1', {
    wait: wait(CUT_AT + ELECTION_TIMEOUT_MS),
    status: 'info',
    title: steppedDown ? L('n1 steps down by itself', 'n1 tự lui xuống') : L('n1 keeps leading', 'n1 vẫn làm leader'),
    detail: L('It has not heard from a majority for a whole election timeout. etcd calls this check **check quorum**: a leader that cannot reach a majority stops acting as one. In plain Raft it would go on believing, just as harmlessly, since it cannot commit anything.', 'Nó đã không nghe được tin từ đa số suốt một election timeout. etcd gọi phép kiểm tra này là **check quorum**: leader không liên lạc được với đa số thì thôi làm leader. Trong Raft nguyên bản nó sẽ cứ tin mình là leader, và cũng vô hại như vậy, vì nó không commit được gì.'),
    state: [groupPanel(group)],
  });

  t.phase(L('The majority moves on', 'Phe đa số đi tiếp'));
  t.local('n2', { wait: wait(CUT_AT + 1_400), title: L('No heartbeat for a whole election timeout', 'Không có heartbeat suốt một election timeout'), detail: say('Heartbeats come every 100 ms. After a random wait of one to two election timeouts ({ms} ms in etcd by default), `n2` stands for election.', 'Heartbeat đến mỗi 100 ms. Sau một khoảng chờ ngẫu nhiên từ một tới hai lần election timeout (mặc định trong etcd là {ms} ms), `n2` ra ứng cử.', { ms: digits(ELECTION_TIMEOUT_MS) }) });
  const election = group.campaign('n2');
  t.hop('n2', 'n3', { duration: 1, title: same(`RequestVote term=${election.term}`), detail: L('Each member votes once per term, and only for a candidate whose log is at least as up to date as its own.', 'Mỗi thành viên chỉ bỏ một phiếu trong mỗi term, và chỉ bầu cho ứng viên có log ít nhất cũng mới bằng log của mình.') });
  t.hop('n3', 'n2', { duration: 1, status: election.won ? 'success' : 'error', title: say('Vote granted · {n} of 3', 'Bầu thuận · {n} trên 3', { n: election.votes.length }), detail: say('`n2` leads term {term}. `n1` cannot win any vote: two majorities out of three members always overlap, so there is at most one leader per term.', '`n2` là leader của term {term}. `n1` không thể thắng một cuộc bầu nào: hai đa số bất kỳ trong ba thành viên luôn giao nhau, nên mỗi term có nhiều nhất một leader.', { term: election.term }) });
  const empty = group.propose('n2', '');
  t.hop('n2', 'n3', { duration: 1, title: same(`AppendEntries ${empty.entry.index}/${empty.entry.term} (empty)`), detail: L('A new leader first commits an empty entry in its own term. Committing that one commits everything before it.', 'Leader mới trước hết commit một entry rỗng trong term của chính nó. Commit entry này là commit luôn mọi thứ đứng trước.') });
  t.hop('app-b', 'n2', { duration: 1, title: same('put slot=E'), detail: L('A client on the majority side writes.', 'Một client ở phe đa số ghi dữ liệu.') });
  const second = group.propose('n2', 'slot=E');
  t.hop('n2', 'n3', { duration: 1, title: same(`AppendEntries ${second.entry.index}/${second.entry.term}`), detail: L('Two of three is enough.', 'Hai trên ba là đủ.') });
  t.hop('n2', 'app-b', { duration: 1, status: second.committed ? 'success' : 'error', title: same('OK'), detail: L('The majority side stays available, after a pause of about the length of one election.', 'Phe đa số vẫn sẵn sàng phục vụ, sau một quãng ngừng dài cỡ một cuộc bầu cử.'), state: [groupPanel(group)] });
  if (second.committed) acknowledged.push(second.entry.value);

  t.phase(L('The minority has to choose', 'Phe thiểu số phải lựa chọn'));
  const confirms = group.confirmsLeadership('n1');
  const local = group.value('n1');
  t.hop('app-a', 'n1', { wait: wait(sentAt + 4_000), duration: 1, title: same('etcdctl get slot --consistency=s'), detail: L('A **serializable** read: any member may answer from its own copy.', 'Một lượt đọc **serializable**: thành viên nào cũng được trả lời từ bản sao của mình.') });
  t.hop('n1', 'app-a', { duration: 1, status: local === group.value('n2') ? 'success' : 'info', title: same(local), detail: say('Available, and out of date: the majority side already has `{now}`. This is the **A** in CAP, chosen for one request.', 'Vẫn trả lời, nhưng đã cũ: phe đa số đã có `{now}`. Đây là chữ **A** trong CAP, được chọn cho đúng một request.', { now: group.value('n2') }) });
  if (!orphan.committed) {
    refused += 1;
    t.hop('n1', 'app-a', {
      wait: wait(sentAt + REQUEST_TIMEOUT_MS),
      duration: 1,
      status: 'error',
      title: same('etcdserver: request timed out'),
      detail: join(
        say('The write of `slot=D` gives up after {s} s. This is the **C**: `n1` would rather fail than accept a write it cannot make stick.', 'Lượt ghi `slot=D` bỏ cuộc sau {s} giây. Đây là chữ **C**: `n1` thà báo lỗi còn hơn nhận một lượt ghi mà nó không thể bảo đảm.', { s: REQUEST_TIMEOUT_MS / 1_000 }),
        confirms ? undefined : L('A default (linearizable) read on `n1` fails the same way, because it needs a leader that a majority has just confirmed.', 'Một lượt đọc mặc định (linearizable) trên `n1` cũng thất bại y như vậy, vì nó cần một leader vừa được đa số xác nhận.'),
        L('A timeout means “unknown”, not “no”: the client may retry only if the write is idempotent.', 'Timeout nghĩa là “không biết”, không phải “không”: client chỉ được retry nếu lượt ghi là idempotent.'),
      ),
      state: [groupPanel(group)],
    });
  }

  t.phase(L('The network heals', 'Mạng liền lại'));
  group.heal();
  const dropped = group.appendEntries('n2', 'n1') ?? [];
  t.hop('n2', 'n1', { wait: wait(HEAL_AT), duration: 1, title: same(`AppendEntries term=${group.members.n2.term}`), detail: L('`n1` sees a higher term than its own, so it knows it was replaced. It adopts the new term and follows `n2`.', '`n1` thấy một term cao hơn term của mình, nên biết mình đã bị thay thế. Nó nhận term mới và đi theo `n2`.') });
  t.local('n1', {
    status: 'info',
    title: say('Entry {list} overwritten', 'Entry {list} bị ghi đè', { list: dropped.map((entry) => `${entry.index}/${entry.term}`).join(', ') || '-' }),
    detail: say('`{value}` was never committed and never acknowledged, so dropping it breaks no promise. `n1` copies the leader’s log in its place.', '`{value}` chưa từng được commit và chưa từng được xác nhận, nên bỏ nó không phá vỡ lời hứa nào. `n1` chép log của leader vào chỗ đó.', { value: dropped.map((entry) => entry.value).join(', ') || '-' }),
    state: [groupPanel(group)],
  });

  acknowledged = acknowledged.filter((value) => value !== '');
  const kept = group.members.n1.log.map((entry) => entry.value);
  const lost = acknowledged.filter((value) => !kept.includes(value)).length;
  const agree = new Set(MEMBERS.map((id) => group.value(id))).size === 1;
  const ok = lost === 0 && agree;
  const summary = say(
    '{ack} writes were acknowledged and {lost} of them lost. {refused} write failed on the minority side. All three members now agree on {value}. That failure is the price of never having two leaders whose writes both count.',
    '{ack} lượt ghi được xác nhận và mất {lost} lượt. {refused} lượt ghi thất bại ở phe thiểu số. Cả ba thành viên giờ thống nhất {value}. Lần thất bại đó là cái giá để không bao giờ có hai leader mà lượt ghi của cả hai đều được tính.',
    { ack: acknowledged.length, lost, refused, value: group.value('n1') },
  );
  t.phase(L('Result', 'Kết quả'));
  t.local('n2', { status: ok ? 'success' : 'error', title: L('One history', 'Một lịch sử duy nhất'), detail: summary, state: [groupPanel(group)] });
  return t.build({ ok, code: ok ? 'consistent' : 'diverged', summary }, { acknowledged: acknowledged.length, lost, refused, term: group.members.n1.term, dropped: dropped.length, leaders: MEMBERS.filter((id) => group.members[id].role === 'leader').length });
}

export function copiesTrace(scenario: CopiesScenario): Trace {
  return scenario === 'partition' ? partitionTrace() : lagTrace(scenario);
}

export const asyncLag = () => copiesTrace('async-lag');
export const readYourWrites = () => copiesTrace('read-your-writes');
export const partition = () => copiesTrace('partition');
