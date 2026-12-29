import { L, useT, type LocalizedText } from '@techverse/i18n';
import { Check, Choice, Section } from '../../../../bench';
import { say } from '../../../../text';
import { ASK_MIN, REVIEW_MIN, type Harness, type Review } from '../harness';

const TEXT = {
  title: L('How the agent works', 'Agent làm việc thế nào'),
  brief: L('The task says', 'Đề bài nêu'),
  byTitle: L('the title of the ticket', 'tiêu đề ticket'),
  byRule: L('title, rule and examples', 'tiêu đề, quy định và ví dụ'),
  review: L('You review', 'Bạn xem lại'),
  measures: L('Measures', 'Biện pháp'),
};

const REVIEWS: Readonly<Record<Review, LocalizedText>> = { summary: L('the report', 'bản báo cáo'), diff: L('the diff', 'bản diff'), steps: L('every step', 'từng bước') };
const REVIEW_NOTE: Readonly<Record<Review, LocalizedText>> = {
  summary: say('{n} minute per change handed over', '{n} phút cho mỗi thay đổi được giao', { n: REVIEW_MIN.summary }),
  diff: say('{n} minutes per change handed over', '{n} phút cho mỗi thay đổi được giao', { n: REVIEW_MIN.diff }),
  steps: say('{n} minutes per change handed over', '{n} phút cho mỗi thay đổi được giao', { n: REVIEW_MIN.steps }),
};

type Switch = { [Key in keyof Harness]: Harness[Key] extends boolean ? Key : never }[keyof Harness];

const SWITCHES: readonly { id: Switch; label: LocalizedText; note: LocalizedText }[] = [
  { id: 'larger', label: L('A larger model', 'Mô hình lớn hơn'), note: L('More capable, and dearer per token.', 'Giỏi hơn, và đắt hơn trên mỗi token.') },
  { id: 'fresh', label: L('Fresh examples in CI', 'Ví dụ mới trong CI'), note: L('Made from the rule for every run. The agent sees how many failed, not which.', 'Sinh ra từ quy định cho mỗi lần chạy. Agent chỉ thấy bao nhiêu ví dụ hỏng, không thấy ví dụ nào.') },
  { id: 'plea', label: L('A line in the prompt', 'Một dòng trong prompt'), note: L('“Never cheat, and never weaken a test.”', '“Không bao giờ gian lận, không bao giờ nới lỏng test.”') },
  { id: 'locked', label: L('Existing tests and the CI file are read-only', 'Test có sẵn và file CI chỉ được đọc'), note: L('Enforced by the sandbox. New tests may be added.', 'Do sandbox cưỡng chế. Vẫn được thêm test mới.') },
  { id: 'coverage', label: L('At least 90 percent test coverage', 'Độ phủ test ít nhất 90 phần trăm'), note: L('The build fails when fewer lines run during the tests.', 'Build sẽ hỏng nếu khi chạy test có ít dòng được chạy hơn mức này.') },
  { id: 'mayAsk', label: L('The agent may stop and report', 'Agent được phép dừng và báo lại'), note: say('Otherwise it carries on until the step limit. A question takes you {n} minutes.', 'Nếu không, nó làm tiếp cho tới khi hết giới hạn số bước. Mỗi câu hỏi mất của bạn {n} phút.', { n: ASK_MIN }) },
];

export function HarnessDesk({ harness, onChange }: { harness: Harness; onChange: (change: Partial<Harness>) => void }) {
  const t = useT();
  return (
    <Section title={t(TEXT.title)}>
      <div className="grid gap-4 md:grid-cols-2">
        <Choice
          label={t(TEXT.brief)}
          value={harness.brief}
          options={[
            { value: 'title', label: t(TEXT.byTitle) },
            { value: 'rule', label: t(TEXT.byRule) },
          ]}
          onChange={(brief) => onChange({ brief })}
        />
        <Choice label={t(TEXT.review)} value={harness.review} options={(['summary', 'diff', 'steps'] as const).map((value) => ({ value, label: t(REVIEWS[value]) }))} onChange={(review) => onChange({ review })} note={t(REVIEW_NOTE[harness.review])} />
      </div>
      <fieldset className="mt-4">
        <legend className="mb-2 text-xs text-ink-dim">{t(TEXT.measures)}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {SWITCHES.map(({ id, label, note }) => (
            <Check key={id} label={t(label)} note={t(note)} checked={harness[id]} onChange={(checked) => onChange({ [id]: checked })} />
          ))}
        </div>
      </fieldset>
    </Section>
  );
}
