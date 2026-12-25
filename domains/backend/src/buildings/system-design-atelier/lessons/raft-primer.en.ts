import type { Lesson } from '@techverse/domain-contracts';

export const lesson: Lesson = {
  blocks: [
    { type: 'heading', text: 'One log, several machines' },
    {
      type: 'p',
      text: 'The primer of this building showed what consensus is for: a majority chooses one leader per term, so no term ever has two. This lesson opens the box. **Raft** keeps a **log** of commands on every member of a group. If all members have the same commands in the same order and apply them to the same starting state, they all end in the same state. This is called a replicated state machine, and in etcd or Consul the state is a small key-value store. So Raft has one job: make the logs agree, although members crash, restart and miss messages.',
    },
    {
      type: 'terms',
      items: [
        { term: 'Term', definition: 'A number that only grows. Each election starts a new one. A member that sees a higher term in any message adopts it, and a leader or candidate steps down.' },
        { term: 'Log entry', definition: 'A command with its index (its place in the log) and the term of the leader that created it.' },
        { term: 'Committed', definition: 'The entry is safe: every future leader will have it. Only then may it be applied and the client be answered.' },
        { term: 'Commit index', definition: 'The highest committed entry. The leader works it out and tells the followers in its next message.' },
      ],
    },
    { type: 'heading', text: 'Elections and the random timer' },
    {
      type: 'p',
      text: 'A follower expects a heartbeat from the leader. If none arrives for one **election timeout**, it raises its term, votes for itself and asks the others for their votes. A member gives one vote per term, first come, first served, and writes it to disk before it answers. If two candidates start at the same moment, the votes may split and nobody wins. Raft does not prevent this. It makes it rare: every member draws its timeout at random, for example between 150 and 300 ms, so usually one member wakes up well before the others. In the experiments of the Raft paper, 5 ms of randomness were enough to bring the median time without a leader down to 287 ms; with none at all, elections consistently took more than 10 s.',
    },
    {
      type: 'p',
      text: 'The timeout is a compromise. It has to be much longer than one exchange of messages, or a short delay starts an election nobody needed. It also decides how long the group stands still when the leader really dies. etcd 3.6 sends a heartbeat every 100 ms and waits 1,000 ms by default. Its guide recommends a heartbeat of about one round trip between members, and it does not start if the election timeout is less than five heartbeats. etcd also asks first, in a **pre-vote**, whether a candidate could win at all. Without it, a member that was cut off for an hour comes back with a much higher term and forces a healthy leader to step down.',
    },
    { type: 'heading', text: 'Replicating a write' },
    {
      type: 'sequence',
      title: 'One write in a group of three',
      actors: ['client', 'leader', 'follower 1', 'follower 2'],
      messages: [
        { from: 0, to: 1, label: 'put price=10', note: 'the leader appends entry 8, term 4' },
        { from: 1, to: 2, label: 'AppendEntries', note: 'entry 8; before it: index 7, term 4' },
        { from: 1, to: 3, label: 'AppendEntries', note: 'the same, at the same time' },
        { from: 2, to: 1, label: 'success', note: 'entry 8 is on its disk: 2 of 3' },
        { from: 1, to: 0, label: 'OK', note: 'committed and applied' },
        { from: 3, to: 1, label: 'success', note: 'later; nobody had to wait for it' },
      ],
    },
    {
      type: 'p',
      text: 'Each `AppendEntries` names the entry **before** the new ones, by index and term. A follower that does not have exactly this entry refuses, and the leader tries again one step earlier, until both logs meet. From there the follower drops whatever differs and takes over the leader’s entries. A leader never changes its own log; it only appends. One check per message therefore gives a strong guarantee: if two logs hold the same term at the same index, they are identical up to that point.',
    },
    {
      type: 'p',
      text: 'A write costs one round trip to the **fastest majority**, and one slow follower does not matter. What the client gets if the leader crashes in between is no answer. The write may have been committed or not, so the client has to repeat it, and the repetition must be harmless. Use a condition on a version (`txn` in etcd), or an id that the state machine remembers.',
    },
    { type: 'heading', text: 'The vote protects what is committed' },
    {
      type: 'p',
      text: 'A new leader must already have every committed entry, because it will overwrite the others. So a member refuses its vote if its own log is more **up to date**: the later term in the last entry wins, and with equal terms the longer log. A committed entry is on a majority, and a winner needs votes from a majority. At least one voter is in both, and it does not vote for somebody who lacks the entry.',
    },
    {
      type: 'callout',
      tone: 'warn',
      title: 'Three of five have it, and it still disappears',
      text: 'This argument has a gap, shown in Figure 8 of the paper and in the visualization. A leader of term 4 finds an entry of term 2 that was never finished and copies it to a majority. Another member has a different entry of term 3 at the same place. Its last term is **later**, so it can win the next election and overwrite the entry that three of five have stored. Therefore a leader counts copies only for entries of its **own** term. As soon as one of those is committed, everything before it is committed too. That is why a new leader first writes an empty entry: it cannot know what is committed until one entry of its own term is.',
    },
    { type: 'heading', text: 'How many members?' },
    {
      type: 'p',
      text: 'A majority of `n` members is `⌊n/2⌋ + 1`, counted over **all** members, also the dead ones. Four members need three, so they tolerate one failure, exactly like three members. The fourth adds another machine that can fail, and a majority that is harder to reach. In a network split of two against two, neither side can work. Take three members to survive one failure, five if a machine may crash while another is being upgraded. Few groups need more, since the leader sends every entry to every follower. The etcd documentation suggests no more than seven.',
    },
    {
      type: 'table',
      head: ['Placement of five members', 'Loss of one site', 'Time to commit'],
      rows: [
        ['One zone', 'Everything stops', 'A flush and well under a millisecond of network'],
        ['Two zones, 3 + 2', 'Stops if it is the zone with three', 'A flush, often within the larger zone'],
        ['Three zones, 2 + 2 + 1', 'Three are left: it goes on', 'A flush and about a millisecond'],
        ['Three distant regions, 2 + 2 + 1', 'It goes on', 'Every write waits for another region, tens of milliseconds or more'],
      ],
    },
    { type: 'heading', text: 'Changing the group while it runs' },
    {
      type: 'p',
      text: 'If members switched from an old to a new list of members at different moments, the old and the new list could each have a majority and elect a leader. Raft avoids it in one of two ways. With **joint consensus**, decisions need a majority of the old **and** of the new list during the transition. Or members are added and removed **one at a time**, because then any two majorities still overlap. A new member starts with an empty log and is no help until it has caught up. So let it in without a vote first, as a **learner**.',
    },
    {
      type: 'code',
      title: 'Replacing a dead member (etcd 3.6)',
      code: `# first take the dead one out: 3 members need 2, and only 2 are left
$ etcdctl member remove a8266ecf031671f3

# then bring in the new one without a vote, and start etcd on it
$ etcdctl member add etcd-4 --learner --peer-urls=https://192.0.2.14:2380

# it copies a snapshot and the log; once it has caught up, give it a vote
$ etcdctl member promote 9bf1b35fc7761a23

# compare the members: same term everywhere, raftIndex close together
$ etcdctl endpoint status --cluster -w json |
    jq -c '.[] | [.Endpoint, .Status.raftTerm, .Status.raftIndex]'`,
    },
    {
      type: 'p',
      text: 'Adding a voting member first would be the wrong order. With four members a majority is three, but only two are alive plus one that has just begun. If its address is mistyped, the group has lost its majority and cannot even undo the change. etcd therefore refuses such an addition by default (`--strict-reconfig-check`).',
    },
    { type: 'heading', text: 'Snapshots: the log must not grow forever' },
    {
      type: 'p',
      text: 'After a while the log would fill the disk and a restart would take hours. So every member now and then writes its whole state to a **snapshot**, notes the index and term of the last entry inside it, and drops the log before that point. etcd does it every 10,000 entries by default (`--snapshot-count`, version 3.6). A follower that was away for so long that the leader no longer has the next entry gets the snapshot instead. With a few gigabytes of data, this transfer loads the network and the disk of the leader at a moment when the group is already one member short.',
    },
    { type: 'heading', text: 'Reads that are never stale' },
    {
      type: 'p',
      text: 'Even the leader may not simply answer from memory. It may have been cut off and replaced without knowing. A **linearizable** read must see every write that was acknowledged before the read began, and there are several ways to get there:',
    },
    {
      type: 'table',
      head: ['Way', 'What happens', 'Price and risk'],
      rows: [
        ['Read through the log', 'The read becomes an entry of its own', 'Correct, but it costs a disk flush on a majority'],
        ['ReadIndex', 'The leader notes its commit index, confirms with one round of heartbeats that it still leads, waits until it has applied that index, answers', 'One round trip, no disk. Default in etcd; many reads share one round'],
        ['Leader lease', 'After a round of heartbeats the leader answers alone for less than an election timeout', 'No round trip, but correct only if clocks run at nearly the same speed'],
        ['Local read', 'Any member answers from its own copy', 'Fast, works without a leader, **may be stale**: `etcdctl get --consistency=s`, `?stale` in Consul'],
      ],
    },
    {
      type: 'p',
      text: 'Know the defaults of your store. etcd reads are linearizable unless you ask for `serializable`. Consul’s HTTP API uses the mode `default`: the leader answers under a lease, and in rare cases an old leader can return a stale value for a short time. `?consistent` closes that gap for one more round trip. Its DNS interface allows stale answers by default. For a list of healthy servers this is right. For the question "who holds the lock?" it is not.',
    },
    { type: 'heading', text: 'The disk sets the pace' },
    {
      type: 'p',
      text: 'A member may answer "I have it" only after an `fsync`. Otherwise a power failure would make it forget an entry or a vote, and two majorities would no longer overlap. So each write waits for a flush, and a leader stuck in a slow flush looks like a dead one. The etcd documentation names 50 sequential IOPS as the minimum and 500 for a loaded cluster, and it wants the 99th percentile of `etcd_disk_wal_fsync_duration_seconds` under 10 ms. Many writes share one flush, so throughput is much better than one write per flush.',
    },
    {
      type: 'list',
      items: [
        'Give the log a device that no other job writes to. A backup or an image pull on the same disk is a classic cause of elections at the same hour every day.',
        'Alert on the number of leader changes and on the flush time, not only on "a member is down".',
        'Raise the election timeout for a slow **network**. For a slow disk it only hides the symptom.',
        'Keep the data small. These stores are for configuration, membership, locks and leader election: Kubernetes keeps its objects in etcd, Consul its service catalog. Orders and images belong elsewhere.',
        'Consensus is not a backup. A wrong `delete` is replicated to all members within milliseconds, so take `etcdctl snapshot save` regularly and try a restore.',
      ],
    },
  ],
  check: [
    {
      question: 'A group grows from three to four members. What changes?',
      options: ['It now tolerates two failures', 'Reads get slower, writes get faster', 'A majority is now three, so it still tolerates only one failure', 'Nothing, because the fourth member does not vote'],
      answer: 2,
      explanation: 'Four members need three votes, three need two. In both cases one may fail. The fourth adds cost and one more thing that can break.',
    },
    {
      question: 'A leader of term 4 has copied an entry of term 2 to three of five members. May it tell the client that the write is safe?',
      options: ['Not yet: first an entry of term 4 must reach a majority', 'Yes, because three of five are a majority', 'Yes, but only after all five have it', 'No, entries of old terms must be deleted'],
      answer: 0,
      explanation: 'A member with an entry of term 3 could still win an election and overwrite it. Once an entry of the current term is on a majority, nobody without it can win, and all entries before it are committed as well.',
    },
    {
      question: 'What does ReadIndex protect against?',
      options: ['A client that reads too often', 'A follower with a full disk', 'Two candidates in the same term', 'A leader that was replaced and has not noticed'],
      answer: 3,
      explanation: 'Before it answers, the leader confirms with a majority that it still leads. A replaced leader gets no such confirmation and cannot return an old value.',
    },
    {
      question: 'One of three etcd members has died for good. What is the safest order?',
      options: ['Add the new member, then remove the dead one', 'Remove the dead member, then add the new one as a learner and promote it', 'Restore all three from a snapshot', 'Raise the election timeout, then add two members'],
      answer: 1,
      explanation: 'After the removal the group has two members and needs both. Adding first would mean four members and a majority of three, with only two alive. A mistake in the new member would then block the group.',
    },
  ],
};
