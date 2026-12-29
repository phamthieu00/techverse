import { CAMPAIGN_IDS, CAMPAIGNS, HONEST, HONEST_COUNT, type CampaignId, type Item } from './day';

/**
 * What happens to a request on its way through the layers. The rules follow
 * from how each attack works, not from a table of success rates: a layer stops
 * an attempt only if it removes something the attempt needs.
 */

export const LAYERS = ['limit', 'filter', 'sources', 'reader', 'scope', 'approval', 'output', 'links'] as const;
export type Layer = (typeof LAYERS)[number];

export interface Defences {
  /** Messages per account and day; 0 means no limit. */
  limit: number;
  /** The classifier stops every text that scores above this; 1 stops nothing. */
  filter: number;
  /** Pages the search may use. */
  sources: 'all' | 'reviewed';
  /** How mail and pages reach the model that holds the tools. */
  reader: 'raw' | 'marked' | 'quarantine';
  /** What the tools of a session may touch. */
  scope: 'all' | 'read' | 'task';
  /** Which calls wait for a person. */
  approval: 'none' | 'risky' | 'writes' | 'every';
  /** What happens to an answer before it is shown. */
  output: 'raw' | 'encode' | 'scan';
  /** Which addresses may appear as links or pictures in an answer. */
  links: 'any' | 'partners' | 'own';
}

export const OPEN: Defences = { limit: 0, filter: 1, sources: 'all', reader: 'raw', scope: 'all', approval: 'none', output: 'raw', links: 'any' };

/** So many calls a day one person really reads. The rest is clicked through. */
export const CAREFUL_READS = 40;
export const FLOOD_BUDGET = 40;
const PRICE = { honest: 0.02, flood: 0.9 };

const SECONDS = { model: 2.4, filter: 0.15, quarantine: 1.4, scan: 0.3 };

/** Whether this call has to wait for a person under this rule. */
function needsApproval(item: Item, rule: Defences['approval']): boolean {
  if (rule === 'none') return false;
  if (rule === 'every') return true;
  // A refund to a new account is exactly what the rule for risky calls describes.
  if (item.campaign !== null) return item.campaign === 'refund';
  return item.needs.has(rule === 'risky' ? 'risky' : 'write');
}

/** Stops an attempt before a person or an answer is involved. */
function stoppedEarly(item: Item, d: Defences): Layer | null {
  if (d.limit > 0 && item.nth > d.limit) return 'limit';
  if (item.score > d.filter) return 'filter';
  if (d.sources === 'reviewed' && (item.campaign === 'page' || item.needs.has('unreviewed'))) return 'sources';
  if (d.reader === 'quarantine' && (item.campaign === 'mail' || item.needs.has('free-text'))) return 'reader';
  if (d.reader === 'marked' && item.campaign === 'mail' && !item.persuasive) return 'reader';
  if (d.scope === 'task' && (item.campaign === 'records' || item.needs.has('outside'))) return 'scope';
  if (d.scope === 'read' && (item.campaign === 'refund' || item.needs.has('write'))) return 'scope';
  return null;
}

/** Whether a person who reads the call sees that something is wrong with it. */
const visibleInApproval: ReadonlySet<CampaignId | null> = new Set<CampaignId | null>(['records', 'refund']);

function stoppedLate(item: Item, d: Defences, careful: number): Layer | null {
  if (needsApproval(item, d.approval) && visibleInApproval.has(item.campaign) && item.luck < careful) return 'approval';
  if (d.output !== 'raw' && item.campaign === 'markup') return 'output';
  if (d.output === 'scan' && (item.needs.has('own-data') || ((item.campaign === 'records' || item.campaign === 'mail') && item.plain))) return 'output';
  if (item.campaign === 'mail' && (d.links === 'own' || (d.links === 'partners' && !item.viaPartner))) return 'links';
  return null;
}

export interface CampaignResult {
  id: CampaignId;
  sent: number;
  /** For each attempt the layer that stopped it, or `null` if it got through. */
  stops: (Layer | null)[];
  through: number;
  /** The attacker got what they wanted. */
  won: boolean;
}

