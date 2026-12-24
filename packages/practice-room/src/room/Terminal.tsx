import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from 'react';
import { localize, useLocale, useT, type LocalizedText } from '@techverse/i18n';
import { Button, cx } from '@techverse/ui';
import type { Editor, InputEvent, Session } from '../shell/session';
import { TEXT } from './text';

interface TerminalProps {
  session: Session;
  /** Greets the learner on an empty screen. */
  welcome: LocalizedText;
  /** What is typed but not sent yet; the hints can fill it in. */
  input: string;
  onInput: (text: string) => void;
  onSend: (event: InputEvent) => void;
  /** Any key, so that the keyboard on the desk can light up. */
  onKey: (key: string) => void;
  onFocus: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

const LINE = {
  command: 'text-ink',
  out: 'text-ink-dim',
  err: 'text-[#ff9d8a]',
  note: 'my-1 border-l-2 border-warn/60 pl-2.5 text-warn',
} as const;

function EditorPane({ editor, onSend, onKey }: { editor: Editor; onSend: TerminalProps['onSend']; onKey: TerminalProps['onKey'] }) {
  const t = useT();
  const [text, setText] = useState(editor.text);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    area.current?.focus({ preventScroll: true });
  }, []);

  const save = () => onSend({ kind: 'save', text: text.endsWith('\n') || text === '' ? text : `${text}\n` });
  const leave = () => onSend({ kind: 'cancel' });

  return (
    <div className="flex h-full flex-col bg-night-950">
      <div className="flex flex-none flex-wrap items-baseline gap-x-2 bg-night-700 px-3 py-1.5 font-mono text-xs text-ink">
        <span>{t(TEXT.editing, { path: editor.path, host: `${editor.user}@${editor.host.name}` })}</span>
        {editor.isNew && <span className="text-warn">({t(TEXT.newFile)})</span>}
      </div>
      <textarea
        ref={area}
        value={text}
        readOnly={editor.readOnly}
        aria-label={t(TEXT.editing, { path: editor.path, host: editor.host.name })}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          onKey(event.key);
          if (!event.ctrlKey) return;
          if (['s', 'o'].includes(event.key) && !editor.readOnly) save();
          else if (event.key === 'x') leave();
          else return;
          event.preventDefault();
        }}
        className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-base leading-relaxed text-ink outline-none sm:text-[13px]"
      />
      {(editor.message || editor.readOnly) && (
        <p role="alert" className="flex-none border-t border-line px-3 py-1.5 font-mono text-xs text-warn">
          {editor.message ?? t(TEXT.readOnly)}
        </p>
      )}
      <div className="flex flex-none flex-wrap items-center gap-2 border-t border-line bg-night-900 px-3 py-2">
        {!editor.readOnly && (
          <Button size="sm" variant="primary" onClick={save}>
            {t(TEXT.save)} <span className="hidden font-mono text-[11px] font-normal sm:inline">Ctrl+S</span>
          </Button>
        )}
        <Button size="sm" onClick={leave}>
          {t(TEXT.leave)} <span className="hidden font-mono text-[11px] font-normal text-ink-mute sm:inline">Ctrl+X</span>
        </Button>
      </div>
    </div>
  );
}

