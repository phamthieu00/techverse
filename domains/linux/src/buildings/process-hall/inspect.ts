/**
 * Two small models of a process seen from outside.
 *
 * The descriptor budget: how many file descriptors a web service needs for
 * its connections, how a leak adds to that hour after hour, and when accept()
 * starts to fail with EMFILE.
 *
 * The pipe: a child writes to stdout and stderr, both pipes, while the parent
 * reads in a given order. A pipe has a fixed number of 4 KiB pages; a small
 * write is added to the last page only if all of it fits there, as in Linux.
 */

// --- Descriptor budget ----------------------------------------------------------------------

/** Clients active at the same time, how often each sends a request, and how long each stays. */
export const CLIENTS = 1200;
export const REQUEST_GAP_S = 8;
export const SESSION_S = 60;
export const REQUESTS_PER_S = CLIENTS / REQUEST_GAP_S;
/** Listening socket, log files, epoll, eventfd, database pool. */
export const BASE_FDS = 40;
/** Share of requests that take the error path, and leak one descriptor each if it is not closed there. */
export const ERROR_SHARE = 0.02;
export const HOURS = 72;
const ANSWER_S = 0.1;
/** The PDF helper closes every descriptor up to its limit before it starts: one failing close() each. */
const CLOSE_NS = 60;
/** What LimitNOFILE=infinity turns into on current systemd hosts, where fs.nr_open has been raised. */
export const INFINITY = 1_073_741_816;

export interface Budget {
  limit: number;
  closeOnError: boolean;
  keepAliveS: number;
  /** Planned restart every so many hours; 0 for never. */
  restartEveryH: number;
}

export interface BudgetResult {
  /** Descriptors in use without any leak. */
  steady: number;
  leakPerHour: number;
  /** Hour of the first EMFILE, if any. */
  emfileAtH?: number;
  /** Highest number of descriptors in use, capped by the limit. */
  peak: number;
  /** Share of requests that reuse a connection. */
  reuse: number;
  helperMs: number;
  restarts: number;
  connections: number;
}

export function runBudget(budget: Budget): BudgetResult {
  const kept = budget.keepAliveS >= REQUEST_GAP_S;
  // Kept: one connection per active client, plus those of clients that left and have not timed out yet.
  const connections = kept ? CLIENTS + (CLIENTS / SESSION_S) * budget.keepAliveS : Math.ceil(REQUESTS_PER_S * (ANSWER_S + budget.keepAliveS));
  const steady = BASE_FDS + connections;
  const leakPerHour = budget.closeOnError ? 0 : REQUESTS_PER_S * ERROR_SHARE * 3600;
  const cycle = budget.restartEveryH > 0 ? budget.restartEveryH : HOURS;
  const hoursToLimit = steady >= budget.limit ? 0 : leakPerHour > 0 ? (budget.limit - steady) / leakPerHour : Infinity;
  const requestsPerSession = SESSION_S / REQUEST_GAP_S;
  return {
    steady,
    leakPerHour,
    ...(hoursToLimit < cycle ? { emfileAtH: hoursToLimit } : {}),
    peak: Math.min(budget.limit, steady + leakPerHour * cycle),
    reuse: kept ? (requestsPerSession - 1) / requestsPerSession : 0,
    helperMs: (budget.limit * CLOSE_NS) / 1_000_000,
    restarts: budget.restartEveryH > 0 ? Math.floor((HOURS - 1) / budget.restartEveryH) : 0,
    connections,
  };
}

/** Descriptors in use after `hour` hours without a restart. */
export const fdsAt = (budget: Budget, hour: number) => Math.min(budget.limit, Math.round(runBudget(budget).steady + runBudget(budget).leakPerHour * hour));

// --- Parent, child and two pipes ------------------------------------------------------------

const PAGE = 4096;
export const DEFAULT_PIPE = 65_536;

/** How many equal writes of `length` bytes fit into an unread pipe. */
export const pipeHolds = (capacity: number, length: number) => Math.floor(capacity / PAGE) * Math.floor(PAGE / length);

export interface ExportJob {
  rows: number;
  /** Whether this row makes the child print a warning on stderr. */
  warns: (row: number) => boolean;
  warningBytes: number;
}

export interface PipeRun {
  finished: boolean;
  rowsDone: number;
  warnings: number;
  /** Warnings sitting in the stderr pipe when nothing moves any more. */
  buffered: number;
}

/** The parent reads stdout to the end first; `drainsStderr` says whether it empties stderr meanwhile. */
export function runExport(job: ExportJob, capacity: number, drainsStderr: boolean): PipeRun {
  const room = pipeHolds(capacity, job.warningBytes);
  let warnings = 0;
  for (let row = 0; row < job.rows; row += 1) {
    if (!job.warns(row)) continue;
    if (!drainsStderr && warnings === room) return { finished: false, rowsDone: row, warnings, buffered: room };
    warnings += 1;
  }
  return { finished: true, rowsDone: job.rows, warnings, buffered: drainsStderr ? 0 : warnings };
}
