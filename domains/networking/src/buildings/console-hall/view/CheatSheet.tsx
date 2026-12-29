import { useState } from 'react';
import { useT } from '@techverse/i18n';
import { cx, RichText } from '@techverse/ui';
import type { OsId } from '../net/model';
import { PHRASES } from './phrases';
import { TEXT, VENDOR } from './text';

const SYSTEMS = Object.keys(VENDOR) as OsId[];

/** What to type for the same intention on each system. Opens at the language of the console in use. */
export function CheatSheet({ speaks }: { speaks: OsId | null }) {
  const t = useT();
  const [chosen, setChosen] = useState<OsId>(speaks ?? 'ios');
  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-ink-mute">{t(TEXT.phrasesNote)}</p>
      <div role="group" aria-label={t(TEXT.language)} className="flex flex-wrap gap-1.5">
        {SYSTEMS.map((os) => (
          <button key={os} type="button" aria-pressed={os === chosen} onClick={() => setChosen(os)} className={cx('inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 font-display text-xs font-semibold transition-colors', os === chosen ? 'border-fiber/70 bg-night-700 text-ink' : 'border-line text-ink-mute hover:text-ink')}>
            <span className="h-2 w-2 rounded-full" style={{ background: VENDOR[os].color }} aria-hidden="true" />
            {VENDOR[os].maker}
          </button>
        ))}
      </div>
      {PHRASES.map((chapter) => (
        <section key={chapter.title.en} className="border-t border-line pt-3">
          <h3 className="font-display text-sm font-semibold text-ink">{t(chapter.title)}</h3>
          <dl className="mt-1.5 space-y-2.5">
            {chapter.phrases.map(({ what, how }) => {
              const answer = how[chosen];
              return (
                <div key={what.en} className="text-[13px] leading-relaxed">
                  <dt className="text-ink">{t(what)}</dt>
                  {'en' in answer ? (
                    <dd className="text-ink-dim">
                      <RichText text={t(answer)} />
                    </dd>
                  ) : (
                    <dd>
                      <pre className="mt-1 rounded-lg border border-line bg-night-950/60 px-2.5 py-1.5 font-mono text-[11.5px] leading-[1.6] [overflow-wrap:anywhere] whitespace-pre-wrap text-mint">{answer.join('\n')}</pre>
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}