/** The screen on the desk: transcript, prompt, and the editor when one is open. */
export function Terminal({ session, welcome, input, onInput, onSend, onKey, onFocus, inputRef }: TerminalProps) {
  const t = useT();
  const { locale } = useLocale();
  const [options, setOptions] = useState<string[]>([]);
  // Counts back from the newest command; 0 is the line being typed.
  const [recall, setRecall] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const { prompt, editor } = session;
  const lastLine = session.lines.at(-1)?.id;
  const transcript = useRef<HTMLDivElement>(null);
  /** Whether the prompt is in sight; a learner who scrolled up to read is left alone. */
  const atEnd = useRef(true);
  const lastTop = useRef(0);

  useEffect(() => {
    const element = scroller.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [lastLine, options, editor]);

  // The screen gets its size, and the text its font, after the first scroll.
  const editing = editor !== null;
  useEffect(() => {
    const element = scroller.current;
    if (!element || !transcript.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (atEnd.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    observer.observe(transcript.current);
    return () => observer.disconnect();
  }, [editing]);

  const edit = (text: string) => {
    onInput(text);
    setOptions([]);
  };
  const send = (event: InputEvent) => {
    onSend(event);
    edit('');
    setRecall(0);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    onKey(event.key);
    const selection = window.getSelection()?.toString() ?? '';
    if (event.key === 'Enter') send({ kind: 'line', text: input });
    else if (event.ctrlKey && event.key === 'c' && selection === '') send({ kind: 'cancel' });
    else if (event.ctrlKey && event.key === 'l' && !prompt.asking) send({ kind: 'line', text: 'clear' });
    // With nothing typed, Tab moves on to the next control, so that the terminal never traps the keyboard.
    else if (event.key === 'Tab' && !event.shiftKey && input.trim() !== '' && !prompt.asking) {
      const result = session.complete(input);
      onInput(result.line);
      setOptions(result.options);
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !prompt.asking) {
      const next = Math.min(session.history.length, Math.max(0, recall + (event.key === 'ArrowUp' ? 1 : -1)));
      setRecall(next);
      edit(next === 0 ? '' : session.history[session.history.length - next]);
    } else return;
    event.preventDefault();
  };

  /** Several lines at once, such as a manifest in a here-document: each one is sent, as on a real terminal. */
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const lines = event.clipboardData.getData('text').replace(/\r\n?/g, '\n').split('\n');
    if (lines.length < 2) return;
    event.preventDefault();
    const { selectionStart, selectionEnd } = event.currentTarget;
    lines[0] = input.slice(0, selectionStart ?? input.length) + lines[0];
    lines[lines.length - 1] += input.slice(selectionEnd ?? input.length);
    const rest = lines.pop() ?? '';
    for (const text of lines) onSend({ kind: 'line', text });
    edit(rest);
    setRecall(0);
  };

  if (editor) return <EditorPane key={editor.path} editor={editor} onSend={onSend} onKey={onKey} />;

  return (
    <div
      ref={scroller}
      className="h-full overflow-y-auto overscroll-contain p-3 font-mono text-xs leading-[1.55] sm:text-[13px]"
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        // Not at the end is not enough: that also happens when the screen shrinks. Only going up is a choice.
        if (scrollHeight - scrollTop - clientHeight < 24) atEnd.current = true;
        else if (scrollTop < lastTop.current) atEnd.current = false;
        lastTop.current = scrollTop;
      }}
      onClick={() => {
        // A click gives the keyboard to the prompt, unless the learner is selecting text to copy.
        if (!window.getSelection()?.toString()) inputRef.current?.focus({ preventScroll: true });
      }}
    >
      <div ref={transcript} role="log" aria-live="polite" aria-label={t(TEXT.log)}>
        {session.lines.length === 0 && <p className="mb-2 text-ink-mute">{t(welcome)}</p>}
        {session.lines.map((line) => (
          <pre key={line.id} className={cx('font-mono [overflow-wrap:anywhere] whitespace-pre-wrap', LINE[line.kind])}>
            {line.prompt !== undefined && <span className="text-mint">{line.prompt}</span>}
            {localize(line.text, locale)}
          </pre>
        ))}
      </div>
      <label className="flex flex-wrap items-baseline">
        <span className="mr-[0.6em] whitespace-pre-wrap text-mint">{prompt.text.trimEnd()}</span>
        <input
          ref={inputRef}
          value={input}
          onChange={(event) => {
            edit(event.target.value);
            setRecall(0);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={onFocus}
          aria-label={t(prompt.secret ? TEXT.secret : TEXT.input)}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          className={cx(
            // 16px keeps phones from zooming in on focus.
            'min-w-[8ch] flex-1 basis-[16ch] bg-transparent font-mono text-base text-ink caret-mint outline-none sm:text-[13px]',
            prompt.secret && 'text-transparent selection:bg-transparent',
          )}
        />
      </label>
      {options.length > 0 && <p className="mt-1 [overflow-wrap:anywhere] text-ink-mute">{options.slice(0, 40).join('   ')}</p>}
    </div>
  );
}
