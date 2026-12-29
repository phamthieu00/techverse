/** Events in the order of their time. Those at the same moment run in the order in which they were added. */
export interface Queue {
  add(at: number, run: (now: number) => void): void;
  /** Runs everything up to and including `end`, with whatever these events add on the way. */
  runTo(end: number): void;
}

interface Entry {
  at: number;
  order: number;
  run: (now: number) => void;
}

const before = (a: Entry, b: Entry) => a.at < b.at || (a.at === b.at && a.order < b.order);

/** A binary heap: adding and taking stay cheap with thousands of waiting events. */
export function createQueue(): Queue {
  const heap: Entry[] = [];
  let order = 0;

  const swap = (a: number, b: number) => {
    [heap[a], heap[b]] = [heap[b], heap[a]];
  };

  const takeFirst = (): Entry => {
    const top = heap[0];
    const last = heap.pop();
    if (last && heap.length > 0) {
      heap[0] = last;
      for (let i = 0, best = 0; ; i = best) {
        const left = 2 * i + 1;
        if (left < heap.length && before(heap[left], heap[best])) best = left;
        if (left + 1 < heap.length && before(heap[left + 1], heap[best])) best = left + 1;
        if (best === i) break;
        swap(i, best);
      }
    }
    return top;
  };

  return {
    add(at, run) {
      heap.push({ at, order: order++, run });
      for (let i = heap.length - 1; i > 0; ) {
        const parent = (i - 1) >> 1;
        if (!before(heap[i], heap[parent])) break;
        swap(i, parent);
        i = parent;
      }
    },
    runTo(end) {
      while (heap.length > 0 && heap[0].at <= end) {
        const entry = takeFirst();
        entry.run(entry.at);
      }
    },
  };
}
