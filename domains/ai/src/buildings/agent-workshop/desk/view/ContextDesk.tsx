import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Badge, Button, cx, IconButton, RichText } from '@techverse/ui';
import { BenchRoom, Section, Stat, StatRow, useFrames, useTask } from '../../../../bench';
import { num } from '../../../../text';
import { WINDOW, workAll, type DeskRun, type StepTone } from '../agent';
import { deskTask, keepDesk, LIMITS, put, sentIn, turnsIn } from '../task';
import { TICKETS } from '../tickets';
import { ItemList } from './ItemList';
import { WindowBar } from './parts';

const TEXT = {
  run: L('Let the agent work', 'Cho agent làm việc'),
  again: L('Watch again', 'Xem lại'),
  skip: L('Show the end result', 'Xem kết quả cuối'),
  desk: L('On the desk', 'Trên bàn'),
  request: L('Every ticket starts with this request', 'Ticket nào cũng bắt đầu với yêu cầu này'),
  runs: L('Four tickets', 'Bốn ticket'),
  notYet: L('The desk has changed. Let the agent work to see what it makes of it.', 'Bàn làm việc đã thay đổi. Hãy cho agent làm việc để xem nó xoay xở ra sao.'),
  solved: L('solved', 'đã giải quyết'),
  wrong: L('wrong, but reported as done', 'sai, nhưng báo là xong'),
  stuck: L('could not go on', 'không làm tiếp được'),
  overflow: L('context full', 'context đầy'),
  waiting: L('not started', 'chưa bắt đầu'),
  working: L('working', 'đang làm'),
  turns: L('Turns in total', 'Tổng số lượt'),
  sent: L('Tokens sent in total', 'Tổng token gửi đi'),
  most: L('Fullest request', 'Yêu cầu đầy nhất'),
  cache: L('without a prompt cache', 'khi không có prompt cache'),
  step: L('Turn {n} of {all}', 'Lượt {n} trên {all}'),
  previous: L('Previous turn', 'Lượt trước'),
  next: L('Next turn', 'Lượt sau'),
  context: L('Context of this turn', 'Context của lượt này'),
  result: L('What CI and the customer see', 'CI và khách hàng thấy gì'),
  bars: L('Size of each request: {list} percent of the window', 'Kích thước từng yêu cầu: {list} phần trăm cửa sổ'),
};

