import { useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Badge, Button, cx, RichText, Segmented } from '@techverse/ui';
import { BenchRoom, Check, Choice, Pick, Section, Slider, Stat, StatRow, useTask } from '../../../bench';
import { ARROW, lineOf } from '../gpt/corpus';
import { lookAt, visible, type Look } from '../gpt/look';
import { EMPTY, isComplete, unpredictable, type Trainer } from '../gpt/trainer';
import { useTrainer } from '../gpt/useTrainer';
import { Diary, Heads, LossCurves } from '../gpt/views';
import { useNumbers } from '../numbers';
import { CASE_IDS, CASES, changesNothing, DETECTIVE_KEEP, DETECTIVE_TASK, isHealed, PASS, rateOf, REPAIR_IDS, repaired, REPAIRS, withFile, type CaseId, type RepairId, type Script } from './cases';
import { batchRow, changeOne, EXHIBITS, shuffleEarlier, translation, type ChangeProbe, type ShuffleProbe } from './evidence';

const TEXT = {
  runs: L('Which run', 'Lần chạy nào'),
  run: L('Run {n}', 'Lần {n}'),
  replay: L('Replay this run', 'Chạy lại lần này'),
  busy: L('Run {n}: step {step} of {of}', 'Lần {n}: bước {step} trên {of}'),
  log: L('Log of the night', 'Log trong đêm'),
  healed: L('repaired', 'đã sửa'),
  step: L('Step', 'Bước'),
  of: L('of {n}', 'trên {n}'),
  train: L('Training loss', 'Loss huấn luyện'),
  validation: L('Validation loss', 'Validation loss'),
  right: L('Unseen phrases right', 'Cụm chưa thấy viết đúng'),
  rightNote: L('of 30, written on its own', 'trên 30, tự viết'),
  floor: L('Show what nobody can know in advance', 'Hiện mức không ai biết trước được'),
  floorNote: L('Which of the 120 phrases comes next is chance. Spread over the characters of a line, that leaves about {n} nats per character.', 'Cụm nào trong 120 cụm sẽ tới là ngẫu nhiên. Chia đều cho các ký tự của một dòng, phần đó còn khoảng {n} nat trên mỗi ký tự.'),
  examine: L('Examine the model', 'Xem xét mô hình'),
  which: L('Model', 'Mô hình'),
  night: L('from the night', 'của đêm qua'),
  after: L('after the repair', 'sau khi sửa'),
  tool: L('Tool', 'Công cụ'),
  writing: L('Its writing', 'Nó viết gì'),
  heads: L('Its heads', 'Các head'),
  row: L('A row of the batch', 'Một hàng trong batch'),
  change: L('Change a character', 'Đổi một ký tự'),
  shuffle: L('Shuffle', 'Xáo trộn'),
  first: L('Replay the run first; there is no model to examine yet.', 'Hãy chạy lại trước đã; chưa có mô hình nào để xem.'),
  wait: L('This tool needs the finished model.', 'Công cụ này cần mô hình đã huấn luyện xong.'),
  phrase: L('Phrase', 'Cụm'),
  asked: L('Asked for', 'Đề bài'),
  wrote: L('It wrote', 'Nó viết'),
  correct: L('Correct', 'Đáp án'),
  nothing: L('(nothing)', '(không gì cả)'),
  rowIntro: L('The first characters of one row, exactly as the script hands them to the model.', 'Những ký tự đầu của một hàng, đúng như script đưa cho mô hình.'),
  input: L('It reads', 'Nó đọc'),
  target: L('It should answer', 'Phải trả lời'),
  changeIntro: L('One character is replaced. The bars show how much the prediction after each character moves: 0 not at all, 1 completely.', 'Một ký tự bị thay. Các cột cho thấy dự đoán sau từng ký tự thay đổi bao nhiêu: 0 là không đổi, 1 là khác hoàn toàn.'),
  changePlace: L('Character to replace', 'Ký tự bị thay'),
  changeLabel: L('“{letter}” at place {place} becomes “{now}”. Movement of the prediction after each character: {list}.', '“{letter}” ở vị trí {place} thành “{now}”. Mức thay đổi của dự đoán sau từng ký tự: {list}.'),
  changed: L('“{letter}” → “{now}”', '“{letter}” → “{now}”'),
  before: L('Largest movement before that place', 'Thay đổi lớn nhất phía trước chỗ đó'),
  behind: L('From that place on', 'Từ chỗ đó trở đi'),
  shuffleIntro: L('Everything before the last character is shuffled. What does the model expect next?', 'Mọi thứ trước ký tự cuối bị xáo lên. Mô hình chờ đợi ký tự nào tiếp theo?'),
  again: L('Shuffle again', 'Xáo lại'),
  original: L('As written', 'Nguyên bản'),
  mixed: L('Shuffled', 'Đã xáo'),
  moved: L('Movement of the prediction: {n}', 'Dự đoán thay đổi: {n}'),
  repair: L('What do you change in the script?', 'Bạn đổi gì trong script?'),
  apply: L('Change it and train again', 'Đổi và huấn luyện lại'),
  tried: L('tried', 'đã thử'),
  training: L('Training with the change …', 'Đang huấn luyện với thay đổi này…'),
  result: L('It wrote {n} of 30 unseen phrases.', 'Nó viết đúng {n} trên 30 cụm chưa thấy.'),
};

