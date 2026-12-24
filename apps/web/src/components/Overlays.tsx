import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { Bridge, Building, DomainManifest } from '@techverse/domain-contracts';
import { useT } from '@techverse/i18n';
import { Badge, Button, Icon, IconButton, Panel } from '@techverse/ui';
import { TEXT } from '../text';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Wider dialogs for lists; narrow ones for confirmations. */
  width?: 'sm' | 'md' | 'lg';
  /** Places the dialog near the top, as command palettes are. */
  top?: boolean;
}

/** A modal: focus moves in, Escape and the backdrop close it, focus returns afterwards. */
export function Dialog({ title, onClose, children, width = 'md', top = false }: DialogProps) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = box.current?.querySelector<HTMLElement>('[data-autofocus], input, button, [href], [tabindex]:not([tabindex="-1"])');
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
      if (event.key === 'Tab' && box.current) {
        // Keep focus inside the dialog.
        const focusable = [...box.current.querySelectorAll<HTMLElement>('input, button:not([disabled]), [href], select, [tabindex]:not([tabindex="-1"])')];
        const head = focusable[0];
        const tail = focusable.at(-1);
        if (!head || !tail) return;
        if (event.shiftKey && document.activeElement === head) {
          event.preventDefault();
          tail.focus();
        } else if (!event.shiftKey && document.activeElement === tail) {
          event.preventDefault();
          head.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      previous?.focus();
    };
  }, [onClose]);

  const widthClass = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl' }[width];
  return (
    <div className={`fixed inset-0 z-50 flex justify-center bg-night-950/60 p-4 backdrop-blur-sm ${top ? 'items-start pt-[12vh]' : 'items-center'}`} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} className={`w-full ${widthClass}`}>
        <Panel className="max-h-[80vh] overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
            <h2 id={id} className="font-display text-base font-semibold">
              {title}
            </h2>
            <IconButton icon="close" label={t(TEXT.close)} size="sm" onClick={onClose} />
          </div>
          <div className="max-h-[calc(80vh-56px)] overflow-y-auto">{children}</div>
        </Panel>
      </div>
    </div>
  );
}

interface BridgeCardProps {
  bridge: Bridge;
  onVisit: (domainId: string) => void;
  onClose: () => void;
}

/** What two islands have to do with each other. */
export function BridgeCard({ bridge, onVisit, onClose }: BridgeCardProps) {
  const t = useT();
  return (
    <Panel className="pointer-events-auto w-[min(420px,calc(100vw-2rem))] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-mute">
            <Icon name="bridge" size={14} /> {t(TEXT.bridge)}
          </p>
          <h2 className="mt-1 font-display text-lg font-semibold">{t(bridge.title)}</h2>
          <p className="mt-0.5 text-sm text-ink-dim">
            <span style={{ color: bridge.from.palette.primary }}>{t(bridge.from.name)}</span> ↔ <span style={{ color: bridge.to.palette.primary }}>{t(bridge.to.name)}</span>
          </p>
        </div>
        <IconButton icon="close" label={t(TEXT.close)} size="sm" onClick={onClose} />
      </div>
      <p className="mt-3 text-sm leading-relaxed text-ink-dim">{t(bridge.relation)}</p>
      {bridge.concepts.length > 0 && (
        <>
          <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t(TEXT.concepts)}</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {bridge.concepts.map((concept) => (
              <li key={concept.en}>
                <Badge>{t(concept)}</Badge>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        {[bridge.from, bridge.to].map((domain) => (
          <Button key={domain.id} size="sm" icon="compass" onClick={() => onVisit(domain.id)}>
            {t(TEXT.visit, { island: t(domain.name) })}
          </Button>
        ))}
      </div>
    </Panel>
  );
}

/** Shown instead of an interior for a building still under construction. */
export function PlannedCard({ domain, building, onClose }: { domain: DomainManifest; building: Building; onClose: () => void }) {
  const t = useT();
  return (
    <Dialog title={t(building.name)} onClose={onClose} width="sm">
      <div className="p-5">
        <Badge tone="warn">
          <Icon name="settings" size={12} /> {t(TEXT.plannedTitle)}
        </Badge>
        <p className="mt-3 text-sm text-ink-dim">{t(building.summary)}</p>
        <p className="mt-4 text-sm font-semibold">{t(TEXT.plannedBody)}</p>
        <ul className="mt-2 space-y-1.5 text-sm text-ink-dim">
          {building.topics.map((topic) => (
            <li key={topic.en} className="flex gap-2">
              <span aria-hidden="true" style={{ color: domain.palette.primary }}>
                ◆
              </span>
              {t(topic)}
            </li>
          ))}
        </ul>
        <Button className="mt-5" size="sm" onClick={onClose}>
          {t(TEXT.backToIsland, { island: t(domain.name) })}
        </Button>
      </div>
    </Dialog>
  );
}

export function NotFound({ onHome }: { onHome: () => void }) {
  const t = useT();
  return (
    <div className="pointer-events-auto absolute inset-x-0 top-24 mx-auto w-fit">
      <Panel className="flex items-center gap-4 px-5 py-4">
        <Icon name="map" />
        <p className="text-sm">{t(TEXT.notFound)}</p>
        <Button size="sm" variant="primary" onClick={onHome}>
          {t(TEXT.backToWorld)}
        </Button>
      </Panel>
    </div>
  );
}
