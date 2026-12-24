import { L } from '@techverse/i18n';
import { JobRun as PracticeRun, type Job as PracticeJob, type Objective as PracticeObjective, type PhaseStyle, type Session } from '@techverse/practice-room';

export { WRONG } from '@techverse/practice-room';

/** Which side the learner plays. Red phases collect evidence, blue phases repair. */
export type Phase = 'attack' | 'investigate' | 'defend';

export const PHASES: Record<Phase, PhaseStyle> = {
  attack: { label: L('Attack', 'Tấn công'), icon: 'target', color: '#ff4f6d' },
  investigate: { label: L('Investigate', 'Điều tra'), icon: 'search', color: '#ffb347' },
  defend: { label: L('Defend', 'Phòng thủ'), icon: 'lock', color: '#4fa8ff', holds: true },
};

export type Objective = PracticeObjective<Session, Phase>;

export interface Job extends PracticeJob<Session, Phase> {
  /** The machine this job is about; its lights in the rack follow the job. */
  target: 'shop' | 'backup';
}

export class JobRun extends PracticeRun<Session, Phase, Job> {}
