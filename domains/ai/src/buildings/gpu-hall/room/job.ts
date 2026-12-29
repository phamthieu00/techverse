import { L, type LocalizedText } from '@techverse/i18n';
import { JobRun, WRONG, type Command, type Job, type Objective, type PhaseStyle, type Session } from '@techverse/practice-room';
import { labOf, type GpuLab } from '../lab';

/** What a learner is busy with. What is built or repaired has to last; everything else is done once. */
export type GpuPhase = 'look' | 'serve' | 'stop' | 'build' | 'build-more' | 'find' | 'repair' | 'prove';

export const GPU_PHASES: Record<GpuPhase, PhaseStyle> = {
  look: { label: L('Look around', 'Quan sát'), icon: 'eye', color: '#4fd1ff' },
  serve: { label: L('Serve', 'Phục vụ'), icon: 'terminal', color: '#a78bff' },
  stop: { label: L('Stop and start again', 'Dừng rồi chạy lại'), icon: 'settings', color: '#7df9c9' },
  build: { label: L('Build it', 'Dựng lên'), icon: 'layers', color: '#7df9c9', holds: true },
  'build-more': { label: L('Two cards', 'Hai card'), icon: 'layers', color: '#ffb347', holds: true },
  find: { label: L('Investigate', 'Điều tra'), icon: 'search', color: '#ffb347' },
  repair: { label: L('Repair', 'Sửa tận gốc'), icon: 'settings', color: '#4fa8ff', holds: true },
  prove: { label: L('Prove it', 'Chứng minh'), icon: 'check', color: '#3ddc97' },
};

export type GpuJob = Job<Session, GpuPhase>;
export type GpuObjective = Objective<Session, GpuPhase>;
export class GpuRun extends JobRun<Session, GpuPhase, GpuJob> {}

/** One line of a job sheet, with its check written against the lab. */
export function step(phase: GpuPhase, id: string, text: LocalizedText, hint: LocalizedText, commands: string[], done: (lab: GpuLab, since: number) => boolean, extra: Pick<GpuObjective, 'once' | 'final'> = {}): GpuObjective {
  return { id, phase, text, hint, commands, done: (session, since) => done(labOf(session), since), ...extra };
}

export const knows = (lab: GpuLab, ...facts: string[]): boolean => facts.every((fact) => lab.world.facts.has(fact));
/** Whether the learner has read a file whose text matches. */
export const hasRead = (lab: GpuLab, pattern: RegExp): boolean => {
  const { fs } = lab.host;
  return [...lab.world.facts].some((fact) => {
    const path = /^read:gpu-1:(.*)$/.exec(fact)?.[1];
    return path !== undefined && fs.exists(path) && fs.stat(path).type === 'file' && pattern.test(fs.read(path));
  });
};

export interface Cause {
  id: string;
  text: LocalizedText;
  right?: true;
  /** Why this one does not explain what is seen, or for the right one, why it does. */
  because: LocalizedText;
}

/** `diagnose` lists what could be wrong, `diagnose N` commits to one of them. */
export function diagnosis(causes: readonly Cause[]): Command {
  return (ctx, args) => {
    const chosen = causes[Number(args[0]) - 1];
    if (!chosen) {
      const list = (locale: 'en' | 'vi') => causes.map((cause, index) => `  ${index + 1}  ${cause.text[locale]}`).join('\n');
      return { note: { en: `What explains everything you have seen? Answer with diagnose and a number. A wrong answer costs points.\n\n${list('en')}`, vi: `Điều gì giải thích được mọi thứ bạn đã thấy? Trả lời bằng diagnose kèm một số. Trả lời sai sẽ bị trừ điểm.\n\n${list('vi')}` } };
    }
    ctx.world.facts.add(chosen.right ? 'diagnosed' : `${WRONG}${chosen.id}`);
    return { note: chosen.right ? { en: `Yes. ${chosen.because.en}`, vi: `Đúng. ${chosen.because.vi}` } : { en: `No. ${chosen.because.en}`, vi: `Không phải. ${chosen.because.vi}` } };
  };
}
