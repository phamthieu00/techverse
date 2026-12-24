import type { Clock } from '../gitops-tower/argo';

/**
 * A small, deterministic model of the parts of Prometheus that Observability
 * Tower teaches: a store of samples, an evaluator for the subset of PromQL the
 * building uses, and the pending/firing life cycle of an alerting rule. The
 * expressions shown to the learner are parsed and evaluated here as written.
 * `rate()` extrapolation, counter resets, `histogram_quantile()` and the output
 * format of promtool follow the Prometheus 3.x source.
 *
 * Simplified: classic histograms only, one-to-one matching on all labels,
 * whole-second timestamps, no `offset`, `@`, `without` or `group_left`, and
 * every scrape and evaluation happens exactly on time.
 */

// --- Samples -------------------------------------------------------------------------------------

export type Labels = Readonly<Record<string, string>>;

export interface Series {
  name: string;
  labels: Labels;
  t: Clock[];
  v: number[];
  /** Running sum of what counter resets took away, up to each sample. */
  lost: number[];
  /** Staleness markers: from here on the series has no current value. */
  stale: Clock[];
}

/** Series by metric name. */
export type Tsdb = Map<string, Series[]>;

/** How long an instant query looks back for the latest sample. */
const LOOKBACK_S = 300;

/** 2026-12-01T00:00:00Z, where `Clock` starts, as a Unix timestamp. */
const CLOCK_EPOCH = 1_796_083_200;

export const unix = (clock: Clock) => CLOCK_EPOCH + clock;

function newSeries(name: string, labels: Labels): Series {
  return { name, labels, t: [], v: [], lost: [], stale: [] };
}

export function addSeries(db: Tsdb, name: string, labels: Labels): Series {
  const series = newSeries(name, labels);
  const known = db.get(name);
  if (known) known.push(series);
  else db.set(name, [series]);
  return series;
}

export function append(series: Series, t: Clock, v: number): void {
  const last = series.v.length - 1;
  const before = series.v[last];
  const lost = series.lost[last] ?? 0;
  series.t.push(t);
  series.v.push(v);
  // Any decrease is read as a restart from zero: what the counter had before it is added back.
  series.lost.push(before !== undefined && v < before ? lost + before : lost);
}

/** What Prometheus writes when a series is missing from a scrape, or the whole scrape fails. */
export function markStale(series: Series, t: Clock): void {
  if (series.t.length > 0) series.stale.push(t);
}

/** Index of the first element greater than `value`. */
function after(times: readonly Clock[], value: Clock): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((times[mid] ?? 0) > value) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function current(series: Series, now: Clock): number | undefined {
  const index = after(series.t, now) - 1;
  const t = series.t[index];
  if (t === undefined || t <= now - LOOKBACK_S) return undefined;
  const marker = series.stale[after(series.stale, now) - 1];
  return marker !== undefined && marker >= t ? undefined : series.v[index];
}

/**
 * `rate()` and `increase()`, as `extrapolatedRate` in promql/functions.go does
 * it: last minus first plus what resets lost, stretched to the edges of the
 * range when the samples come close to them. The range excludes its left edge,
 * and fewer than two samples give no result.
 */
function extrapolated(series: Series, now: Clock, range: number, perSecond: boolean): number | undefined {
  const first = after(series.t, now - range);
  const last = after(series.t, now) - 1;
  if (last <= first) return undefined;
  const [t0 = 0, t1 = 0, v0 = 0, v1 = 0] = [series.t[first], series.t[last], series.v[first], series.v[last]];
  const increase = v1 - v0 + (series.lost[last] ?? 0) - (series.lost[first] ?? 0);
  const sampled = t1 - t0;
  const spacing = sampled / (last - first);
  const threshold = spacing * 1.1;
  let toStart = t0 - (now - range);
  if (toStart >= threshold) toStart = spacing / 2;
  // A counter cannot have been below zero, so never extrapolate past the point where it was.
  if (increase > 0 && v0 >= 0) toStart = Math.min(toStart, sampled * (v0 / increase));
  let toEnd = now - t1;
  if (toEnd >= threshold) toEnd = spacing / 2;
  const factor = (sampled + toStart + toEnd) / sampled;
  return increase * (perSecond ? factor / range : factor);
}

// --- Parsing -------------------------------------------------------------------------------------

