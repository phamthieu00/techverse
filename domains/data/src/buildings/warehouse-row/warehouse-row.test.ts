import { describe, expect, test } from 'vitest';
import type { UnitContent } from '@techverse/domain-contracts';
import type { LabDefinition } from '@techverse/lab-engine';
import { report as nightReport, runNights, truth as nightTruth } from './late-customer-challenge';
import { content } from './index';
import { BOOKED, buildDim, loadFact, report, truthReport } from './warehouse';

const ID = 'data.warehouse-row';

function unit(name: string): UnitContent {
  const found = content.units[`${ID}.${name}`];
  if (!found) throw new Error(`missing unit ${name}`);
  return found;
}

function run(definition: LabDefinition, config: Record<string, string>) {
  const defaults = Object.fromEntries(definition.params.map((param) => [param.id, param.default]));
  const merged = { ...defaults, ...config } as Parameters<LabDefinition['simulate']>[0];
  const trace = definition.simulate(merged);
  return { trace, facts: trace.facts ?? {}, checks: Object.fromEntries(definition.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
}

const cities = (rows: ReturnType<typeof report>) => rows.map((row) => [row.month ?? null, row['d.city'], row.revenue]);

describe('warehouse row', () => {
  test('the model: history from the CRM, and what each design reports', () => {
    expect(BOOKED).toBe(1905000);
    expect(cities(truthReport())).toEqual([
      ['2026-02', 'Hà Nội', 250000],
      ['2026-02', 'Đà Nẵng', 75000],
      ['2026-03', 'Hà Nội', 490000],
      ['2026-03', 'TP.HCM', 1090000],
    ]);
    const type1 = buildDim('type1');
    expect(cities(report(loadFact(type1, 'natural', 'between'), type1, 'natural'))).toEqual([
      ['2026-02', 'TP.HCM', 250000],
      ['2026-02', 'Đà Nẵng', 75000],
      ['2026-03', 'Hà Nội', 310000],
      ['2026-03', 'TP.HCM', 1270000],
    ]);
    const type2 = buildDim('type2');
    expect(type2).toHaveLength(6);
    expect(loadFact(type2, 'point-in-time', 'between')).toHaveLength(8);
    expect(loadFact(type2, 'point-in-time', 'half-open')).toHaveLength(7);
  });

  test('visualization: type 2 keeps history, type 1 rewrites February, and on_hand is semi-additive', () => {
    const viz = unit('customer-history');
    if (viz.kind !== 'visualization') throw new Error('not a visualization');
    const traces = Object.fromEntries(viz.scenarios.map((scenario) => [scenario.id, scenario.build()]));
    expect(traces['scd-type-2'].outcome).toMatchObject({ ok: true, code: 'history-kept' });
    expect(traces['scd-type-2'].facts).toEqual({ dimRows: 6, factRows: 7, total: 1905000, newSk: 6 });
    expect(traces['scd-type-1'].outcome).toMatchObject({ ok: false, code: 'history-rewritten' });
    expect(traces['scd-type-1'].facts).toMatchObject({ publishedHanoi: 250000, rerunHanoi: 0, dimRows: 5 });
    expect(traces.measures.facts).toEqual({ summedHanoi: 8340, closing: 2070, avgOfRatios: 86.4, ratioOfSums: 95.9 });
  });

  test('lab: only type 2 + point-in-time surrogate key + half-open interval reconciles', () => {
    const found = unit('point-in-time-lab');
    if (found.kind !== 'lab') throw new Error('not a lab');
    const lab = found.lab;
    const byDefault = run(lab, {});
    expect(byDefault.trace.outcome.ok).toBe(false);
    expect(byDefault.checks).toEqual({ once: true, february: false, march: false });

    const passing: string[] = [];
    for (const scd of ['type1', 'type2']) {
      for (const key of ['natural', 'current', 'point-in-time']) {
        for (const boundary of ['between', 'half-open']) {
          const result = run(lab, { scd, key, boundary });
          const all = Object.values(result.checks).every(Boolean);
          expect(all, `${scd}/${key}/${boundary}`).toBe(result.trace.outcome.ok);
          if (all) passing.push(`${scd}/${key}/${boundary}`);
        }
      }
    }
    expect(passing).toEqual(['type2/point-in-time/half-open']);
    expect(run(lab, { scd: 'type2', key: 'natural' }).facts).toMatchObject({ total: 2585000, factRows: 7 });
    expect(run(lab, { scd: 'type2', key: 'current' }).checks).toEqual({ once: true, february: false, march: false });
    expect(run(lab, { scd: 'type2', key: 'point-in-time', boundary: 'between' }).checks).toEqual({ once: false, february: true, march: false });
  });

  test('challenge: late customers are dropped; only an inferred member filled in place reconciles', () => {
    const found = unit('late-customers');
    if (found.kind !== 'challenge') throw new Error('not a challenge');
    const challenge = found.challenge;
    expect(challenge.symptom().facts).toMatchObject({ shown: 700000, ledger: 1990000, factRows: 3 });
    expect(nightTruth().map((row) => [row['d.city'], row.orders, row.revenue])).toEqual([
      ['Cần Thơ', 1, 680000],
      ['Hà Nội', 1, 150000],
      ['Hải Phòng', 2, 610000],
      ['TP.HCM', 2, 550000],
    ]);
    expect(nightReport(runNights('reschedule')).map((row) => row['d.city'])).toEqual(['Hà Nội', 'Hải Phòng', 'TP.HCM']);
    expect(nightReport(runNights('null-key')).reduce((sum, row) => sum + Number(row.revenue), 0)).toBe(700000);
    expect(nightReport(runNights('unknown-member')).find((row) => row['d.city'] === 'Unknown')?.revenue).toBe(1290000);
    expect(nightReport(runNights('inferred-new-version')).find((row) => row['d.city'] === 'Unknown')?.revenue).toBe(1290000);

    const solved = Object.fromEntries(challenge.fixes.map((fix) => [fix.id, challenge.attempt(fix.id).solved]));
    expect(solved).toEqual({ reschedule: false, 'null-key': false, 'unknown-member': false, 'inferred-new-version': false, 'inferred-update': true });

    const output = (id: string) => String(challenge.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());
    expect(output('dashboard')).toContain('(2 rows)');
    expect(output('app')).toMatch(/6 \| 1990000/);
    expect(output('missing')).toMatch(/202 \|\s+6 \| 520000/);
    expect(output('missing')).toContain('(3 rows)');
    expect(output('dim')).toContain('2026-04-16 02:00:00');
    expect(output('jobs')).toMatch(/load_fact_orders\s+\| 2026-04-14 \| 2026-04-15 01:00:00 \|\s+6 \|\s+3/);
  });
});
