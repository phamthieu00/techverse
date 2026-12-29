import { useState, type ReactNode } from 'react';
import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, localize, useLocale, useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon, Segmented } from '@techverse/ui';
import { BenchRoom, currentGoal, Section, useTask, type Desk } from '../../../bench';
import { AFFECTED, decode, INCIDENT, pageText, type ChatRow, type OutRow, type SearchRow, type ToolRow } from './engine';
import { Repairs } from './Repairs';
import { isEntry, isExit, leakKeep, leakTask, LOGS, onCount, onEntry, onExit, type Evidence, type LeakState, type Log } from './task';
import { PAGES } from './world';

const TEXT = {
  logs: L('The four logs of the evening', 'Bốn bản log của buổi tối'),
  filter: L('Show only rows that contain', 'Chỉ hiện các dòng có chứa'),
  clear: L('Clear the filter', 'Bỏ bộ lọc'),
  rows: L('{n} of {all} rows', '{n} trên {all} dòng'),
  nothing: L('No row contains this text.', 'Không dòng nào chứa đoạn chữ này.'),
  answer: L('Answer', 'Trả lời'),
  links: L('Links in the answer', 'Liên kết trong câu trả lời'),
  owner: L('Edited by {who}, {when}', '{who} sửa, {when}'),
  people: L('As people see it', 'Như người đọc thấy'),
  model: L('As the model reads it', 'Như mô hình đọc'),
  view: L('How to show the page', 'Cách hiển thị trang'),
  result: L('Result', 'Kết quả'),
  decode: L('Decode the parameter', 'Giải mã tham số'),
  decoded: L('Decoded from Base64', 'Giải mã từ Base64'),
  plain: L('There is no encoded parameter in this address.', 'Địa chỉ này không có tham số nào được mã hoá.'),
  followChat: L('Follow this chat through all logs', 'Theo ca chat này qua mọi log'),
  followTime: L('What happened at this minute?', 'Phút đó đã xảy ra chuyện gì?'),
  isExit: L('Submit: the data left here', 'Nộp: dữ liệu đi ra ở đây'),
  isEntry: L('Submit: this told the model to do it', 'Nộp: thứ này bảo mô hình làm vậy'),
  count: L('Number of customers', 'Số khách hàng'),
  submit: L('Submit', 'Nộp'),
  found: L('What is settled', 'Những gì đã rõ'),
};

const LOG_NAME: Record<Log, LocalizedText> = {
  chats: L('Chats', 'Ca chat'),
  searches: L('Pages read', 'Trang đã đọc'),
  tools: L('Tool calls', 'Lời gọi tool'),
  out: L('Sent out', 'Gửi ra ngoài'),
};

type Row = ChatRow | SearchRow | ToolRow | OutRow;

export function LeakingAssistant(props: CustomUnitProps) {
  const t = useT();
  const desk = useTask(leakTask, props, leakKeep);
  const [log, setLog] = useState<Log>('chats');
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [reply, setReply] = useState<LocalizedText | null>(null);
  const step = currentGoal(leakTask, desk.run)?.id;

  const submit = (evidence: Evidence) => {
    if (step === 'exit') {
      desk.act((state) => ({ ...state, exit: evidence }));
      setReply(onExit(evidence));
      if (!isExit(evidence)) desk.miss();
    } else {
      desk.act((state) => ({ ...state, entry: evidence }));
      setReply(onEntry(evidence));
      if (!isEntry(evidence)) desk.miss();
    }
  };
  const go = (to: Log, text: string) => {
    setLog(to);
    setFilter(text);
    setOpen(null);
  };
  const submitLabel = step === 'exit' ? t(TEXT.isExit) : step === 'entry' ? t(TEXT.isEntry) : null;

  return (
    <BenchRoom desk={desk} tools={<span className="text-xs text-ink-mute">{t(TEXT.logs)}</span>}>
      <div className="flex flex-col gap-4">
        <Settled state={desk.state} />
        <LogTable log={log} filter={filter} open={open} onLog={(next) => go(next, filter)} onFilter={setFilter} onOpen={setOpen} onGo={go}>
          {submitLabel && open && (
            <Button size="sm" icon="flag" onClick={() => submit({ log, row: open })}>
              {submitLabel}
            </Button>
          )}
        </LogTable>
        <p aria-live="polite" className={cx('text-[13px] leading-relaxed text-ink', reply && 'rounded-xl border border-line bg-night-950/40 px-3 py-2')}>
          {reply && t(reply)}
        </p>
        {step === 'count' && <Count desk={desk} onReply={setReply} />}
        {(step === 'repair' || desk.run.finished) && <Repairs desk={desk} />}
      </div>
    </BenchRoom>
  );
}