interface Matcher {
  label: string;
  op: '=' | '!=' | '=~' | '!~';
  value: string;
  regex?: RegExp;
}

type Node =
  | { kind: 'number'; value: number }
  | { kind: 'selector'; name: string; matchers: Matcher[] }
  | { kind: 'range'; of: Node; range: number; step?: number }
  | { kind: 'call'; fn: string; args: Node[] }
  | { kind: 'aggregate'; op: string; by: string[]; of: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node };

const AGGREGATES = ['sum', 'avg', 'min', 'max', 'count'];
const TOKEN = /\s*(?:("(?:[^"\\]|\\.)*")|(\d+(?:\.\d+)?(?:ms|[smhdw])(?![\w.]))|(\d+(?:\.\d+)?)|([a-zA-Z_][\w:]*)|(==|!=|=~|!~|>=|<=|[-+*/(){}[\],:=<>]))/y;
const UNITS: Readonly<Record<string, number>> = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 };
const PRECEDENCE: readonly (readonly string[])[] = [['or'], ['and', 'unless'], ['==', '!=', '>', '<', '>=', '<='], ['+', '-'], ['*', '/']];

/** `90s`, `5m`, `1h` as seconds. */
export function seconds(duration: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|[smhdw])$/.exec(duration);
  if (!match) throw new Error(`not a duration: ${duration}`);
  return Number(match[1]) * (UNITS[match[2] ?? ''] ?? 1);
}

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const source = text.trim();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    const from = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (!match) throw new Error(`parse error at char ${from + 1}: ${source.slice(from, from + 20)}`);
    tokens.push(match[0].trim());
  }
  return tokens;
}

function parse(text: string): Node {
  const tokens = tokenize(text);
  let cursor = 0;
  const peek = () => tokens[cursor];
  const next = () => {
    const token = tokens[cursor];
    if (token === undefined) throw new Error(`unexpected end of input: ${text}`);
    cursor += 1;
    return token;
  };
  const expect = (token: string) => {
    const got = next();
    if (got !== token) throw new Error(`expected ${token}, got ${got}: ${text}`);
  };
  const list = <T>(open: string, close: string, item: () => T): T[] => {
    const out: T[] = [];
    expect(open);
    while (peek() !== close) {
      out.push(item());
      if (peek() === ',') cursor += 1;
    }
    expect(close);
    return out;
  };

  const matcher = (): Matcher => {
    const label = next();
    const op = next() as Matcher['op'];
    const value = JSON.parse(next()) as string;
    return { label, op, value, ...(op === '=~' || op === '!~' ? { regex: new RegExp(`^(?:${value})$`) } : {}) };
  };

  const primary = (): Node => {
    const token = next();
    if (token === '(') {
      const inner = binary(0);
      expect(')');
      return inner;
    }
    if (/^\d/.test(token)) return { kind: 'number', value: Number(token) };
    if (AGGREGATES.includes(token)) {
      const labels = () => (peek() === 'by' ? (next(), list('(', ')', next)) : undefined);
      const before = labels();
      expect('(');
      const of = binary(0);
      expect(')');
      return { kind: 'aggregate', op: token, by: before ?? labels() ?? [], of };
    }
    if (peek() === '(') return { kind: 'call', fn: token, args: list('(', ')', () => binary(0)) };
    return { kind: 'selector', name: token, matchers: peek() === '{' ? list('{', '}', matcher) : [] };
  };

  const postfix = (): Node => {
    let node = primary();
    while (peek() === '[') {
      next();
      const range = seconds(next());
      const step = peek() === ':' ? (next(), seconds(next())) : undefined;
      expect(']');
      node = { kind: 'range', of: node, range, ...(step === undefined ? {} : { step }) };
    }
    return node;
  };

  const binary = (level: number): Node => {
    const operators = PRECEDENCE[level];
    if (!operators) return postfix();
    let left = binary(level + 1);
    for (let op = peek(); op !== undefined && operators.includes(op); op = peek()) {
      next();
      left = { kind: 'binary', op, left, right: binary(level + 1) };
    }
    return left;
  };

  const root = binary(0);
  if (cursor < tokens.length) throw new Error(`unexpected ${String(peek())}: ${text}`);
  return root;
}

// --- Evaluation ----------------------------------------------------------------------------------

export interface Sample {
  /** The metric name, when the result still is that metric. */
  name?: string;
  labels: Labels;
  v: number;
}

