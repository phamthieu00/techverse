import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useT } from '@techverse/i18n';
import { Button, cx, IconButton, RichText } from '@techverse/ui';
import type { Lab } from '../lab/lab';
import { sticker, TEXT, VENDOR } from './text';

interface ScreenProps {
  lab: Lab;
  /** Whose console this is. */
  id: string;
  /** Counts up whenever the network has changed. */
  version: number;
  /** Typed, but not sent yet. */
  draft: string;
  onDraft(text: string): void;
  /** Whether the learner has asked for this console, so that the keyboard should go there. */
  wanted: boolean;
}

/** What Ctrl+Z means to the devices that know it: out of every menu, back to the start. */
const OUT: Partial<Record<string, { inside: RegExp; line: string }>> = {
  ios: { inside: /\(config/, line: 'end' },
  vrp: { inside: /^[[~*]/, line: 'return' },
};

/** Opening the keyboard of a phone without being asked would cover half of the room. */
const hasKeyboard = (): boolean => typeof window.matchMedia !== 'function' || window.matchMedia('(hover: hover)').matches;

export function Screen({ lab, id, version, draft, onDraft, wanted }: ScreenProps) {
  const t = useT();
  const machine = lab.machines.get(id);
  const locked = lab.plan.devices.find((spec) => spec.id === id)?.locked;
  const name = machine ? sticker(id) : (lab.people.find((host) => host.id === id)?.name ?? id);
  const off = lab.off.has(id);
  const [options, setOptions] = useState<string[]>([]);
  /** Counts back from the newest command; 0 is the line being typed. */
  const [recall, setRecall] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const room = useRef<HTMLDivElement>(null);
  /** Whether the prompt is in sight; a learner who scrolled up to read is left alone. */
  const atEnd = useRef(true);
  const lastTop = useRef(0);

  useEffect(() => {
    if (!wanted) return;
    if (hasKeyboard()) input.current?.focus({ preventScroll: true });
    // The console as a whole, and not only the line that has the keyboard.
    room.current?.scrollIntoView?.({ block: 'nearest' });
  }, [wanted]);

  // Something was typed or printed: the prompt has to be in sight again.
  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [version, options]);

  // The screen gets its size, and the text its font, after the first scroll.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !transcript.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    observer.observe(transcript.current);
    return () => observer.disconnect();
  }, [off]);

  if (locked) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <p className="max-w-[44ch] text-sm leading-relaxed text-ink-dim">
          <RichText text={t(locked)} />
        </p>
      </div>
    );
  }
  if (off) {
    return (
      <div className="grid h-full place-content-center justify-items-center gap-3 bg-black/40 p-6 text-center">
        <p className="text-sm text-ink-mute">{t(TEXT.dark, { name })}</p>
        <Button size="sm" onClick={() => lab.press(id)}>
          {t(TEXT.switchOn, { name })}
        </Button>
      </div>
    );
  }

  const console = lab.console(id);
  const { prompt } = console;
  const entries = lab.transcripts.get(id) ?? [];
  const typed = lab.events.flatMap((event) => ('device' in event && event.device === id && event.line.trim() !== '' && !event.line.endsWith('?') ? [event.line] : []));

  const edit = (text: string) => {
    // On these devices a question mark is a key of its own: the answer comes at once, and the line stays.
    if (machine && text.endsWith('?') && text.length > draft.length) {
      lab.type(id, text);
      onDraft(text.slice(0, -1));
    } else onDraft(text);
    setOptions([]);
    setRecall(0);
  };
  const send = (line: string) => {
    lab.type(id, line);
    onDraft('');
    setOptions([]);
    setRecall(0);
  };
  const ask = () => {
    if (machine) lab.type(id, `${draft}?`);
    else send('help');
    setOptions([]);
  };
  const finish = () => {
    const result = console.complete(draft);
    onDraft(result.line);
    setOptions(result.options);
  };
  const back = (step: 1 | -1) => {
    const next = Math.min(typed.length, Math.max(0, recall + step));
    setRecall(next);
    onDraft(next === 0 ? '' : typed[typed.length - next]);
    setOptions([]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const out = OUT[machine?.model.os ?? ''];
    if (event.key === 'Enter') send(draft);
    // With nothing typed, Tab moves on to the next control, so that the console never traps the keyboard.
    else if (event.key === 'Tab' && !event.shiftKey && draft.trim() !== '') finish();
    else if (event.key === 'ArrowUp') back(1);
    else if (event.key === 'ArrowDown') back(-1);
    // RouterOS 7 moved its help to this key.
    else if (event.key === 'F1') ask();
    else if (event.ctrlKey && event.key === 'l') lab.clear(id);
    else if (event.ctrlKey && event.key === 'c' && !window.getSelection()?.toString()) edit('');
    else if (event.ctrlKey && event.key === 'z' && out?.inside.test(prompt)) send(out.line);
    else return;
    event.preventDefault();
  };

  /** A whole configuration at once: each line is sent, as on a real console. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const lines = event.clipboardData.getData('text').replace(/\r\n?/g, '\n').split('\n');
    if (lines.length < 2) return;
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    lines[0] = draft.slice(0, selectionStart ?? draft.length) + lines[0];
    lines[lines.length - 1] += draft.slice(selectionEnd ?? draft.length);
    const last = lines.pop() ?? '';
    for (const line of lines) lab.type(id, line);
    onDraft(last);
    setOptions([]);
    setRecall(0);
  };

  /** The buttons are for fingers, and must not take the keyboard away. */
  const hold = { onPointerDown: (event: { preventDefault(): void }) => event.preventDefault() };
  const keys = [
    { mark: '?', text: TEXT.help, run: ask, off: false },
    { mark: 'Tab', text: TEXT.finish, run: finish, off: draft.trim() === '' },
    { mark: '↑', text: TEXT.again, run: () => back(1), off: recall >= typed.length },
  ];

  return (
    <div ref={room} className="flex h-full scroll-mb-4 flex-col">
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-3 font-mono text-xs leading-[1.5] sm:text-[13px]"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          // Not at the end is not enough: that also happens when the screen shrinks. Only going up is a choice.
          if (scrollHeight - scrollTop - clientHeight < 24) atEnd.current = true;
          else if (scrollTop < lastTop.current) atEnd.current = false;
          lastTop.current = scrollTop;
        }}
        onClick={() => {
          // A click gives the keyboard to the prompt, unless the learner is selecting text to copy.
          if (!window.getSelection()?.toString()) input.current?.focus({ preventScroll: true });
        }}
      >
        <div ref={transcript} role="log" aria-live="polite" aria-label={t(TEXT.screen, { name })} className="w-max min-w-full">
          {entries.length === 0 && <p className="mb-2 max-w-[min(80ch,calc(100vw-4.5rem))] whitespace-normal text-ink-mute">{machine ? t(TEXT.welcome, { name, os: `${VENDOR[machine.model.os].maker} ${VENDOR[machine.model.os].os}` }) : t(TEXT.welcomePc, { name })}</p>}
          {entries.map((entry, index) => (
            <pre key={index} className={cx('font-mono whitespace-pre', entry.line === undefined ? 'text-warn/90' : 'text-ink-dim')}>
              {entry.line !== undefined && (
                <span className="text-ink">
                  <span className="text-mint">{entry.prompt}</span>
                  {entry.line}
                  {'\n'}
                </span>
              )}
              {entry.out.join('\n')}
            </pre>
          ))}
        </div>
        <label className="flex items-baseline">
          <span className="whitespace-pre text-mint">{prompt}</span>
          <input
            ref={input}
            value={draft}
            onChange={(event) => edit(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            aria-label={t(TEXT.input, { name })}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            // The frame of the console shows where the keyboard is; a ring here would cover the line above.
            style={{ outline: 'none' }}
            // 16px keeps phones from zooming in on focus.
            className="min-w-[12ch] flex-1 bg-transparent font-mono text-base text-ink caret-mint sm:text-[13px]"
          />
        </label>
        {options.length > 0 && <p className="mt-1 max-w-[min(80ch,calc(100vw-4.5rem))] text-ink-mute">{options.slice(0, 40).join('   ')}</p>}
      </div>
      <div className="flex flex-none flex-wrap items-center gap-1.5 border-t border-line px-2 py-1.5">
        {keys.map(({ mark, text, run, off: idle }) => (
          <button key={mark} type="button" disabled={idle} {...hold} onClick={run} className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-ink-mute transition-colors enabled:hover:bg-night-700/60 enabled:hover:text-ink disabled:opacity-50">
            <kbd className="rounded-md border border-line bg-night-950/70 px-1.5 py-0.5 font-mono text-[11px] text-ink-dim">{mark}</kbd>
            {t(text)}
          </button>
        ))}
        <IconButton size="sm" icon="trash" label={t(TEXT.clear)} className="ml-auto" onClick={() => lab.clear(id)} />
      </div>
    </div>
  );
}
