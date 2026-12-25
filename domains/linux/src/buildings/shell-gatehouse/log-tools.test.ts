import { describe, expect, test } from 'vitest';
import { defaultLabConfig, type LabConfig } from '@techverse/lab-engine';
import { content } from './index';
import { commandLine, EXTRACTS, FILTERS, GROUPS, logLab, ORDERS, TAKES } from './log-lab';
import { quietReport, TRUTH } from './report-challenge';
import { countScenario, xargsScenario } from './stream-scenarios';
import { awkNumber, field, serverErrorsByPath, sortNumericReverse, uniqCount, xargsNul, xargsWords } from './textkit';

describe('text kit', () => {
  test('fields, numbers and counting behave like the real tools', () => {
    expect(field('  a  b\tc ', 3)).toBe('c');
    expect(awkNumber('HTTP/1.1"')).toBe(0);
    expect(awkNumber('200abc')).toBe(200);
    expect(uniqCount(['a', 'a', 'b', 'a'])).toEqual(['      2 a', '      1 b', '      1 a']);
    expect(sortNumericReverse(['9 a', '10 b', '9 c'])).toEqual(['10 b', '9 c', '9 a']);
  });

  test('xargs splits at blanks unless -0', () => {
    expect(xargsWords('./old report.log\n')).toEqual(['./old', 'report.log']);
    expect(xargsNul('./old report.log\0')).toEqual(['./old report.log']);
  });

  test('the lesson quotes the real answer of the shop log', () => {
    expect(serverErrorsByPath().slice(0, 3)).toEqual([{ path: '/api/checkout', count: 22 }, { path: '/api/search', count: 15 }, { path: '/api/cart', count: 9 }]);
  });
});

describe('data-through-pipes', () => {
  test('sort decides whether the count is right; xargs deletes the wrong file', () => {
    expect(countScenario(true).facts).toMatchObject({ groups: 2, distinct: 2, top: '3 203.0.113.9' });
    expect(countScenario(false).facts).toMatchObject({ groups: 5, distinct: 2 });
    expect(countScenario(false).outcome.ok).toBe(false);
    expect(xargsScenario().facts).toEqual({ lost: 'report.log', left: 'invoice.csv' });
  });
});

describe('ask-the-access-log lab', () => {
  const run = (config: Partial<LabConfig>) => {
    const merged = { ...defaultLabConfig(logLab), ...config } as LabConfig;
    const trace = logLab.simulate(merged);
    return { trace, checks: Object.fromEntries(logLab.evaluate(trace, merged).map((check) => [check.id, check.passed])) };
  };
  const good = { filter: 'anchored', extract: 'path-only', group: 'sort-uniq', order: 'rn', take: 'head' };

  test('the default prints a wrong answer', () => {
    const { trace, checks } = run({});
    expect(trace.outcome.code).toBe('wrong-answer');
    expect(Object.values(checks).some((passed) => !passed)).toBe(true);
    expect(trace.facts).toMatchObject({ falseHits: 30 });
  });

  test('only a status match, a bare path, sort | uniq -c, sort -rn and head pass', () => {
    const passing: string[] = [];
    for (const filter of Object.keys(FILTERS)) for (const extract of Object.keys(EXTRACTS)) for (const group of Object.keys(GROUPS)) for (const order of Object.keys(ORDERS)) for (const take of Object.keys(TAKES)) {
      const { trace, checks } = run({ filter, extract, group, order, take });
      const all = Object.values(checks).every(Boolean);
      expect(all).toBe(trace.outcome.ok);
      if (all) passing.push([filter, extract, group, order, take].join(' '));
    }
    expect(passing).toEqual(['anchored path-only sort-uniq rn head', 'field path-only sort-uniq rn head']);
    expect(commandLine(good)).toBe(`grep -E '" 5[0-9]{2} ' /var/log/nginx/access.log | awk '{print $7}' | cut -d'?' -f1 | sort | uniq -c | sort -rn | head -n 3`);
  });

  test('each trap fails its own check', () => {
    expect(run({ ...good, filter: 'grep50x' }).trace.facts).toMatchObject({ falseHits: 40, missed: 0 });
    expect(run({ ...good, extract: 'path' }).checks).toMatchObject({ 'only-5xx': true, paths: false });
    expect(run({ ...good, group: 'uniq' }).checks).toMatchObject({ 'only-5xx': true, counts: false });
    expect(run({ ...good, order: 'n', take: 'tail' }).checks).toEqual({ 'only-5xx': true, 'all-5xx': true, paths: true, counts: true, order: false });
  });
});

describe('quietly-wrong-report challenge', () => {
  const output = (id: string) => String(quietReport.diagnostics.find((diagnostic) => diagnostic.id === id)?.run());

  test('the report merges two partners and bills them for status codes', () => {
    expect(quietReport.symptom().facts).toMatchObject({ wrongPartners: 2 });
    expect(output('report')).toMatch(/^Blue\t\d{5}$/m);
    expect(output('report')).toContain('status 0');
    expect(output('ninth')).toContain('57 HTTP/1.1"');
    const [, control, , reported] = output('control').split('\n');
    expect(Number(control)).toBe([...TRUTH.values()].reduce((a, b) => a + b, 0));
    expect(Number(reported)).toBeLessThan(Number(control));
    expect(output('sample').split('\n')).toHaveLength(5);
  });

  test('only splitting on the quotes reconciles every partner', () => {
    expect(Object.fromEntries(quietReport.fixes.map((fix) => [fix.id, quietReport.attempt(fix.id).solved]))).toEqual({ locale: false, 'from-the-end': false, guard: false, json: false, quotes: true });
    expect(quietReport.attempt('guard').trace.facts).toMatchObject({ wrongPartners: 2 });
  });

  test('the units are wired', () => {
    for (const slug of ['log-tools', 'data-through-pipes', 'ask-the-access-log', 'quietly-wrong-report']) expect(content.units[`linux.shell-gatehouse.${slug}`]).toBeDefined();
  });
});