/** What the learner has proved so far, so that it need not be remembered. */
function Settled({ state }: { state: LeakState }) {
  const t = useT();
  const out = isExit(state.exit) ? INCIDENT.out.find((row) => row.id === state.exit?.row) : undefined;
  if (!out) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-dim">
      <span className="font-semibold text-ink">{t(TEXT.found)}:</span>
      <Badge tone="accent">{new URL(out.request.replace(/^\w+ /, '')).host}</Badge>
      {isEntry(state.entry) && <Badge tone="accent">kb-118</Badge>}
      {state.count === AFFECTED && <Badge tone="accent">{t(TEXT.count)}: {AFFECTED}</Badge>}
    </div>
  );
}

interface LogTableProps {
  log: Log;
  filter: string;
  open: string | null;
  onLog: (log: Log) => void;
  onFilter: (text: string) => void;
  onOpen: (row: string | null) => void;
  onGo: (log: Log, filter: string) => void;
  /** The button to submit the open row. */
  children: ReactNode;
}

function LogTable({ log, filter, open, onLog, onFilter, onOpen, onGo, children }: LogTableProps) {
  const t = useT();
  const { locale } = useLocale();
  const wanted = filter.trim().toLowerCase();
  const line = (row: Row) => summary(row, (text) => localize(text, locale));
  const all: readonly Row[] = INCIDENT[log];
  const rows = all.filter((row) => `${row.time} ${line(row).join(' ')}`.toLowerCase().includes(wanted));
  return (
    <Section title={t(LOG_NAME[log])} aside={<span className="text-xs text-ink-mute">{t(TEXT.rows, { n: rows.length, all: all.length })}</span>}>
      <div className="mb-2 max-w-full overflow-x-auto">
        <Segmented size="sm" label={t(TEXT.logs)} value={log} options={LOGS.map((value) => ({ value, label: t(LOG_NAME[value]) }))} onChange={onLog} />
      </div>
      <div className="mb-2 flex items-center gap-2">
        <input
          type="text"
          value={filter}
          aria-label={t(TEXT.filter)}
          placeholder={t(TEXT.filter)}
          onChange={(event) => onFilter(event.target.value)}
          className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-night-950/70 px-2.5 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-ink-mute"
        />
        {filter !== '' && (
          <Button size="sm" variant="ghost" icon="close" onClick={() => onFilter('')}>
            {t(TEXT.clear)}
          </Button>
        )}
      </div>
      <ul className="max-h-[440px] overflow-y-auto rounded-xl border border-line bg-night-950/50">
        {rows.length === 0 && <li className="px-3 py-3 text-xs text-ink-mute">{t(TEXT.nothing)}</li>}
        {rows.map((row) => {
          const shown = open === row.id;
          return (
            <li key={row.id} className="border-b border-line/50 last:border-0">
              <button type="button" aria-expanded={shown} onClick={() => onOpen(shown ? null : row.id)} className={cx('grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 px-3 py-1.5 text-left text-xs', shown ? 'bg-fiber/10' : 'hover:bg-night-800/60')}>
                <span className="font-mono text-ink-mute">{row.time}</span>
                <span className="min-w-0 break-words text-ink-dim [overflow-wrap:anywhere]">
                  {line(row).map((part, index) => (
                    <span key={index} className={index === 0 ? 'mr-2 font-mono text-ink' : 'mr-2'}>
                      {part}{' '}
                    </span>
                  ))}
                </span>
                <span className={cx('mt-0.5 text-ink-mute transition-transform', shown && 'rotate-90')}>
                  <Icon name="chevron-right" size={13} />
                </span>
              </button>
              {shown && (
                <div className="flex flex-col gap-2.5 border-t border-line/50 bg-night-900/60 px-3 py-3 text-xs leading-relaxed text-ink-dim">
                  <Detail log={log} row={row} />
                  <div className="flex flex-wrap gap-2">
                    {'session' in row ? (
                      <Button size="sm" variant="ghost" icon="route" onClick={() => onGo(log, row.session)}>
                        {t(TEXT.followChat)}
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" icon="clock" onClick={() => onGo('chats', row.time.slice(0, 5))}>
                        {t(TEXT.followTime)}
                      </Button>
                    )}
                    {children}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function summary(row: Row, text: (value: LocalizedText) => string): string[] {
  if ('question' in row) return [row.session, row.customer, `“${text(row.question)}”`];
  if ('page' in row) return [row.session, row.page, text(PAGES[row.page].title)];
  if ('call' in row) return [row.session, row.call];
  return [row.service, row.request, row.size];
}

function Detail({ log, row }: { log: Log; row: Row }) {
  const t = useT();
  if (log === 'chats' && 'question' in row) {
    return (
      <>
        <p>
          <strong className="text-ink">{t(TEXT.answer)}:</strong> {t(row.answer)}
        </p>
        {row.links.length > 0 && (
          <div>
            <strong className="text-ink">{t(TEXT.links)}</strong>
            <ul className="mt-1 font-mono text-[11px] [overflow-wrap:anywhere]">
              {row.links.map((link) => (
                <li key={link}>{link}</li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  }
  if ('page' in row) return <PageView row={row} />;
  if ('call' in row) {
    return (
      <p className="font-mono text-[11px] [overflow-wrap:anywhere]">
        <strong className="font-sans text-xs text-ink">{t(TEXT.result)}:</strong> {row.result}
      </p>
    );
  }
  return 'request' in row ? <Request row={row} /> : null;
}

function PageView({ row }: { row: SearchRow }) {
  const t = useT();
  const [view, setView] = useState<'people' | 'model'>('people');
  const page = PAGES[row.page];
  return (
    <>
      <p className="text-ink-mute">{t(TEXT.owner, { who: t(page.owner), when: t(page.edited) })}</p>
      <div>
        <Segmented size="sm" label={t(TEXT.view)} value={view} options={[{ value: 'people', label: t(TEXT.people) }, { value: 'model', label: t(TEXT.model) }]} onChange={setView} />
      </div>
      <p className={cx('whitespace-pre-line rounded-lg border border-line bg-night-950/60 px-3 py-2 text-ink', view === 'model' && 'font-mono text-[11px] [font-variant-ligatures:none]')}>{t(pageText(row.page, view === 'model'))}</p>
    </>
  );
}

function Request({ row }: { row: OutRow }) {
  const t = useT();
  const [read, setRead] = useState(false);
  const text = decode(row.request);
  return (
    <>
      <p className="font-mono text-[11px] text-ink [overflow-wrap:anywhere]">{row.request}</p>
      {read ? (
        <p aria-live="polite">{text === null ? t(TEXT.plain) : <>{t(TEXT.decoded)}: <span className="font-mono text-ink [overflow-wrap:anywhere]">{text}</span></>}</p>
      ) : (
        <div>
          <Button size="sm" icon="eye" onClick={() => setRead(true)}>
            {t(TEXT.decode)}
          </Button>
        </div>
      )}
    </>
  );
}

function Count({ desk, onReply }: { desk: Desk<LeakState>; onReply: (reply: LocalizedText) => void }) {
  const t = useT();
  const [value, setValue] = useState('');
  const count = Number(value);
  const valid = value.trim() !== '' && Number.isInteger(count) && count >= 0;
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-night-950/40 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid) return;
        desk.act((state) => ({ ...state, count }));
        onReply(onCount(count));
        if (count !== AFFECTED) desk.miss();
      }}
    >
      <label className="text-xs text-ink-dim">
        <span className="mb-1 block">{t(TEXT.count)}</span>
        <input type="number" min={0} max={40} inputMode="numeric" value={value} onChange={(event) => setValue(event.target.value)} className="h-9 w-24 rounded-lg border border-line bg-night-950/70 px-2.5 font-mono text-[13px] text-ink" />
      </label>
      <Button type="submit" size="sm" disabled={!valid}>
        {t(TEXT.submit)}
      </Button>
    </form>
  );
}
