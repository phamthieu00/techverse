import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROGRESS, type Building, type CustomUnitProps, type DomainManifest, type UnitMeta } from '@techverse/domain-contracts';
import { L, LocaleProvider, same } from '@techverse/i18n';
import { BuildingShell } from './BuildingShell';
import { useProgress } from './store';

const unit = (id: string, kind: UnitMeta['kind']): UnitMeta => ({ id: `d.b.${id}`, kind, title: same(id), summary: L('s', 't'), minutes: 5 });

function Room({ reducedMotion, onComplete }: CustomUnitProps) {
  return (
    <button type="button" onClick={() => onComplete({ score: 70, hintsUsed: 2, attempts: 3 })}>
      {reducedMotion ? 'finish, still' : 'finish, moving'}
    </button>
  );
}

const building: Building = {
  id: 'b',
  name: same('Building'),
  summary: L('s', 't'),
  status: 'open',
  site: 'b',
  topics: [],
  units: [unit('one', 'lab'), unit('two', 'challenge')],
  load: async () => ({ units: { 'd.b.one': { kind: 'custom', component: Room }, 'd.b.two': { kind: 'custom', component: Room } } }),
};

// The shell reads only the name, the palette and the weights of its domain.
const domain = {
  id: 'd',
  name: same('Domain'),
  palette: { primary: '#fff', accent: '#fff', glow: '#fff' },
  progress: DEFAULT_PROGRESS,
} as unknown as DomainManifest;

const shell = (unitId: string) => (
  <LocaleProvider locale="en" onLocaleChange={() => {}}>
    <BuildingShell domain={domain} building={building} unitId={unitId} onSelectUnit={() => {}} onExit={() => {}} drivers={{} as never} reducedMotion />
  </LocaleProvider>
);

const original = Element.prototype.scrollIntoView;
beforeEach(() => useProgress.setState({ units: {} }));
afterEach(() => {
  cleanup();
  Element.prototype.scrollIntoView = original;
});

describe('BuildingShell', () => {
  it('brings the open unit into sight, also where scrolling returns a promise', async () => {
    const seen: (string | null)[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      seen.push(this.textContent);
      return Promise.resolve();
    }) as unknown as typeof original;
    const { rerender } = render(shell('d.b.two'));
    await screen.findByRole('button', { name: 'finish, still' });
    // React cleans up after the effect when the open unit changes, and again when the shell goes away.
    rerender(shell('d.b.one'));
    expect(await screen.findByRole('heading', { name: 'one' })).toBeTruthy();
    expect(seen).toEqual(['two', 'one']);
  });

  it('records what a custom unit reports about itself', async () => {
    render(shell('d.b.two'));
    fireEvent.click(await screen.findByRole('button', { name: 'finish, still' }));
    expect(useProgress.getState().units['d.b.two']).toMatchObject({ status: 'completed', score: 70, attempts: 3 });
  });
});
