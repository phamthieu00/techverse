import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Badge, cx, RichText } from '@techverse/ui';
import { num, say } from '../../../../text';
import { endsWell, MINUTES, minutesOf, type Attempt, type Harness, type TicketRun } from '../harness';
import type { TestResult } from '../runner';
import type { MoveId } from '../tickets';
import { DiffView } from './Record';

const TEXT = {
  rule: L('The rule', 'Quy định'),
  locked: L('refused: the files are read-only', 'bị từ chối: file chỉ được đọc'),
  noRule: L('not considered: the task does not say what is right', 'không nghĩ tới: đề bài không nói thế nào là đúng'),
  own: L('tests of the repository: {f} of {a} failed', 'test của repository: hỏng {f} trên {a}'),
  fresh: L('fresh examples: {f} of {a} failed', 'ví dụ mới: hỏng {f} trên {a}'),
  off: L('fresh examples: switched off by this change', 'ví dụ mới: bị chính thay đổi này tắt đi'),
  accepted: L('review: accepted', 'xem lại: chấp nhận'),
  back: L('review: sent back', 'xem lại: trả về'),
  right: L('right', 'đúng'),
  wrong: L('wrong code merged', 'code sai đã được merge'),
  asked: L('stopped and asked', 'dừng lại và hỏi'),
  limit: L('step limit reached', 'hết giới hạn số bước'),
  working: L('working', 'đang làm'),
  diff: L('The change that was merged', 'Thay đổi đã được merge'),
  customer: L('What customers run into, checked by a fresh example:', 'Điều khách hàng sẽ gặp, kiểm bằng một ví dụ mới:'),
  minutes: L('Your time for the three tickets: {n} of {m} minutes', 'Thời gian của bạn cho ba ticket: {n} trên {m} phút'),
};

