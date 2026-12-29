import { useRef, useState } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useT } from '@techverse/i18n';
import { Button, cx, Icon } from '@techverse/ui';
import { BenchRoom, Check, Choice, Pick, Section, SERIES, Slider, Stat, StatRow, useFrames, useTask } from '../../../bench';
import { useNumbers } from '../numbers';
import { BYTES, bytesOf, encode, tokenLabel, type Digits, type Tokenizer } from './bpe';
import { DIGITS, LIMITS, MERGE_LIMIT, MERGE_STEP, MOST_MERGES, MOST_WEIGHT, ORDER_NUMBER, resultOf, TWO_WORDS, WORKSHOP_KEEP, WORKSHOP_TASK } from './task';
import { MEASURED, TEXT_IDS, type TextId } from './texts';

const TEXT = {
  diet: L('How much each training text counts', 'Mỗi văn bản huấn luyện nặng bao nhiêu'),
  english: L('English', 'Tiếng Anh'),
  vietnamese: L('Vietnamese', 'Tiếng Việt'),
  code: L('Code', 'Code'),
  own: L('Your own text', 'Văn bản của bạn'),
  times: L('{n}×', '{n}×'),
  rules: L('Vocabulary and rules', 'Bộ từ vựng và quy tắc'),
  merges: L('Merges to learn', 'Số lần gộp'),
  entries: L('{n} entries in all', 'tổng cộng {n} mục'),
  fewer: L('Only {n} merges were found: no other pair occurs twice.', 'Chỉ tìm được {n} lần gộp: không còn cặp nào xuất hiện hai lần.'),
  normalize: L('Bring all text to one form first (NFC)', 'Đưa mọi văn bản về một dạng trước (NFC)'),
  digits: L('Digits', 'Chữ số'),
  runs: L('whole numbers', 'cả số'),
  threes: L('up to three', 'tối đa ba'),
  single: L('one by one', 'từng chữ số'),
  bill: L('The bill for three new samples', 'Hoá đơn cho ba mẫu mới'),
  billNote: L('The English and the Vietnamese sample say the same thing.', 'Mẫu tiếng Anh và mẫu tiếng Việt nói cùng một điều.'),
  tokens: L('{n} tokens, limit {limit}', '{n} token, giới hạn {limit}'),
  within: L('within the limit', 'trong giới hạn'),
  over: L('over the limit', 'vượt giới hạn'),
  theatre: L('Merge by merge', 'Từng lần gộp'),
  applied: L('Merges applied', 'Số lần gộp đã áp dụng'),
  one: L('Next merge', 'Gộp tiếp'),
  play: L('Play', 'Chạy'),
  pause: L('Pause', 'Tạm dừng'),
  none: L('No merge yet: every byte is a token.', 'Chưa gộp lần nào: mỗi byte là một token.'),
  merge: L('Merge {n}: this pair stood {count} times in the weighted training text.', 'Lần gộp {n}: cặp này xuất hiện {count} lần trong văn bản huấn luyện đã tính trọng số.'),
  sample: L('Text to cut', 'Văn bản để cắt'),
  type: L('Type or paste something', 'Gõ hoặc dán gì đó'),
  count: L('Tokens', 'Token'),
  characters: L('Characters', 'Ký tự'),
  bytes: L('Bytes', 'Byte'),
  per: L('Characters per token', 'Ký tự trên mỗi token'),
  hex: L('A dashed box is part of a character, shown as bytes.', 'Ô viền đứt là một phần của ký tự, hiện dưới dạng byte.'),
  vocabulary: L('Learned so far, newest first', 'Đã học tới giờ, mới nhất trước'),
  forms: L('Two words, two keyboards', 'Hai từ, hai bàn phím'),
  composed: L('Finished letters (NFC), {n} bytes', 'Chữ liền dấu (NFC), {n} byte'),
  decomposed: L('Letters and loose accents (NFD), {n} bytes', 'Chữ cái và dấu rời (NFD), {n} byte'),
  equal: L('Same tokens.', 'Cùng những token.'),
  different: L('Different tokens, although a reader sees no difference.', 'Token khác nhau, dù người đọc không thấy gì khác.'),
  number: L('The order number', 'Mã đơn'),
};

const LABEL: Record<Digits, (typeof TEXT)[keyof typeof TEXT]> = { runs: TEXT.runs, threes: TEXT.threes, single: TEXT.single };

type SampleId = TextId | 'own';
const SAMPLES: readonly SampleId[] = [...TEXT_IDS, 'own'];
/** Merges per second while playing. */
const TEMPO = 14;

