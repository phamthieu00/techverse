import { L, same, type LocalizedText } from '@techverse/i18n';
import type { StatePanel, TraceLink, TraceNode } from '@techverse/lab-engine';

/**
 * A Raft group small enough to step by hand: terms, votes, logs and commit
 * indexes of any number of members. Messages are method calls; the caller
 * decides who is up and who hears whom.
 *
 * `rule` is the commit rule of the leader. Raft counts copies only for
 * entries of the leader's own term. `any-term` leaves that restriction out,
 * to show what it prevents (Figure 8 of the Raft paper).
 */

export type MemberId = 's1' | 's2' | 's3' | 's4' | 's5';
export const IDS: MemberId[] = ['s1', 's2', 's3', 's4', 's5'];
export type CommitRule = 'current-term' | 'any-term';

export interface Entry {
  term: number;
  command: string;
}

export interface Member {
  id: MemberId;
  up: boolean;
  role: 'leader' | 'candidate' | 'follower';
  term: number;
  votedFor?: MemberId;
  /** `log[0]` is entry 1. */
  log: Entry[];
  commit: number;
}

export const majorityOf = (members: number): number => Math.floor(members / 2) + 1;

/** True if a candidate's log is at least as up to date as the voter's: later last term, or same term and not shorter. */
export function upToDate(candidate: Entry[], voter: Entry[]): boolean {
  const a = candidate.at(-1)?.term ?? 0;
  const b = voter.at(-1)?.term ?? 0;
  return a !== b ? a > b : candidate.length >= voter.length;
}

export class Raft {
  readonly members: Record<MemberId, Member>;

  constructor(
    private readonly rule: CommitRule = 'current-term',
    log: Entry[] = [{ term: 1, command: 'price=8' }],
  ) {
    const member = (id: MemberId): Member => ({ id, up: true, role: 'follower', term: 1, log: [...log], commit: log.length });
    this.members = { s1: member('s1'), s2: member('s2'), s3: member('s3'), s4: member('s4'), s5: member('s5') };
  }

  crash(id: MemberId): void {
    this.members[id].up = false;
    this.members[id].role = 'follower';
  }

  /** Term, vote and log were on disk; the role was not. */
  restart(id: MemberId): void {
    this.members[id].up = true;
  }

  /** Starts a new term and asks `asked` for their votes. Several candidates of one term call this with the same `term`. */
  campaign(id: MemberId, asked: MemberId[] = IDS, term = this.members[id].term + 1): { term: number; votes: MemberId[]; won: boolean } {
    const candidate = this.members[id];
    Object.assign(candidate, { term, role: 'candidate', votedFor: id });
    const votes: MemberId[] = [id];
    for (const other of asked) {
      const voter = this.members[other];
      if (other === id || !voter.up || voter.term > term) continue;
      if (voter.term < term) {
        Object.assign(voter, { term, role: 'follower' });
        delete voter.votedFor;
      }
      if (voter.votedFor === undefined && upToDate(candidate.log, voter.log)) {
        voter.votedFor = id;
        votes.push(other);
      }
    }
    const won = votes.length >= majorityOf(IDS.length);
    if (won) candidate.role = 'leader';
    return { term, votes, won };
  }

  append(leader: MemberId, command: string): number {
    const member = this.members[leader];
    member.log.push({ term: member.term, command });
    return member.log.length;
  }

  /** AppendEntries up to entry `upTo`, backing up until both logs agree. Returns the entries the follower had to drop. */
  replicate(leader: MemberId, to: MemberId, upTo = this.members[leader].log.length): Entry[] {
    const from = this.members[leader];
    const follower = this.members[to];
    if (!follower.up || follower.term > from.term) return [];
    Object.assign(follower, { term: from.term, role: 'follower' });
    let match = 0;
    while (match < upTo && match < follower.log.length && follower.log[match]?.term === from.log[match]?.term) match += 1;
    const dropped = match < upTo ? follower.log.slice(match) : [];
    if (match < upTo) follower.log = from.log.slice(0, upTo);
    follower.commit = Math.max(follower.commit, Math.min(from.commit, upTo));
    return dropped;
  }

  copies(leader: MemberId, index: number): number {
    const entry = this.members[leader].log[index - 1];
    return IDS.filter((id) => {
      const own = this.members[id].log[index - 1];
      return own?.term === entry?.term && own?.command === entry?.command;
    }).length;
  }

  /** The leader raises its commit index as far as the rule allows. */
  advance(leader: MemberId): number {
    const member = this.members[leader];
    for (let index = member.log.length; index > member.commit; index -= 1) {
      const current = member.log[index - 1]?.term === member.term;
      if (this.copies(leader, index) >= majorityOf(IDS.length) && (this.rule === 'any-term' || current)) member.commit = index;
    }
    return member.commit;
  }
}

/** One row per member: role, term and log, with the committed part in brackets. */
export function logsPanel(raft: Raft): StatePanel {
  return {
    id: 'logs',
    title: L('Logs, entry as command (term); committed ones in brackets', 'Log, mỗi entry là lệnh (term); phần đã commit trong ngoặc vuông'),
    columns: ['', L('role', 'vai trò'), 'term', 'log'],
    rows: IDS.map((id) => {
      const member = raft.members[id];
      const log = member.log.map((entry, index) => (index < member.commit ? `[${entry.command} (${entry.term})]` : `${entry.command} (${entry.term})`)).join('  ');
      return [id, member.up ? member.role : 'down', String(member.term), log];
    }),
  };
}

const position: Record<MemberId, { x: number; y: number }> = { s1: { x: 300, y: 0 }, s2: { x: 540, y: 120 }, s3: { x: 460, y: 320 }, s4: { x: 140, y: 320 }, s5: { x: 60, y: 120 } };
export const RAFT_NODES: TraceNode[] = [{ id: 'client', kind: 'client', label: L('Client', 'Client'), caption: 'orders-app', position: { x: 800, y: 0 } }, ...IDS.map((id): TraceNode => ({ id, kind: 'database', label: same(id), caption: L('member of the group', 'thành viên của nhóm'), position: position[id] }))];
export const RAFT_LINKS: TraceLink[] = [
  ...IDS.flatMap((a, i) => IDS.slice(i + 1).map((b): TraceLink => ({ id: `${a}-${b}`, a, b }))),
  ...IDS.map((id): TraceLink => ({ id: `client-${id}`, a: 'client', b: id, logical: true })),
];
export const RAFT_LANES = ['client', ...IDS];

export const list = (ids: MemberId[]): LocalizedText => same(ids.join(', '));
