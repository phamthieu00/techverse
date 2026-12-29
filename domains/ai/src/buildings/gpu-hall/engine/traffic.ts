import type { Daemon, Machine } from './machine';
import { readyServers } from './programs';
import { rerankerOf } from './reranker';

/** The customers of a shop: a number of chats that go on at the same time, and searches in between. */

export interface Pace {
  chats: number;
  prompt: number;
  answer: number;
  /** A search every so many milliseconds, with so many documents to sort. */
  searchEvery: number;
  documents: number;
}

export interface Tally {
  chats: { done: number; lost: number; peak: number };
  searches: { ms: number[]; failed: number; retries: number };
}

const fresh = (): Tally => ({ chats: { done: 0, lost: 0, peak: 0 }, searches: { ms: [], failed: 0, retries: 0 } });

export class Traffic implements Daemon {
  private readonly machine: Machine;
  private readonly pace: (now: number) => Pace;
  /** Takes the place of the ordinary pace while a recording is played. */
  recording: Pace | null = null;
  tally: Tally = fresh();
  private flying = 0;
  private nextSearch = 0;

  constructor(machine: Machine, pace: (now: number) => Pace) {
    this.machine = machine;
    this.pace = pace;
    machine.daemons.add(this);
  }

  /** Begins to count from zero. */
  reset(): void {
    this.tally = fresh();
  }

  tick(now: number): void {
    const pace = this.recording ?? this.pace(now);
    const { tally } = this;
    const [server] = readyServers(this.machine);
    while (server && this.flying < pace.chats && server.state === 'ready') {
      this.flying++;
      server.submit({ prompt: pace.prompt, output: pace.answer }, now, (result) => {
        this.flying--;
        if (result) tally.chats.done++;
        else tally.chats.lost++;
      });
    }
    if (server?.engine) tally.chats.peak = Math.max(tally.chats.peak, server.engine.running.length);
    this.nextSearch = Math.max(this.nextSearch, now - pace.searchEvery);
    for (; this.nextSearch <= now; this.nextSearch += pace.searchEvery) {
      const reranker = rerankerOf(this.machine);
      if (!reranker) {
        tally.searches.failed++;
        continue;
      }
      const { ms, ok, retries } = reranker.rank(pace.documents, this.nextSearch);
      tally.searches.ms.push(ms);
      tally.searches.retries += retries;
      if (!ok) tally.searches.failed++;
    }
  }
}