/** A text cut into its tokens. Neighbours differ in shade, and every token has its own box. */
function Tokens({ tokens, tokenizer, fresh }: { tokens: readonly number[]; tokenizer: Tokenizer; fresh?: number }) {
  return (
    <div className="font-mono text-[13px] leading-7 whitespace-pre-wrap text-ink">
      {tokens.map((token, i) => {
        const { text, broken } = tokenLabel(token, tokenizer);
        const color = SERIES[i % SERIES.length];
        return (
          <span key={i}>
            <span
              className={cx('mr-px inline-block rounded-[4px] border px-px leading-5', broken && 'border-dashed text-[10px]', token === fresh && 'outline-2 outline-warn')}
              style={{ borderColor: color, background: `color-mix(in srgb, ${color} 24%, transparent)` }}
            >
              {text.replaceAll(' ', '·').replaceAll('\n', '↵')}
            </span>
            {text.includes('\n') && '\n'}
          </span>
        );
      })}
    </div>
  );
}

export function Workshop({ unit, reducedMotion, onComplete }: CustomUnitProps) {
  const t = useT();
  const { n } = useNumbers();
  const desk = useTask(WORKSHOP_TASK, { unit, onComplete }, WORKSHOP_KEEP);
  const { state, act } = desk;
  const result = resultOf(state);
  const { tokenizer, costs } = result;
  const learned = tokenizer.merges.length;
  /** Null: all merges. Otherwise the learner has stopped somewhere on the way. */
  const [stop, setStop] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  /** The part of the next merge that has already passed. */
  const waited = useRef(0);
  const [sample, setSample] = useState<SampleId>('vietnamese');
  const [own, setOwn] = useState('');
  const applied = Math.min(stop ?? learned, learned);

  useFrames(playing, (elapsed) => {
    waited.current += (elapsed / 1000) * TEMPO;
    if (waited.current < 1) return;
    const place = applied + Math.floor(waited.current);
    waited.current %= 1;
    setStop(place >= learned ? null : place);
    if (place >= learned) setPlaying(false);
  });

  const text = sample === 'own' ? own : MEASURED[sample];
  const tokens = encode(text, tokenizer, applied);
  const merge = applied > 0 ? tokenizer.merges[applied - 1] : null;
  const show = (token: number) => tokenLabel(token, tokenizer).text.replaceAll(' ', '·').replaceAll('\n', '↵');
  const toggle = () => {
    if (!playing && applied >= learned) setStop(0);
    setPlaying(!playing);
  };

  return (
    <BenchRoom
      desk={desk}
      tools={
        <>
          {!reducedMotion && (
            <Button size="sm" variant="primary" icon={playing ? 'pause' : 'play'} disabled={learned === 0} onClick={toggle}>
              {t(playing ? TEXT.pause : TEXT.play)}
            </Button>
          )}
          <Button size="sm" icon="next" disabled={playing || applied >= learned} onClick={() => setStop(applied + 1)}>
            {t(TEXT.one)}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t(TEXT.diet)}>
            <div className="grid gap-3">
              {TEXT_IDS.map((id) => (
                <Slider key={id} label={t(TEXT[id])} value={state.weights[id]} min={0} max={MOST_WEIGHT} step={1} format={(times) => t(TEXT.times, { n: times })} onChange={(value) => act((before) => ({ ...before, weights: { ...before.weights, [id]: value } }))} />
              ))}
            </div>
          </Section>
          <Section title={t(TEXT.rules)}>
            <div className="grid gap-3">
              <Slider
                label={t(TEXT.merges)}
                value={state.merges}
                min={0}
                max={MOST_MERGES}
                step={MERGE_STEP}
                onChange={(merges) => act((before) => ({ ...before, merges }))}
                note={learned < state.merges ? t(TEXT.fewer, { n: learned }) : t(TEXT.entries, { n: BYTES + learned })}
              />
              <Check label={t(TEXT.normalize)} checked={state.rules.normalize} onChange={(normalize) => act((before) => ({ ...before, rules: { ...before.rules, normalize } }))} />
              <Choice label={t(TEXT.digits)} value={state.rules.digits} options={DIGITS.map((value) => ({ value, label: t(LABEL[value]) }))} onChange={(digits) => act((before) => ({ ...before, rules: { ...before.rules, digits } }))} />
            </div>
          </Section>
        </div>

        <Section title={t(TEXT.bill)}>
          <ul className="flex flex-col gap-2.5">
            {TEXT_IDS.map((id) => {
              const most = 340;
              const ok = costs[id] <= LIMITS[id];
              return (
                <li key={id} className="grid gap-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
                    <span className="text-ink-dim">{t(TEXT[id])}</span>
                    <span className="inline-flex items-center gap-1 text-ink">
                      <Icon name={ok ? 'check' : 'warn'} size={13} className={ok ? 'text-good' : 'text-warn'} />
                      {t(TEXT.tokens, { n: costs[id], limit: LIMITS[id] })}
                      <span className="sr-only">, {t(ok ? TEXT.within : TEXT.over)}</span>
                    </span>
                  </div>
                  <div className="relative h-3.5 rounded bg-night-950/60" aria-hidden="true">
                    <div className={cx('h-full rounded-r', !reducedMotion && 'transition-[width] duration-200')} style={{ width: `${Math.min(100, (costs[id] / most) * 100)}%`, background: SERIES[0] }} />
                    <div className="absolute -inset-y-0.5 w-0.5 bg-ink" style={{ left: `${(LIMITS[id] / most) * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[11px] text-ink-mute">{t(TEXT.billNote)}</p>
        </Section>

        <Section title={t(TEXT.theatre)}>
          <div className="grid gap-3">
            <Slider label={t(TEXT.applied)} value={applied} min={0} max={learned} step={1} disabled={learned === 0} onChange={(value) => setStop(value >= learned ? null : value)} format={(value) => `${value} / ${learned}`} />
            <div className="min-h-[58px] rounded-xl border border-line bg-night-950/40 px-3 py-2">
              {merge ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-sm text-ink">
                    <span className="rounded border border-line px-1.5 whitespace-pre">{show(merge.left)}</span>+<span className="rounded border border-line px-1.5 whitespace-pre">{show(merge.right)}</span>→
                    <span className="rounded border border-warn/70 bg-warn/10 px-1.5 whitespace-pre">{show(BYTES + applied - 1)}</span>
                  </div>
                  <p className="mt-1 text-xs text-ink-mute">{t(TEXT.merge, { n: applied, count: n(merge.count) })}</p>
                </>
              ) : (
                <p className="text-[13px] text-ink-mute">{t(TEXT.none)}</p>
              )}
            </div>
            <div className="max-w-[260px]">
              <Pick label={t(TEXT.sample)} value={sample} options={SAMPLES.map((value) => ({ value, label: t(TEXT[value]) }))} onChange={setSample} />
            </div>
            {sample === 'own' && (
              <textarea
                value={own}
                maxLength={400}
                rows={3}
                aria-label={t(TEXT.type)}
                placeholder={t(TEXT.type)}
                onChange={(event) => setOwn(event.target.value)}
                className="w-full rounded-xl border border-line bg-night-950/70 px-3 py-2 text-[13px] text-ink placeholder:text-ink-mute"
              />
            )}
            <div className="max-h-[320px] overflow-y-auto rounded-xl border border-line bg-night-950/40 px-3 py-2" tabIndex={0} role="group" aria-label={t(TEXT[sample])}>
              <Tokens tokens={tokens} tokenizer={tokenizer} fresh={merge ? BYTES + applied - 1 : undefined} />
            </div>
            <p className="text-[11px] text-ink-mute">{t(TEXT.hex)}</p>
            <StatRow>
              <Stat label={t(TEXT.count)} value={n(tokens.length)} />
              <Stat label={t(TEXT.characters)} value={n([...text].length)} />
              <Stat label={t(TEXT.bytes)} value={n(bytesOf(text).length)} />
              <Stat label={t(TEXT.per)} value={tokens.length > 0 ? n([...text].length / tokens.length, 2) : '–'} />
            </StatRow>
            <div>
              <h4 className="mb-1.5 text-xs text-ink-dim">{t(TEXT.vocabulary)}</h4>
              <ol className="flex max-h-[120px] flex-wrap gap-1 overflow-y-auto font-mono text-[11px] text-ink-dim">
                {Array.from({ length: applied }, (_, i) => BYTES + applied - 1 - i).map((token) => (
                  <li key={token} className={cx('rounded border px-1 whitespace-pre', tokenLabel(token, tokenizer).broken ? 'border-dashed border-ink-mute' : 'border-line')}>
                    {show(token)}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t(TEXT.forms)}>
            <div className="flex flex-col gap-2">
              {[
                { name: TEXT.composed, form: TWO_WORDS.normalize('NFC'), tokens: result.composed },
                { name: TEXT.decomposed, form: TWO_WORDS.normalize('NFD'), tokens: result.decomposed },
              ].map(({ name, form, tokens: cut }) => (
                <div key={name.en}>
                  <div className="text-[11px] text-ink-mute">{t(name, { n: bytesOf(form).length })}</div>
                  <Tokens tokens={cut} tokenizer={tokenizer} />
                </div>
              ))}
              <p className="text-[13px] text-ink-dim">{t(result.composed.join() === result.decomposed.join() ? TEXT.equal : TEXT.different)}</p>
            </div>
          </Section>
          <Section title={t(TEXT.number)}>
            <div className="text-[11px] text-ink-mute">{ORDER_NUMBER}</div>
            <Tokens tokens={result.number} tokenizer={tokenizer} />
          </Section>
        </div>
        <p className="sr-only" aria-live="polite">
          {t(TEXT.entries, { n: BYTES + learned })}, {t(TEXT.merges)}: {learned} / {MERGE_LIMIT}
        </p>
      </div>
    </BenchRoom>
  );
}
