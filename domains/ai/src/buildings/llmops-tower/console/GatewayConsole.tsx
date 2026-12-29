import { useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx, Segmented } from '@techverse/ui';
import { BenchRoom, useFrames, useTask } from '../../../bench';
import { clockText } from './names';
import { ModelTable, PolicyPanel } from './PolicyPanel';
import { ClientBill, LiveStats, NightLine, NightReport, TimeChart, WrongHits } from './Readings';
import { scoreOf } from './score';
import { Stage } from './Stage';
import { gatewayTask, keepBench, pass, setIncident, setPolicy, setRoute, startNight, startPractice, wholeNight } from './task';
import { active, INCIDENT_NAME, INCIDENT_NOTE, NIGHT_LENGTH, type EventKind } from './world';

const TEXT = {
  practice: L('Practice', 'Tập'),
  night: L('Run the night', 'Chạy đêm nay'),
  atOnce: L('The whole night at once', 'Chạy cả đêm ngay lập tức'),
  pause: L('Pause', 'Tạm dừng'),
  go: L('Go on', 'Tiếp tục'),
  speed: L('Speed', 'Tốc độ'),
  clock: L('Clock', 'Đồng hồ'),
  cause: L('Cause an incident', 'Gây sự cố'),
  causeNote: L('Each lasts three minutes; press again to end it.', 'Mỗi sự cố kéo dài ba phút; bấm lần nữa để kết thúc.'),
  quiet: L('No incident at the moment.', 'Hiện không có sự cố nào.'),
  idle: L('Traffic has not started. Practice, or run the night.', 'Chưa có lưu lượng. Hãy tập, hoặc chạy đêm nay.'),
  mixed: L('You changed the policy during this night, so it will not count. Run it again when you are ready.', 'Bạn đã đổi chính sách giữa đêm nên đêm này không được tính. Hãy chạy lại khi sẵn sàng.'),
};

const SPEEDS = [
  { value: '5', label: '5×' },
  { value: '20', label: '20×' },
  { value: '60', label: '60×' },
] as const;
type Speed = (typeof SPEEDS)[number]['value'];

const EVENTS: readonly EventKind[] = ['outage', 'slow', 'spike', 'loop'];
/** How long a dot needs for one way on the screen, in seconds. */
const TRAVEL = 0.4;
/** With less motion the readings change once a second instead of sixty times. */
const CALM_STEP = 1_000;
/** Practice reads the last five minutes, so that a change shows soon. */
const WINDOW = 300;

export function GatewayConsole(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(gatewayTask, props, keepBench);
  const { state, act } = desk;
  const { sim, clock, policy } = state;
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<Speed>('20');
  const saved = useRef(0);

  const over = sim.night && clock >= NIGHT_LENGTH;
  useFrames(running && !over, (elapsed) => {
    saved.current += elapsed;
    if (props.reducedMotion && saved.current < CALM_STEP) return;
    const step = (saved.current / 1_000) * Number(speed);
    saved.current = 0;
    if (step > 0) act((bench) => pass(bench, step));
  });

  const begin = (night: boolean) => {
    act(night ? startNight : startPractice);
    setRunning(true);
  };
  const now = EVENTS.filter((kind) => active(sim.incidents, kind, clock));
  const started = clock > 0;

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon="play" onClick={() => begin(true)}>
            {t(TEXT.night)}
          </Button>
          <Button size="sm" icon="flask" onClick={() => begin(false)}>
            {t(TEXT.practice)}
          </Button>
          <Button size="sm" icon={running ? 'pause' : 'play'} disabled={!started || over} onClick={() => setRunning(!running)}>
            {t(running ? TEXT.pause : TEXT.go)}
          </Button>
          <Segmented size="sm" label={t(TEXT.speed)} value={speed} options={SPEEDS} onChange={setSpeed} />
          <Button
            size="sm"
            variant="ghost"
            icon="next"
            onClick={() => {
              setRunning(false);
              act(wholeNight);
            }}
          >
            {t(TEXT.atOnce)}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_270px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div>
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
              <span className="font-mono text-base text-ink">
                <span className="sr-only">{t(TEXT.clock)} </span>
                {clockText(clock)}
              </span>
              <span className={cx('min-w-0 flex-1', now.length > 0 ? 'text-warn' : 'text-ink-mute')} aria-live="polite">
                {!started ? t(TEXT.idle) : now.length === 0 ? t(TEXT.quiet) : now.map((kind) => t(INCIDENT_NOTE[kind])).join(' ')}
              </span>
            </div>
            {sim.night ? (
              <NightLine sim={sim} clock={clock} />
            ) : (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t(TEXT.cause)}>
                {EVENTS.map((kind) => {
                  const on = now.includes(kind);
                  return (
                    <Button key={kind} size="sm" variant={on ? 'danger' : 'secondary'} aria-pressed={on} disabled={!started} onClick={() => act((bench) => setIncident(bench, kind, !on))}>
                      {t(INCIDENT_NAME[kind])}
                    </Button>
                  );
                })}
                <span className="text-[11px] text-ink-mute">{t(TEXT.causeNote)}</span>
              </div>
            )}
            {state.mixed && <p className="mt-2 text-xs text-warn">{t(TEXT.mixed)}</p>}
          </div>
          <Stage sim={sim} clock={clock} travel={props.reducedMotion ? 0 : TRAVEL * Number(speed)} />
          <LiveStats score={scoreOf(sim, sim.night ? 0 : Math.max(0, clock - WINDOW))} clock={sim.night ? clock : Math.min(clock, WINDOW)} />
          <TimeChart sim={sim} />
          <NightReport night={state.night} earlier={state.earlier} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <PolicyPanel policy={policy} onChange={(change) => act((bench) => setPolicy(bench, change))} onRoute={(kind, route) => act((bench) => setRoute(bench, kind, route))} />
          <ClientBill sim={sim} />
          <WrongHits sim={sim} />
        </div>
      </div>
      <div className="mt-5">
        <ModelTable />
      </div>
    </BenchRoom>
  );
}
