import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { EMAILS, extract, INVENTED_ORDER, runCache, shortHash, type Block, type PromptRequest } from './contract';
import { cacheLife, endedEarly, grammarMask } from './contract-scenarios';
import { extractionLab } from './extraction-lab';
import { tripledBillChallenge } from './tripled-bill';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(extractionLab), ...config };
  const trace = extractionLab.simulate(merged);
  return { trace, failed: extractionLab.evaluate(trace, merged).filter((check) => !check.passed).map((check) => check.id) };
}
const GOOD = { mode: 'constrained', missing: 'nullable', category: 'other', maxTokens: 400, onStop: 'branch', layout: 'stable-first' };

describe('prefix cache', () => {
  const block = (id: string, tokens: number): Block => ({ id, text: id, tokens });
  const request = (at: number, blocks: Block[]): PromptRequest => ({ at, blocks, breakpoints: [blocks.length - 2], ttl: '5m' });

  test('writes, reads, refreshes and expires', () => {
    const blocks = [block('system', 2_000), block('user', 100)];
    const usage = runCache([0, 200, 450, 900].map((at) => request(at, blocks)));
    expect(usage.map((u) => u.read)).toEqual([0, 2_000, 2_000, 0]);
    expect(usage[0]?.cost).toBe(2_600);
    expect(usage[1]?.cost).toBe(300);
  });

  test('a change in the first block loses the unchanged blocks behind it', () => {
    const tail = [block('manual', 5_000), block('user', 100)];
    const usage = runCache([request(0, [block('tools-a', 500), ...tail]), request(1, [block('tools-b', 500), ...tail])]);
    expect(usage[1]).toMatchObject({ read: 0, written: 5_500 });
  });

  test('short prefixes are not cached, and nothing complains', () => {
    const short = [block('system', 1_000), block('user', 100)];
    expect(runCache([request(0, short), request(1, short)]).map((u) => u.cost)).toEqual([1_100, 1_100]);
    expect(shortHash('a')).not.toBe(shortHash('b'));
  });
});

describe('output contract', () => {
  test('a required string invents a value, a nullable one says null', () => {
    const noOrder = EMAILS.find((email) => email.id === 'm2');
    if (!noOrder) throw new Error('missing email');
    const base = { mode: 'constrained', category: 'other', maxTokens: 400, onStop: 'branch' } as const;
    expect(extract(noOrder, { ...base, missing: 'required' }).value?.order).toBe(INVENTED_ORDER);
    expect(extract(noOrder, { ...base, missing: 'nullable' }).value?.order).toBeNull();
    expect(extract(noOrder, { ...base, missing: 'optional' }).value).not.toHaveProperty('order');
  });

  test('visualization: the mask, two early endings, and the life of a prefix', () => {
    expect(grammarMask().facts).toEqual({ freeStart: 'Here', requiredOrder: '"A-12345"', nullableOrder: 'null' });
    expect(endedEarly().outcome).toMatchObject({ ok: false, code: 'unparsed' });
    expect(endedEarly().facts).toEqual({ firstStop: 'max_tokens', secondStop: 'refusal', repairedStop: 'end' });
    expect(cacheLife().facts).toMatchObject({ secondRead: 7_000, editRead: 0, cost: 21_100 });
  });

  test('lab: the default fails, a contract with ways out passes, and the strictest one does not', () => {
    expect(run({}).failed).toEqual(expect.arrayContaining(['parses', 'honest', 'category']));
    expect(run(GOOD).failed).toEqual([]);
    expect(run(GOOD).trace.outcome.code).toBe('extracted');
    expect(run({ ...GOOD, missing: 'required', category: 'closed' }).failed).toEqual(['honest', 'category']);
    expect(run({ ...GOOD, missing: 'optional' }).failed).toEqual(['honest']);
    expect(run({ ...GOOD, mode: 'words' }).failed).toContain('parses');
    expect(run({ ...GOOD, onStop: 'retry' }).failed).toContain('parses');
    expect(run({ ...GOOD, maxTokens: 4_000 }).failed).toEqual(['cost']);
    expect(run({ ...GOOD, maxTokens: 100 }).failed).toEqual(['handover']);
    expect(run({ ...GOOD, layout: 'time-first' }).failed).toEqual(['cost']);
  });

  test('challenge: only a stable tool order makes the prefix repeat', () => {
    const challenge = tripledBillChallenge;
    expect(challenge.symptom().outcome.code).toBe('leaking');
    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ 'one-hour': false, 'more-breakpoints': false, 'move-date': false, 'cache-off': false, 'sort-tools': true });
    const cost = (id: string) => Number(challenge.attempt(id).trace.facts?.perRequest);
    expect(cost('one-hour')).toBeGreaterThan(cost('move-date'));
    expect(cost('cache-off')).toBeLessThan(cost('move-date'));
    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('diff')).toContain('same set of tools: yes');
    expect(output('usage')).toMatch(/assistant-18\s+500\s+9,500/);
  });
});
