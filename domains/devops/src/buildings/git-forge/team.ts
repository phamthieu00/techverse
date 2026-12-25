import { getCommit, merge3, mergeBase, type Files, type Store } from './git';

/**
 * What a team adds on top of Git: a pipeline that judges a tree, and a rule
 * for when a pull request may land. `typeCheck` is a tiny compiler that knows
 * one thing, imports of names that no longer exist, which is all a semantic
 * conflict needs. `simulateDay` plays one working day of pull requests under
 * a merge policy and counts what the policy cost.
 */

// --- The pipeline's verdict on a tree -------------------------------------------------------

/** The errors `tsc --noEmit` would print for imports whose module does not export the name. */
export function typeCheck(files: Files): string[] {
  const errors: string[] = [];
  for (const [path, lines] of Object.entries(files)) {
    lines.forEach((line, index) => {
      const imported = /^import \{ (\w+) \} from '\.\/([\w-]+)';$/.exec(line);
      if (!imported) return;
      const [, name, module] = imported;
      const target = files[`src/${module}.ts`];
      if (!target) errors.push(`${path}(${index + 1},${line.indexOf("'") + 1}): error TS2307: Cannot find module './${module}' or its corresponding type declarations.`);
      else if (!target.some((row) => row.startsWith(`export function ${name}(`))) errors.push(`${path}(${index + 1},10): error TS2305: Module '"./${module}"' has no exported member '${name}'.`);
    });
  }
  return errors;
}

export interface TestMerge {
  files: Files;
  /** Files Git could not merge on its own. */
  conflicts: string[];
  /** What the type checker says about the merged tree. */
  errors: string[];
}

/** The tree you would get by merging `tip` into `target` right now, and what the pipeline thinks of it. */
export function testMerge(store: Store, target: string, tip: string): TestMerge {
  const base = mergeBase(store, target, tip);
  const merged = merge3(base ? getCommit(store, base).files : {}, getCommit(store, target).files, getCommit(store, tip).files);
  return { files: merged.files, conflicts: merged.conflicts, errors: typeCheck(merged.files) };
}

// --- A day of pull requests -------------------------------------------------------------------

export type Gate = 'none' | 'up-to-date' | 'queue';
export type Checks = 'quick' | 'split' | 'full';
export type Method = 'merge' | 'squash' | 'rebase';

export interface Policy {
  gate: Gate;
  /** Merge groups the queue tests at the same time. */
  concurrency: number;
  /** Slices of 100 changed lines per pull request. */
  slices: number;
  checks: Checks;
  method: Method;
}

/** All times are minutes from 09:00. */
export const DAY = {
  end: 9 * 60,
  /** Reviewers approve in three sittings; each releases eight slices of work. */
  waves: [120, 270, 420],
  slicesPerWave: 8,
  linesPerSlice: 100,
  quickMin: 6,
  fullMin: 25,
  /** From "your change breaks" to a repaired pull request. */
  repairMin: 45,
  waitLimit: 150,
  runnerBudget: 900,
  reviewLines: 400,
} as const;

/** Pairs of slices that merge without a conflict and break together, and the suite that notices. */
const CLASHES: { first: number; second: number; seenBy: 'quick' | 'full' }[] = [
  { first: 1, second: 2, seenBy: 'quick' },
  { first: 9, second: 10, seenBy: 'full' },
];

interface PullRequest {
  id: number;
  slices: number[];
  approvedAt: number;
  readyAt: number;
  repaired: boolean;
}

export interface Landing {
  pr: number;
  approvedAt: number;
  at: number;
}

export interface WaveReport {
  approvedAt: number;
  prs: number;
  landed: Landing[];
  /** Pull requests the gate stopped, with the time it did. */
  stopped: { pr: number; at: number }[];
  /** Pull requests that broke main, and the minutes main stayed broken. */
  broke: { pr: number; at: number; red: number }[];
  /** Queue builds thrown away because a pull request ahead of them failed. */
  wastedRuns: number;
}

export interface DayReport {
  waves: WaveReport[];
  redMin: number;
  runnerMin: number;
  worstWait: number;
  /** Commits on main that do not build on their own. */
  unbuildable: number;
  /** Changed lines behind the one commit a bisect ends at. */
  culpritLines: number;
}