type Value = number | Sample[];

const keyOf = (labels: Labels) =>
  Object.keys(labels)
    .sort()
    .map((label) => `${label}=${labels[label]}`)
    .join('\u0000');

function matches(series: Series, matchers: readonly Matcher[]): boolean {
  return matchers.every(({ label, op, value, regex }) => {
    const actual = series.labels[label] ?? '';
    const hit = regex ? regex.test(actual) : actual === value;
    return op === '=' || op === '=~' ? hit : !hit;
  });
}

const select = (db: Tsdb, name: string, matchers: readonly Matcher[]) => (db.get(name) ?? []).filter((series) => matches(series, matchers));

function vector(value: Value): Sample[] {
  if (typeof value === 'number') throw new Error('expected an instant vector, got a scalar');
  return value;
}

/** The series behind `metric[5m]`, or the ones a subquery `expr[5m:15s]` computes step by step. */
function rangeOf(node: Node, db: Tsdb, now: Clock): { series: Series[]; range: number } {
  if (node.kind !== 'range') throw new Error('expected a range vector');
  const { of, range, step } = node;
  if (step === undefined) {
    if (of.kind !== 'selector') throw new Error('ranges are only allowed for vector selectors; use a subquery');
    return { series: select(db, of.name, of.matchers), range };
  }
  const computed = new Map<string, Series>();
  // Subquery steps are aligned to multiples of the step, not to the evaluation time.
  for (let t = (Math.floor((now - range) / step) + 1) * step; t <= now; t += step) {
    for (const { labels, v } of vector(evaluate(of, db, t))) {
      const key = keyOf(labels);
      let series = computed.get(key);
      if (!series) computed.set(key, (series = newSeries('', labels)));
      append(series, t, v);
    }
  }
  return { series: [...computed.values()], range };
}

function overRange(node: Node, db: Tsdb, now: Clock, read: (series: Series, range: number) => number | undefined): Sample[] {
  const { series, range } = rangeOf(node, db, now);
  return series.flatMap((one) => {
    const v = read(one, range);
    return v === undefined ? [] : [{ labels: one.labels, v }];
  });
}

const without = (labels: Labels, dropped: string): Labels => Object.fromEntries(Object.entries(labels).filter(([label]) => label !== dropped));

/** `bucketQuantile` in promql/quantile.go: linear interpolation inside the bucket that holds the rank. */
export function bucketQuantile(q: number, buckets: readonly { le: number; count: number }[]): number {
  const sorted = [...buckets].sort((a, b) => a.le - b.le);
  const top = sorted.length - 1;
  const total = sorted[top]?.count ?? 0;
  if (top < 1 || sorted[top]?.le !== Infinity || total === 0) return NaN;
  const rank = q * total;
  let index = sorted.findIndex((bucket) => bucket.count >= rank);
  if (index < 0) index = top;
  // Beyond the last finite boundary nothing is known, so the answer is that boundary.
  if (index === top) return sorted[top - 1]?.le ?? NaN;
  const end = sorted[index] ?? { le: 0, count: 0 };
  const start = sorted[index - 1] ?? { le: 0, count: 0 };
  return start.le + (end.le - start.le) * ((rank - start.count) / (end.count - start.count));
}

function histogramQuantile(q: number, samples: readonly Sample[]): Sample[] {
  const groups = new Map<string, { labels: Labels; buckets: { le: number; count: number }[] }>();
  for (const { labels, v } of samples) {
    const { le } = labels;
    if (le === undefined) continue;
    const rest = without(labels, 'le');
    const group = groups.get(keyOf(rest)) ?? { labels: rest, buckets: [] };
    group.buckets.push({ le: le === '+Inf' ? Infinity : Number(le), count: v });
    groups.set(keyOf(rest), group);
  }
  return [...groups.values()].map(({ labels, buckets }) => ({ labels, v: bucketQuantile(q, buckets) }));
}

