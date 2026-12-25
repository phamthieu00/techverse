import { L, same } from '@techverse/i18n';
import { traceBuilder, type Trace } from '@techverse/lab-engine';
import { digits, say } from '../../text';
import { seeded } from '../kafka-junction/kafka';
import { IDS, list, logsPanel, majorityOf, Raft, RAFT_LANES, RAFT_LINKS, RAFT_NODES, type CommitRule, type MemberId } from './raft';

/** Visualization: a split vote settled by random timers, and Figure 8 of the Raft paper with and without its commit rule. */

const ELECTION_MS = 1_000;
const NEED = majorityOf(IDS.length);

export function splitVote(): Trace {
  const raft = new Raft();
  raft.campaign('s1');
  raft.crash('s1');
  const t = traceBuilder({ id: 'backend-raft-split-vote', title: L('Two candidates, one term', 'Hai ứng viên, một term'), nodes: RAFT_NODES, links: RAFT_LINKS, lanes: RAFT_LANES });
  t.phase(L('The leader is gone', 'Leader biến mất'));
  t.local('s1', { status: 'error', title: L('s1 loses power', 's1 mất điện'), detail: L('It led term 2. The others notice nothing yet; they only stop hearing heartbeats.', 'Nó là leader của term 2. Các thành viên khác chưa nhận ra gì; họ chỉ không còn nghe heartbeat nữa.'), state: [logsPanel(raft)] });
  t.phase(L('First attempt', 'Lần thử đầu'));
  t.local('s2', { wait: ELECTION_MS, title: L('s2 times out', 's2 hết giờ chờ'), detail: L('It raises its term to 3, votes for itself, writes both to disk and asks for votes.', 'Nó tăng term lên 3, bầu cho chính mình, ghi cả hai xuống đĩa rồi xin phiếu.') });
  t.local('s4', { title: L('s4 times out in the same millisecond', 's4 hết giờ trong cùng mili giây'), detail: L('It does exactly the same. Neither has heard of the other.', 'Nó làm y hệt. Chưa ai nghe tin về ai.') });
  // Both requests are on the way at once, so each neighbour answers the one that arrives first.
  const first = raft.campaign('s2', ['s3'], 3);
  const second = raft.campaign('s4', ['s5'], 3);
  t.hop('s2', 's3', { title: same('RequestVote term=3'), detail: L('First come, first served: s3 has not voted in term 3, so s2 gets its vote.', 'Ai tới trước được trước: s3 chưa bầu trong term 3, nên s2 nhận được phiếu.') });
  t.hop('s4', 's5', { title: same('RequestVote term=3'), detail: L('The other half of the group hears s4 first.', 'Nửa kia của nhóm nghe thấy s4 trước.') });
  const failed = !first.won && !second.won;
  t.local('s2', { status: failed ? 'error' : 'success', title: say('{a} votes against {b}, {n} are needed', '{a} phiếu so với {b}, cần {n}', { a: first.votes.length, b: second.votes.length, n: NEED }), detail: L('Nobody has a majority of the **five** members; the dead one still counts. Term 3 will never have a leader, and that is allowed.', 'Không ai có đa số của **năm** thành viên; thành viên đã chết vẫn được tính. Term 3 sẽ không bao giờ có leader, và điều đó được phép.'), state: [logsPanel(raft)] });

  t.phase(L('Second attempt', 'Lần thử thứ hai'));
  const random = seeded(31);
  const timers = (['s2', 's3', 's4', 's5'] as MemberId[]).map((id) => ({ id, ms: Math.round(ELECTION_MS * (1 + random())) }));
  const winner = [...timers].sort((a, b) => a.ms - b.ms)[0] ?? { id: 's2' as MemberId, ms: ELECTION_MS };
  t.local(winner.id, {
    title: L('Everybody draws a new random timer', 'Mỗi thành viên rút một bộ đếm giờ ngẫu nhiên mới'),
    detail: L('Between one and two election timeouts. With fixed timers the same two would collide again and again.', 'Từ một tới hai lần election timeout. Nếu bộ đếm cố định, hai thành viên đó sẽ đụng nhau mãi.'),
    state: [{ id: 'timers', title: L('Election timers', 'Bộ đếm giờ bầu cử'), rows: timers.map((timer) => ({ label: timer.id, value: `${timer.ms} ms`, ...(timer.id === winner.id ? { changed: true } : {}) })) }],
  });
  const third = raft.campaign(winner.id, IDS, 4);
  const other = third.votes.find((id) => id !== winner.id) ?? 's3';
  t.hop(winner.id, other, { wait: winner.ms, title: same(`RequestVote term=${third.term}`), detail: say('{w} is the first to wake up, after {ms} ms. The others are still waiting, so nobody competes.', '{w} thức dậy đầu tiên, sau {ms} ms. Những thành viên khác còn đang chờ, nên không ai tranh.', { w: winner.id, ms: digits(winner.ms) }) });
  t.hop(other, winner.id, { status: 'success', title: say('Votes from {v}', 'Phiếu từ {v}', { v: list(third.votes) }), detail: say('{n} of 5. A vote belongs to one term, so having voted in term 3 does not matter now.', '{n} trên 5. Mỗi lá phiếu thuộc về một term, nên việc đã bầu trong term 3 giờ không còn quan trọng.', { n: third.votes.length }) });
  raft.append(winner.id, '(empty)');
  for (const id of IDS) if (id !== winner.id) raft.replicate(winner.id, id);
  raft.advance(winner.id);
  for (const id of IDS) if (id !== winner.id) raft.replicate(winner.id, id);
  t.hop(winner.id, other, { status: 'success', title: same('AppendEntries 2/4 (empty)'), detail: L('The first message of the new leader is also a heartbeat: it stops all other timers. Committing an empty entry of its own term tells it what is committed.', 'Thông điệp đầu tiên của leader mới cũng là heartbeat: nó dừng mọi bộ đếm giờ khác. Commit một entry rỗng thuộc term của chính mình cho nó biết những gì đã được commit.'), state: [logsPanel(raft)] });
  const leaders = IDS.filter((id) => raft.members[id].role === 'leader').length;
  return t.build({ ok: third.won && leaders === 1, code: third.won ? 'elected' : 'no-leader', summary: say('One election without a winner and one with: the group was without a leader for {ms} ms. Raft never had two.', 'Một cuộc bầu không có người thắng và một cuộc có: nhóm không có leader trong {ms} ms. Raft chưa từng có hai leader.', { ms: digits(ELECTION_MS + winner.ms) }) }, { term: third.term, votes: third.votes.length, firstRound: first.votes.length, leaders });
}