const TONE: Readonly<Record<StepTone, string>> = { plain: 'bg-fiber/70', good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' };
const TONE_TEXT: Readonly<Record<StepTone, string>> = { plain: 'text-ink', good: 'text-good', warn: 'text-warn', bad: 'text-bad' };
const TONE_MARK: Readonly<Record<StepTone, string>> = { plain: '', good: '✓', warn: '!', bad: '✕' };
const TURN_MS = 420;

/** One ticket: a bar for each turn, as high as the request of that turn was large. */
function Lane({ run, title, started, shown, chosen, onChoose }: { run: DeskRun; title: string; started: boolean; shown: number; chosen: boolean; onChoose: () => void }) {
  const t = useT();
  const over = shown >= run.steps.length;
  return (
    <button type="button" aria-pressed={chosen} onClick={onChoose} className={cx('flex min-w-0 flex-col gap-2 rounded-xl border px-3 py-2 text-left', chosen ? 'border-fiber bg-night-800' : 'border-line bg-night-950/40 hover:border-fiber/50')}>
      <span className="text-[12px] font-semibold leading-snug text-ink">{title}</span>
      <span role="img" aria-label={t(TEXT.bars, { list: run.steps.slice(0, shown).map((step) => Math.round((step.size / WINDOW) * 100)).join(', ') })} className="flex h-14 items-end gap-1 border-b border-line">
        {run.steps.map((step, index) => (
          <span key={index} className="flex h-full w-4 flex-col items-center justify-end">
            {index < shown && (
              <>
                <span className={cx('text-[9px] leading-none', TONE_TEXT[step.tone])}>{TONE_MARK[step.tone]}</span>
                <span className={cx('w-full rounded-t', TONE[step.tone])} style={{ height: `${Math.min(80, (step.size / WINDOW) * 80)}%` }} />
              </>
            )}
          </span>
        ))}
      </span>
      <Badge tone={!over ? 'neutral' : run.end === 'solved' ? 'good' : 'bad'} className="self-start">
        {t(over ? TEXT[run.end] : started ? TEXT.working : TEXT.waiting)}
      </Badge>
    </button>
  );
}

function Trajectory({ run, at, onAt }: { run: DeskRun; at: number; onAt: (index: number) => void }) {
  const t = useT();
  const step = run.steps[at];
  if (!step) return null;
  const last = at === run.steps.length - 1;
  return (
    <div className="rounded-xl border border-line bg-night-950/40 p-3">
      <div className="mb-2 flex items-center gap-2">
        <IconButton size="sm" icon="previous" label={t(TEXT.previous)} disabled={at === 0} onClick={() => onAt(at - 1)} />
        <IconButton size="sm" icon="next" label={t(TEXT.next)} disabled={last} onClick={() => onAt(at + 1)} />
        <span className="font-mono text-xs text-ink-mute">{t(TEXT.step, { n: at + 1, all: run.steps.length })}</span>
      </div>
      <div aria-live="polite">
        <h4 className={cx('text-[13px] font-semibold', TONE_TEXT[step.tone])}>
          {TONE_MARK[step.tone]} {t(step.title)}
        </h4>
        <p className="mt-1 text-xs leading-relaxed text-ink-dim">
          <RichText text={t(step.detail)} />
        </p>
        {step.output && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-night-950/70 p-2 font-mono text-[11px] text-ink-dim">{step.output}</pre>}
      </div>
      <div className="mt-3">
        <WindowBar slices={step.context} label={t(TEXT.context)} />
      </div>
      {last && (
        <p className={cx('mt-3 rounded-lg border px-3 py-2 text-xs leading-relaxed text-ink', run.verdict.ok ? 'border-good/40 bg-good/10' : 'border-bad/40 bg-bad/10')}>
          <strong>{t(TEXT.result)}: </strong>
          <RichText text={t(run.verdict.text)} />
        </p>
      )}
    </div>
  );
}

export function ContextDesk(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(deskTask, props, keepDesk);
  const { placement, ran } = desk.state;
  const runs = useMemo(() => workAll(placement), [placement]);
  const [ticket, setTicket] = useState(TICKETS[0].id);
  const [at, setAt] = useState(0);
  /** Milliseconds of playback; only for the desk it was started with. */
  const [play, setPlay] = useState<{ placement: typeof placement; ms: number } | null>(null);
  const playing = play !== null && play.placement === placement && !ran;
  const longest = Math.max(...runs.map((run) => run.steps.length));
  const shown = ran ? longest : playing ? Math.floor(play.ms / TURN_MS) : 0;

  const finish = () => {
    desk.act((state) => ({ ...state, ran: true }));
    setPlay(null);
  };
  useFrames(playing, (elapsed) => {
    if (!play) return;
    const ms = play.ms + elapsed;
    if (ms >= (longest + 1) * TURN_MS) finish();
    else setPlay({ ...play, ms });
  });

  const chosen = runs.find((run) => run.ticket === ticket) ?? runs[0];
  const front = runs[0].steps[0]?.context.filter((slice) => slice.part !== 'ticket' && slice.part !== 'work') ?? [];
  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button
            size="sm"
            variant="primary"
            icon={ran ? 'restart' : 'play'}
            disabled={playing}
            onClick={() => {
              setAt(0);
              if (props.reducedMotion) return finish();
              desk.act((state) => ({ ...state, ran: false }));
              setPlay({ placement, ms: 0 });
            }}
          >
            {t(ran ? TEXT.again : TEXT.run)}
          </Button>
          {!ran && (
            <Button size="sm" icon="next" onClick={finish}>
              {t(TEXT.skip)}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <WindowBar slices={front} label={t(TEXT.request)} />

        <Section title={t(TEXT.runs)}>
          {!ran && !playing && <p className="mb-2 text-xs text-ink-mute">{t(TEXT.notYet)}</p>}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-4">
            {runs.map((run) => (
              <Lane
                key={run.ticket}
                run={run}
                title={t(TICKETS.find((entry) => entry.id === run.ticket)?.title ?? '')}
                started={ran || playing}
                shown={shown}
                chosen={run === chosen}
                onChoose={() => {
                  setTicket(run.ticket);
                  setAt(0);
                }}
              />
            ))}
          </div>
          {ran && (
            <div className="mt-3 flex flex-col gap-3">
              <StatRow>
                <Stat label={t(TEXT.turns)} value={String(turnsIn(runs))} tone={turnsIn(runs) > LIMITS.turns ? 'warn' : 'plain'} />
                <Stat label={t(TEXT.sent)} value={t(num(sentIn(runs)))} note={t(TEXT.cache)} tone={sentIn(runs) > LIMITS.sent ? 'warn' : 'plain'} />
                <Stat label={t(TEXT.most)} value={`${t(num((Math.max(...runs.map((run) => run.peak)) / WINDOW) * 100))}%`} />
              </StatRow>
              <Trajectory run={chosen} at={Math.min(at, chosen.steps.length - 1)} onAt={setAt} />
            </div>
          )}
        </Section>

        <Section title={t(TEXT.desk)}>
          <ItemList placement={placement} onPut={(id, spot) => desk.act((state) => put(state, id, spot))} />
        </Section>
      </div>
    </BenchRoom>
  );
}