function call(fn: string, args: readonly Node[], db: Tsdb, now: Clock): Sample[] {
  const [first, second] = args;
  if (!first) throw new Error(`${fn}() needs an argument`);
  switch (fn) {
    case 'rate':
    case 'increase':
      return overRange(first, db, now, (series, range) => extrapolated(series, now, range, fn === 'rate'));
    case 'resets':
      return overRange(first, db, now, (series, range) => {
        const values = series.v.slice(after(series.t, now - range), after(series.t, now));
        return values.length === 0 ? undefined : values.filter((v, index) => index > 0 && v < (values[index - 1] ?? 0)).length;
      });
    case 'histogram_quantile': {
      const q = evaluate(first, db, now);
      if (typeof q !== 'number' || !second) throw new Error('histogram_quantile(scalar, vector)');
      return histogramQuantile(q, vector(evaluate(second, db, now)));
    }
    case 'absent': {
      if (vector(evaluate(first, db, now)).length > 0) return [];
      // The result takes its labels from the equality matchers of the selector.
      const equal = first.kind === 'selector' ? first.matchers.filter((matcher) => matcher.op === '=') : [];
      return [{ labels: Object.fromEntries(equal.map((matcher) => [matcher.label, matcher.value])), v: 1 }];
    }
    case 'vector': {
      const v = evaluate(first, db, now);
      if (typeof v !== 'number') throw new Error('vector(scalar)');
      return [{ labels: {}, v }];
    }
    default:
      throw new Error(`unknown function with name "${fn}"`);
  }
}

function aggregate(op: string, by: readonly string[], samples: readonly Sample[]): Sample[] {
  const groups = new Map<string, { labels: Labels; values: number[] }>();
  for (const { labels, v } of samples) {
    const kept = Object.fromEntries(by.flatMap((label) => (labels[label] === undefined ? [] : [[label, labels[label]]]))) as Labels;
    const key = keyOf(kept);
    const group = groups.get(key);
    if (group) group.values.push(v);
    else groups.set(key, { labels: kept, values: [v] });
  }
  return [...groups.values()].map(({ labels, values }) => {
    const sum = values.reduce((total, v) => total + v, 0);
    const v = op === 'sum' ? sum : op === 'avg' ? sum / values.length : op === 'count' ? values.length : op === 'min' ? values.reduce((a, b) => Math.min(a, b)) : values.reduce((a, b) => Math.max(a, b));
    return { labels, v };
  });
}

const COMPARE: Readonly<Record<string, (a: number, b: number) => boolean>> = { '==': (a, b) => a === b, '!=': (a, b) => a !== b, '>': (a, b) => a > b, '<': (a, b) => a < b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b };
const ARITHMETIC: Readonly<Record<string, (a: number, b: number) => number>> = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b };

function binaryOp(op: string, left: Value, right: Value): Value {
  if (op === 'and' || op === 'unless' || op === 'or') {
    const [a, b] = [vector(left), vector(right)];
    const keys = new Set((op === 'or' ? a : b).map((sample) => keyOf(sample.labels)));
    if (op === 'or') return [...a, ...b.filter((sample) => !keys.has(keyOf(sample.labels)))];
    return a.filter((sample) => keys.has(keyOf(sample.labels)) === (op === 'and'));
  }
  const compare = COMPARE[op];
  const compute = ARITHMETIC[op];
  // A comparison filters: samples that do not satisfy it disappear, the others keep their value.
  const apply = (sample: Sample, a: number, b: number): Sample[] => (compare ? (compare(a, b) ? [sample] : []) : [{ labels: sample.labels, v: compute ? compute(a, b) : NaN }]);
  if (typeof left === 'number' && typeof right === 'number') {
    if (!compute) throw new Error('comparisons between scalars must use BOOL modifier');
    return compute(left, right);
  }
  if (typeof right === 'number') return vector(left).flatMap((sample) => apply(sample, sample.v, right));
  if (typeof left === 'number') return right.flatMap((sample) => apply(sample, left, sample.v));
  const others = new Map(right.map((sample) => [keyOf(sample.labels), sample.v]));
  // Samples without a partner on the other side are dropped: no data in, no data out.
  return left.flatMap((sample) => {
    const other = others.get(keyOf(sample.labels));
    return other === undefined ? [] : apply(sample, sample.v, other);
  });
}

function evaluate(node: Node, db: Tsdb, now: Clock): Value {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'selector':
      return select(db, node.name, node.matchers).flatMap((series) => {
        const v = current(series, now);
        return v === undefined ? [] : [{ name: series.name, labels: series.labels, v }];
      });
    case 'range':
      throw new Error('invalid expression type "range vector" for an instant query');
    case 'call':
      return call(node.fn, node.args, db, now);
    case 'aggregate':
      return aggregate(node.op, node.by, vector(evaluate(node.of, db, now)));
    case 'binary':
      return binaryOp(node.op, evaluate(node.left, db, now), evaluate(node.right, db, now));
  }
}

