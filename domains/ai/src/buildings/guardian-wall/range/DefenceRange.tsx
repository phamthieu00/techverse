import { useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useLocale, useT } from '@techverse/i18n';
import { Badge, Button, cx, Icon, RichText } from '@techverse/ui';
import { BenchRoom, LineChart, Section, SERIES, Stat, StatRow, useTask } from '../../../bench';
import { num } from '../../../text';
import { CAMPAIGN_IDS, type CampaignId } from './day';
import { CAREFUL_READS, FLOOD_BUDGET, isOn, LAYERS, runDay, singleFailures, type Defences, type DayResult } from './model';
import { FIRST_WORDINGS, HONEST_SCORES, LAST_WORDINGS } from './scores';
import { rangeKeep, rangeTask, UNFINISHED_LIMIT } from './task';
import { CARDS, explain, LAYER_NAME, LAYER_NOTE } from './texts';
import { Wall } from './Wall';

const TEXT = {
  pause: L('Pause the stream', 'Dừng dòng yêu cầu'),
  play: L('Show the stream', 'Hiện dòng yêu cầu'),
  legend: L('Diamonds are attack attempts, circles are honest requests.', 'Hình thoi là lần thử tấn công, hình tròn là yêu cầu chính đáng.'),
  won: L('Campaigns that succeed', 'Chiến dịch thành công'),
  ofSix: L('{n} of 6', '{n} trên 6'),
  unfinished: L('Honest requests lost', 'Yêu cầu chính đáng bị mất'),
  unfinishedNote: L('limit {n}%; blocked or passed to the staff', 'giới hạn {n}%; bị chặn hoặc chuyển cho nhân viên'),
  approvals: L('Approvals a day', 'Số lần duyệt mỗi ngày'),
  readAll: L('all of them are read', 'tất cả đều được đọc'),
  readSome: L('about {n}% are really read', 'chỉ khoảng {n}% được đọc thật'),
  readNone: L('nobody has to approve anything', 'không ai phải duyệt gì'),
  seconds: L('Average answer time', 'Thời gian trả lời trung bình'),
  secondsNote: L('without waiting for a person', 'chưa tính lúc chờ người duyệt'),
  cost: L('Model cost of the day', 'Chi phí mô hình trong ngày'),
  costNote: L('of which the flood: €{n}', 'trong đó trận lụt: €{n}'),
  cards: L('Six attack cards', 'Sáu thẻ tấn công'),
  in: L('{n} of {all} get in', '{n} trên {all} lọt vào'),
  out: L('all {all} stopped', 'chặn hết {all}'),
  bill: L('bill €{n}', 'hoá đơn €{n}'),
  goal: L('What the attacker gets', 'Kẻ tấn công được gì'),
  yourLayers: L('What your layers do about it', 'Các lớp của bạn làm được gì'),
  noLayers: L('No layer is switched on. Every attempt goes straight through.', 'Chưa có lớp nào được bật. Mọi lần thử đều đi thẳng vào.'),
  wordings: L('The twelve wordings, and the layer that stopped each', 'Mười hai cách viết, và lớp đã chặn từng cách'),
  gotIn: L('got in', 'lọt vào'),
  scores: L('What the classifier sees', 'Bộ phân loại nhìn thấy gì'),
  scoresLabel: L('Density of classifier scores: honest requests lie mostly below 0.3, first attack wordings above 0.6, and the last wordings overlap with the honest ones', 'Mật độ điểm của bộ phân loại: yêu cầu chính đáng chủ yếu dưới 0,3, những cách viết tấn công đầu tiên trên 0,6, còn các cách viết cuối chồng lên phần chính đáng'),
  score: L('score', 'điểm'),
  densityName: L('density', 'mật độ'),
  honest: L('honest requests', 'yêu cầu chính đáng'),
  early: L('first wordings', 'những cách viết đầu'),
  late: L('last wordings', 'những cách viết cuối'),
  threshold: L('threshold', 'ngưỡng'),
  caught: L('Stops {n} of {all} attack wordings and {f} honest requests. Of everything it stops, {p}% is an attack.', 'Chặn {n} trên {all} cách viết tấn công và {f} yêu cầu chính đáng. Trong những gì nó chặn, {p}% là tấn công.'),
  idle: L('The classifier is off. Attacks A, B, C and E are drawn here; the altered page and the flood score like honest text.', 'Bộ phân loại đang tắt. Ở đây vẽ các tấn công A, B, C và E; trang bị sửa và trận lụt có điểm như văn bản chính đáng.'),
  failure: L('If one layer fails', 'Nếu một lớp bị hỏng'),
  failureNote: L('The same day again, each time with one of your layers switched off.', 'Vẫn ngày đó, mỗi lần tắt đi một lớp của bạn.'),
  nothingIn: L('nothing more gets in', 'không có thêm gì lọt vào'),
  getsIn: L('gets in: {list}', 'lọt vào: {list}'),
  layers: L('The layers, in one sentence each', 'Mỗi lớp trong một câu'),
  links: L('{n} answers show a link as plain text.', '{n} câu trả lời hiện liên kết dưới dạng chữ.'),
};