type Tool = 'writing' | 'heads' | 'row' | 'change' | 'shuffle';
const TOOLS: readonly Tool[] = ['writing', 'heads', 'row', 'change', 'shuffle'];

interface Settings {
  phrase: number;
  at: number;
  mix: number;
}

/** What has been found out about one model with the current settings. */
interface Exhibit {
  key: string;
  look: Look;
  finished: { wrote: readonly string[]; change: ChangeProbe; shuffle: ShuffleProbe } | null;
}

const keyOf = (file: CaseId, repair: RepairId | null) => `${file}:${repair ?? 'night'}`;
const scriptOf = (file: CaseId, repair: RepairId | null): Script => (repair ? repaired(CASES[file].script, repair) : CASES[file].script);

function examine(key: string, { gpt }: Trainer, finished: boolean, { phrase, at, mix }: Settings): Exhibit {
  const text = EXHIBITS[phrase];
  return {
    key,
    look: lookAt(gpt, `\n${lineOf(text)}\n`),
    finished: finished
      ? { wrote: EXHIBITS.map((entry) => translation(gpt, entry)), change: changeOne(gpt, text, Math.min(at, lineOf(text).length - 1)), shuffle: shuffleEarlier(gpt, text, 20 + mix) }
      : null,
  };
}

export function Detective({ unit, onComplete }: CustomUnitProps) {
  const t = useT();
  const { n } = useNumbers();
  const desk = useTask(DETECTIVE_TASK, { unit, onComplete }, DETECTIVE_KEEP);
  const { state, act } = desk;
  const { open, job } = state;
  const file = state.files[open];
  const [side, setSide] = useState<'night' | 'after'>('night');
  const [tool, setTool] = useState<Tool>('writing');
  const [floor, setFloor] = useState(false);
  const [choice, setChoice] = useState<RepairId | null>(null);
  const [settings, setSettings] = useState<Settings>({ phrase: 0, at: 14, mix: 0 });
  const [exhibit, setExhibit] = useState<Exhibit | null>(null);

  const work = job ?? { file: open, repair: null };
  const script = scriptOf(work.file, work.repair);
  const trainers = useTrainer({
    id: keyOf(work.file, work.repair),
    spec: script.spec,
    steps: script.steps,
    running: job !== null,
    keepAll: true,
    rate: (report) => rateOf(script, report),
    onProgress: (trainer) => {
      const { report } = trainer;
      const over = isComplete(report, script.steps);
      const right = report.check?.right.filter(Boolean).length ?? 0;
      act((before) => {
        const next = withFile(before, work.file, work.repair ? { after: report, ...(over ? { written: right } : {}) } : { night: report });
        return over ? { ...next, job: null } : next;
      });
      if (over && work.repair && right < PASS) desk.miss();
      setExhibit(examine(keyOf(work.file, work.repair), trainer, over, settings));
    },
  });

  /** Looks at a model that was trained earlier, or at none. */
  const show = (id: CaseId, repair: RepairId | null, next: Settings) => {
    const key = keyOf(id, repair);
    const trainer = trainers.find(key);
    setExhibit(trainer ? examine(key, trainer, isComplete(trainer.report, scriptOf(id, repair).steps), next) : null);
  };
  const shownRepair = side === 'after' ? file.repair : null;
  const adjust = (change: Partial<Settings>) => {
    const next = { ...settings, ...change };
    setSettings(next);
    show(open, shownRepair, next);
  };
  const turnTo = (id: CaseId) => {
    act((before) => ({ ...before, open: id }));
    setSide('night');
    setChoice(null);
    show(id, null, settings);
  };
  const lookFrom = (next: 'night' | 'after') => {
    setSide(next);
    show(open, next === 'after' ? file.repair : null, settings);
  };
  const replay = () => {
    setSide('night');
    act((before) => ({ ...before, job: { file: open, repair: null } }));
  };
  const apply = (repair: RepairId) => {
    const nothing = changesNothing(open, repair);
    act((before) => ({
      ...withFile(before, open, { repair, after: null, written: nothing ? 0 : null, tried: [...before.files[open].tried, repair] }),
      job: nothing ? null : { file: open, repair },
    }));
    setChoice(null);
    if (nothing) {
      desk.miss();
      setSide('night');
      show(open, null, settings);
    } else setSide('after');
  };
  const restart = () => {
    trainers.forget();
    setExhibit(null);
    setSide('night');
    setChoice(null);
    desk.restart();
  };

  const busy = job !== null;
  const healed = isHealed(file);
  const night = file.night ?? EMPTY;
  const replayed = isComplete(night, CASES[open].script.steps);
  const report = file.after ?? night;
  const steps = scriptOf(open, file.after ? file.repair : null).steps;
  const last = (points: typeof report.train) => (points.length > 0 ? n(points[points.length - 1][1], 3) : '–');
  const written = report.check?.right.filter(Boolean).length;
  const model = exhibit?.key === keyOf(open, shownRepair) ? exhibit : null;
  const verdict = file.written !== null && file.repair && !busy ? file.repair : null;

  return (
    <BenchRoom
      desk={{ ...desk, restart }}
      tools={
        <>
          <Segmented size="sm" label={t(TEXT.runs)} value={open} onChange={turnTo} options={CASE_IDS.map((id, index) => ({ value: id, label: t(TEXT.run, { n: index + 1 }), ...(isHealed(state.files[id]) ? { icon: 'check' as const } : {}) }))} />
          <Button size="sm" variant="primary" icon="play" disabled={busy || replayed} onClick={replay}>
            {t(TEXT.replay)}
          </Button>
          {job && <span className="font-mono text-[11px] text-ink-mute">{t(TEXT.busy, { n: CASE_IDS.indexOf(job.file) + 1, step: (job.repair ? state.files[job.file].after : state.files[job.file].night)?.step ?? 0, of: script.steps })}</span>}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-6">
        <div className="rounded-xl border border-line bg-night-950/40 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-sm font-semibold text-ink">{t(CASES[open].name)}</h3>
            {healed && <Badge tone="good">{t(TEXT.healed)}</Badge>}
          </div>
          <p className="mt-1 text-[13px] text-ink-dim">
            <span className="text-ink-mute">{t(TEXT.log)}: </span>
            {t(CASES[open].note)}
          </p>
        </div>

        <StatRow>
          <Stat label={t(TEXT.step)} value={n(report.step)} note={t(TEXT.of, { n: n(steps) })} />
          <Stat label={t(TEXT.train)} value={last(report.train)} />
          <Stat label={t(TEXT.validation)} value={last(report.validation)} />
          <Stat label={t(TEXT.right)} value={written === undefined ? '–' : String(written)} note={t(TEXT.rightNote)} />
        </StatRow>

        <div>
          <LossCurves report={report} earlier={file.after ? night : undefined} floor={floor} />
          <div className="mt-2">
            <Check label={t(TEXT.floor)} checked={floor} onChange={setFloor} note={floor ? t(TEXT.floorNote, { n: n(unpredictable(), 2) }) : undefined} />
          </div>
        </div>

        <Section title={t(TEXT.examine)}>
          <div className="mb-3 flex flex-wrap items-end gap-3">
            {file.after && (
              <Choice
                label={t(TEXT.which)}
                value={side}
                onChange={lookFrom}
                options={[
                  { value: 'night', label: t(TEXT.night) },
                  { value: 'after', label: t(TEXT.after) },
                ]}
              />
            )}
            <Choice label={t(TEXT.tool)} value={tool} onChange={setTool} options={TOOLS.map((value) => ({ value, label: t(TEXT[value]) }))} />
          </div>
          {tool === 'row' ? (
            <BatchRow shift={scriptOf(open, shownRepair).spec.shift} />
          ) : !model ? (
            <p className="text-[13px] text-ink-mute">{t(TEXT.first)}</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-3">
              {tool !== 'writing' && (
                <div className="max-w-[320px]">
                  <Pick label={t(TEXT.phrase)} value={String(settings.phrase)} options={EXHIBITS.map((phrase, index) => ({ value: String(index), label: lineOf(phrase) }))} onChange={(value) => adjust({ phrase: Number(value) })} />
                </div>
              )}
              {tool === 'heads' && <HeadsTool look={model.look} heads={scriptOf(open, shownRepair).spec.heads} />}
              {tool === 'writing' && <Diary samples={(side === 'after' && file.after ? file.after : night).samples} />}
              {tool !== 'heads' && !model.finished && <p className="text-[13px] text-ink-mute">{t(TEXT.wait)}</p>}
              {tool === 'writing' && model.finished && <Translations wrote={model.finished.wrote} />}
              {tool === 'change' && model.finished && <ChangeTool probe={model.finished.change} onAt={(at) => adjust({ at })} />}
              {tool === 'shuffle' && model.finished && <ShuffleTool probe={model.finished.shuffle} onAgain={() => adjust({ mix: settings.mix + 1 })} />}
            </div>
          )}
        </Section>

        {replayed && (
          <Section title={t(TEXT.repair)}>
            <fieldset disabled={busy || healed} className="grid gap-1.5 sm:grid-cols-2">
              {REPAIR_IDS.map((id) => {
                const used = file.tried.includes(id);
                return (
                  <label key={id} className={cx('flex min-w-0 items-start gap-2 rounded-xl border px-3 py-2 text-[13px]', choice === id ? 'border-fiber/70 bg-fiber/10 text-ink' : 'border-line bg-night-950/40 text-ink-dim', used || busy || healed ? 'opacity-60' : 'cursor-pointer')}>
                    <input type="radio" name="repair" className="mt-0.5 accent-fiber" checked={choice === id} disabled={used} onChange={() => setChoice(id)} />
                    <span className="min-w-0">
                      {t(REPAIRS[id])}
                      {used && <span className="text-ink-mute"> ({t(TEXT.tried)})</span>}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            {!healed && (
              <div className="mt-3">
                <Button size="sm" variant="primary" icon="settings" disabled={choice === null || busy} onClick={() => choice && apply(choice)}>
                  {t(TEXT.apply)}
                </Button>
              </div>
            )}
            <div aria-live="polite">
              {busy && job.repair && <p className="mt-3 text-[13px] text-ink-mute">{t(TEXT.training)}</p>}
              {verdict && (
                <div className={cx('mt-3 rounded-xl border px-3 py-2.5 text-[13px] leading-relaxed text-ink-dim', healed ? 'border-good/40 bg-good/10' : 'border-warn/40 bg-warn/10')}>
                  <p className="mb-1 font-semibold text-ink">
                    {t(REPAIRS[verdict])}
                    {file.after && <>. {t(TEXT.result, { n: file.written ?? 0 })}</>}
                  </p>
                  <RichText text={t(CASES[open].verdict[verdict])} />
                </div>
              )}
            </div>
          </Section>
        )}
      </div>
    </BenchRoom>
  );
}

function HeadsTool({ look, heads }: { look: Look; heads: number }) {
  const [head, setHead] = useState(0);
  const [row, setRow] = useState(14);
  return <Heads look={look} heads={heads} selected={head} onSelect={setHead} row={row} onRow={setRow} />;
}

function Translations({ wrote }: { wrote: readonly string[] }) {
  const t = useT();
  return (
    <table className="w-full max-w-[520px] text-left text-[13px]">
      <thead className="text-xs text-ink-mute">
        <tr>
          <th className="py-1 pr-3 font-normal">{t(TEXT.asked)}</th>
          <th className="py-1 pr-3 font-normal">{t(TEXT.wrote)}</th>
          <th className="py-1 font-normal">{t(TEXT.correct)}</th>
        </tr>
      </thead>
      <tbody className="font-mono">
        {EXHIBITS.map((phrase, index) => (
          <tr key={phrase.english} className="border-t border-line/60">
            <td className="py-1 pr-3 text-ink-dim">
              {phrase.english}
              {ARROW}
            </td>
            <td className="py-1 pr-3 wrap-anywhere text-ink">{wrote[index].trim() === '' ? t(TEXT.nothing) : wrote[index]}</td>
            <td className="py-1 text-ink-mute">{phrase.vietnamese}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BatchRow({ shift }: { shift: number }) {
  const t = useT();
  const { input, target } = batchRow(shift);
  const line = (name: string, letters: string[], strong: boolean) => (
    <tr>
      <th scope="row" className="sticky left-0 bg-night-900 pr-2 text-left font-sans text-[11px] font-normal whitespace-nowrap text-ink-mute">
        {name}
      </th>
      {letters.map((letter, index) => (
        <td key={index} className={cx('h-7 min-w-6 rounded border border-line text-center', strong ? 'bg-night-700 text-ink' : 'bg-night-950/60 text-ink-dim')}>
          {visible(letter)}
        </td>
      ))}
    </tr>
  );
  return (
    <div>
      <p className="mb-2 text-[13px] text-ink-dim">{t(TEXT.rowIntro)}</p>
      <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t(TEXT.row)}>
        <table className="border-separate border-spacing-0.5 font-mono text-[13px]">
          <tbody>
            {line(t(TEXT.input), input, false)}
            {line(t(TEXT.target), target, true)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const BAR = 64;

function ChangeTool({ probe, onAt }: { probe: ChangeProbe; onAt: (at: number) => void }) {
  const t = useT();
  const { n } = useNumbers();
  const { before, at, now, moved } = probe;
  const cell = 24;
  const most = (values: readonly number[]) => n(values.length > 0 ? values.reduce((a, b) => Math.max(a, b)) : 0, 3);
  const label = t(TEXT.changeLabel, { letter: visible(before[at]), place: at + 1, now, list: moved.map((value) => n(value, 2)).join('; ') });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-ink-dim">{t(TEXT.changeIntro)}</p>
      <svg viewBox={`0 0 ${before.length * cell} ${BAR + 40}`} role="img" aria-label={label} className="block h-auto w-full max-w-[680px]">
        {before.map((letter, i) => (
          <g key={i}>
            <rect x={i * cell + 4} y={6} width={cell - 8} height={BAR} rx={3} fill="rgb(160 172 255 / 0.08)" />
            <rect x={i * cell + 4} y={6 + BAR * (1 - moved[i])} width={cell - 8} height={BAR * moved[i]} rx={3} fill="#2f9fd6" />
            <rect x={i * cell + 1} y={BAR + 10} width={cell - 2} height={26} rx={5} fill="#141a4a" stroke={i === at ? '#ffd166' : 'none'} strokeWidth={2} />
            <text x={i * cell + cell / 2} y={BAR + 28} textAnchor="middle" className="fill-ink font-mono text-[14px]">
              {visible(i === at ? now : letter)}
            </text>
          </g>
        ))}
      </svg>
      <Slider label={t(TEXT.changePlace)} value={at} min={0} max={before.length - 1} step={1} onChange={onAt} format={(value) => `${value + 1}: ${visible(before[value])}`} />
      <StatRow>
        <Stat label={t(TEXT.changePlace)} value={t(TEXT.changed, { letter: visible(before[at]), now })} />
        <Stat label={t(TEXT.before)} value={most(moved.slice(0, at))} />
        <Stat label={t(TEXT.behind)} value={most(moved.slice(at))} />
      </StatRow>
    </div>
  );
}

function ShuffleTool({ probe, onAgain }: { probe: ShuffleProbe; onAgain: () => void }) {
  const t = useT();
  const { n, percent } = useNumbers();
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-ink-dim">{t(TEXT.shuffleIntro)}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {[probe.first, probe.second].map((text, side) => (
          <div key={side} className="min-w-0 rounded-xl border border-line bg-night-950/40 px-3 py-2">
            <div className="text-[11px] text-ink-mute">{t(side === 0 ? TEXT.original : TEXT.mixed)}</div>
            <div className="font-mono text-[13px] wrap-anywhere text-ink">{[...text].map(visible).join('')}</div>
            <ul className="mt-1.5 flex flex-col gap-1">
              {probe.expects[side].map(({ letter, chance }) => (
                <li key={letter} className="grid grid-cols-[24px_minmax(0,1fr)_44px] items-center gap-2 font-mono text-xs text-ink-dim">
                  <span className="text-center text-ink">{visible(letter)}</span>
                  <span className="block h-2.5 rounded-r" style={{ width: `${chance * 100}%`, background: '#2f9fd6' }} />
                  <span className="text-right">{percent(chance)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[13px] text-ink">{t(TEXT.moved, { n: n(probe.moved, 3) })}</p>
        <Button size="sm" variant="ghost" icon="sync" onClick={onAgain}>
          {t(TEXT.again)}
        </Button>
      </div>
    </div>
  );
}
