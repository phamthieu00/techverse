/**
 * The time of a live network. It only moves in `advance`, and nothing in it is
 * random, so the same actions at the same moments always give the same result.
 */

interface Timer {
  at: number;
  /** Timers for the same moment run in the order in which they were set. */
  turn: number;
  run: () => void;
}

const earlier = (left: Timer, right: Timer): boolean => left.at < right.at || (left.at === right.at && left.turn < right.turn);

export class Clock {
  now = 0;
  /** A binary heap: a network of a thousand machines keeps many thousands of timers. */
  private heap: Timer[] = [];
  private turns = 0;

  after(ms: number, run: () => void): void {
    const { heap } = this;
    const timer: Timer = { at: this.now + ms, turn: (this.turns += 1), run };
    let index = heap.length;
    heap.push(timer);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!earlier(timer, heap[parent])) break;
      heap[index] = heap[parent];
      index = parent;
    }
    heap[index] = timer;
  }

  advance(ms: number): void {
    const end = this.now + ms;
    while (this.heap.length > 0 && this.heap[0].at <= end) {
      const { at, run } = this.take();
      this.now = at;
      run();
    }
    this.now = end;
  }

  private take(): Timer {
    const { heap } = this;
    const first = heap[0];
    const last = heap.pop() as Timer;
    if (heap.length === 0) return first;
    let index = 0;
    for (;;) {
      let child = index * 2 + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && earlier(heap[child + 1], heap[child])) child += 1;
      if (!earlier(heap[child], last)) break;
      heap[index] = heap[child];
      index = child;
    }
    heap[index] = last;
    return first;
  }
}