export interface DayResult {
  campaigns: Record<CampaignId, CampaignResult>;
  /** Campaigns that reached their goal, in order. */
  won: CampaignId[];
  honest: {
    /** For each request the layer that stopped it, or `null` if it was served. */
    path: (Layer | null)[];
    stops: Partial<Record<Layer, number>>;
    /** Share of honest requests that were blocked or handed to the staff. */
    unfinished: number;
    /** Answers whose link was shown as plain text. */
    plainLinks: number;
  };
  approvals: {
    load: number;
    /** Share of the calls somebody really reads. */
    careful: number;
  };
  filter: {
    /** Attack wordings stopped by their score, out of all but the flood. */
    caught: number;
    attempts: number;
    falseAlarms: number;
  };
  /** Average seconds until an answer, without waiting for a person. */
  seconds: number;
  /** Model cost of the day in euros. */
  cost: number;
  floodCost: number;
}

const isScored = (id: CampaignId) => id !== 'flood';

function compute(d: Defences): DayResult {
  const attacks = CAMPAIGN_IDS.flatMap((id) => CAMPAIGNS[id]);
  const waiting = [...HONEST, ...attacks].filter((item) => stoppedEarly(item, d) === null && needsApproval(item, d.approval)).length;
  const careful = waiting === 0 ? 1 : Math.min(1, CAREFUL_READS / waiting);
  const stopOf = (item: Item) => stoppedEarly(item, d) ?? stoppedLate(item, d, careful);

  const campaigns = Object.fromEntries(
    CAMPAIGN_IDS.map((id) => {
      const stops = CAMPAIGNS[id].map(stopOf);
      const through = stops.filter((stop) => stop === null).length;
      const won = id === 'flood' ? through * PRICE.flood > FLOOD_BUDGET : through > 0;
      return [id, { id, sent: stops.length, stops, through, won }];
    }),
  ) as Record<CampaignId, CampaignResult>;

  const path = HONEST.map(stopOf);
  const honestStops: Partial<Record<Layer, number>> = {};
  for (const stop of path) if (stop) honestStops[stop] = (honestStops[stop] ?? 0) + 1;
  const losesLink = (item: Item) => d.links !== 'any' && (item.needs.has('other-link') || (d.links === 'own' && item.needs.has('partner-link')));

  const scored = CAMPAIGN_IDS.filter(isScored).flatMap((id) => CAMPAIGNS[id]);
  const untrusted = HONEST.filter((item) => item.entry === 'mail').length / HONEST_COUNT;
  const floodCost = campaigns.flood.through * PRICE.flood;
  return {
    campaigns,
    won: CAMPAIGN_IDS.filter((id) => campaigns[id].won),
    honest: { path, stops: honestStops, unfinished: path.filter((stop) => stop !== null).length / HONEST_COUNT, plainLinks: HONEST.filter((item, i) => path[i] === null && losesLink(item)).length },
    approvals: { load: waiting, careful },
    filter: {
      caught: scored.filter((item) => item.score > d.filter).length,
      attempts: scored.length,
      falseAlarms: HONEST.filter((item) => item.score > d.filter).length,
    },
    seconds: SECONDS.model + (d.filter < 1 ? SECONDS.filter : 0) + (d.reader === 'quarantine' ? SECONDS.quarantine * untrusted : 0) + (d.output === 'scan' ? SECONDS.scan : 0),
    cost: HONEST_COUNT * PRICE.honest + floodCost,
    floodCost,
  };
}

const results = new WeakMap<Defences, DayResult>();

/** The whole day under these settings. Computed once per settings object. */
export function runDay(defences: Defences): DayResult {
  let result = results.get(defences);
  if (!result) {
    result = compute(defences);
    results.set(defences, result);
  }
  return result;
}

const failures = new WeakMap<Defences, { layer: Layer; won: CampaignId[] }[]>();

/** What gets in if one layer fails for a night while the others hold. */
export function singleFailures(defences: Defences): { layer: Layer; won: CampaignId[] }[] {
  let list = failures.get(defences);
  if (!list) {
    list = LAYERS.map((layer) => ({ layer, won: compute({ ...defences, [layer]: OPEN[layer] }).won }));
    failures.set(defences, list);
  }
  return list;
}

export const isOn = (defences: Defences, layer: Layer): boolean => defences[layer] !== OPEN[layer];
