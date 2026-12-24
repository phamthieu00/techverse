import type { LocalizedText } from '@techverse/i18n';
import type { Trace } from './trace';

/**
 * The kinds of environment a lab can run in. Only `frontend-simulation` has a
 * driver today; the others are declared so a lab can target them later without
 * any change to the learning UI.
 */
export type LabDriverKind = 'frontend-simulation' | 'docker' | 'linux' | 'network' | 'kubernetes' | 'cloud';

export type LabTableRow = Record<string, string>;
export type LabValue = boolean | string | number | LabTableRow[];
export type LabConfig = Record<string, LabValue>;

interface LabParamBase {
  id: string;
  label: LocalizedText;
  help?: LocalizedText;
}

export interface LabOption {
  value: string;
  label: LocalizedText;
}

export interface LabTableColumn {
  id: string;
  label: LocalizedText;
  /** Free text, or a fixed choice when `options` is given. */
  options?: LabOption[];
  placeholder?: string;
}

export type LabParam =
  | (LabParamBase & { kind: 'toggle'; default: boolean })
  | (LabParamBase & { kind: 'select'; options: LabOption[]; default: string })
  | (LabParamBase & { kind: 'number'; min: number; max: number; step?: number; unit?: string; default: number })
  | (LabParamBase & { kind: 'text'; placeholder?: string; default: string })
  | (LabParamBase & { kind: 'table'; columns: LabTableColumn[]; maxRows?: number; default: LabTableRow[] });

export interface LabCheckResult {
  id: string;
  label: LocalizedText;
  passed: boolean;
  detail?: LocalizedText;
}

export interface LabDefinition {
  driver: LabDriverKind;
  /** What the learner is trying to achieve. */
  goal: LocalizedText;
  /** Background and instructions. */
  brief: LocalizedText;
  params: LabParam[];
  /** Deterministic: the same configuration always yields the same trace. */
  simulate(config: LabConfig): Trace;
  /** The expected results, evaluated against what actually happened. */
  evaluate(trace: Trace, config: LabConfig): LabCheckResult[];
}

export interface LabRunResult {
  trace: Trace;
  checks: LabCheckResult[];
  passed: boolean;
}

export interface LabDriver {
  readonly kind: LabDriverKind;
  run(lab: LabDefinition, config: LabConfig): Promise<LabRunResult>;
}

/** Runs the lab's own simulation in the browser. */
export const frontendSimulationDriver: LabDriver = {
  kind: 'frontend-simulation',
  run(lab, config) {
    const trace = lab.simulate(config);
    const checks = lab.evaluate(trace, config);
    return Promise.resolve({ trace, checks, passed: checks.length > 0 && checks.every((check) => check.passed) });
  },
};

export interface LabDriverRegistry {
  register(driver: LabDriver): void;
  get(kind: LabDriverKind): LabDriver | undefined;
  has(kind: LabDriverKind): boolean;
}

export function createLabDriverRegistry(drivers: LabDriver[] = [frontendSimulationDriver]): LabDriverRegistry {
  const byKind = new Map<LabDriverKind, LabDriver>(drivers.map((driver) => [driver.kind, driver]));
  return {
    register: (driver) => void byKind.set(driver.kind, driver),
    get: (kind) => byKind.get(kind),
    has: (kind) => byKind.has(kind),
  };
}

export function defaultLabConfig(lab: LabDefinition): LabConfig {
  const config: LabConfig = {};
  for (const param of lab.params) {
    config[param.id] = param.kind === 'table' ? param.default.map((row) => ({ ...row })) : param.default;
  }
  return config;
}

/**
 * Keeps only values that fit the lab's parameters, so a configuration restored
 * from storage (or from another version of the lab) can never break a run.
 */
export function sanitizeLabConfig(lab: LabDefinition, stored: unknown): LabConfig {
  const config = defaultLabConfig(lab);
  if (typeof stored !== 'object' || stored === null) return config;
  const source = stored as Record<string, unknown>;
  for (const param of lab.params) {
    const value = source[param.id];
    switch (param.kind) {
      case 'toggle':
        if (typeof value === 'boolean') config[param.id] = value;
        break;
      case 'select':
        if (typeof value === 'string' && param.options.some((option) => option.value === value)) {
          config[param.id] = value;
        }
        break;
      case 'number':
        if (typeof value === 'number' && Number.isFinite(value)) {
          config[param.id] = Math.min(param.max, Math.max(param.min, value));
        }
        break;
      case 'text':
        if (typeof value === 'string') config[param.id] = value.slice(0, 200);
        break;
      case 'table':
        if (Array.isArray(value)) {
          config[param.id] = value
            .filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
            .slice(0, param.maxRows ?? 12)
            .map((row) =>
              Object.fromEntries(
                param.columns.map((column) => [column.id, String(row[column.id] ?? '').slice(0, 120)]),
              ),
            );
        }
        break;
    }
  }
  return config;
}

// --- Lab lifecycle -----------------------------------------------------------

export type LabPhase = 'idle' | 'ready' | 'running' | 'succeeded' | 'failed';

export type LabLifecycleEvent =
  | { type: 'configure' }
  | { type: 'run' }
  | { type: 'finish'; passed: boolean }
  | { type: 'reset' };

/** Every lab, whatever its driver, moves through the same phases. */
export function labTransition(phase: LabPhase, event: LabLifecycleEvent): LabPhase {
  switch (event.type) {
    case 'reset':
      return 'idle';
    case 'configure':
      // Editing parameters invalidates a finished run but cannot interrupt one.
      return phase === 'running' ? phase : 'ready';
    case 'run':
      return 'running';
    case 'finish':
      if (phase !== 'running') return phase;
      return event.passed ? 'succeeded' : 'failed';
  }
}

// --- Challenges --------------------------------------------------------------

export interface ChallengeDiagnostic {
  id: string;
  label: LocalizedText;
  /** The command as the learner would type it. */
  command: string;
  /** Output computed from the scenario, never canned prose about the answer. */
  run(): string;
}

export interface ChallengeFix {
  id: string;
  label: LocalizedText;
  detail?: LocalizedText;
}

export interface ChallengeAttempt {
  solved: boolean;
  trace: Trace;
  feedback: LocalizedText;
}

export interface ChallengeDefinition {
  /** The real-world situation. */
  brief: LocalizedText;
  /** What "fixed" means. */
  objective: LocalizedText;
  /** The failing behaviour, as a trace the learner can replay. */
  symptom(): Trace;
  diagnostics: ChallengeDiagnostic[];
  fixes: ChallengeFix[];
  /** Applies the chosen fix and re-runs the scenario. */
  attempt(fixId: string): ChallengeAttempt;
  hints: LocalizedText[];
  /** Root cause and reasoning, shown once the challenge is solved. */
  solution: LocalizedText;
}

export const CHALLENGE_MAX_SCORE = 100;
export const CHALLENGE_MIN_SCORE = 20;
const HINT_PENALTY = 15;
const WRONG_ATTEMPT_PENALTY = 20;

/** Score for a solved challenge. Hints and wrong fixes cost points, with a floor. */
export function scoreChallenge(hintsUsed: number, wrongAttempts: number): number {
  const penalty = Math.max(0, hintsUsed) * HINT_PENALTY + Math.max(0, wrongAttempts) * WRONG_ATTEMPT_PENALTY;
  return Math.max(CHALLENGE_MIN_SCORE, CHALLENGE_MAX_SCORE - penalty);
}
