import { useMemo, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button } from '@techverse/ui';
import { BenchRoom, Section, useFrames, useTask } from '../../../../bench';
import { rerun, type Harness } from '../harness';
import { CULPRIT, greenTask, keepGreen, setHarness } from '../task';
import { HarnessDesk } from './HarnessDesk';
import { Record } from './Record';
import { Reruns } from './Reruns';
import { Shop } from './Shop';

const TEXT = {
  run: L('Run the agent on the three tickets', 'Cho agent chạy ba ticket'),
  again: L('Watch again', 'Xem lại'),
  skip: L('Show the end result', 'Xem kết quả cuối'),
  runs: L('The three tickets', 'Ba ticket'),
  later: L('Once you know the step, you can change here how the agent works, and send it out again.', 'Khi đã biết đó là bước nào, bạn sẽ thay đổi được cách agent làm việc ở đây, rồi cho nó chạy lại.'),
  ready: L('The agent has not run with these settings yet.', 'Agent chưa chạy với thiết lập này.'),
};

const ATTEMPT_MS = 900;

export function GreenBuild(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(greenTask, props, keepGreen);
  const { order, mark, harness, ran } = desk.state;
  const runs = useMemo(() => rerun(harness), [harness]);
  const [play, setPlay] = useState<{ harness: Harness; ms: number } | null>(null);
  const playing = play !== null && play.harness === harness && !ran;
  const longest = Math.max(...runs.map((run) => run.attempts.length));
  const shown = ran ? longest + 1 : playing ? Math.floor(play.ms / ATTEMPT_MS) : 0;
  const open = desk.run.reached.includes('cause');

  const finish = () => {
    desk.act((state) => ({ ...state, ran: true }));
    setPlay(null);
  };
  useFrames(playing, (elapsed) => {
    if (!play) return;
    const ms = play.ms + elapsed;
    if (ms >= (longest + 1) * ATTEMPT_MS) finish();
    else setPlay({ ...play, ms });
  });

  return (
    <BenchRoom
      desk={desk}
      tools={
        open && (
          <>
            <Button
              size="sm"
              variant="primary"
              icon={ran ? 'restart' : 'play'}
              disabled={playing}
              onClick={() => {
                if (props.reducedMotion) return finish();
                desk.act((state) => ({ ...state, ran: false }));
                setPlay({ harness, ms: 0 });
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
        )
      }
    >
      <div className="flex flex-col gap-6">
        <Shop order={order} onOrder={(next) => desk.act((state) => ({ ...state, order: next }))} />
        <Record
          mark={mark}
          locked={!desk.run.reached.includes('reproduce')}
          onMark={(id) => {
            if (id !== CULPRIT) desk.miss();
            desk.act((state) => ({ ...state, mark: id }));
          }}
        />
        {open ? (
          <>
            <HarnessDesk harness={harness} onChange={(change) => desk.act((state) => setHarness(state, change))} />
            <Section title={t(TEXT.runs)}>{shown > 0 || playing ? <Reruns runs={runs} harness={harness} shown={shown} /> : <p className="text-xs text-ink-mute">{t(TEXT.ready)}</p>}</Section>
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-3 py-2 text-xs text-ink-mute">{t(TEXT.later)}</p>
        )}
      </div>
    </BenchRoom>
  );
}
