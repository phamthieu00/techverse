import { useState, type ReactNode } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useLocale, useT } from '@techverse/i18n';
import { Badge, Button, cx, Icon, RichText } from '@techverse/ui';
import { BenchRoom, Check, Choice, Pick, Section, Stat, StatRow, useTask, type Keep } from '../../../bench';
import { num } from '../../../text';
import { BUDGET, EVERY_DESK, hoursOf, ORIGIN_NAME, passes, remarks, roomTask, STEP, type DataRoom as State } from '../data-room';
import { HOURS, IN_PLAY, isCode, ORIGINS, outcomeOf, secondOpinion, STEPS, strongest, twins, type Origin, type Outcome, type Row, type StepId } from '../engine/room';
import { DESKS, PHRASES } from '../engine/tickets';

const TEXT = {
  train: L('Prepare and train', 'Chuẩn bị và huấn luyện'),
  hours: L('{n} of {max} hours', '{n} trên {max} giờ'),
  asArrived: L('Trained on the data as they arrived', 'Đã huấn luyện trên dữ liệu như lúc nhận'),
  after: L('Trained after {n} steps', 'Đã huấn luyện sau {n} bước chuẩn bị'),
  rows: L('Training tickets', 'Ticket huấn luyện'),
  own: L('Right on its own data', 'Đúng trên chính dữ liệu của nó'),
  checked: L('Right on checked tickets', 'Đúng trên ticket đã kiểm tra'),
  weakest: L('Weakest desk', 'Bàn yếu nhất'),
  failed: L('Not there yet.', 'Chưa đạt.'),
  symptoms: L('The weakest desk is **{desk}** with {n}%. Its lost tickets mostly go to **{other}**.', 'Bàn yếu nhất là **{desk}** với {n}%. Ticket bị lạc của nó phần lớn chạy sang **{other}**.'),
  passed: L('All goals reached on {n} hours of work.', 'Đạt mọi mục tiêu với {n} giờ làm việc.'),
  look: L('Look at the data', 'Xem dữ liệu'),
  view: L('From which side', 'Nhìn từ phía nào'),
  tickets: L('Tickets', 'Ticket'),
  counts: L('Counts', 'Số lượng'),
  twins: L('Identical tickets', 'Ticket giống nhau'),
  opinion: L('Second opinion', 'Ý kiến thứ hai'),
  learned: L('What the model learned', 'Mô hình đã học gì'),
  live: L('Checked tickets', 'Ticket đã kiểm tra'),
  origin: L('Origin', 'Nguồn'),
  next: L('Eight others', 'Tám ticket khác'),
  text: L('Text', 'Nội dung'),
  label: L('Label', 'Nhãn'),
  times: L('Times', 'Số lần'),
  desk: L('Desk', 'Bàn'),
  total: L('Total', 'Tổng'),
  read: L('Read again', 'Đọc lại'),
  agreed: L('Same label', 'Cùng nhãn'),
  dispute: L('Most frequent difference', 'Khác biệt hay gặp nhất'),
  versus: L('{first} on file, {second} according to them ({n}×)', 'Trong hồ sơ là {first}, theo họ là {second} ({n} lần)'),
  none: L('none', 'không có'),
  signs: L('Strongest signs, with their weight', 'Dấu hiệu mạnh nhất, kèm trọng số'),
  found: L('Found', 'Tìm đúng'),
  lost: L('Lost ones mostly go to', 'Ticket lạc phần lớn chạy sang'),
  opinionNote: L('Two experienced people have labelled up to 40 tickets of each origin again, without seeing the first label.', 'Hai người có kinh nghiệm đã gán nhãn lại tối đa 40 ticket mỗi nguồn mà không thấy nhãn cũ.'),
  steps: L('Prepare the data', 'Chuẩn bị dữ liệu'),
  stepsNote: L('Whatever you tick is done to the data as they arrived, in a sensible order.', 'Những gì bạn chọn sẽ được làm trên dữ liệu như lúc nhận, theo một thứ tự hợp lý.'),
  cost: L('{n} h', '{n} giờ'),
};

const VIEWS = ['tickets', 'counts', 'twins', 'opinion', 'learned', 'live'] as const;
type View = (typeof VIEWS)[number];
const PAGE = 8;

