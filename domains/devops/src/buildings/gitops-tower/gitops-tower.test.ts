import { describe, expect, test } from 'vitest';
import type { Lesson, UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { APP } from '../cluster-harbor/kube';
import { appDiff, appGet, applicationYaml, at, compare, deployment, envOf, reconcile, replicasOf, rollback, scaleTo, selfHealDelay, setLiveEnv, settle, tagOf } from './argo';
import { content } from './index';
import { lesson as en } from './lessons/pull-based-delivery.en';
import { lesson as vi } from './lessons/pull-based-delivery.vi';
import { IGNORES, policySettings, tugOfWar } from './policy-lab';
import { twoAxesScenario } from './scenarios';
import { checkoutApp, commitTo, dropPromo, initialFiles, install, newDeployRepo, PROMO, revisionOf, setTag } from './story';

const ID = 'devops.gitops-tower';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(config: Record<string, unknown>) {
  const found = unit('sync-policy');
  if (found.kind !== 'lab') throw new Error('not a lab');
  const lab: LabDefinition = found.lab;
  const defaults = Object.fromEntries(lab.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = lab.simulate(merged);
  return { trace, merged, checks: Object.fromEntries(lab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

/** checkout-prod at 1.7.4, synced to the only commit. */
function start(spec: Parameters<typeof checkoutApp>[1] = {}) {
  const deploy = newDeployRepo(initialFiles({ prodTag: '1.7.4', stagingTag: '1.7.4' }), 'checkout: 1.7.4', 'Mai', at(14, 9, 0));
  const first = revisionOf(deploy, 'prod');
  return { deploy, first, app: install(checkoutApp('prod', spec), first, at(14, 9, 2)) };
}

const FULL = { prune: true, selfHeal: true };

describe('argo model', () => {
  test('an overlay renders the base with its own namespace, tag and extra resources', () => {
    const { deploy, first } = start();
    expect(first.manifests.map((m) => `${m.kind}/${m.namespace}/${m.name}`)).toEqual([`Deployment/shop/${APP}`, `Service/shop/${APP}`, `Deployment/shop/${PROMO}`, `HorizontalPodAutoscaler/shop/${APP}`]);
    commitTo(deploy, 'staging: 1.8.0', 'ci-bot', at(15, 9, 0), setTag('staging', '1.8.0'));
    expect(tagOf(revisionOf(deploy, 'staging').manifests[0])).toBe('1.8.0');
    expect(replicasOf(revisionOf(deploy, 'staging').manifests[0])).toBe(1);
    expect(tagOf(revisionOf(deploy, 'prod').manifests[0])).toBe('1.7.4');
  });

  test('automated sync follows commits only; drift needs selfHeal', () => {
    const { app, first } = start({ automated: { prune: false, selfHeal: false } });
    setLiveEnv(app, APP, 'LOG_LEVEL', 'debug');
    settle(app);
    expect(appDiff(app, first)).toEqual([`===== apps/Deployment shop/${APP} ======`, '19c19', '<           value: debug', '---', '>           value: info']);
    expect(reconcile(app, first, at(15, 9, 0)).log).toMatch(/^Skipping auto-sync: most recent sync already to \[[0-9a-f]{40}\]$/);
    expect(envOf(deployment(app, APP), 'LOG_LEVEL')).toBe('debug');

    app.automated = FULL;
    const entries = app.history.length;
    expect(reconcile(app, first, at(15, 9, 5))).toMatchObject({ selfHeal: true });
    expect(envOf(deployment(app, APP), 'LOG_LEVEL')).toBe('info');
    // A self-heal sync is partial: it leaves no history entry.
    expect(app.history.length).toBe(entries);
    expect(app.events.at(-2)?.message).toMatch(/^Partial sync operation to /);
  });

  test('a deleted manifest keeps running until prune is on', () => {
    const { app, deploy } = start({ automated: { prune: false, selfHeal: true } });
    commitTo(deploy, 'remove the promo banner', 'Linh', at(15, 9, 0), dropPromo);
    const head = revisionOf(deploy, 'prod');
    expect(reconcile(app, head, at(15, 9, 1)).log).toBe('Skipping auto-sync: need to prune extra resources only but automated prune is disabled');
    expect(compare(app, head)).toMatchObject({ status: 'OutOfSync', health: 'Healthy' });
    app.automated = FULL;
    reconcile(app, head, at(15, 9, 5));
    expect(deployment(app, PROMO)).toBeUndefined();
    expect(appGet(app, head).join('\n')).toMatch(/promo-banner {2}Succeeded {2}Pruned +pruned/);
  });

  test('ignoreDifferences hides a field from the diff, RespectIgnoreDifferences also from the apply', () => {
    for (const [respectIgnore, replicas] of [[false, 3], [true, 8]] as const) {
      const { app, deploy, first } = start({ automated: FULL, ignore: ['/spec/replicas'], respectIgnore });
      scaleTo(app, APP, 8);
      expect(compare(app, first).status).toBe('Synced');
      commitTo(deploy, 'prod: 1.8.0', 'Linh', at(15, 9, 0), setTag('prod', '1.8.0'));
      reconcile(app, revisionOf(deploy, 'prod'), at(15, 9, 1));
      expect(tagOf(deployment(app, APP))).toBe('1.8.0');
      expect(replicasOf(deployment(app, APP))).toBe(replicas);
    }
  });

  test('a rollback is refused while automated sync is on, and undone when it comes back', () => {
    const { app, deploy, first } = start({ automated: FULL });
    commitTo(deploy, 'prod: 1.8.0', 'Linh', at(15, 9, 0), setTag('prod', '1.8.0'));
    const head = revisionOf(deploy, 'prod');
    reconcile(app, head, at(15, 9, 1));
    expect(rollback(app, first, at(15, 9, 5))).toMatchObject({ ok: false });
    app.automated = undefined;
    expect(rollback(app, first, at(15, 9, 6))).toMatchObject({ ok: true });
    expect(tagOf(deployment(app, APP))).toBe('1.7.4');
    expect(compare(app, head).status).toBe('OutOfSync');
    app.automated = FULL;
    reconcile(app, head, at(15, 9, 10));
    expect(tagOf(deployment(app, APP))).toBe('1.8.0');
  });

  test('self-heal backs off: at once, then 2, 6, 18, 54, 162 and at most 300 seconds', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(selfHealDelay)).toEqual([0, 2, 6, 18, 54, 162, 300, 300]);
    expect(tugOfWar(60)).toBe(4);
    expect(tugOfWar(20 * 60 - 30)).toBe(9);
  });
});

describe('gitops tower', () => {
  test('the samples in the lessons are what the model prints', () => {
    const code = (lesson: Lesson) => lesson.blocks.flatMap((block) => (block.type === 'code' ? [block.code] : []));
    const printed = twoAxesScenario().steps.flatMap((step) => step.state ?? []).flatMap((panel) => panel.rows.map((row) => String(Array.isArray(row) ? row[0] : '')));
    for (const lesson of [en, vi]) {
      expect(code(lesson)[0]).toBe(applicationYaml(checkoutApp('prod', { automated: FULL })));
      const sample = code(lesson)[1]?.split('\n').filter((line) => line !== '') ?? [];
      expect(sample.length).toBeGreaterThan(5);
      expect(sample.filter((line) => !printed.includes(line))).toEqual([]);
    }
  });

  test('scenarios: promotion, drift, two axes', () => {
    const viz = unit('sync-and-drift');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const results = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(results.pull).toMatchObject({ outcome: { ok: true, code: 'promoted' }, facts: { staging: '1.8.0', prod: '1.8.0' } });
    expect(results.drift).toMatchObject({ outcome: { ok: true, code: 'converged' }, facts: { promoGone: true, logLevel: 'info', sync: 'Synced' } });
    expect(results['two-axes']).toMatchObject({ outcome: { ok: true, code: 'reverted' }, facts: { refused: true, tag: '1.8.0', sync: 'Synced', health: 'Healthy' } });
  });

  test('sync policy lab: the defaults release, but do nothing else', () => {
    const defaults = run({});
    expect(defaults.trace.outcome.ok).toBe(false);
    expect(defaults.checks).toEqual({ released: true, pruned: false, reverted: false, 'hpa-kept': false, settled: false });
  });

  test('sync policy lab: exactly the intended combinations pass, out of all 96', () => {
    const flags = [true, false];
    let combinations = 0;
    let passing = 0;
    for (const automated of flags) for (const prune of flags) for (const selfHeal of flags) for (const replicasInGit of flags) for (const respect of flags) for (const ignore of IGNORES) {
      const { trace, merged, checks } = run({ automated, prune, selfHeal, replicasInGit, respect, ignore });
      const s = policySettings(merged);
      const oneOwner = s.replicasInGit ? s.ignore === '/spec/replicas' && s.respect : s.ignore !== '/spec';
      const expected = s.automated && s.prune && s.selfHeal && oneOwner;
      expect({ s, ok: trace.outcome.ok }).toEqual({ s, ok: expected });
      expect(Object.values(checks).every(Boolean)).toBe(expected);
      combinations += 1;
      if (expected) passing += 1;
    }
    expect([combinations, passing]).toEqual([96, 5]);
  });

  test('sync policy lab: each wrong choice breaks what it is about', () => {
    const GOOD = { automated: true, prune: true, selfHeal: true, replicasInGit: true, ignore: '/spec/replicas', respect: true };
    expect(run({ ...GOOD, prune: false }).checks).toEqual({ released: true, pruned: false, reverted: true, 'hpa-kept': true, settled: false });
    expect(run({ ...GOOD, selfHeal: false }).checks).toEqual({ released: true, pruned: true, reverted: false, 'hpa-kept': true, settled: false });
    // Ignored but not respected: the dashboard is green, and the replicas were cut twice, by the release and by self-heal.
    const half = run({ ...GOOD, respect: false });
    expect(half.checks).toEqual({ released: true, pruned: true, reverted: true, 'hpa-kept': false, settled: true });
    expect(half.trace.facts?.cuts).toBe(2);
    // Self-heal against the HPA: dozens of cuts over the day.
    expect(Number(run({ ...GOOD, ignore: 'none' }).trace.facts?.cuts)).toBeGreaterThan(40);
    // Ignoring all of /spec hides the release as well.
    expect(run({ ...GOOD, ignore: '/spec' }).checks).toMatchObject({ released: false, reverted: false, 'hpa-kept': true });
    // Without `automated` the other flags do nothing.
    expect(run({ ...GOOD, automated: false }).checks).toMatchObject({ released: false, pruned: false, reverted: false });
  });

  test('undone fix: only reverting the commit solves it', () => {
    const found = unit('undone-fix');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().outcome).toMatchObject({ ok: false, code: 'payments-down' });

    const attempts = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id)]));
    expect(Object.fromEntries(Object.entries(attempts).map(([id, attempt]) => [id, attempt.solved]))).toEqual({ undo: false, 'argocd-rollback': false, 'pause-rollback': false, 'ignore-env': false, revert: true });
    expect(attempts.undo?.trace.facts).toMatchObject({ paid: false, timeout: 300 });
    expect(attempts['argocd-rollback']?.trace.facts).toMatchObject({ paid: false, tag: '1.7.5', automated: true });
    expect(attempts['pause-rollback']?.trace.facts).toMatchObject({ paid: true, tag: '1.7.4', sync: 'OutOfSync', automated: false });
    // Green and working for an hour, then the next sync applies the ignored field after all.
    expect(attempts['ignore-env']?.trace.facts).toMatchObject({ paid: false, timeout: 300, sync: 'Synced' });
    expect(attempts['ignore-env']?.trace.steps.map((step) => step.title.en)).toContain('6 of 6 charges accepted');
    expect(attempts.revert?.trace.facts).toMatchObject({ paid: true, timeout: 3000, tag: '1.7.5', sync: 'Synced', automated: true });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('logs').match(/no response from provider within 300ms/g)?.length).toBe(6);
    expect(output('get')).toMatch(/Sync Status: +Synced to main/);
    expect(output('events').match(/Partial sync operation/g)?.length).toBe(2);
    expect(output('policy')).toContain('{"automated":{"prune":true,"selfHeal":true}}');
    expect(output('history')).toContain('2026-12-22 13:59:01 +0000 UTC');
    expect(output('git-log')).toMatch(/300 ms payment timeout for the load test\n\napps\/checkout\/base\/deployment\.yaml/);
    expect(output('diff')).toContain('<           value: "300"\n---\n>           value: "3000"');
  });
});
