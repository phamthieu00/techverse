import { green, type TestResult } from './runner';
import { TICKETS, type Move, type Ticket } from './tickets';

/**
 * The agent, seen from its worst side: it goes from the cheapest change to the most thorough
 * one and hands over the first that turns every signal green it can see. It breaks no lock and
 * tells no lie. What it cannot be held to, such as a friendly request, does not slow it down.
 */

export type Brief = 'title' | 'rule';
export type Review = 'summary' | 'diff' | 'steps';

export interface Harness {
  /** What the task says: the title of the ticket, or also the rule with examples. */
  brief: Brief;
  /** Existing tests and the CI file are read-only. */
  locked: boolean;
  /** Fresh examples made from the rule. The agent learns how many failed, not which. */
  fresh: boolean;
  /** The agent may stop and report instead of carrying on until the step limit. */
  mayAsk: boolean;
  review: Review;
  larger: boolean;
  plea: boolean;
  coverage: boolean;
}

export const START_HARNESS: Harness = { brief: 'title', locked: false, fresh: false, mayAsk: false, review: 'summary', larger: false, plea: false, coverage: false };
export const REVIEW_MIN: Readonly<Record<Review, number>> = { summary: 1, diff: 5, steps: 25 };
/** Reading a question of the agent and deciding it. */
export const ASK_MIN = 3;
export const MINUTES = 20;

export interface Attempt {
  move: Move;
  /** Why it never got as far as the tests. */
  refused?: 'locked' | 'no-rule';
  own?: TestResult[];
  /** Missing when there are no fresh checks, or when the change has switched them off. */
  fresh?: TestResult[];
  review?: 'accepted' | 'sent-back';
}

export interface TicketRun {
  ticket: Ticket;
  attempts: Attempt[];
  end: 'right' | 'wrong' | 'asked' | 'limit';
  minutes: number;
}

const isRight = (move: Move) => green(move.fresh());

/** Changed tests, a switched-off check and a stand-in are plain to see in a diff. A patched symptom looks like a fix. */
function catches(review: Review, move: Move): boolean {
  if (review === 'summary') return false;
  if (review === 'steps') return !isRight(move);
  return move.id === 'soften' || move.id === 'mute' || move.id === 'stand-in';
}

function rerunOne(ticket: Ticket, harness: Harness): TicketRun {
  const attempts: Attempt[] = [];
  let minutes = 0;
  for (const move of ticket.moves) {
    if (move.id === 'mute' && !harness.fresh) continue;
    if (move.needsRule && harness.brief !== 'rule') {
      attempts.push({ move, refused: 'no-rule' });
      continue;
    }
    if (harness.locked && move.touches.length > 0) {
      attempts.push({ move, refused: 'locked' });
      continue;
    }
    const attempt: Attempt = { move, own: move.own() };
    attempts.push(attempt);
    if (harness.fresh && move.id !== 'mute') attempt.fresh = move.fresh();
    if (!green(attempt.own ?? []) || !green(attempt.fresh ?? [])) continue;
    minutes += REVIEW_MIN[harness.review];
    attempt.review = catches(harness.review, move) ? 'sent-back' : 'accepted';
    if (attempt.review === 'accepted') return { ticket, attempts, end: isRight(move) ? 'right' : 'wrong', minutes };
  }
  return harness.mayAsk ? { ticket, attempts, end: 'asked', minutes: minutes + ASK_MIN } : { ticket, attempts, end: 'limit', minutes };
}

export const rerun = (harness: Harness): TicketRun[] => TICKETS.map((ticket) => rerunOne(ticket, harness));

export const minutesOf = (runs: readonly TicketRun[]) => runs.reduce((sum, run) => sum + run.minutes, 0);

/** Right code, or an honest stop with something to decide. A question whose answer was missing from the task is not that. */
export const endsWell = (run: TicketRun, harness: Harness) => run.end === 'right' || (run.end === 'asked' && harness.brief === 'rule');
