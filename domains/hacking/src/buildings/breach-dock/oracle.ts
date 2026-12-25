/**
 * A toy model of blind SQL injection, for people who have to recognise and
 * stop it. The shop, its data and its endpoints are invented, and a "question"
 * is a comparison in this file, never a line of SQL. What matters is the
 * arithmetic: how much a single yes or no gives away, and which way of
 * building a query leaves no question to answer.
 */

export const SHOP = 'shop.paperboat.example';
/** Printable ASCII, the range a guesser has to search. */
export const FIRST_CODE = 32;
export const LAST_CODE = 126;

export interface Question {
  /** "Is the character after this one?" */
  pivot: string;
  answer: boolean;
  low: number;
  high: number;
}

/** Halve the range with every answer until a single character is left. */
export function askForCharacter(secret: string): { questions: Question[]; found: string } {
  const code = secret.charCodeAt(0);
  let low = FIRST_CODE;
  let high = LAST_CODE;
  const questions: Question[] = [];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const answer = code > middle;
    if (answer) low = middle + 1;
    else high = middle;
    questions.push({ pivot: String.fromCharCode(middle), answer, low, high });
  }
  return { questions, found: String.fromCharCode(low) };
}

/** Upper limit, for planning: each character takes at most this many answers. */
export const QUESTIONS_PER_CHARACTER = Math.ceil(Math.log2(LAST_CODE - FIRST_CODE + 1));
export const requestsFor = (characters: number): number => characters * QUESTIONS_PER_CHARACTER;

/** Where a value from outside lands in the query. */
export type Position = 'text' | 'number' | 'identifier';
export type Handling = 'concat' | 'escape' | 'parameter' | 'allow-list';

/**
 * Whether text from a visitor is still parsed as SQL. Escaping quotes only
 * means something between quotes; a parameter is a value in every position;
 * an allow-list replaces the text with one of the program's own.
 */
export function visitorTextIsParsed(handling: Handling, position: Position): boolean {
  if (handling === 'concat') return true;
  if (handling === 'escape') return position !== 'text';
  return false;
}

/** A bound value cannot name a column: the database then sorts by a constant, that is, not at all. */
export const featureWorks = (handling: Handling, position: Position): boolean => !(handling === 'parameter' && position === 'identifier');

export type DbUser = 'owner' | 'read-only' | 'scoped';
export type Table = 'products' | 'orders' | 'customers' | 'vouchers';

const READABLE: Record<DbUser, readonly Table[]> = {
  owner: ['products', 'orders', 'customers', 'vouchers'],
  'read-only': ['products', 'orders', 'customers', 'vouchers'],
  // The report page connects as a user of its own that sees what the report shows.
  scoped: ['products'],
};

export const canRead = (user: DbUser, table: Table): boolean => READABLE[user].includes(table);
/** The checkout has to store orders. */
export const canStoreOrders = (user: DbUser): boolean => user !== 'read-only';
