import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { cloneRepo, commitChange, createStore, fetch, getCommit, head, isAncestor, merge, mergeBase, newRepo, push, rebase } from './git';
import { content } from './index';

const ID = 'devops.git-forge';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(config: Record<string, unknown>) {
  const found = unit('integrate-and-push');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const defaults = Object.fromEntries(lab.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = lab.simulate(merged);
  return { trace, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

describe('git model', () => {
  test('push only fast-forwards unless forced, and the lease compares against origin/main', () => {
    const store = createStore();
    const origin = newRepo('origin');
    commitChange(store, origin, 'init', 'a', { f: ['1', '2'] });
    const you = cloneRepo(store, origin, 'you');
    const other = cloneRepo(store, origin, 'other');
    commitChange(store, other, 'theirs', 'b', { f: ['1', 'B'] });
    expect(push(store, other, origin, 'plain').status).toBe('fast-forward');

    commitChange(store, you, 'ours', 'a', { g: ['x'] });
    expect(push(store, you, origin, 'plain').status).toBe('fetch-first');
    expect(push(store, you, origin, 'force-with-lease').status).toBe('stale-info');
    fetch(store, you, origin);
    expect(push(store, you, origin, 'plain').status).toBe('non-fast-forward');

    const rebased = rebase(store, you, 'origin/main');
    expect(rebased.kind).toBe('rebased');
    expect(rebased.rewritten[0]?.[0]).not.toBe(rebased.rewritten[0]?.[1]);
    expect(push(store, you, origin, 'plain').status).toBe('fast-forward');
    expect(getCommit(store, head(origin)).files).toEqual({ f: ['1', 'B'], g: ['x'] });
  });

  test('merge base, fast-forward, three-way merge and conflicts', () => {
    const store = createStore();
    const repo = newRepo('r');
    const base = commitChange(store, repo, 'base', 'a', { f: ['1', '2', '3'] });
    repo.refs.side = base.sha;
    commitChange(store, repo, 'main edits line 1', 'a', { f: ['A', '2', '3'] });
    repo.refs.main2 = head(repo);
    repo.branch = 'side';
    const side = commitChange(store, repo, 'side edits line 3', 'a', { f: ['1', '2', 'C'] });
    repo.branch = 'main';
    expect(mergeBase(store, head(repo), side.sha)).toBe(base.sha);
    const clean = merge(store, repo, 'side', { author: 'a' });
    expect(clean.kind).toBe('merge');
    expect(getCommit(store, head(repo)).files.f).toEqual(['A', '2', 'C']);
    expect(getCommit(store, head(repo)).parents).toHaveLength(2);

    repo.branch = 'side';
    commitChange(store, repo, 'side edits line 1', 'a', { f: ['Z', '2', 'C'] });
    repo.branch = 'main';
    expect(merge(store, repo, 'side', { author: 'a' })).toMatchObject({ kind: 'conflict', conflicts: ['f'] });
    expect(isAncestor(store, base.sha, head(repo))).toBe(true);
  });
});

describe('git forge', () => {
  test('merge paths: fast-forward, two-parent merge, conflict', () => {
    const viz = unit('merge-paths');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(results['fast-forward']?.outcome).toMatchObject({ ok: true, code: 'fast-forward' });
    expect(results['three-way']?.facts).toMatchObject({ kind: 'merge', parents: 2 });
    expect(results.conflict?.outcome).toMatchObject({ ok: false, code: 'conflict' });
    expect(results.conflict?.facts?.conflicts).toBe('src/config.ts');
  });

  test('integrate lab: fetch + rebase + push is the way; every shortcut fails a check', () => {
    expect(run({}).checks).toEqual({ 'yours-on-origin': false, 'teammate-kept': true, linear: false });
    expect(run({}).trace.facts?.pushStatus).toBe('fetch-first');

    const intended = run({ fetch: true, integrate: 'rebase', push: 'plain' });
    expect(intended.checks).toEqual({ 'yours-on-origin': true, 'teammate-kept': true, linear: true });
    expect(intended.trace.outcome.ok).toBe(true);
    expect(intended.trace.facts?.rewritten).toBe(2);

    expect(run({ push: 'force' }).checks).toMatchObject({ 'yours-on-origin': true, 'teammate-kept': false });
    expect(run({ push: 'force-with-lease' }).trace.facts?.pushStatus).toBe('stale-info');
    // A fresh fetch makes the lease pass, so it no longer protects Minh's commit.
    expect(run({ fetch: true, push: 'force-with-lease' }).checks).toMatchObject({ 'teammate-kept': false });
    expect(run({ fetch: true, integrate: 'merge' }).checks).toEqual({ 'yours-on-origin': true, 'teammate-kept': true, linear: false });
    expect(run({ fetch: true, integrate: 'ff-only' }).trace.facts).toMatchObject({ integrate: 'not-possible', pushStatus: 'non-fast-forward' });
    expect(run({ integrate: 'rebase' }).trace.facts).toMatchObject({ integrate: 'up-to-date', pushStatus: 'fetch-first' });
  });

  test('vanished commit: only cherry-picking from the reflog restores both changes', () => {
    const found = unit('vanished-commit');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome.code).toBe('vat-missing');

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ pull: false, revert: false, 'reset-force': false, 'cherry-pick': true, rerun: false });
    expect(challenge.attempt('reset-force').trace.outcome.code).toBe('delivery-missing');
    expect(challenge.attempt('revert').trace.outcome.code).toBe('both-missing');

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('reflog')).toMatch(/HEAD@\{1\}: commit: feat: add VAT to invoices/);
    expect(output('reflog-origin')).toContain('fetch: forced-update');
    expect(output('status')).toContain("Your branch is up to date with 'origin/main'.");
    expect(output('contains').split('\n')).toHaveLength(1);
    expect(output('grep')).toContain('exit status 1');
  });
});
