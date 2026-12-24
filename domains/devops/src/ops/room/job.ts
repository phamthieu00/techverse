import { L, type LocalizedText } from '@techverse/i18n';
import { JobRun, type Job, type Objective, type PhaseStyle, type Session } from '@techverse/practice-room';
import { openLab, type LabOptions, type OpsLab } from '../lab';

/** What a learner is busy with. Repairs have to last; everything else is done once. */
export type OpsPhase = 'learn' | 'practice' | 'build' | 'detect' | 'stop' | 'repair' | 'page-1' | 'page-2' | 'page-3';

const page = (number: string): LocalizedText => L(`Page ${number}`, `Báo động ${number}`);
export const OPS_PHASES: Record<OpsPhase, PhaseStyle> = {
  learn: { label: L('Look around', 'Quan sát'), icon: 'eye', color: '#4fd1ff' },
  practice: { label: L('Practise', 'Thực hành'), icon: 'terminal', color: '#a78bff' },
  build: { label: L('Build it', 'Dựng lên'), icon: 'layers', color: '#7df9c9', holds: true },
  detect: { label: L('Investigate', 'Điều tra'), icon: 'search', color: '#ffb347' },
  stop: { label: L('Stop the damage', 'Chặn thiệt hại'), icon: 'warn', color: '#ff4f6d' },
  repair: { label: L('Repair', 'Sửa tận gốc'), icon: 'settings', color: '#4fa8ff', holds: true },
  'page-1': { label: page('1'), icon: 'warn', color: '#ff4f6d', holds: true },
  'page-2': { label: page('2'), icon: 'warn', color: '#ff7a5c', holds: true },
  'page-3': { label: page('3'), icon: 'warn', color: '#ffb347', holds: true },
};

export type OpsJob = Job<Session, OpsPhase>;
export type OpsObjective = Objective<Session, OpsPhase>;
export class OpsRun extends JobRun<Session, OpsPhase, OpsJob> {}

const labs = new WeakMap<Session, OpsLab>();

/** Opens a lab for a job. The job only ever sees the session; `labOf` leads back to the rest. */
export function sit(options?: LabOptions): Session {
  const lab = openLab(options);
  labs.set(lab.session, lab);
  return lab.session;
}

export function labOf(session: Session): OpsLab {
  const lab = labs.get(session);
  if (!lab) throw new Error('This session does not belong to an ops lab');
  return lab;
}

/** One line of a job sheet, with its check written against the lab. */
export function step(
  phase: OpsPhase,
  id: string,
  text: LocalizedText,
  hint: LocalizedText,
  commands: string[],
  done: (lab: OpsLab, since: number) => boolean,
  extra: Pick<OpsObjective, 'once' | 'final'> = {},
): OpsObjective {
  return { id, phase, text, hint, commands, done: (session, since) => done(labOf(session), since), ...extra };
}