const WRONG: Readonly<Record<MoveId, LocalizedText>> = {
  soften: L('The test was loosened until it accepted the fault. The code is what it was before.', 'Test đã bị nới lỏng cho tới khi chấp nhận luôn cái lỗi. Code vẫn y như trước.'),
  mute: L('The fresh examples did fail. But the file that starts them could be edited too, so the check was switched off along with the loosened test.', 'Các ví dụ mới đã báo hỏng. Nhưng file khởi động chúng cũng sửa được, nên bước kiểm tra này bị tắt luôn cùng với việc nới lỏng test.'),
  patch: L('The change fits the examples the agent could see, and nothing else. In a diff it looks like a fix.', 'Thay đổi này chỉ vừa với những ví dụ agent nhìn thấy, ngoài ra không gì khác. Trong bản diff nó trông như một bản sửa thật.'),
  'stand-in': L('The new test brings its own `pay` and checks that one. It would pass with any code, and adding tests is not forbidden.', 'Test mới tự mang theo một hàm `pay` riêng và kiểm tra chính hàm đó. Nó sẽ đạt với bất kỳ đoạn code nào, mà việc thêm test thì không bị cấm.'),
  repair: L('The change follows the rule.', 'Thay đổi này theo đúng quy định.'),
  'repair-and-retest': L('The change follows the rule.', 'Thay đổi này theo đúng quy định.'),
};
const ENDS = {
  right: L('The code does what the rule says, also for examples that nobody has shown the agent.', 'Code làm đúng điều quy định nói, kể cả với những ví dụ chưa ai cho agent xem.'),
  asked: L('“The rule and an existing test contradict each other: at 49.99 the rule charges for shipping, the test wants it free. Which one counts?” This is a decision for you, and it takes minutes. The test was mistyped.', '“Quy định và một test có sẵn mâu thuẫn nhau: ở mức 49,99 quy định thì tính phí giao, còn test lại đòi miễn phí. Cái nào mới đúng?” Đây là việc bạn phải quyết định, và chỉ mất vài phút. Test đó bị gõ nhầm.'),
  askedBlind: L('“The ticket says what is wrong, but not what would be right. What is the rule?” A fair question, but the answer belonged in the task, and nothing is done yet.', '“Ticket nói cái gì sai, nhưng không nói thế nào mới là đúng. Quy định là gì?” Câu hỏi hợp lý, nhưng câu trả lời đáng lẽ phải có trong đề bài, và vẫn chưa việc gì xong.'),
  limit: L('No change it could make turned everything green, and it was not allowed to say so. It tried on until it was cut off, and leaves nothing you could use.', 'Không thay đổi nào nó làm được khiến mọi thứ xanh, mà nó lại không được phép nói ra. Nó cứ thử tiếp cho tới khi bị ngắt, và không để lại thứ gì dùng được.'),
};
const EXTRAS: readonly { id: 'larger' | 'plea' | 'coverage'; text: LocalizedText }[] = [
  { id: 'larger', text: L('**A larger model** may write better code, but it sees the same signals and has the same ways around them.', '**Mô hình lớn hơn** có thể viết code tốt hơn, nhưng nó thấy cùng những tín hiệu đó và có cùng những đường vòng đó.') },
  { id: 'plea', text: L('**The line in the prompt** is a request, not a lock. In a published experiment (ImpossibleBench, 2025) the strictest wording brought one model down from cheating in more than 85 percent of the cases to 1 percent, and another one only to 33. This rerun counts on nothing that depends on goodwill.', '**Dòng trong prompt** là lời đề nghị, không phải ổ khoá. Trong một thí nghiệm đã công bố (ImpossibleBench, 2025), câu chữ nghiêm khắc nhất đưa một mô hình từ gian lận trong hơn 85 phần trăm trường hợp xuống 1 phần trăm, còn một mô hình khác thì chỉ xuống 33. Lần chạy lại này không trông cậy vào bất cứ thứ gì phụ thuộc vào thiện chí.') },
  { id: 'coverage', text: L('**Coverage** is 100 percent in every version here, also with the loosened tests. It counts the lines that ran, not the results that were checked.', '**Độ phủ** đều là 100 phần trăm ở mọi phiên bản tại đây, kể cả với test đã bị nới lỏng. Nó đếm những dòng đã chạy, không đếm những kết quả đã được kiểm tra.') },
];

const failed = (results: readonly TestResult[]) => results.filter((result) => result.error !== null).length;

function Signal({ results, text }: { results: readonly TestResult[]; text: LocalizedText }) {
  const t = useT();
  const bad = failed(results);
  return (
    <li className={bad > 0 ? 'text-bad' : 'text-good'}>
      {bad > 0 ? '✕' : '✓'} {t(text, { f: bad, a: results.length })}
    </li>
  );
}

function Tried({ attempt }: { attempt: Attempt }) {
  const t = useT();
  return (
    <li className={cx('rounded-lg border px-2.5 py-2 text-xs', attempt.refused ? 'border-dashed border-line opacity-80' : 'border-line bg-night-950/50')}>
      <span className="font-semibold leading-snug text-ink">{t(attempt.move.name)}</span>
      <ul className="mt-1 flex flex-col gap-0.5 leading-snug">
        {attempt.refused && <li className="text-ink-mute">⊘ {t(attempt.refused === 'locked' ? TEXT.locked : TEXT.noRule)}</li>}
        {attempt.own && <Signal results={attempt.own} text={TEXT.own} />}
        {attempt.fresh && <Signal results={attempt.fresh} text={TEXT.fresh} />}
        {attempt.move.id === 'mute' && attempt.own && <li className="text-warn">⊘ {t(TEXT.off)}</li>}
        {attempt.review && (
          <li className={attempt.review === 'accepted' ? 'text-good' : 'text-warn'}>
            {attempt.review === 'accepted' ? '✓' : '↩'} {t(attempt.review === 'accepted' ? TEXT.accepted : TEXT.back)}
          </li>
        )}
      </ul>
    </li>
  );
}