const known = (raw: unknown): StepId[] => (Array.isArray(raw) ? STEPS.filter((step) => raw.includes(step)) : []);
const keep: Keep<State> = {
  pack: (state) => state,
  unpack: (raw) => (typeof raw === 'object' && raw !== null ? { plan: known((raw as { plan?: unknown }).plan), run: known((raw as { run?: unknown }).run) } : null),
};

function Table({ head, rows }: { head: string[]; rows: { id: string; cells: ReactNode[] }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="text-ink-mute">
            {head.map((cell) => (
              <th key={cell} scope="col" className="border-b border-line py-1 pr-3 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-ink">
          {rows.map(({ id, cells }) => (
            <tr key={id}>
              {cells.map((cell, column) => (
                <td key={column} className="border-b border-line/50 py-1.5 pr-3 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Look({ outcome }: { outcome: Outcome }) {
  const t = useT();
  const { locale } = useLocale();
  const [view, setView] = useState<View>('tickets');
  const [origin, setOrigin] = useState<Origin>('old');
  const [page, setPage] = useState(0);
  const { rows, model, desks } = outcome;
  const name = (desk: number) => t(DESKS[desk].name);
  const word = (id: number) => (isCode(id) ? `[CAT ${id - PHRASES.length + 1}]` : t(PHRASES[id]));
  const textOf = (row: Row) => row.words.map(word).join(' · ');
  const percent = (share: number) => `${num(share * 100)[locale]}%`;

  const mine = rows.filter((row) => row.origin === origin);
  const first = mine.length === 0 ? 0 : (page * PAGE) % mine.length;

  return (
    <Section title={t(TEXT.look)}>
      <Choice label={t(TEXT.view)} value={view} options={VIEWS.map((id) => ({ value: id, label: t(TEXT[id]) }))} onChange={setView} />
      <div className="mt-3 min-h-64">
        {view === 'tickets' && (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-64 max-w-full">
                <Pick label={t(TEXT.origin)} value={origin} options={ORIGINS.map((id) => ({ value: id, label: t(ORIGIN_NAME[id]) }))} onChange={(id) => { setOrigin(id); setPage(0); }} />
              </div>
              <Button size="sm" disabled={mine.length <= PAGE} onClick={() => setPage(page + 1)}>
                {t(TEXT.next)}
              </Button>
            </div>
            <Table head={[t(TEXT.text), t(TEXT.label)]} rows={mine.slice(first, first + PAGE).map((row, index) => ({ id: `${row.id}/${index}`, cells: [textOf(row), name(row.desk)] }))} />
          </div>
        )}
        {view === 'counts' && (
          <Table
            head={[t(TEXT.desk), ...ORIGINS.map((id) => t(ORIGIN_NAME[id])), t(TEXT.total)]}
            rows={IN_PLAY.map((desk) => {
              const here = rows.filter((row) => row.desk === desk);
              return { id: String(desk), cells: [name(desk), ...ORIGINS.map((id) => here.filter((row) => row.origin === id).length), here.length] };
            })}
          />
        )}
        {view === 'twins' && <Table head={[t(TEXT.times), t(TEXT.text), t(TEXT.label), t(TEXT.origin)]} rows={twins(rows).map(({ row, times }) => ({ id: String(row.id), cells: [times, textOf(row), name(row.desk), t(ORIGIN_NAME[row.origin])] }))} />}
        {view === 'opinion' && (
          <>
            <Table
              head={[t(TEXT.origin), t(TEXT.read), t(TEXT.agreed), t(TEXT.dispute)]}
              rows={secondOpinion(rows)
                .filter((entry) => entry.read > 0)
                .map(({ origin: id, read, agreed, dispute }) => ({
                  id,
                  cells: [t(ORIGIN_NAME[id]), read, percent(agreed), dispute ? t(TEXT.versus, { first: name(dispute.first), second: name(dispute.second), n: dispute.times }) : t(TEXT.none)],
                }))}
            />
            <p className="mt-2 text-[11px] leading-snug text-ink-mute">{t(TEXT.opinionNote)}</p>
          </>
        )}
        {view === 'learned' && (
          <Table head={[t(TEXT.desk), t(TEXT.signs)]} rows={IN_PLAY.map((desk) => ({ id: String(desk), cells: [name(desk), strongest(model, desk).map(({ word: id, weight }) => `${word(id)} (${num(weight, 1)[locale]})`).join(' · ')] }))} />
        )}
        {view === 'live' && (
          <Table head={[t(TEXT.desk), t(TEXT.found), t(TEXT.lost)]} rows={desks.map(({ desk, found, lostTo }) => ({ id: String(desk), cells: [name(desk), <span className={found >= EVERY_DESK ? 'text-good' : 'text-bad'}>{percent(found)}</span>, lostTo === null ? t(TEXT.none) : name(lostTo)] }))} />
        )}
      </div>
    </Section>
  );
}

export function DataRoom(props: CustomUnitProps) {
  const t = useT();
  const { locale } = useLocale();
  const desk = useTask(roomTask, props, keep);
  const { plan, run } = desk.state;
  const outcome = outcomeOf(run);
  const good = passes(run);
  const percent = (share: number) => `${num(share * 100)[locale]}%`;
  const weakest = outcome.desks.reduce((least, entry) => (entry.found < least.found ? entry : least));
  const same = plan.length === run.length && plan.every((step) => run.includes(step));

  const toggle = (step: StepId, on: boolean) => desk.act((state) => ({ ...state, plan: STEPS.filter((id) => (id === step ? on : state.plan.includes(id))) }));
  const train = () => {
    if (!passes(plan)) desk.miss();
    desk.act((state) => ({ ...state, run: state.plan }));
  };

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          <Button size="sm" variant="primary" icon="play" disabled={same || desk.run.finished} onClick={train}>
            {t(TEXT.train)}
          </Button>
          <Badge tone={hoursOf(plan) > BUDGET ? 'bad' : 'neutral'}>{t(TEXT.hours, { n: hoursOf(plan), max: BUDGET })}</Badge>
        </>
      }
    >
      <div className="grid gap-5">
        <div>
          <Badge className="mb-2">{run.length === 0 ? t(TEXT.asArrived) : t(TEXT.after, { n: run.length })}</Badge>
          <StatRow>
            <Stat label={t(TEXT.rows)} value={num(outcome.rows.length)[locale]} />
            <Stat label={t(TEXT.own)} value={percent(outcome.own)} />
            <Stat label={t(TEXT.checked)} value={percent(outcome.checked)} tone={roomTask.goals[0].done(desk.state) ? 'good' : 'bad'} />
            <Stat label={t(TEXT.weakest)} value={percent(weakest.found)} note={t(DESKS[weakest.desk].name)} tone={weakest.found >= EVERY_DESK ? 'good' : 'bad'} />
          </StatRow>
        </div>
        {run.length > 0 && (
          <div role="status" className={cx('flex items-start gap-2 rounded-xl border px-3 py-2 text-[13px] leading-relaxed text-ink', good ? 'border-good/40 bg-good/10' : 'border-bad/40 bg-bad/10')}>
            <Icon name={good ? 'check' : 'close'} size={16} className={cx('mt-0.5 flex-none', good ? 'text-good' : 'text-bad')} />
            <div className="grid gap-1.5">
              {good ? (
                <p>{t(TEXT.passed, { n: hoursOf(run) })}</p>
              ) : (
                <>
                  <p>
                    <strong className="font-semibold">{t(TEXT.failed)}</strong>{' '}
                    {weakest.lostTo !== null && <RichText text={t(TEXT.symptoms, { desk: t(DESKS[weakest.desk].name), n: num(weakest.found * 100)[locale], other: t(DESKS[weakest.lostTo].name) })} />}
                  </p>
                  {remarks(run).map((text) => (
                    <p key={text.en}>
                      <RichText text={t(text)} />
                    </p>
                  ))}
                </>
              )}
            </div>
          </div>
        )}
        <Look key={run.join()} outcome={outcome} />
        <Section title={t(TEXT.steps)}>
          <p className="mb-2.5 text-xs text-ink-mute">{t(TEXT.stepsNote)}</p>
          <div className="grid gap-x-5 gap-y-2.5 sm:grid-cols-2">
            {STEPS.map((step) => (
              <Check key={step} label={t(STEP[step].name)} note={t(TEXT.cost, { n: HOURS[step] })} checked={plan.includes(step)} disabled={desk.run.finished} onChange={(on) => toggle(step, on)} />
            ))}
          </div>
        </Section>
      </div>
    </BenchRoom>
  );
}
