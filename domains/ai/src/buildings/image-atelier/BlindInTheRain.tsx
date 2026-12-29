import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Badge, Button, cx, RichText } from '@techverse/ui';
import { BenchRoom, Section, useFrames, useTask, type Desk } from '../../bench';
import { isReady } from './gate';
import { answerWith, CAUSES, gateTask, isTraining, keepGate, RIGHT_CAUSE, refute, train, type Cause, type GateState } from './gate-task';
import { GateEvidence } from './GateEvidence';
import { GateRepair } from './GateRepair';
import { SceneTester } from './SceneTester';

const TEXT = {
  opening: L('The model in service is being trained again, exactly as the team did it.', 'Mô hình đang chạy được huấn luyện lại, y như cách nhóm đã làm.'),
  progress: L('Step {done} of {total}', 'Bước {done} trên {total}'),
  answerTitle: L('Your finding: the model reacts to …', 'Kết luận của bạn: mô hình phản ứng với …'),
  answerNote: L('A wrong finding costs points, so test the idea first.', 'Kết luận sai sẽ bị trừ điểm, nên hãy kiểm chứng ý tưởng trước.'),
  confirmed: L('That is what the evidence says. The same empty lane turns from free to blocked when nothing but the light changes, and in sunshine it overlooks every obstacle.', 'Đúng như bằng chứng cho thấy. Cùng một lối trống chuyển từ trống sang bị chắn khi chỉ ánh sáng thay đổi, và dưới nắng nó bỏ sót mọi vật cản.'),
  refuted: L('does not hold', 'không đứng vững'),
  holds: L('holds', 'đứng vững'),
};

/** Three batches a frame: about 7 ms on a laptop. */
const BATCHES_PER_FRAME = 3;

export function BlindInTheRain(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(gateTask, props, keepGate);
  const { state, act } = desk;
  const { learner, total } = state.first;
  useFrames(isTraining(state), () => act((before) => train(before, BATCHES_PER_FRAME)));

  return (
    <BenchRoom desk={desk}>
      {isReady(state.first) ? (
        <div className="flex flex-col gap-7">
          <GateEvidence first={state.first} />
          <SceneTester first={state.first} candidate={isReady(state.candidate) ? state.candidate : null} cameraNormalises={state.cameraNormalises} />
          <Finding desk={desk} />
          <GateRepair desk={desk} />
        </div>
      ) : (
        <div className="px-4 py-14 text-center text-[13px] text-ink-dim" role="status">
          {t(TEXT.opening)}
          <div className="mx-auto mt-3 h-1.5 max-w-xs overflow-hidden rounded bg-night-700">
            <div className="h-full bg-fiber" style={{ width: `${(learner.step / total) * 100}%` }} />
          </div>
          <div className="mt-2 font-mono text-xs text-ink-mute">{t(TEXT.progress, { done: learner.step, total })}</div>
        </div>
      )}
    </BenchRoom>
  );
}

function Finding({ desk }: { desk: Desk<GateState> }) {
  const t = useT();
  const { answer, refuted, first } = desk.state;
  const settled = answer === RIGHT_CAUSE;
  const choose = (cause: Cause) => {
    desk.act((before) => answerWith(before, cause));
    if (cause !== RIGHT_CAUSE) desk.miss();
  };
  return (
    <Section title={t(TEXT.answerTitle)}>
      {!settled && <p className="mb-2 text-xs text-ink-mute">{t(TEXT.answerNote)}</p>}
      <ul className="flex flex-col gap-1.5">
        {CAUSES.map(({ id, text }) => {
          const wrong = id !== RIGHT_CAUSE && refuted.includes(id);
          const right = settled && id === RIGHT_CAUSE;
          return (
            <li key={id} className={cx('rounded-xl border px-3 py-2', right ? 'border-good/40 bg-good/5' : 'border-line bg-night-950/30')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button size="sm" variant="ghost" disabled={settled || wrong} onClick={() => choose(id)} className="h-auto min-h-8 flex-1 justify-start px-1 py-1 text-left font-sans font-normal">
                  {t(text)}
                </Button>
                {wrong && <Badge tone="bad">{t(TEXT.refuted)}</Badge>}
                {right && <Badge tone="good">{t(TEXT.holds)}</Badge>}
              </div>
              {id !== RIGHT_CAUSE && wrong && (
                <p className="mt-1 px-1 text-[12px] leading-relaxed text-ink-dim">
                  <RichText text={t(refute(id, first))} />
                </p>
              )}
              {right && <p className="mt-1 px-1 text-[12px] leading-relaxed text-ink-dim">{t(TEXT.confirmed)}</p>}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
