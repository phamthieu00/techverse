import type { ComponentType } from 'react';
import type { Locale, LocalizedText } from '@techverse/i18n';
import type { ChallengeDefinition, LabDefinition, Trace } from '@techverse/lab-engine';
import type { IslandScene } from './scene';

/**
 * The contract every territory implements. A domain is a self-contained
 * package that exports one `DomainManifest`; the platform never names a
 * specific domain, it only reads manifests from the registry.
 *
 *   WORLD → DOMAIN → DISTRICT → BUILDING → UNIT (theory | visualization | lab | challenge)
 */
export type DomainKind = 'island' | 'kingdom' | 'citadel' | 'fortress' | 'city' | 'continent' | 'laboratory';

export type UnitKind = 'theory' | 'visualization' | 'lab' | 'challenge';
export const UNIT_KINDS: readonly UnitKind[] = ['theory', 'visualization', 'lab', 'challenge'];

export interface DomainPalette {
  /** Identity colour: labels, progress ring, bridge lights. */
  primary: string;
  /** Secondary colour for highlights. */
  accent: string;
  /** Soft light cast on the sea beneath the island. */
  glow: string;
}

export interface UnitMeta {
  /** Globally unique: `domain.building.unit`. */
  id: string;
  kind: UnitKind;
  title: LocalizedText;
  summary: LocalizedText;
  /** Rough time to complete, in minutes. */
  minutes: number;
}

// --- Lesson content (authored per locale, loaded on demand) ------------------

export type LessonBlock =
  | { type: 'heading'; text: string }
  /** Paragraph. Supports `code` and **strong** inline. */
  | { type: 'p'; text: string }
  | { type: 'list'; ordered?: boolean; items: string[] }
  | { type: 'callout'; tone: 'info' | 'tip' | 'warn'; title?: string; text: string }
  | { type: 'terms'; items: { term: string; definition: string }[] }
  | { type: 'code'; title?: string; code: string }
  | { type: 'table'; head: string[]; rows: string[][] }
  /** Stacked layers: encapsulation, a certificate chain, a protocol stack. */
  | { type: 'stack'; title?: string; layers: { label: string; detail?: string; tone?: DiagramTone }[] }
  /** A header or address laid out by bit width, wrapping at `width` bits. */
  | { type: 'bitfield'; title?: string; width: number; fields: { label: string; bits: number; tone?: DiagramTone }[] }
  /** A static message ladder between a few actors. */
  | { type: 'sequence'; title?: string; actors: string[]; messages: { from: number; to: number; label: string; note?: string }[] };

export type DiagramTone = 'primary' | 'accent' | 'muted' | 'good' | 'warn';

export interface QuizQuestion {
  question: string;
  options: string[];
  /** Index of the correct option. */
  answer: number;
  explanation: string;
}

export interface Lesson {
  blocks: LessonBlock[];
  /** A short knowledge check; passing it completes the unit. */
  check: QuizQuestion[];
}

export interface TraceScenario {
  id: string;
  label: LocalizedText;
  description?: LocalizedText;
  /** Deterministic: builds the same trace every time. */
  build(): Trace;
}

/** How a challenge was solved. Without one, a custom challenge counts as a clean first try. */
export interface CustomUnitResult {
  /** 0..100 */
  score: number;
  hintsUsed: number;
  attempts: number;
}

export interface CustomUnitProps {
  unit: UnitMeta;
  /** The learner asked for less motion, in the system settings or in the app. */
  reducedMotion: boolean;
  onComplete: (result?: CustomUnitResult) => void;
}

export type UnitContent =
  | { kind: 'theory'; load(locale: Locale): Promise<Lesson> }
  | {
      kind: 'visualization';
      intro: LocalizedText;
      /** One or more variants of the mechanism, e.g. success and failure. */
      scenarios: TraceScenario[];
      /** Which view opens first. */
      view?: 'topology' | 'ladder';
    }
  | { kind: 'lab'; lab: LabDefinition }
  | { kind: 'challenge'; challenge: ChallengeDefinition }
  /** Escape hatch: a domain may render a unit entirely by itself. */
  | { kind: 'custom'; component: ComponentType<CustomUnitProps> };

/** Everything behind a building's door, keyed by unit id. */
export interface BuildingContent {
  units: Record<string, UnitContent>;
}

export interface Building {
  id: string;
  name: LocalizedText;
  summary: LocalizedText;
  /** `planned` buildings appear on the map with their topic catalog but cannot be entered. */
  status: 'open' | 'planned';
  /** The `site` of the scene parts that depict this building. */
  site: string;
  /** What this building teaches, as a catalog. */
  topics: LocalizedText[];
  units: UnitMeta[];
  /** Lazy content loader; required for `open` buildings. */
  load?: () => Promise<BuildingContent>;
}

export interface District {
  id: string;
  name: LocalizedText;
  description: LocalizedText;
  buildings: Building[];
}

/** A bridge: how this domain relates to another one. */
export interface DomainLink {
  to: string;
  title: LocalizedText;
  relation: LocalizedText;
  /** Concepts that live on both sides of the bridge. */
  concepts: LocalizedText[];
}

export interface ProgressConfig {
  /** Relative weight of each unit kind when computing mastery. */
  weights: Record<UnitKind, number>;
}

export const DEFAULT_PROGRESS: ProgressConfig = {
  weights: { theory: 1, visualization: 1, lab: 2, challenge: 3 },
};

export interface DomainManifest {
  id: string;
  kind: DomainKind;
  name: LocalizedText;
  tagline: LocalizedText;
  description: LocalizedText;
  /** `live` territories are fully playable; `foundation` ones are mapped and catalogued. */
  status: 'live' | 'foundation';
  palette: DomainPalette;
  /** Centre of the island in world coordinates, and its drawing scale. */
  map: { x: number; y: number; scale?: number };
  scene: IslandScene;
  districts: District[];
  links: DomainLink[];
  /** Suggested order through the buildings, by building id. */
  learningPath: string[];
  progress: ProgressConfig;
}

// --- Missions ----------------------------------------------------------------

export interface MissionStep {
  id: string;
  domainId: string;
  title: LocalizedText;
  description: LocalizedText;
  /** The step is done when every one of these units is completed. */
  unitIds: string[];
}

export interface Mission {
  id: string;
  title: LocalizedText;
  summary: LocalizedText;
  /** What the learner can do once the mission is complete. */
  outcome: LocalizedText;
  steps: MissionStep[];
}