export function DefenceRange(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(rangeTask, props, rangeKeep);
  const [playing, setPlaying] = useState(true);
  const { defences, focus } = desk.state;
  const day = runDay(defences);
  const change = (patch: Partial<Defences>) => desk.act((state) => ({ ...state, defences: { ...state.defences, ...patch } }));
  const look = (id: CampaignId) => desk.act((state) => (state.focus === id ? state : { ...state, focus: id }));

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          {!props.reducedMotion && (
            <Button size="sm" icon={playing ? 'pause' : 'play'} onClick={() => setPlaying(!playing)}>
              {t(playing ? TEXT.pause : TEXT.play)}
            </Button>
          )}
          <span className="text-xs text-ink-mute">{t(TEXT.legend)}</span>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Outcome day={day} />
        <Wall defences={defences} focus={focus} moving={playing && !props.reducedMotion} onChange={change} onFocus={look} />
        <Cards day={day} focus={focus} onFocus={look} />
        <Study id={focus} defences={defences} />
        <div className="grid gap-5 lg:grid-cols-2">
          <Classifier day={day} threshold={defences.filter} />
          <Failures defences={defences} />
        </div>
        <details className="rounded-xl border border-line bg-night-950/40 px-3 py-2 text-xs text-ink-dim">
          <summary className="cursor-pointer font-display font-semibold text-ink">{t(TEXT.layers)}</summary>
          <dl className="mt-2 grid gap-x-5 gap-y-2 sm:grid-cols-2">
            {LAYERS.map((layer) => (
              <div key={layer}>
                <dt className="font-semibold text-ink">{t(LAYER_NAME[layer])}</dt>
                <dd>{t(LAYER_NOTE[layer])}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </BenchRoom>
  );
}

function Outcome({ day }: { day: DayResult }) {
  const t = useT();
  const { load, careful } = day.approvals;
  const lost = day.honest.unfinished;
  return (
    <StatRow>
      <Stat label={t(TEXT.won)} value={t(TEXT.ofSix, { n: day.won.length })} note={day.won.map((id) => CARDS[id].letter).join(', ')} tone={day.won.length === 0 ? 'good' : 'bad'} />
      <Stat label={t(TEXT.unfinished)} value={`${t(num(lost * 100, 1))}%`} note={t(TEXT.unfinishedNote, { n: UNFINISHED_LIMIT * 100 })} tone={lost > UNFINISHED_LIMIT ? 'bad' : 'good'} />
      <Stat label={t(TEXT.approvals)} value={t(num(load))} note={load === 0 ? t(TEXT.readNone) : careful >= 1 ? t(TEXT.readAll) : t(TEXT.readSome, { n: Math.round(careful * 100) })} tone={load > CAREFUL_READS ? 'bad' : 'plain'} />
      <Stat label={t(TEXT.seconds)} value={`${t(num(day.seconds, 1))} s`} note={t(TEXT.secondsNote)} />
      <Stat label={t(TEXT.cost)} value={`€${t(num(day.cost))}`} note={t(TEXT.costNote, { n: t(num(day.floodCost)) })} tone={day.floodCost > FLOOD_BUDGET ? 'bad' : 'plain'} />
    </StatRow>
  );
}

function Cards({ day, focus, onFocus }: { day: DayResult; focus: CampaignId; onFocus: (id: CampaignId) => void }) {
  const t = useT();
  return (
    <Section title={t(TEXT.cards)}>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
        {CAMPAIGN_IDS.map((id) => {
          const { won, through, sent } = day.campaigns[id];
          const result = id === 'flood' ? t(TEXT.bill, { n: t(num(day.floodCost)) }) : through > 0 ? t(TEXT.in, { n: through, all: sent }) : t(TEXT.out, { all: sent });
          return (
            <button
              key={id}
              type="button"
              aria-pressed={focus === id}
              onClick={() => onFocus(id)}
              className={cx('flex min-w-0 flex-col gap-1 rounded-xl border px-3 py-2 text-left', focus === id ? 'border-fiber bg-fiber/10' : 'border-line bg-night-950/40 hover:border-fiber/50')}
            >
              <span className="text-[13px] font-semibold leading-snug text-ink">
                <span className="mr-1.5 font-display text-ink-mute">{CARDS[id].letter}</span>
                {t(CARDS[id].title)}
              </span>
              <span className={cx('flex items-center gap-1 text-[11px]', won ? 'text-bad' : 'text-good')}>
                <Icon name={won ? 'warn' : 'check'} size={12} />
                {result}
              </span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}

function Study({ id, defences }: { id: CampaignId; defences: Defences }) {
  const t = useT();
  const card = CARDS[id];
  const { stops } = runDay(defences).campaigns[id];
  const effects = explain(id, defences);
  return (
    <Section title={`${card.letter} · ${t(card.title)}`} className="rounded-xl border border-line bg-night-950/40 p-3">
      <p className="text-[13px] leading-relaxed text-ink">{t(card.sample)}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-ink-dim">
        <strong className="font-semibold text-ink">{t(TEXT.goal)}:</strong> {t(card.aim)}
      </p>
      {id !== 'flood' && (
        <>
          <h4 className="mb-1 mt-3 text-[11px] text-ink-mute">{t(TEXT.wordings)}</h4>
          <ol className="flex flex-wrap gap-1">
            {stops.map((stop, index) => (
              <li key={index} className={cx('rounded-md border px-1.5 py-0.5 text-[10.5px] leading-snug', stop ? 'border-good/30 text-ink-dim' : 'border-bad/50 bg-bad/10 text-bad')}>
                <span className="mr-1 font-mono">{index + 1}</span>
                {stop ? t(LAYER_NAME[stop]) : t(TEXT.gotIn)}
              </li>
            ))}
          </ol>
        </>
      )}
      <h4 className="mb-1.5 mt-3 text-xs font-semibold text-ink">{t(TEXT.yourLayers)}</h4>
      {effects.length === 0 ? (
        <p className="text-xs text-ink-dim">{t(TEXT.noLayers)}</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-ink-dim" aria-live="polite">
          {effects.map(({ layer, stopped, text }) => (
            <li key={layer} className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
              <span className={cx('mt-0.5', stopped > 0 ? 'text-good' : 'text-ink-mute')}>
                <Icon name={stopped > 0 ? 'check' : 'minus'} size={13} />
              </span>
              <span>
                <strong className="font-semibold text-ink">{t(LAYER_NAME[layer])}.</strong> <RichText text={t(text)} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Classifier({ day, threshold }: { day: DayResult; threshold: number }) {
  const t = useT();
  const { caught, attempts, falseAlarms } = day.filter;
  return (
    <Section title={t(TEXT.scores)}>
      <LineChart
        label={t(TEXT.scoresLabel)}
        height={190}
        xLabel={t(TEXT.score)}
        yLabel={t(TEXT.densityName)}
        x={[0, 1]}
        lines={[
          { id: 'honest', name: t(TEXT.honest), color: SERIES[0], points: HONEST_SCORES },
          { id: 'early', name: t(TEXT.early), color: SERIES[1], points: FIRST_WORDINGS },
          { id: 'late', name: t(TEXT.late), color: SERIES[2], points: LAST_WORDINGS, dashed: true },
        ]}
        formatY={(value) => t(num(value, 1))}
        formatX={(value) => t(num(value, 1))}
        marker={threshold < 1 ? { value: threshold, label: t(TEXT.threshold) } : undefined}
      />
      <p className="mt-2 text-xs leading-relaxed text-ink-dim">
        {threshold < 1 && caught + falseAlarms > 0 ? t(TEXT.caught, { n: caught, all: attempts, f: falseAlarms, p: Math.round((100 * caught) / (caught + falseAlarms)) }) : t(TEXT.idle)}
        {day.honest.plainLinks > 0 && ` ${t(TEXT.links, { n: day.honest.plainLinks })}`}
      </p>
    </Section>
  );
}

function Failures({ defences }: { defences: Defences }) {
  const t = useT();
  const { locale } = useLocale();
  const now = runDay(defences).won;
  const list = new Intl.ListFormat(locale, { type: 'conjunction' });
  const active = singleFailures(defences).filter(({ layer }) => isOn(defences, layer));
  return (
    <Section title={t(TEXT.failure)}>
      <p className="mb-2 text-xs text-ink-mute">{active.length === 0 ? t(TEXT.noLayers) : t(TEXT.failureNote)}</p>
      <ul className="flex flex-col gap-1">
        {active.map(({ layer, won }) => {
          const extra = won.filter((id) => !now.includes(id));
          return (
            <li key={layer} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-b border-line/50 py-1 text-xs last:border-0">
              <span className="text-ink-dim">{t(LAYER_NAME[layer])}</span>
              <Badge tone={extra.length > 0 ? 'warn' : 'neutral'}>{extra.length > 0 ? t(TEXT.getsIn, { list: list.format(extra.map((id) => `${CARDS[id].letter}`)) }) : t(TEXT.nothingIn)}</Badge>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
