import { random } from '../../../bench/random';
import { choose, trainRouter, type Ticket } from './router';
import { DESKS, PHRASES, PHRASES_PER_DESK, writeTicket } from './tickets';

/** The training data of a real-looking project: four origins, each with a fault of its own, and what can be done about them. */

export type Origin = 'old' | 'north' | 'south' | 'monitor';
export const ORIGINS: readonly Origin[] = ['old', 'north', 'south', 'monitor'];

/** Desks in play: delivery, damage, refund, invoice, login, safety. */
export const IN_PLAY = [0, 1, 2, 3, 4, 8] as const;
const [DELIVERY, DAMAGE, REFUND, INVOICE, LOGIN, SAFETY] = IN_PLAY;

/** A code such as `[CAT 3]`, which the old system wrote into the text. One column per desk, after the phrases. */
export const codeOf = (desk: number): number => PHRASES.length + desk;
export const isCode = (word: number): boolean => word >= PHRASES.length;
const COLUMNS = PHRASES.length + DESKS.length;

export interface Row extends Ticket {
  id: number;
  origin: Origin;
  /** Where the ticket really belongs. Nobody in the room can see this column. */
  truth: number;
}

function collect(): Row[] {
  const source = random(71);
  const rows: Row[] = [];
  const add = (origin: Origin, truth: number, count: number, label = truth, write = () => writeTicket(truth, IN_PLAY, source)) => {
    for (let i = 0; i < count; i++) rows.push({ id: rows.length + 1, origin, truth, desk: label, words: write() });
  };
  // The old system wrote its category into every text. Invoices went almost only through it.
  for (const [desk, count] of [[DELIVERY, 50], [DAMAGE, 25], [REFUND, 40], [INVOICE, 90], [LOGIN, 45]] as const) add('old', desk, count, desk, () => [...writeTicket(desk, IN_PLAY, source), codeOf(desk)]);
  for (const [desk, count] of [[DELIVERY, 40], [DAMAGE, 30], [REFUND, 35], [INVOICE, 4], [LOGIN, 35]] as const) add('north', desk, count);
  // This team was told that broken goods “always end in a refund”, and labels them that way.
  for (const [desk, count] of [[DELIVERY, 30], [REFUND, 30], [INVOICE, 4], [LOGIN, 25]] as const) add('south', desk, count);
  add('south', DAMAGE, 75, REFUND);
  // Six tickets about safety, all from the same evening and the same hot lamp.
  add('north', SAFETY, 6, SAFETY, () => [SAFETY * PHRASES_PER_DESK + 2]);
  // A robot checks every hour whether the mailbox works. Its ticket is always the same, and filed under login.
  add('monitor', DELIVERY, 180, LOGIN, () => [DELIVERY * PHRASES_PER_DESK, DELIVERY * PHRASES_PER_DESK + 1]);
  return random(72).shuffle(rows);
}

export const RAW: readonly Row[] = collect();

/** 600 tickets from the live system, each labelled by two people who agreed. Never used for training. */
export const CHECKED: readonly Ticket[] = (() => {
  const source = random(73);
  return Array.from({ length: 600 }, (_, index) => {
    const desk = IN_PLAY[index % IN_PLAY.length];
    return { desk, words: writeTicket(desk, IN_PLAY, source) };
  });
})();

export type StepId = 'dedupe' | 'codes' | 'relabel-south' | 'relabel-all' | 'write-thin' | 'copy-thin' | 'drop-old' | 'drop-south' | 'drop-wrong' | 'synthetic';

/** What a step costs. They are carried out in this order, whatever the order of the clicks. */
export const HOURS: Record<StepId, number> = { 'drop-old': 1, 'drop-south': 1, dedupe: 1, codes: 1, 'relabel-south': 6, 'relabel-all': 20, 'drop-wrong': 1, 'write-thin': 5, 'copy-thin': 1, synthetic: 2 };
export const STEPS = Object.keys(HOURS) as StepId[];

const textOf = (row: Ticket) => [...row.words].sort((a, b) => a - b).join();
const count = (rows: readonly Ticket[], desk: number) => rows.filter((row) => row.desk === desk).length;
const thinnest = (rows: readonly Ticket[]) => IN_PLAY.reduce((least, desk) => (count(rows, desk) < count(rows, least) ? desk : least), IN_PLAY[0] as number);

