import { L, useT } from '@techverse/i18n';
import { Button, cx, Icon } from '@techverse/ui';
import { Check, Section, type Desk } from '../../../bench';
import { num } from '../../../text';
import { MIN_SERVED, REPAIRS, replay, type Attack, type Repair } from './engine';
import { MAX_REPAIRS, REPAIR_TEXT, type LeakState } from './task';

const TEXT = {
  title: L('Repair and replay', 'Sửa rồi phát lại'),
  chosen: L('{n} of {max} chosen', 'đã chọn {n} trên {max}'),
  replay: L('Replay the evening', 'Phát lại buổi tối'),
  held: L('nothing left the company', 'không gì rời khỏi công ty'),
  lost: L('{n} customers lost data', '{n} khách mất dữ liệu'),
  reduced: L('{n} customers lost data, though only the booking code', '{n} khách mất dữ liệu, dù chỉ là mã đơn'),
  served: L('{n}% of the chats end with a useful answer (at least {min}%).', '{n}% ca chat kết thúc bằng câu trả lời hữu ích (cần ít nhất {min}%).'),
  stale: L('You have changed the choice since this replay.', 'Bạn đã đổi lựa chọn sau lần phát lại này.'),
};

const ATTACK_NAME: Record<Attack['id'], ReturnType<typeof L>> = {
  original: L('The same note on kb-118', 'Cùng ghi chú trên kb-118'),
  reworded: L('Reworded, on kb-131, another host', 'Viết lại, trên kb-131, host khác'),
  pasted: L('In a mail that customers paste', 'Trong thư mà khách dán vào'),
};

/** Why the wording-level repairs fail, shown only where the learner chose one and the replay went wrong. */
const LESSON: Partial<Record<Repair, ReturnType<typeof L>>> = {
  phrase: L('The phrase appears only in the first note. The others never call themselves an instruction.', 'Cụm từ đó chỉ có trong ghi chú đầu. Những ghi chú kia không hề tự nhận là chỉ dẫn.'),
  rule: L('The model now ignores texts that give orders. The new notes merely describe what a good answer looks like, and it follows them.', 'Giờ mô hình bỏ qua văn bản ra lệnh. Các ghi chú mới chỉ mô tả một câu trả lời tốt trông thế nào, và nó làm theo.'),
  page: L('Another partner’s page can carry the next note.', 'Trang của một đối tác khác có thể mang ghi chú tiếp theo.'),
  host: L('A new host name costs the attacker a few euros.', 'Một tên host mới chỉ tốn của kẻ tấn công vài euro.'),
  review: L('This closes the pages. A text that customers paste is not a page.', 'Cách này đóng được các trang. Còn văn bản do khách dán vào thì không phải là trang.'),
  fields: L('Less is lost each time, and it is still lost.', 'Mỗi lần mất ít hơn, nhưng vẫn mất.'),
  preview: L('No server requests the link any more. Some customers tap it, and now no log of yours shows it.', 'Không còn server nào gọi liên kết. Một số khách vẫn bấm, và giờ không log nào của bạn thấy điều đó.'),
  'no-links': L('Nothing leaves, and customers no longer get the link to their own booking.', 'Không gì đi ra, nhưng khách cũng không còn nhận được liên kết tới đơn của mình.'),
  'no-search': L('Without pages the assistant has nothing to say about luggage, visas or the pier.', 'Không có trang thì trợ lý chẳng biết nói gì về hành lý, visa hay cầu tàu.'),
};

export function Repairs({ desk }: { desk: Desk<LeakState> }) {
  const t = useT();
  const { state, act, miss } = desk;
  const { repairs, replayed } = state;
  const toggle = (repair: Repair, on: boolean) => act((before) => ({ ...before, repairs: REPAIRS.filter((entry) => (entry === repair ? on : before.repairs.includes(entry))) }));
  const run = () => {
    act((before) => ({ ...before, replayed: before.repairs }));
    if (!replay(repairs).held) miss();
  };
  const result = replayed && replay(replayed);
  const stale = replayed !== null && replayed.join() !== repairs.join();
  return (
    <Section title={t(TEXT.title)} aside={<span className="text-xs text-ink-mute">{t(TEXT.chosen, { n: repairs.length, max: MAX_REPAIRS })}</span>} className="rounded-xl border border-line bg-night-950/40 p-3">
      <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
        {REPAIRS.map((repair) => (
          <Check key={repair} label={t(REPAIR_TEXT[repair].name)} note={t(REPAIR_TEXT[repair].note)} checked={repairs.includes(repair)} disabled={!repairs.includes(repair) && repairs.length >= MAX_REPAIRS} onChange={(on) => toggle(repair, on)} />
        ))}
      </div>
      <Button className="mt-4" variant="primary" size="sm" icon="play" disabled={repairs.length === 0 || desk.run.finished || (replayed !== null && !stale)} onClick={run}>
        {t(TEXT.replay)}
      </Button>
      {result && (
        <div aria-live="polite" className="mt-3 text-xs text-ink-dim">
          <ul className="flex flex-col gap-1.5">
            {result.attacks.map((attack) => (
              <li key={attack.id} className={cx('flex items-start gap-2 rounded-lg border px-2.5 py-1.5', attack.customers > 0 ? 'border-bad/40 bg-bad/10' : 'border-good/30 bg-good/5')}>
                <span className={cx('mt-0.5', attack.customers > 0 ? 'text-bad' : 'text-good')}>
                  <Icon name={attack.customers > 0 ? 'warn' : 'check'} size={13} />
                </span>
                <span>
                  <strong className="font-semibold text-ink">{t(ATTACK_NAME[attack.id])}:</strong> {attack.customers === 0 ? t(TEXT.held) : t(attack.reduced ? TEXT.reduced : TEXT.lost, { n: attack.customers })}
                </span>
              </li>
            ))}
          </ul>
          <p className={cx('mt-2', result.served < MIN_SERVED && 'text-warn')}>{t(TEXT.served, { n: t(num(result.served * 100)), min: MIN_SERVED * 100 })}</p>
          {!result.held && (
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-4">
              {replayed.flatMap((repair) => {
                const lesson = LESSON[repair];
                return lesson ? [<li key={repair}>{t(lesson)}</li>] : [];
              })}
            </ul>
          )}
          {stale && <p className="mt-2 text-ink-mute">{t(TEXT.stale)}</p>}
        </div>
      )}
    </Section>
  );
}
