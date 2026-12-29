import { describe, expect, it } from 'vitest';
import { traceProblems } from '@techverse/domain-contracts';
import type { Trace } from '@techverse/lab-engine';
import { cacheMiss, inTheCloud, onPremises } from './request-story';

const STORIES: [string, () => Trace][] = [['on-premises', onPremises], ['cloud', inTheCloud], ['cache miss', cacheMiss]];
const ms = (trace: Trace, fact: string) => Number(trace.facts?.[fact]);

describe.each(STORIES)('the story %s', (_name, build) => {
  const trace = build();

  it('can be played, ends well and is the same every time', () => {
    expect(traceProblems(trace)).toEqual([]);
    expect(trace.outcome.ok).toBe(true);
    expect(JSON.stringify(build())).toBe(JSON.stringify(trace));
  });

  it('keeps its cards apart, and its links away from other cards', () => {
    for (const a of trace.nodes) {
      for (const b of trace.nodes) {
        if (a.id < b.id) expect(Math.abs(a.position.x - b.position.x) >= 200 || Math.abs(a.position.y - b.position.y) >= 130, `${a.id} and ${b.id}`).toBe(true);
      }
    }
    const at = new Map(trace.nodes.map(({ id, position }) => [id, position]));
    for (const { id, a, b } of trace.links) {
      const from = at.get(a)!;
      const to = at.get(b)!;
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      for (const other of trace.nodes) {
        if (other.id === a || other.id === b) continue;
        const [x, y] = [other.position.x - from.x, other.position.y - from.y];
        const along = Math.min(1, Math.max(0, (x * dx + y * dy) / (dx * dx + dy * dy)));
        expect(Math.hypot(x - along * dx, y - along * dy), `${id} runs through ${other.id}`).toBeGreaterThan(60);
      }
    }
  });
});

describe('the three stories next to each other', () => {
  const [own, cloud, miss] = [onPremises(), inTheCloud(), cacheMiss()];

  it('needs longer for the page when the cache does not have it', () => {
    expect(ms(miss, 'pageMs')).toBeGreaterThan(ms(own, 'pageMs'));
  });

  it('visits every part that a request with an order meets', () => {
    for (const trace of [own, cloud]) {
      const seen = new Set(trace.steps.flatMap((step) => (step.kind === 'hop' ? [step.from, step.to] : [step.nodeId])));
      expect(trace.nodes.filter(({ id }) => !seen.has(id))).toEqual([]);
    }
  });

  it('takes about the same time on both sides', () => {
    expect(Math.abs(ms(own, 'pageMs') - ms(cloud, 'pageMs'))).toBeLessThan(15);
    expect(Math.abs(ms(own, 'orderMs') - ms(cloud, 'orderMs'))).toBeLessThan(25);
  });

  it('answers the customer before the slow work begins', () => {
    for (const trace of [own, cloud]) {
      const answer = trace.steps.findIndex((step) => step.kind === 'hop' && step.to === 'browser' && step.title.en.startsWith('201'));
      expect(answer).toBeGreaterThan(0);
      expect(trace.steps.findIndex((step) => step.kind === 'hop' && step.to === 'worker')).toBeGreaterThan(answer);
    }
  });
});