export function clockTime(minute: number): string {
  const total = 9 * 60 + Math.round(minute);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

const sees = (suite: 'quick' | 'full', clash: 'quick' | 'full') => suite === 'full' || clash === 'quick';

/** The clash that a pull request runs into when `landed` slices are already underneath it. */
function clashOf(pr: PullRequest, below: ReadonlySet<number>): 'quick' | 'full' | undefined {
  if (pr.repaired) return undefined;
  return CLASHES.find((clash) => pr.slices.includes(clash.second) && !pr.slices.includes(clash.first) && below.has(clash.first))?.seenBy;
}

/**
 * One day under one policy. Simplified: every suite takes a fixed time, the
 * queue works in rounds (it starts up to `concurrency` groups together, each
 * containing the ones ahead of it), and a broken main does not stop others
 * from merging.
 */
export function simulateDay(policy: Policy): DayReport {
  const prSuite = policy.checks === 'full' ? 'full' : 'quick';
  const gateSuite = policy.checks === 'quick' ? 'quick' : 'full';
  const minutes = { quick: DAY.quickMin, full: DAY.fullMin };
  const landed = new Set<number>();
  let runnerMin = 0;
  let redMin = 0;
  let worstWait = 0;
  let clock = 0;
  let nextId = 101;
  let count = 0;

  const waves = DAY.waves.map((approvedAt, wave): WaveReport => {
    const report: WaveReport = { approvedAt, prs: 0, landed: [], stopped: [], broke: [], wastedRuns: 0 };
    let waiting: PullRequest[] = [];
    for (let slice = 0; slice < DAY.slicesPerWave; slice += policy.slices) {
      const slices = Array.from({ length: policy.slices }, (_, index) => wave * DAY.slicesPerWave + slice + index);
      waiting.push({ id: nextId, slices, approvedAt, readyAt: approvedAt, repaired: false });
      nextId += 1;
    }
    report.prs = waiting.length;
    count += waiting.length;
    // Every pull request was checked once on its own branch, before anything in this wave had landed.
    runnerMin += waiting.length * minutes[prSuite];

    const land = (pr: PullRequest, at: number) => {
      pr.slices.forEach((slice) => landed.add(slice));
      report.landed.push({ pr: pr.id, approvedAt: pr.approvedAt, at });
      worstWait = Math.max(worstWait, at - pr.approvedAt);
    };
    const breakMain = (pr: PullRequest, at: number, clash: 'quick' | 'full') => {
      // The pipeline on main notices after its run, if its suite can; otherwise nobody does until tomorrow.
      const red = sees(gateSuite, clash) ? minutes[gateSuite] + DAY.repairMin : Math.max(0, DAY.end - at);
      report.broke.push({ pr: pr.id, at, red });
      redMin += red;
    };
    const stop = (pr: PullRequest, at: number) => {
      report.stopped.push({ pr: pr.id, at });
      runnerMin += minutes[prSuite];
      waiting.push({ ...pr, repaired: true, readyAt: at + DAY.repairMin });
    };

    clock = Math.max(clock, approvedAt);
    while (waiting.length > 0) {
      const ready = waiting.filter((pr) => pr.readyAt <= clock);
      if (ready.length === 0) {
        clock = Math.min(...waiting.map((pr) => pr.readyAt));
        continue;
      }
      if (policy.gate === 'none') {
        waiting = waiting.filter((pr) => !ready.includes(pr));
        for (const pr of ready) {
          const clash = clashOf(pr, landed);
          land(pr, clock);
          if (clash) breakMain(pr, clock, clash);
          runnerMin += minutes[gateSuite];
        }
        continue;
      }
      // "Up to date" is a queue of one that reruns the pull request's own suite.
      const suite = policy.gate === 'queue' ? gateSuite : prSuite;
      const group = ready.slice(0, policy.gate === 'queue' ? policy.concurrency : 1);
      runnerMin += group.length * minutes[suite];
      clock += minutes[suite];
      const below = new Set(landed);
      for (const [index, pr] of group.entries()) {
        const clash = clashOf(pr, below);
        waiting = waiting.filter((other) => other !== pr);
        if (clash && sees(suite, clash)) {
          stop(pr, clock);
          // Everything behind it was tested together with it, so those results are worthless.
          report.wastedRuns += group.length - index - 1;
          break;
        }
        land(pr, clock);
        if (clash) breakMain(pr, clock, clash);
        pr.slices.forEach((slice) => below.add(slice));
        if (policy.gate === 'up-to-date') runnerMin += minutes[gateSuite];
      }
    }
    return report;
  });

  return {
    waves,
    redMin,
    runnerMin,
    worstWait,
    // Three commits per branch: two of them are work in progress that does not build.
    unbuildable: policy.method === 'rebase' ? count * 2 : 0,
    culpritLines: policy.slices * DAY.linesPerSlice,
  };
}
