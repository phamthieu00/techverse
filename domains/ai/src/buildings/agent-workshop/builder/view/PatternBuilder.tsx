import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { BenchRoom, Choice, Pick, useFrames, useTask } from '../../../../bench';
import { blockOf, connect, KINDS, MAX_BLOCKS, newBlock, problems, type BlockType } from '../flow';
import { freePlace } from '../geometry';
import { PATTERNS } from '../patterns';
import { runStream, summarize } from '../stream';
import { builderTask, edit, finish, keepBoard, type Board } from '../task';
import { BlockPanel, WiringList } from './BlockPanel';
import { BoardView } from './BoardView';
import { Counters, Escaped } from './Counters';
import { KIND_NAME, problemText, TYPE_NAME } from './names';
import { Mark, Requests } from './Requests';

const TEXT = {
  run: L('Send the requests', 'Gửi các yêu cầu'),
  again: L('Send them again', 'Gửi lại'),
  pause: L('Pause', 'Tạm dừng'),
  go: L('Go on', 'Tiếp tục'),
  finish: L('Show the end result', 'Xem kết quả cuối'),
  speed: L('Speed', 'Tốc độ'),
  add: L('Add a block', 'Thêm khối'),
  full: L('The board holds {n} blocks. Remove one to add another.', 'Bảng chứa được {n} khối. Hãy xoá bớt một khối để thêm khối khác.'),
  pattern: L('Lay out a pattern', 'Bày sẵn một mẫu'),
  replace: L('This replaces the board.', 'Thao tác này thay toàn bộ bảng.'),
  choose: L('choose…', 'chọn…'),
  legend: L('What moves on the board', 'Thứ đang di chuyển trên bảng'),
  wrong: L('carries a wrong draft', 'mang một bản nháp sai'),
  notYet: L('This workflow cannot run yet', 'Workflow này chưa chạy được'),
  ready: L('Ready. The counters start when the requests do.', 'Sẵn sàng. Các con số bắt đầu chạy cùng với yêu cầu.'),
};

const ADDABLE: readonly BlockType[] = ['model', 'lookup', 'router', 'check', 'judge', 'human', 'split', 'join'];
const SPEEDS = { slow: 4, normal: 15, fast: 60 } as const;
type Speed = keyof typeof SPEEDS;

/** A split is of little use alone, so it comes with three calls and a join, already wired. */
function withParallel(board: Board): Board {
  let next = board;
  const place = (type: BlockType) => {
    const block = newBlock(next.flow, type);
    next = edit(next, { ...next.flow, blocks: [...next.flow.blocks, block] }, { ...next.places, [block.id]: freePlace(next.flow, next.places, block) });
    return block.id;
  };
  const wire = (from: string, port: string, to: string) => {
    next = edit(next, connect(next.flow, from, port, to));
  };
  const split = place('split');
  const calls = ['a', 'b', 'c'].map((port) => [port, place('model')] as const);
  const join = place('join');
  for (const [port, call] of calls) {
    wire(split, port, call);
    wire(call, 'out', join);
  }
  return next;
}