function figureEight(rule: CommitRule): Trace {
  const raft = new Raft(rule);
  const t = traceBuilder({ id: `backend-raft-figure-8-${rule}`, title: rule === 'any-term' ? L('Counting copies of an old entry', 'Đếm bản sao của một entry cũ') : L('Counting only entries of the own term', 'Chỉ đếm entry của term mình'), nodes: RAFT_NODES, links: RAFT_LINKS, lanes: RAFT_LANES });
  const panel = () => [logsPanel(raft)];
  t.phase(L('Two leaders crash early', 'Hai leader sập sớm'));
  raft.campaign('s1');
  raft.append('s1', 'price=10');
  raft.replicate('s1', 's2');
  t.hop('s1', 's2', { title: same('AppendEntries 2/2 price=10'), detail: L('s1 leads term 2 and copies a new entry to s2. Two of five copies: not committed.', 's1 là leader của term 2 và chép một entry mới sang s2. Hai trên năm bản: chưa commit.'), state: panel() });
  raft.crash('s1');
  t.local('s1', { status: 'error', title: L('s1 crashes', 's1 sập'), detail: L('Its log is on disk and will be there when it returns.', 'Log của nó nằm trên đĩa và sẽ còn đó khi nó trở lại.') });
  const second = raft.campaign('s5', ['s3', 's4']);
  raft.append('s5', 'price=12');
  t.hop('s5', 's3', { title: same(`RequestVote term=${second.term}`), detail: say('s5 wins with {v}, who know nothing of entry 2, and writes an entry of its own at the same place.', 's5 thắng nhờ {v}, những thành viên không biết gì về entry 2, và ghi entry của riêng nó vào đúng vị trí đó.', { v: list(second.votes) }), state: panel() });
  raft.crash('s5');
  t.local('s5', { status: 'error', title: L('s5 crashes before it sends anything', 's5 sập trước khi kịp gửi gì'), detail: L('Only its own disk has the entry of term 3.', 'Chỉ đĩa của chính nó có entry thuộc term 3.') });

  t.phase(L('s1 comes back', 's1 trở lại'));
  raft.restart('s1');
  const third = raft.campaign('s1', ['s2', 's3', 's4'], 4);
  t.hop('s1', 's2', { title: same(`RequestVote term=${third.term}`), detail: say('s1 leads again, now in term {n}, with votes from {v}.', 's1 lại làm leader, lần này ở term {n}, nhờ phiếu của {v}.', { n: third.term, v: list(third.votes) }) });
  raft.append('s1', 'stock=5');
  raft.replicate('s1', 's3', 2);
  t.hop('s1', 's3', { title: same('AppendEntries 2/2 price=10'), detail: say('It continues where it stopped and copies the entry of term 2. Now {n} of 5 members have it.', 'Nó làm tiếp chỗ dở dang và chép entry của term 2. Giờ {n} trên 5 thành viên đã có entry này.', { n: raft.copies('s1', 2) }), state: panel() });
  let commit = raft.advance('s1');
  let acknowledged = commit >= 2;
  if (acknowledged) {
    t.hop('s1', 'client', { status: 'success', title: same('OK price=10'), detail: L('**This is the mistake.** The leader sees a majority of copies, calls the entry committed and answers the client.', '**Đây là sai lầm.** Leader thấy đa số đã có bản sao, coi entry là đã commit và trả lời client.'), state: panel() });
  } else {
    t.local('s1', { title: L('A majority, and still not committed', 'Đã có đa số, mà vẫn chưa commit'), detail: L('The entry is from term 2 and the leader is in term 4. A copy count says nothing about who can still win an election: s5 has a later term at the end of its log.', 'Entry thuộc term 2 còn leader đang ở term 4. Số bản sao không nói được ai còn có thể thắng cử: ở cuối log của s5 là một term muộn hơn.'), state: panel() });
    raft.replicate('s1', 's2');
    raft.replicate('s1', 's3');
    commit = raft.advance('s1');
    acknowledged = commit >= 2;
    t.hop('s1', 's3', { title: same('AppendEntries 3/4 stock=5'), detail: say('An entry of its **own** term reaches a majority. The commit index jumps to {c} and takes entry 2 with it.', 'Một entry thuộc term của **chính nó** tới được đa số. Commit index nhảy lên {c} và kéo entry 2 theo.', { c: commit }), state: panel() });
    t.hop('s1', 'client', { status: 'success', title: same('OK price=10'), detail: L('Only now does the client get its answer.', 'Tới lúc này client mới nhận được câu trả lời.') });
  }
  raft.crash('s1');
  raft.restart('s5');
  t.local('s1', { status: 'error', title: L('s1 crashes again, s5 returns', 's1 lại sập, s5 trở lại'), detail: L('Any four members could now decide the future.', 'Giờ bốn thành viên bất kỳ có thể quyết định tương lai.') });

  t.phase(L('The next election', 'Cuộc bầu cử kế tiếp'));
  const last = raft.campaign('s5', ['s2', 's3', 's4'], 5);
  let leader: MemberId = 's5';
  t.hop('s5', 's2', {
    status: last.won ? 'delivered' : 'dropped',
    title: same(`RequestVote term=${last.term}`),
    detail: last.won
      ? say('Votes from {v}. The last entry of s5 is from term 3, theirs from term 2 or older, so its log counts as more up to date.', 'Phiếu từ {v}. Entry cuối của s5 thuộc term 3, của họ thuộc term 2 hoặc cũ hơn, nên log của s5 được coi là mới hơn.', { v: list(last.votes) })
      : say('Only {v}. s2 and s3 end with an entry of term 4 and refuse. Everybody who could complete a majority knows the committed entry.', 'Chỉ có {v}. s2 và s3 kết thúc bằng một entry của term 4 nên từ chối. Bất kỳ ai có thể giúp đủ đa số đều đã biết entry đã commit.', { v: list(last.votes) }),
  });
  if (!last.won) {
    leader = 's2';
    const next = raft.campaign('s2', ['s3', 's4', 's5'], 6);
    t.hop('s2', 's3', { status: 'success', title: same(`RequestVote term=${next.term}`), detail: say('s2 wins with {v}.', 's2 thắng nhờ {v}.', { v: list(next.votes) }) });
  }
  let dropped = 0;
  for (const id of IDS) if (id !== leader) dropped += raft.replicate(leader, id).filter((entry) => entry.command === 'price=10').length;
  const target: MemberId = leader === 's5' ? 's2' : 's5';
  t.hop(leader, target, { status: dropped > 0 ? 'error' : 'success', title: same('AppendEntries'), detail: dropped > 0 ? L('A leader forces its log on the followers. `price=10` is overwritten on s2 and s3, although a client was told that it is stored.', 'Leader áp log của mình lên các follower. `price=10` bị ghi đè trên s2 và s3, dù một client đã được báo là nó đã lưu.') : L('The entry of s5 was never committed and is replaced. Nobody was ever told that it is stored.', 'Entry của s5 chưa từng được commit nên bị thay thế. Chưa ai từng được báo là nó đã lưu.'), state: panel() });
  const kept = raft.members[leader].log.some((entry) => entry.command === 'price=10');
  const ok = acknowledged && kept;
  return t.build(
    { ok, code: ok ? 'safe' : 'lost-write', summary: ok ? L('The acknowledged write survived two crashes, because the leader waited for an entry of its own term before it answered.', 'Lượt ghi đã xác nhận sống sót qua hai lần sập, vì leader đã chờ một entry thuộc term của mình rồi mới trả lời.') : L('An acknowledged write is gone although three of five members had stored it. That is why Raft never commits entries of earlier terms by counting copies.', 'Một lượt ghi đã xác nhận biến mất dù ba trên năm thành viên đã lưu nó. Vì thế Raft không bao giờ commit entry của các term trước bằng cách đếm bản sao.') },
    { acknowledged, kept, leader },
  );
}

export const countAnyTerm = (): Trace => figureEight('any-term');
export const countOwnTerm = (): Trace => figureEight('current-term');
