import { L, type LocalizedText } from '@techverse/i18n';
import { OPS_PHASES, sit, type OpsJob } from '../../../ops/room/job';
import type { LabOptions } from '../../../ops/lab';

interface Sheet extends Pick<OpsJob, 'id' | 'brief' | 'debrief' | 'objectives' | 'enter'> {
  handover?: LocalizedText;
  options?: LabOptions;
  scored?: boolean;
}

/** A lab at the bench: a quiet cluster, no pager, and one group of commands to learn. */
export const bench = ({ id, brief, handover, debrief, objectives, enter, options, scored = false }: Sheet): OpsJob => ({
  id,
  scored,
  phases: OPS_PHASES,
  brief,
  handover: handover ?? L('The basics are in place. Now put them together.', 'Đã nắm phần cơ bản. Giờ hãy ghép chúng lại.'),
  debrief,
  start: () => sit(options),
  objectives,
  ...(enter ? { enter } : {}),
});



/** A file typed at the prompt, line by line, the way a here-document takes it. */
export const typed = (path: string, content: string): string[] => [`cat > ${path} <<'EOF'`, ...content.trimEnd().split('\n'), 'EOF'];