export function PatternBuilder(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(builderTask, props, keepBoard);
  const board = desk.state;
  const { flow, places } = board;
  const run = useMemo(() => runStream(flow), [flow]);
  const wrongs = useMemo(() => problems(flow), [flow]);
  const [selected, setSelected] = useState<string | null>(null);
  const [speed, setSpeed] = useState<Speed>('normal');
  /** The playback belongs to one workflow; a changed workflow starts from nothing. */
  const [playing, setPlaying] = useState<{ flow: typeof flow; now: number; going: boolean } | null>(null);
  const play = playing?.flow === flow && !board.ran ? playing : null;

  useFrames(play?.going ?? false, (elapsed) => {
    if (!play || !run) return;
    const now = play.now + (elapsed / 1000) * SPEEDS[speed];
    if (now >= run.endsAt) desk.act(finish);
    else setPlaying({ ...play, now });
  });

  const start = () => {
    if (props.reducedMotion) desk.act(finish);
    else if (play) setPlaying({ ...play, going: !play.going });
    else {
      desk.act((now) => ({ ...now, ran: false }));
      setPlaying({ flow, now: 0, going: true });
    }
  };
  const summary = useMemo(() => (run && (board.ran || play) ? summarize(run, board.ran ? Infinity : play?.now) : null), [run, board.ran, play]);
  const room = MAX_BLOCKS - flow.blocks.length;
  const chosen = selected === null ? undefined : blockOf(flow, selected);

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon={play?.going ? 'pause' : board.ran ? 'restart' : 'play'} disabled={!run} onClick={start}>
            {t(play ? (play.going ? TEXT.pause : TEXT.go) : board.ran ? TEXT.again : TEXT.run)}
          </Button>
          {!board.ran && (
            <Button size="sm" icon="next" disabled={!run} onClick={() => desk.act(finish)}>
              {t(TEXT.finish)}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="min-w-0">
            <div className="mb-1 text-xs text-ink-dim">{t(TEXT.add)}</div>
            <div className="flex flex-wrap gap-1.5">
              {ADDABLE.map((type) => (
                <Button
                  key={type}
                  size="sm"
                  icon="plus"
                  disabled={room < (type === 'split' ? 5 : 1)}
                  onClick={() => {
                    if (type === 'split') return desk.act(withParallel);
                    const block = newBlock(flow, type);
                    desk.act((now) => edit(now, { ...now.flow, blocks: [...now.flow.blocks, block] }, { ...now.places, [block.id]: freePlace(now.flow, now.places, block) }));
                    setSelected(block.id);
                  }}
                >
                  {t(TYPE_NAME[type])}
                </Button>
              ))}
            </div>
            {room < 1 && <p className="mt-1 text-[11px] text-warn">{t(TEXT.full, { n: MAX_BLOCKS })}</p>}
          </div>
          <div className="w-60">
            <Pick
              label={t(TEXT.pattern)}
              note={t(TEXT.replace)}
              value=""
              options={[{ value: '', label: t(TEXT.choose) }, ...PATTERNS.map((pattern) => ({ value: pattern.id, label: t(pattern.name) }))]}
              onChange={(id) => {
                const pattern = PATTERNS.find((entry) => entry.id === id);
                if (pattern) desk.act(() => ({ ...pattern.drawing, ran: false }));
                setSelected(null);
              }}
            />
          </div>
        </div>

        <BoardView board={board} act={desk.act} selected={selected} onSelect={setSelected} report={board.ran ? run : null}>
          {run && play && <Requests run={run} flow={flow} places={places} now={play.now} />}
        </BoardView>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-dim" role="group" aria-label={t(TEXT.legend)}>
          {KINDS.map((kind) => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <svg width={14} height={14} viewBox="-7 -7 14 14" aria-hidden="true">
                <Mark kind={kind} />
              </svg>
              {t(KIND_NAME[kind])}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <svg width={14} height={14} viewBox="-7 -7 14 14" aria-hidden="true">
              <Mark kind="question" wrong />
            </svg>
            {t(TEXT.wrong)}
          </span>
          {!props.reducedMotion && (
            <span className="ml-auto">
              <Choice label={t(TEXT.speed)} value={speed} options={(Object.keys(SPEEDS) as Speed[]).map((value) => ({ value, label: `${SPEEDS[value]}×` }))} onChange={setSpeed} />
            </span>
          )}
        </div>

        {chosen && <BlockPanel flow={flow} block={chosen} act={desk.act} onRemoved={() => setSelected(null)} />}

        {wrongs.length > 0 && (
          <div className="rounded-xl border border-warn/40 bg-warn/5 px-3 py-2 text-xs text-ink-dim" role="status">
            <div className="mb-1 font-semibold text-warn">{t(TEXT.notYet)}</div>
            <ul className="list-disc pl-4">
              {wrongs.map((problem) => (
                <li key={JSON.stringify(problem)}>{t(problemText(flow, problem))}</li>
              ))}
            </ul>
          </div>
        )}
        {summary ? <Counters summary={summary} /> : run && <p className="text-xs text-ink-mute">{t(TEXT.ready)}</p>}
        {board.ran && run && <Escaped flow={flow} run={run} />}
        <WiringList flow={flow} act={desk.act} />
      </div>
    </BenchRoom>
  );
}
