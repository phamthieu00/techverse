import { L, type LocalizedText } from '@techverse/i18n';
import type { Command, Result } from '@techverse/practice-room';
import { hash } from '../../../ops/cluster/units';
import { raise, type OpsLab } from '../../../ops/lab';
import { SHOP_FILES } from '../../../ops/production/manifests';
import { put } from '../../../ops/room/checks';
import { labOf, OPS_PHASES, sit, step, type OpsJob } from '../../../ops/room/job';
import { AREAS, choices, INCIDENTS, type Area, type Incident } from '../incidents';
import { announce, both, guard, pager, pagesOf, ring } from '../pager';

const solvedIn = (lab: OpsLab): Set<string> => new Set(pagesOf(lab).flatMap((page) => (page.closed ? [page.incident.id] : [])));
const areas = Object.keys(AREAS) as Area[];

const HELP = L(
  'drill            the list, with a mark at the ones you have solved\ndrill N          a fresh cluster with fault N\ndrill random     one you have not solved yet\ndrill hint       where to look, then what to do\ndrill solution   one way to do it, command by command',
  'drill            danh sách, có đánh dấu những bài bạn đã giải\ndrill N          một cluster mới tinh với sự cố số N\ndrill random     một bài bạn chưa giải\ndrill hint       nên nhìn vào đâu, rồi nên làm gì\ndrill solution   một cách làm, từng lệnh một',
);

const firstSentence = (text: string): string => /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;

function overview(lab: OpsLab): LocalizedText {
  const solved = solvedIn(lab);
  return both((t) =>
    [
      ...areas.flatMap((area) => [
        `${t(AREAS[area])}`,
        ...INCIDENTS.flatMap((incident, index) => (incident.area === area ? [` ${solved.has(incident.id) ? '✓' : ' '} ${String(index + 1).padStart(2)}  ${firstSentence(t(incident.page))}`] : [])),
      ]),
      '',
      `${t(L('Solved', 'Đã giải'))}: ${solved.size}/${INCIDENTS.length}`,
      '',
      t(HELP),
    ].join('\n'),
  );
}

/** Builds the cluster anew, puts the files of the team back, and breaks one thing. */
function begin(lab: OpsLab, incident: Incident): void {
  // A page nobody solved is torn up together with its cluster.
  const pages = pagesOf(lab);
  for (let index = pages.length - 1; index >= 0; index--) if (!pages[index].closed) pages.splice(index, 1);
  raise(lab);
  for (const [name, content] of Object.entries(SHOP_FILES)) put(lab, `shop/k8s/${name}`, content);
  ring(lab, incident);
}

/** Orders faults from the catalogue. */
export const drill = (lab: OpsLab): Command => {
  let hints = 0;
  return (_ctx, args): Result => {
    const [word = ''] = args;
    const open = pagesOf(lab).findLast((page) => !page.closed)?.incident;
    const start = (incident: Incident): Result => {
      hints = 0;
      begin(lab, incident);
      return { note: both((t) => `${t(L('A fresh cluster, and somebody has been at it', 'Một cluster mới tinh, và có người đã động tay vào'))}. ${t(AREAS[incident.area])}, ${INCIDENTS.indexOf(incident) + 1}/${INCIDENTS.length}.\n${t(announce(incident))}`) };
    };
    if (word === '' || word === 'list') return { note: overview(lab) };
    if (word === 'random') {
      const solved = solvedIn(lab);
      const left = INCIDENTS.filter((incident) => !solved.has(incident.id) && incident !== open);
      const pool = left.length > 0 ? left : INCIDENTS;
      return start(pool[hash(`drill/${lab.world.now}`) % pool.length]);
    }
    if (word === 'hint' || word === 'solution') {
      if (!open) return { note: L('No drill is running. Start one with drill N or drill random.', 'Chưa có bài nào đang chạy. Bắt đầu bằng drill N hoặc drill random.'), code: 1 };
      if (word === 'hint') return { note: ++hints === 1 ? open.look : both((t) => `${t(open.look)}\n\n${t(open.remedy)}`) };
      return { note: both((t) => `${t(L('One way to do it', 'Một cách làm'))}:\n${[...open.find, `pager cause ${choices(open).answer}`, ...open.fix, ...(open.fix.at(-1)?.startsWith('sleep') ? [] : ['sleep 20']), 'pager resolve'].map((line) => `  ${line}`).join('\n')}`) };
    }
    const chosen = INCIDENTS[Number(word) - 1];
    return chosen ? start(chosen) : { note: HELP, code: 1 };
  };
};

const gentlest = (area: Area): number => INCIDENTS.findIndex((incident) => incident.area === area) + 1;

/** Every fault of the catalogue, in any order, as often as one likes. */
export const drillRange: OpsJob = {
  id: 'drill-range',
  scored: false,
  phases: OPS_PHASES,
  brief: L(
    'Thirty-two faults, each on a cluster of its own. drill lists them, drill N starts one, and the pager takes over from there. Solve one of every kind to finish; the rest stays here for as long as you like.',
    'Ba mươi hai sự cố, mỗi cái trên một cluster riêng. drill liệt kê chúng, drill N bắt đầu một cái, và từ đó pager lo phần còn lại. Giải mỗi loại một bài là hoàn thành; phần còn lại vẫn ở đây bao lâu tuỳ bạn.',
  ),
  handover: L('Solve one of every kind.', 'Giải mỗi loại một bài.'),
  debrief: L(
    'One of every kind is solved. Faults repeat themselves all through a career, so come back to the ones that took long: drill random picks one you have not solved yet.',
    'Bạn đã giải mỗi loại một bài. Suốt sự nghiệp, các sự cố cứ lặp lại, nên hãy quay lại những bài đã làm bạn mất nhiều thời gian: drill random chọn một bài bạn chưa giải.',
  ),
  start() {
    const session = sit({ extra: (lab) => ({ pager: pager(lab), drill: drill(lab) }) });
    guard(labOf(session));
    session.tell(L('The cluster is healthy. Type drill to see what can happen to it.', 'Cluster đang khoẻ. Gõ drill để xem những gì có thể xảy ra với nó.'));
    return session;
  },
  objectives: areas.map((area) => {
    const incident = INCIDENTS[gentlest(area) - 1];
    return step(
      'practice',
      `area-${area}`,
      L(`Solve one fault of the kind: ${AREAS[area].en}`, `Giải một sự cố thuộc loại: ${AREAS[area].vi}`),
      L(`Number ${gentlest(area)} is the gentlest of its kind. While it runs, drill hint helps without giving everything away.`, `Số ${gentlest(area)} là bài nhẹ nhất trong loại này. Khi đang chạy, drill hint giúp bạn mà không tiết lộ hết.`),
      [`drill ${gentlest(area)}`, ...incident.find, `pager cause ${choices(incident).answer}`, ...incident.fix, 'sleep 20', 'pager resolve'],
      (lab) => pagesOf(lab).some((page) => page.closed && page.incident.area === area),
    );
  }),
};
