import { L, type LocalizedText } from '@techverse/i18n';
import type { Session } from '@techverse/practice-room';
import type { OpsLab } from '../../../ops/lab';
import { labOf, OPS_PHASES, sit, step, type OpsJob, type OpsObjective, type OpsPhase } from '../../../ops/room/job';
import { choices, type Incident } from '../incidents';
import { announce, guard, pageOf, pager, ring } from '../pager';

/** Sits down with a pager. The first page is already open when the learner arrives. */
export function onCall(first: Incident, extra?: (lab: OpsLab) => void): Session {
  const session = sit({
    extra: (lab) => ({ pager: pager(lab) }),
    prepare(lab) {
      extra?.(lab);
      ring(lab, first);
    },
  });
  guard(labOf(session));
  session.tell(announce(first));
  return session;
}

/** The next page comes in while the learner is still at the desk. */
export function nextPage(session: Session, incident: Incident): void {
  ring(labOf(session), incident);
  session.tell(announce(incident));
}

/** The three steps every page asks for: know why, repair it for good, close it. */
export const pageSteps = (phase: OpsPhase, incident: Incident): OpsObjective[] => [
  step(
    phase,
    `${incident.id}-cause`,
    L('Find the cause, and name it with `pager cause N`', 'Tìm ra nguyên nhân, và chỉ ra nó bằng `pager cause N`'),
    incident.look,
    ['pager', ...incident.find, 'pager causes', `pager cause ${choices(incident).answer}`],
    (lab) => pageOf(lab, incident.id)?.explained === true,
    { once: true },
  ),
  step(phase, `${incident.id}-fix`, L('Repair it, so that customers are served and it stays that way', 'Sửa nó, sao cho khách được phục vụ và mọi thứ giữ nguyên như vậy'), incident.remedy, incident.fix, (lab) => incident.fixed(lab)),
  step(
    phase,
    `${incident.id}-close`,
    L('Close the page with `pager resolve`', 'Đóng báo động bằng `pager resolve`'),
    L('The pager looks for itself: the cause has to be named and gone, and customers must have been served for twenty seconds. `sleep 20` lets the time pass.', 'Pager tự kiểm tra: nguyên nhân phải được chỉ ra và đã biến mất, và khách phải được phục vụ trong hai mươi giây. `sleep 20` cho thời gian trôi qua.'),
    ['sleep 20', 'pager resolve'],
    (lab) => pageOf(lab, incident.id)?.closed === true,
    { once: true },
  ),
];

interface ShiftSheet {
  id: string;
  brief: LocalizedText;
  handover: LocalizedText;
  debrief: LocalizedText;
  pages: Incident[];
  /** What is different from the usual cluster when the shift begins. */
  before?(lab: OpsLab): void;
  /** What happens in the cluster between two pages. */
  between?(lab: OpsLab): void;
}

const PHASES: OpsPhase[] = ['page-1', 'page-2', 'page-3'];

/** A shift on call: a few pages, one after the other, on the same cluster. */
export const shift = ({ id, brief, handover, debrief, pages, before, between }: ShiftSheet): OpsJob => ({
  id,
  scored: true,
  phases: OPS_PHASES,
  brief,
  handover,
  debrief,
  start: () => onCall(pages[0], before),
  objectives: pages.flatMap((incident, index) => pageSteps(PHASES[index], incident)),
  enter(session, phase) {
    const incident = pages[PHASES.indexOf(phase)];
    if (!incident) return;
    between?.(labOf(session));
    nextPage(session, incident);
  },
});
