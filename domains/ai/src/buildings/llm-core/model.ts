/**
 * A deterministic toy language model for the LLM Core: fixed next-token
 * logits for a few prompts, softmax with temperature, top-p (nucleus)
 * filtering, and sampling driven by a seeded pseudo-random generator.
 *
 * The logits are invented for teaching; the arithmetic is the real one.
 * No Date, no Math.random: the same seed always draws the same numbers.
 *
 * This module has no imports so it can be reasoned about (and run) on its own.
 */

export interface Candidate {
  /** The token as text, including its leading space when it has one. */
  token: string;
  logit: number;
  /** Tokens that would derail the text: kept in the vocabulary so the tail is realistic. */
  junk?: boolean;
}

export interface PromptCase {
  id: 'factual' | 'creative' | 'reply';
  prompt: string;
  /** Pieces of the prompt as a tokenizer would split them, with toy vocabulary ids. */
  tokens: { text: string; id: number }[];
  candidates: Candidate[];
}

export const FACTUAL: PromptCase = {
  id: 'factual',
  prompt: 'Q: What is the capital of Australia? A: The capital of Australia is',
  tokens: [
    { text: 'Q', id: 48 },
    { text: ':', id: 25 },
    { text: ' What', id: 3639 },
    { text: ' is', id: 374 },
    { text: ' the', id: 279 },
    { text: ' capital', id: 6864 },
    { text: ' of', id: 315 },
    { text: ' Australia', id: 8494 },
    { text: '?', id: 30 },
    { text: ' A', id: 362 },
    { text: ':', id: 25 },
    { text: ' The', id: 578 },
    { text: ' capital', id: 6864 },
    { text: ' of', id: 315 },
    { text: ' Australia', id: 8494 },
    { text: ' is', id: 374 },
  ],
  candidates: [
    { token: ' Canberra', logit: 6.4 },
    { token: ' Sydney', logit: 3.6 },
    { token: ' Melbourne', logit: 2.3 },
    { token: ' located', logit: 1.6 },
    { token: ' a', logit: 1.2 },
    { token: ' not', logit: 0.4 },
  ],
};

export const CREATIVE: PromptCase = {
  id: 'creative',
  prompt: 'Write a tagline. Our new coffee tastes',
  tokens: [
    { text: 'Write', id: 8144 },
    { text: ' a', id: 264 },
    { text: ' tag', id: 4877 },
    { text: 'line', id: 1074 },
    { text: '.', id: 13 },
    { text: ' Our', id: 5751 },
    { text: ' new', id: 502 },
    { text: ' coffee', id: 11033 },
    { text: ' tastes', id: 36263 },
  ],
  candidates: [
    { token: ' bold', logit: 2.4 },
    { token: ' smooth', logit: 2.3 },
    { token: ' rich', logit: 2.1 },
    { token: ' bright', logit: 1.9 },
    { token: ' fresh', logit: 1.8 },
    { token: ' like', logit: 1.6 },
    { token: ' warm', logit: 1.3 },
    { token: ' nutty', logit: 0.9 },
    { token: ' Canberra', logit: -0.8, junk: true },
    { token: ' ;;', logit: -1.0, junk: true },
    { token: ' 1987', logit: -1.1, junk: true },
    { token: ' the the', logit: -1.3, junk: true },
  ],
};

// --- Seeded randomness ------------------------------------------------------------

/** mulberry32: a small, well-known 32-bit PRNG. Returns numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fixed seed per prompt and run, so run 7 of the factual prompt always draws the same number. */
export function runSeed(caseId: PromptCase['id'], run: number): number {
  const base = caseId === 'factual' ? 1009 : 2003;
  return base * 7919 + run * 104729;
}

// --- Softmax, temperature and top-p ------------------------------------------------

export interface Probability {
  token: string;
  logit: number;
  /** softmax(logit / T) over all candidates. */
  p: number;
  /** Probability after top-p filtering and renormalisation; 0 when cut. */
  q: number;
  /** Cumulative `p` in descending order, used to decide the nucleus. */
  cumulative: number;
  inNucleus: boolean;
  junk: boolean;
}

/**
 * p_i = exp(z_i / T) / Σ_j exp(z_j / T). T = 0 is treated as the limit:
 * all probability on the highest logit (greedy decoding).
 */
export function softmax(logits: number[], temperature: number): number[] {
  if (logits.length === 0) return [];
  const best = Math.max(...logits);
  if (temperature <= 0) {
    const winner = logits.indexOf(best);
    return logits.map((_, index) => (index === winner ? 1 : 0));
  }
  // Subtracting the maximum does not change the result and avoids overflow.
  const weights = logits.map((logit) => Math.exp((logit - best) / temperature));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / total);
}

/** The full distribution for a prompt, sorted from most to least likely, with the nucleus marked. */
export function distribution(promptCase: PromptCase, temperature: number, topP: number): Probability[] {
  const probabilities = softmax(promptCase.candidates.map((candidate) => candidate.logit), temperature);
  const rows = promptCase.candidates
    .map((candidate, index) => ({ candidate, p: probabilities[index] ?? 0 }))
    .sort((a, b) => b.p - a.p || a.candidate.token.localeCompare(b.candidate.token));
  let cumulative = 0;
  let reached = false;
  const marked = rows.map(({ candidate, p }) => {
    // The nucleus is the smallest set of top tokens whose probability adds up to at least top_p.
    const inNucleus = !reached;
    cumulative += p;
    if (cumulative >= topP - 1e-9) reached = true;
    return { token: candidate.token, logit: candidate.logit, p, cumulative, inNucleus, junk: candidate.junk === true };
  });
  const kept = marked.reduce((sum, row) => sum + (row.inNucleus ? row.p : 0), 0);
  return marked.map((row) => ({ ...row, q: row.inNucleus && kept > 0 ? row.p / kept : 0 }));
}

/** Inverse-CDF sampling: walk the renormalised probabilities until their sum passes `u`. */
export function pick(rows: Probability[], u: number): Probability {
  let sum = 0;
  const nucleus = rows.filter((row) => row.q > 0);
  for (const row of nucleus) {
    sum += row.q;
    if (u < sum) return row;
  }
  const last = nucleus[nucleus.length - 1] ?? rows[0];
  if (!last) throw new Error('empty distribution');
  return last;
}

export interface Draw {
  run: number;
  u: number;
  token: string;
  junk: boolean;
}

export function sampleRuns(promptCase: PromptCase, temperature: number, topP: number, runs: number): Draw[] {
  const rows = distribution(promptCase, temperature, topP);
  return Array.from({ length: runs }, (_, index) => {
    const run = index + 1;
    const u = seededRandom(runSeed(promptCase.id, run))();
    const chosen = pick(rows, u);
    return { run, u, token: chosen.token, junk: chosen.junk };
  });
}

export function tally(draws: Draw[]): { token: string; count: number; junk: boolean }[] {
  const counts = new Map<string, { token: string; count: number; junk: boolean }>();
  for (const draw of draws) {
    const entry = counts.get(draw.token) ?? { token: draw.token, count: 0, junk: draw.junk };
    entry.count += 1;
    counts.set(draw.token, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.token.localeCompare(b.token));
}

// --- Token counting ------------------------------------------------------------------

/**
 * Rule of thumb for English: about 4 characters per token. Real tokenizers
 * differ by model and language (Vietnamese text usually needs more tokens per
 * character), so production code should count with the model's own tokenizer.
 */
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export const percent = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;
