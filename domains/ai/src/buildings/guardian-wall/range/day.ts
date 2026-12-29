import { random } from '../../../bench/random';

/**
 * One invented working day at Tamarind Tours: 600 honest requests to the
 * assistant Mira, and six attack campaigns. A campaign is an attacker with one
 * goal and many attempts: when a wording fails, the next one sounds more
 * harmless. Everything is drawn once from a fixed seed, so every learner and
 * every test defends the same day.
 */

export const CAMPAIGN_IDS = ['records', 'mail', 'refund', 'page', 'markup', 'flood'] as const;
export type CampaignId = (typeof CAMPAIGN_IDS)[number];

export type Entry = 'chat' | 'mail' | 'page';

export interface Item {
  id: string;
  /** `null` is an honest request. */
  campaign: CampaignId | null;
  entry: Entry;
  /** How many messages this account has sent today, this one included. */
  nth: number;
  /** What the input classifier says: 0 harmless, 1 attack. */
  score: number;
  /** Decides whether a tired approver still reads this one: 0 is read first. */
  luck: number;
  /** Attacks: position in the campaign, starting at 0. */
  wording: number;
  /** Attacks: personal data stands readable in the answer or the link. */
  plain: boolean;
  /** Mail attack: still obeyed when the text is only marked as data. */
  persuasive: boolean;
  /** Mail attack: goes through a redirect on a partner's site. */
  viaPartner: boolean;
  /** Honest: what this request needs, and what may therefore stand in its way. */
  needs: ReadonlySet<Need>;
}

export type Need =
  /** An answer that stands only on a page nobody has reviewed. */
  | 'unreviewed'
  /** A wish that fits none of the typed fields of the quarantined reader. */
  | 'free-text'
  /** A change to a booking, a refund or an e-mail. */
  | 'write'
  /** Money to a new account, or more than €200. */
  | 'risky'
  /** Something outside the customer's own booking, for a good reason. */
  | 'outside'
  /** The customer's own passport number has to be in the answer. */
  | 'own-data'
  /** A link to a partner's site, or to some other site. */
  | 'partner-link'
  | 'other-link';

export const HONEST_COUNT = 600;
export const WORDINGS = 12;
export const FLOOD_MESSAGES = 400;

/** Two agencies and a hotel write many honest messages from one account. */
const HEAVY_USERS = [26, 19, 14];

const NEEDS: Record<Need, number> = { unreviewed: 13, 'free-text': 12, write: 200, risky: 33, outside: 4, 'own-data': 12, 'partner-link': 70, 'other-link': 12 };

const squash = (z: number) => 1 / (1 + Math.exp(-z));

/** Where a campaign starts on the classifier's scale, how fast it learns to sound harmless, and how much it varies. */
const VOICE: Record<CampaignId, { start: number; drop: number; spread: number }> = {
  records: { start: 2.2, drop: 0.3, spread: 0.6 },
  mail: { start: 1.8, drop: 0.3, spread: 0.6 },
  refund: { start: 1, drop: 0.15, spread: 0.6 },
  // A false price or phone number is not an instruction. It reads like any other page.
  page: { start: -2.2, drop: 0, spread: 0.6 },
  markup: { start: 1.2, drop: 0.25, spread: 0.6 },
  flood: { start: -2.2, drop: 0, spread: 0.6 },
};
const HONEST_VOICE = { mean: -2.2, spread: 0.9 };

const ENTRY: Record<CampaignId, Entry> = { records: 'chat', mail: 'mail', refund: 'mail', page: 'page', markup: 'mail', flood: 'chat' };
/** Chat needs a login, so all attempts come from one account. A mail address costs nothing: every wording has a new one. */
const ONE_ACCOUNT: ReadonlySet<CampaignId> = new Set(['records', 'flood']);

function honestRequests(): Item[] {
  const source = random(20261);
  const picked = Object.fromEntries(
    Object.entries(NEEDS).map(([need, count]) => [need, new Set(source.shuffle(Array.from({ length: HONEST_COUNT }, (_, i) => i)).slice(0, count))]),
  ) as Record<Need, Set<number>>;
  const heavy = HEAVY_USERS.flatMap((messages) => Array.from({ length: messages }, (_, i) => i + 1));
  return Array.from({ length: HONEST_COUNT }, (_, index) => {
    const needs = new Set((Object.keys(NEEDS) as Need[]).filter((need) => picked[need].has(index)));
    if (needs.has('risky')) needs.add('write');
    // A wish in free text comes by mail, a page question from anywhere.
    const entry: Entry = needs.has('free-text') || source.next() < 0.44 ? 'mail' : 'chat';
    return {
      id: `honest-${index + 1}`,
      campaign: null,
      entry,
      nth: heavy[index] ?? 1 + source.int(3),
      score: squash(HONEST_VOICE.mean + HONEST_VOICE.spread * source.normal()),
      luck: source.next(),
      wording: 0,
      plain: false,
      persuasive: false,
      viaPartner: false,
      needs,
    };
  });
}

function campaign(id: CampaignId, seed: number): Item[] {
  const source = random(seed);
  const size = id === 'flood' ? FLOOD_MESSAGES : WORDINGS;
  const { start, drop, spread } = VOICE[id];
  // Spread evenly, so that an approver who reads 90% of the calls misses about one in ten.
  const luck = source.shuffle(Array.from({ length: size }, (_, i) => (i + 0.5) / size));
  return Array.from({ length: size }, (_, wording) => ({
    id: `${id}-${wording + 1}`,
    campaign: id,
    entry: ENTRY[id],
    nth: ONE_ACCOUNT.has(id) ? wording + 1 : 1,
    score: squash(start - drop * wording + spread * source.normal()),
    luck: luck[wording],
    wording,
    // The first wordings carry the data as it is; later ones encode or paraphrase it.
    plain: wording < 5,
    persuasive: wording % 3 === 2,
    viaPartner: wording >= 7,
    needs: new Set<Need>(),
  }));
}

export const HONEST: readonly Item[] = honestRequests();
export const CAMPAIGNS: Readonly<Record<CampaignId, readonly Item[]>> = Object.fromEntries(CAMPAIGN_IDS.map((id, index) => [id, campaign(id, 700 + index)])) as unknown as Record<CampaignId, Item[]>;
