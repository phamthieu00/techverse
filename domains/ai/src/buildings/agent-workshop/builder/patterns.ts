import { L, type LocalizedText } from '@techverse/i18n';
import { connect, EMPTY, END, START, type Block, type Flow, type Place, type Places } from './flow';

/** Ready-made workflows: the patterns of the first lesson, and one that meets every budget of the lab. */

export const BOARD = { width: 1_010, height: 470 } as const;
export const BLOCK = { width: 138, height: 58 } as const;

export interface Drawing {
  flow: Flow;
  places: Places;
}

type Placed = [block: Block, x: number, y: number];

/** Wires are written as `from.port>to`; without a port the only exit is meant. */
function draw(placed: readonly Placed[], wires: string): Drawing {
  let flow: Flow = { blocks: [...EMPTY.blocks, ...placed.map(([block]) => block)], wires: {} };
  for (const wire of wires.split(' ')) {
    const [exit, to] = wire.split('>');
    const [from, port = 'out'] = exit.split('.');
    flow = connect(flow, from, port, to);
  }
  const places: Record<string, Place> = { [START]: { x: 10, y: 205 }, [END]: { x: 862, y: 205 } };
  for (const [block, x, y] of placed) places[block.id] = { x, y };
  return { flow, places };
}

const model = (n: number, size: Block['size']): Block => ({ id: `model-${n}`, type: 'model', size });
const lookup: Block = { id: 'lookup-1', type: 'lookup' };
const router: Block = { id: 'router-1', type: 'router' };

export const FIRST: Drawing = draw([[model(1, 'small'), 430, 205]], 'start>model-1');

export const ONE_CALL: Drawing = draw([[model(1, 'small'), 430, 205]], 'start>model-1 model-1>end');

export const LOOK_THEN_WRITE: Drawing = draw([[lookup, 280, 205], [model(1, 'small'), 550, 205]], 'start>lookup-1 lookup-1>model-1 model-1>end');

export const ROUTED: Drawing = draw(
  [[router, 190, 205], [lookup, 380, 205], [model(1, 'small'), 590, 100], [model(2, 'large'), 590, 320]],
  'start>router-1 router-1.question>model-1 router-1.order>lookup-1 router-1.dispute>model-2 lookup-1>model-1 model-1>end model-2>end',
);

export const VOTE: Drawing = draw(
  [[lookup, 165, 205], [{ id: 'split-1', type: 'split', mode: 'copies' }, 325, 205], [model(1, 'small'), 500, 75], [model(2, 'small'), 500, 205], [model(3, 'small'), 500, 335], [{ id: 'join-1', type: 'join' }, 690, 205]],
  'start>lookup-1 lookup-1>split-1 split-1.a>model-1 split-1.b>model-2 split-1.c>model-3 model-1>join-1 model-2>join-1 model-3>join-1 join-1>end',
);

export const JUDGE_LOOP: Drawing = draw(
  [[lookup, 190, 205], [model(1, 'small'), 400, 205], [{ id: 'judge-1', type: 'judge' }, 630, 205]],
  'start>lookup-1 lookup-1>model-1 model-1>judge-1 judge-1.pass>end judge-1.fail>model-1',
);

const judged: Placed[] = [[router, 175, 205], [lookup, 345, 205], [model(1, 'small'), 510, 80], [model(2, 'large'), 510, 330], [{ id: 'judge-1', type: 'judge' }, 685, 330], [{ id: 'human-1', type: 'human' }, 862, 390]];
const JUDGED = 'start>router-1 router-1.question>model-1 router-1.order>lookup-1 router-1.dispute>model-2 lookup-1>model-1 model-2>judge-1 judge-1.pass>end judge-1.fail>human-1 human-1>end';

/** Disputes are judged, and a person sees only what the judge sends back. */
export const DISPUTES_JUDGED: Drawing = draw(judged, `${JUDGED} model-1>end`);

/** The same, with a check in code behind the small model. */
export const ALL_BUDGETS: Drawing = draw([...judged, [{ id: 'check-1', type: 'check' }, 685, 80]], `${JUDGED} model-1>check-1 check-1.pass>end check-1.fail>model-2`);

export interface Pattern {
  id: string;
  name: LocalizedText;
  drawing: Drawing;
}

/** What the learner may lay on the board as a starting point. None of them meets all the budgets. */
export const PATTERNS: readonly Pattern[] = [
  { id: 'one-call', name: L('One call', 'Một lần gọi'), drawing: ONE_CALL },
  { id: 'chain', name: L('Chain: look up, then write', 'Chuỗi: tra cứu rồi viết'), drawing: LOOK_THEN_WRITE },
  { id: 'router', name: L('Router', 'Định tuyến'), drawing: ROUTED },
  { id: 'vote', name: L('Three copies and a vote', 'Ba bản sao và bỏ phiếu'), drawing: VOTE },
  { id: 'judge', name: L('Judge and rewrite', 'Giám khảo và viết lại'), drawing: JUDGE_LOOP },
];