function carryOut(rows: Row[], step: StepId): Row[] {
  switch (step) {
    case 'drop-old':
      return rows.filter((row) => row.origin !== 'old');
    case 'drop-south':
      return rows.filter((row) => row.origin !== 'south');
    case 'dedupe': {
      // Within one origin only: two customers may well write the same short sentence.
      const seen = new Map<string, number>();
      return rows.filter((row) => {
        const key = `${row.origin}/${row.desk}/${textOf(row)}`;
        const times = (seen.get(key) ?? 0) + 1;
        seen.set(key, times);
        return times === 1;
      });
    }
    case 'codes':
      return rows.map((row) => ({ ...row, words: row.words.filter((word) => !isCode(word)) }));
    case 'relabel-south':
      return rows.map((row) => (row.origin === 'south' ? { ...row, desk: row.truth } : row));
    case 'relabel-all':
      return rows.map((row) => ({ ...row, desk: row.truth }));
    case 'drop-wrong': {
      const model = train(rows);
      return rows.filter((row) => choose(model, DESKS.length, row.words) === row.desk);
    }
    case 'write-thin': {
      const desk = thinnest(rows);
      const source = random(74);
      return [...rows, ...Array.from({ length: 40 }, (_, index): Row => ({ id: 10_000 + index, origin: 'north', truth: desk, desk, words: writeTicket(desk, IN_PLAY, source) }))];
    }
    case 'copy-thin': {
      const desk = thinnest(rows);
      return [...rows, ...rows.filter((row) => row.desk === desk).flatMap((row) => new Array<Row>(9).fill(row))];
    }
    case 'synthetic': {
      // The variations keep the label and most of the wording of the ticket they came from.
      const source = random(75);
      const variations = Array.from({ length: 600 }, (_, index): Row => {
        const from = rows[source.int(rows.length)];
        const words = from.words.filter(() => source.next() < 0.85);
        return { ...from, id: 20_000 + index, words: words.length > 0 ? words : from.words };
      });
      return [...rows, ...variations];
    }
  }
}

const train = (rows: readonly Ticket[]) => trainRouter(rows, DESKS.length, COLUMNS, 500, 0.03, 0.001);

export const prepare = (steps: readonly StepId[]): Row[] => STEPS.filter((step) => steps.includes(step)).reduce(carryOut, [...RAW]);

export interface Outcome {
  rows: Row[];
  model: Float64Array;
  /** Share of the training rows that the model reproduces: what a dashboard would proudly show. */
  own: number;
  checked: number;
  /** Per desk in play: share found, and where the lost ones went most often. */
  desks: { desk: number; found: number; lostTo: number | null }[];
}

const cache = new Map<string, Outcome>();

/** Prepares the data with these steps, trains a model on them and tries it on the checked tickets. */
export function outcomeOf(steps: readonly StepId[]): Outcome {
  const key = STEPS.filter((step) => steps.includes(step)).join();
  const known = cache.get(key);
  if (known) return known;
  const rows = prepare(steps);
  const model = train(rows);
  const answers = CHECKED.map(({ words, desk }) => ({ desk, said: choose(model, DESKS.length, words) }));
  const desks = IN_PLAY.map((desk) => {
    const mine = answers.filter((answer) => answer.desk === desk);
    const lost = mine.filter(({ said }) => said !== desk).map(({ said }) => said);
    const times = (other: number) => lost.filter((said) => said === other).length;
    return { desk, found: 1 - lost.length / mine.length, lostTo: lost.length === 0 ? null : lost.reduce((most, said) => (times(said) > times(most) ? said : most)) };
  });
  const outcome: Outcome = {
    rows,
    model,
    own: rows.filter(({ words, desk }) => choose(model, DESKS.length, words) === desk).length / rows.length,
    checked: answers.filter(({ desk, said }) => desk === said).length / answers.length,
    desks,
  };
  cache.set(key, outcome);
  return outcome;
}

// --- Ways to look at the data ------------------------------------------------------

/** The largest groups of identical tickets. */
export function twins(rows: readonly Row[], most = 5): { row: Row; times: number }[] {
  const groups = new Map<string, { row: Row; times: number }>();
  for (const row of rows) {
    const key = `${row.origin}/${row.desk}/${textOf(row)}`;
    const group = groups.get(key);
    if (group) group.times += 1;
    else groups.set(key, { row, times: 1 });
  }
  return [...groups.values()].sort((a, b) => b.times - a.times).slice(0, most);
}

/** Two experienced people label up to 40 tickets of each origin again, without seeing the first label. */
export function secondOpinion(rows: readonly Row[]): { origin: Origin; read: number; agreed: number; dispute: { first: number; second: number; times: number } | null }[] {
  return ORIGINS.map((origin) => {
    const read = rows.filter((row) => row.origin === origin).slice(0, 40);
    const against = read.filter((row) => row.desk !== row.truth);
    return {
      origin,
      read: read.length,
      agreed: read.length === 0 ? 1 : 1 - against.length / read.length,
      dispute: against.length === 0 ? null : { first: against[0].desk, second: against[0].truth, times: against.filter((row) => row.desk === against[0].desk && row.truth === against[0].truth).length },
    };
  });
}

/** The words that speak most strongly for a desk, by the weights of the model. */
export function strongest(model: Float64Array, desk: number, most = 3): { word: number; weight: number }[] {
  return Array.from({ length: COLUMNS }, (_, word) => ({ word, weight: model[desk * COLUMNS + word] })).sort((a, b) => b.weight - a.weight).slice(0, most);
}
