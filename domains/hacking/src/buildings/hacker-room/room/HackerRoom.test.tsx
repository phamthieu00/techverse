import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, L } from '@techverse/i18n';
import { climbToRoot } from '../jobs/climb-to-root';
import { firstContact } from '../jobs/first-contact';
import type { Job } from '../jobs/types';
import { HackerRoom } from './HackerRoom';

const unit = (job: Job): UnitMeta => ({ id: `hacking.hacker-room.${job.id}`, kind: job.scored ? 'challenge' : 'lab', title: L('Job', 'Việc'), summary: L('s', 't'), minutes: 20 });

function open(job: Job, onComplete = vi.fn(), locale: 'en' | 'vi' = 'en') {
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <HackerRoom job={job} unit={unit(job)} reducedMotion onComplete={onComplete} />
    </LocaleProvider>,
  );
  return onComplete;
}

const line = () => screen.getByRole('textbox');
function type(...lines: string[]) {
  for (const text of lines) {
    fireEvent.change(line(), { target: { value: text } });
    fireEvent.keyDown(line(), { key: 'Enter' });
  }
}

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe('the room', () => {
  it('runs what is typed and ticks the checklist', () => {
    open(firstContact);
    type('cat scope.txt');
    expect(screen.getByRole('log').textContent).toContain('PENETRATION TEST: SCOPE');
    const items = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(items.find((text) => text.includes('Read the scope'))).toContain('(done)');
    expect(items.find((text) => text.includes('Find the machines'))).not.toContain('(done)');
  });

  it('completes a job once, and keeps it after leaving the page', () => {
    const onComplete = open(firstContact);
    type(...firstContact.objectives.flatMap((objective) => objective.commands));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith({ score: 100, hintsUsed: 0, attempts: 1 });
    expect(screen.getByRole('heading', { name: 'Job done' })).toBeDefined();
    cleanup();
    const again = open(firstContact);
    expect(screen.getByRole('heading', { name: 'Job done' })).toBeDefined();
    expect(again).not.toHaveBeenCalled();
  });

  it('charges for hints in a challenge and puts a command on the line', () => {
    const onComplete = open(climbToRoot);
    fireEvent.click(screen.getByRole('button', { name: 'Give me a hint' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show the commands' }));
    fireEvent.click(screen.getByRole('button', { name: 'Put on the command line: ssh mia@10.10.5.30' }));
    expect((line() as HTMLInputElement).value).toBe('ssh mia@10.10.5.30');
    type(...climbToRoot.objectives.flatMap((objective) => objective.commands));
    expect(onComplete.mock.calls[0][0]).toMatchObject({ hintsUsed: 2, attempts: 1 });
    expect(onComplete.mock.calls[0][0].score).toBeLessThan(100);
  });

  it('starts over only after asking', () => {
    open(firstContact);
    type('cat scope.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('log').textContent).toContain('SCOPE');
    fireEvent.click(screen.getByRole('button', { name: 'Yes, rebuild' }));
    expect(screen.getByRole('log').textContent).not.toContain('SCOPE');
    expect(sessionStorage.length).toBe(0);
  });

  it('completes with Tab, recalls with the arrows, and lets Tab leave an empty line', () => {
    open(firstContact);
    const input = line() as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'cat sc' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('cat scope.txt ');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.value).toBe('cat scope.txt');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.value).toBe('');
  });

  it('opens the editor, saves, and explains a file that cannot be written', () => {
    open(firstContact);
    type('nano notes.txt');
    fireEvent.change(line(), { target: { value: 'port 6379!' } });
    fireEvent.click(screen.getByRole('button', { name: /Save and close/ }));
    type('cat notes.txt');
    expect(screen.getByRole('log').textContent).toContain('port 6379!');
    type('nano /etc/hosts');
    expect(screen.getByRole('alert').textContent).toContain('sudo');
    fireEvent.click(screen.getByRole('button', { name: /Close without saving/ }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gives the whole screen to the room, and brings the job sheet back when it has news', () => {
    open(firstContact);
    const sheet = () => screen.getByRole('heading', { name: 'Objectives' }).closest('.hidden') === null;
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    // The window of the test is 1024 px wide, where the sheet would take height from the room.
    expect(sheet()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Show the job sheet' }));
    expect(sheet()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Hide the job sheet' }));
    type('cat scope.txt');
    expect(sheet()).toBe(false);
    type(...firstContact.objectives.filter((objective) => objective.phase === 'attack').flatMap((objective) => objective.commands));
    expect(sheet()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(screen.queryByRole('button', { name: /job sheet/ })).toBeNull();
  });

  it('survives a damaged save and speaks Vietnamese', () => {
    sessionStorage.setItem('techverse.hacker-room.hacking.hacker-room.first-contact', '{"events":[{"kind":"line"}]}');
    open(firstContact, vi.fn(), 'vi');
    type('nmap 8.8.8.8');
    expect(screen.getByRole('log').textContent).toContain('phạm vi');
    const views = within(screen.getByRole('group', { name: 'Hướng nhìn' }));
    expect(views.getAllByRole('button').map((button) => button.textContent)).toEqual(['Phòng', 'Terminal', 'Bảng', 'Mạng']);
  });
});
