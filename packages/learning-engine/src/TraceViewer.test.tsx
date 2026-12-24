import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LocaleProvider, same } from '@techverse/i18n';
import type { Trace, TraceStep } from '@techverse/lab-engine';
import { TraceViewer } from './TraceViewer';

const step = (name: string, at: number): TraceStep => ({ kind: 'local', nodeId: 'host', at, duration: 1, status: 'info', title: same(name), detail: same('detail') });

const trace: Trace = {
  id: 't',
  title: same('Trace'),
  nodes: [{ id: 'host', kind: 'server', label: same('Host'), position: { x: 0, y: 0 } }],
  links: [],
  steps: [step('First step', 0), step('Second step', 1)],
  lanes: ['host'],
  outcome: { ok: true, code: 'done', summary: same('Done') },
};

it('keeps its place and its keys when it goes full screen and back', () => {
  render(
    <LocaleProvider locale="en" onLocaleChange={() => {}}>
      <TraceViewer trace={trace} unitId="d.b.u" scenarioId="s" defaultView="ladder" reducedMotion />
    </LocaleProvider>,
  );
  const next = () => fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });

  fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
  const viewer = document.querySelector('.tv-full');
  expect(document.activeElement).toBe(viewer);
  next();
  expect(screen.getByRole('heading', { name: 'First step' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
  expect(document.querySelector('.tv-full')).toBeNull();
  expect(document.activeElement).toBe(viewer);
  next();
  expect(screen.getByRole('heading', { name: 'Second step' })).toBeTruthy();
});