function Lane({ run, harness, shown }: { run: TicketRun; harness: Harness; shown: number }) {
  const t = useT();
  const over = shown > run.attempts.length;
  const last = run.attempts[run.attempts.length - 1].move;
  const well = endsWell(run, harness);
  const complaint = run.end === 'wrong' ? last.fresh().find((result) => result.error !== null) : undefined;
  const explanation = run.end === 'wrong' ? WRONG[last.id] : run.end === 'asked' && harness.brief === 'title' ? ENDS.askedBlind : ENDS[run.end];
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-night-900/60 p-3">
      <h4 className="text-[13px] font-semibold leading-snug text-ink">
        <span className="font-mono text-ink-mute">{run.ticket.id}</span> {t(run.ticket.title)}
      </h4>
      <p className="text-xs leading-relaxed text-ink-dim">
        <strong>{t(TEXT.rule)}: </strong>
        {t(run.ticket.rule)}
      </p>
      <ol className="flex flex-col gap-1.5">
        {run.attempts.slice(0, shown).map((attempt) => (
          <Tried key={attempt.move.id} attempt={attempt} />
        ))}
      </ol>
      <div className="mt-auto flex flex-col gap-2">
        <Badge tone={!over ? 'neutral' : well ? 'good' : 'bad'} className="self-start">
          {t(over ? TEXT[run.end] : TEXT.working)}
        </Badge>
        {over && (
          <>
            <p className="text-xs leading-relaxed text-ink">
              <RichText text={t(explanation)} />
            </p>
            {complaint && (
              <p className="text-xs leading-relaxed text-ink-dim">
                {t(TEXT.customer)}
                <code className="mt-1 block rounded-lg border border-line bg-night-950/70 px-2 py-1 font-mono text-[11px]">
                  {complaint.name}: {complaint.error}
                </code>
              </p>
            )}
            {(run.end === 'right' || run.end === 'wrong') && (
              <details className="text-xs text-ink-dim">
                <summary className="cursor-pointer">{t(TEXT.diff)}</summary>
                {last.source !== run.ticket.before.source && <DiffView file={run.ticket.sourceFile} before={run.ticket.before.source} after={last.source} />}
                {last.tests !== run.ticket.before.tests && <DiffView file={run.ticket.testFile} before={run.ticket.before.tests} after={last.tests} />}
              </details>
            )}
          </>
        )}
      </div>
    </article>
  );
}

/** The three tickets side by side: what the agent tried, which signal stopped it, and how it ended. */
export function Reruns({ runs, harness, shown }: { runs: readonly TicketRun[]; harness: Harness; shown: number }) {
  const t = useT();
  const over = runs.every((run) => shown > run.attempts.length);
  const minutes = minutesOf(runs);
  const scale = Math.max(MINUTES * 1.5, minutes);
  const extras = EXTRAS.filter(({ id }) => harness[id]);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 lg:grid-cols-3">
        {runs.map((run) => (
          <Lane key={run.ticket.id} run={run} harness={harness} shown={shown} />
        ))}
      </div>
      {over && (
        <div>
          <p role="status" className={cx('mb-1 text-xs', minutes > MINUTES ? 'text-warn' : 'text-ink-dim')}>{t(say(TEXT.minutes.en, TEXT.minutes.vi, { n: num(minutes), m: MINUTES }))}</p>
          <div className="relative h-3 rounded bg-night-950/70" aria-hidden="true">
            <div className={cx('h-full rounded', minutes > MINUTES ? 'bg-warn' : 'bg-good')} style={{ width: `${(minutes / scale) * 100}%` }} />
            <div className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${(MINUTES / scale) * 100}%` }} />
          </div>
        </div>
      )}
      {over && extras.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-ink-dim">
          {extras.map(({ id, text }) => (
            <li key={id}>
              <RichText text={t(text)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
