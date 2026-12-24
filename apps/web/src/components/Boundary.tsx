import { Component, type ReactNode } from 'react';
import { useT } from '@techverse/i18n';
import { Button, Icon } from '@techverse/ui';
import { paths } from '../route';
import { TEXT } from '../text';

function Broken() {
  const t = useT();
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-4 bg-night-950 p-6 text-center">
      <Icon name="warn" size={28} className="text-warn" />
      <p className="max-w-[420px] text-sm leading-relaxed text-ink-dim">{t(TEXT.broken)}</p>
      <Button icon="restart" variant="primary" onClick={() => window.location.reload()}>
        {t(TEXT.reload)}
      </Button>
      {/* A real link: it loads the page anew, which a broken app cannot do by itself. */}
      <a href={paths.world()} className="text-sm text-fiber underline-offset-4 hover:underline">
        {t(TEXT.backToWorld)}
      </a>
    </div>
  );
}

/** Shows a way out when something below it fails. Without it React removes the whole page and leaves nothing. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <Broken /> : this.props.children;
  }
}
