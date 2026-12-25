import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { commitChange, createStore, getCommit, head, newRepo, revert, switchBranch, merge } from './git';
import { lostRemerge } from './lost-remerge';
import { mergeDayLab } from './merge-day-lab';
import { simulateDay, testMerge } from './team';
import { mergeQueue, staleGreen, upToDate } from './team-scenarios';

function run(config: LabConfig) {
  const merged = { ...defaultLabConfig(mergeDayLab), ...config };
  const trace = mergeDayLab.simulate(merged);
  return { trace, checks: Object.fromEntries(mergeDayLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}
const passes = (config: LabConfig) => Object.values(run(config).checks).every(Boolean);

describe('working as a team', () => {
  test('a clean merge can still fail to compile', () => {
    const store = createStore();
    const repo = newRepo('r');
    commitChange(store, repo, 'base', 'a', { 'src/tax.ts': ['export function vatLine() {'] });
    switchBranch(repo, 'caller', true);
    const caller = commitChange(store, repo, 'caller', 'a', { 'src/new.ts': ["import { vatLine } from './tax';"] });
    switchBranch(repo, 'main');
    expect(testMerge(store, head(repo), caller.sha).errors).toEqual([]);
    commitChange(store, repo, 'rename', 'a', { 'src/tax.ts': ['export function taxFor() {'] });
    const result = testMerge(store, head(repo), caller.sha);
    expect(result.conflicts).toEqual([]);
    expect(result.errors).toEqual([`src/new.ts(1,10): error TS2305: Module '"./tax"' has no exported member 'vatLine'.`]);
  });

  test('reverting a merge needs a mainline, and a revert of a revert is a reapply', () => {
    const store = createStore();
    const repo = newRepo('r');
    commitChange(store, repo, 'base', 'a', { f: ['1'] });
    switchBranch(repo, 'side', true);
    commitChange(store, repo, 'side', 'a', { g: ['2'] });
    switchBranch(repo, 'main');
    commitChange(store, repo, 'main', 'a', { f: ['A'] });
    merge(store, repo, 'side', { author: 'a' });
    expect(revert(store, repo, head(repo), 'a')).toMatchObject({ ok: false, output: expect.stringContaining('is a merge but no -m option was given') });
    revert(store, repo, head(repo), 'a', 1);
    expect(getCommit(store, head(repo)).files).toEqual({ f: ['A'] });
    revert(store, repo, head(repo), 'a');
    expect(getCommit(store, head(repo))).toMatchObject({ message: 'Reapply "Merge branch \'side\'"', files: { f: ['A'], g: ['2'] } });
  });

  test('only the stale green check lets main turn red', () => {
    expect(staleGreen().outcome).toMatchObject({ ok: false, code: 'main-red' });
    expect(staleGreen().facts).toMatchObject({ conflicts: 0, errors: 1 });
    expect(upToDate().outcome.ok).toBe(true);
    expect(mergeQueue().outcome.ok).toBe(true);
  });

  test('merge policy lab: the default fails, a queue with the slow suite behind it passes', () => {
    expect(passes({})).toBe(false);
    expect(run({}).trace.outcome.code).toBe('main-red');
    expect(run({ size: '100', checks: 'split', gate: 'queue', concurrency: 3, method: 'squash' }).trace.outcome).toMatchObject({ ok: true, code: 'healthy' });
    expect(passes({ size: '200', checks: 'split', gate: 'queue', concurrency: 2, method: 'merge' })).toBe(true);
    // Strict branches work too, as long as there are few enough merges.
    expect(run({ size: '200', checks: 'full', gate: 'up-to-date', method: 'squash' }).checks).toMatchObject({ green: true, wait: true, budget: false });
  });

  test('merge policy lab: tempting settings fail for their own reason', () => {
    const good = { size: '100', checks: 'split', gate: 'queue', concurrency: 3, method: 'squash' };
    expect(run({ ...good, concurrency: 1 }).checks.wait).toBe(false);
    expect(run({ ...good, concurrency: 10 }).checks.budget).toBe(false);
    expect(run({ ...good, checks: 'full' }).checks.budget).toBe(false);
    expect(run({ ...good, checks: 'quick' }).checks.green).toBe(false);
    expect(run({ ...good, method: 'rebase' }).checks.bisectable).toBe(false);
    expect(run({ ...good, size: '800' }).checks).toMatchObject({ green: true, small: false });
    expect(run({ ...good, gate: 'up-to-date' }).checks.green).toBe(false);
  });

  test('the queue wastes the groups behind a failure', () => {
    const wasted = (concurrency: number) => simulateDay({ gate: 'queue', checks: 'split', slices: 1, concurrency, method: 'squash' }).waves[0]?.wastedRuns;
    expect([wasted(3), wasted(8)]).toEqual([0, 5]);
  });

  test('lost remerge: only reverting the revert restores the feature', () => {
    expect(lostRemerge.symptom().outcome.code).toBe('vat-missing');
    expect(Object.fromEntries(lostRemerge.fixes.map((fix) => [fix.id, lostRemerge.attempt(fix.id).trace.outcome.code]))).toEqual({
      'merge-again': 'vat-missing',
      rebase: 'vat-missing',
      'cherry-pick': 'vat-missing',
      reset: 'work-lost',
      reapply: 'feature-live',
    });
    const output = (id: string) => String(lostRemerge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('range')).toContain('(no output)');
    expect(output('second')).toContain('src/delivery.ts');
    expect(output('second')).not.toContain('src/invoice.ts');
    expect(output('base')).toContain('feat: print the VAT line on invoices');
    expect(output('grep')).not.toContain('main:src');
    expect(output('undo')).toContain('src/invoice.ts');
  });
});