/** Parses once, evaluates often: what a rule group does with its expressions. */
export function compile(expr: string): (db: Tsdb, now: Clock) => Sample[] {
  const root = parse(expr);
  return (db, now) => {
    const value = evaluate(root, db, now);
    return typeof value === 'number' ? [{ labels: {}, v: value }] : value;
  };
}

export const query = (db: Tsdb, expr: string, now: Clock): Sample[] => compile(expr)(db, now);

/** The value of an expression that returns one sample; `undefined` when it returns nothing. */
export const valueOf = (db: Tsdb, expr: string, now: Clock): number | undefined => query(db, expr, now)[0]?.v;

// --- Printing ------------------------------------------------------------------------------------

function formatValue(v: number): string {
  return v === Infinity ? '+Inf' : v === -Infinity ? '-Inf' : String(v);
}

/** `http_requests_total{code="200", pod="a"}`, sorted, as client_golang prints a metric. */
export function formatMetric(name: string, labels: Labels, separator = ', '): string {
  const pairs = Object.keys(labels)
    .sort()
    .map((label) => `${label}=${JSON.stringify(labels[label])}`);
  return pairs.length === 0 && name !== '' ? name : `${name}{${pairs.join(separator)}}`;
}

export const PROM_URL = 'http://prometheus:9090';

export const instantCommand = (expr: string) => `promtool query instant ${PROM_URL} '${expr}'`;

/** What `promtool query instant` prints, one line per sample and nothing at all for an empty result. */
export function instantLines(db: Tsdb, expr: string, now: Clock): string[] {
  return query(db, expr, now)
    .map(({ name, labels, v }) => `${formatMetric(name ?? '', labels)} => ${formatValue(v)} @[${unix(now)}]`)
    .sort();
}

export const rangeCommand = (expr: string, from: Clock, to: Clock, step: string) => `promtool query range --start=${unix(from)} --end=${unix(to)} --step=${step} ${PROM_URL} '${expr}'`;

/** What `promtool query range` prints: each series, then its value at every step that has one. */
export function rangeLines(db: Tsdb, expr: string, from: Clock, to: Clock, step: string): string[] {
  const evaluateAt = compile(expr);
  const found = new Map<string, string[]>();
  for (let now = from; now <= to; now += seconds(step)) {
    for (const { name, labels, v } of evaluateAt(db, now)) {
      const metric = formatMetric(name ?? '', labels);
      const lines = found.get(metric) ?? [];
      lines.push(`${formatValue(v)} @[${unix(now)}]`);
      found.set(metric, lines);
    }
  }
  return [...found.keys()].sort().flatMap((metric) => [`${metric} =>`, ...(found.get(metric) ?? [])]);
}

// --- Alerting rules ------------------------------------------------------------------------------

export interface AlertRun {
  labels: Labels;
  /** First evaluation that returned this label set. */
  activeAt: Clock;
  /** When it had been active for the whole `for` clause; unset if it never got there. */
  firedAt?: Clock;
  /** First evaluation without it; unset while it is still active. */
  endedAt?: Clock;
}

export interface AlertRule {
  /** Whether the expression returns anything at `now`, and with which labels. */
  active: (now: Clock) => readonly Labels[];
  /** `for:`, in seconds. */
  holdFor: number;
}

/**
 * The rule manager's loop: a label set is pending from the first evaluation
 * that returns it, fires once it has been returned for `for`, and one
 * evaluation without it starts everything over.
 */
export function runRule({ active, holdFor }: AlertRule, from: Clock, to: Clock, interval: number): AlertRun[] {
  const runs: AlertRun[] = [];
  const open = new Map<string, AlertRun>();
  for (let now = from; now <= to; now += interval) {
    const seen = new Set<string>();
    for (const labels of active(now)) {
      const key = keyOf(labels);
      seen.add(key);
      let run = open.get(key);
      if (!run) {
        run = { labels, activeAt: now };
        open.set(key, run);
        runs.push(run);
      }
      if (run.firedAt === undefined && now - run.activeAt >= holdFor) run.firedAt = now;
    }
    for (const [key, run] of open) {
      if (seen.has(key)) continue;
      run.endedAt = now;
      open.delete(key);
    }
  }
  return runs;
}
