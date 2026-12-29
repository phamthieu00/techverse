import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { L, LocaleProvider } from '@techverse/i18n';
import { firstLogin } from '../jobs/basics';
import { branchTunnel, twoProviders } from '../jobs/routing';
import type { ConsoleJob } from '../jobs/types';
import { Room } from './Room';

const unit = (id: string): UnitMeta => ({ id: `networking.console-hall.${id}`, kind: 'lab', title: L('Unit', 'Bài'), summary: L('s', 't'), minutes: 10 });

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

function open(job: ConsoleJob, { onComplete = vi.fn(), locale = 'en' as 'en' | 'vi' } = {}) {
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Room job={job} unit={unit(job.id)} reducedMotion={false} onComplete={onComplete} />
    </LocaleProvider>,
  );
  return onComplete;
}

const line = () => screen.getByRole<HTMLInputElement>('textbox', { name: /^Command line of/ });
const log = () => screen.getByRole('log');
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const type = (...lines: string[]) => {
  for (const text of lines) {
    fireEvent.change(line(), { target: { value: text } });
    fireEvent.keyDown(line(), { key: 'Enter' });
  }
};
const tab = (name: string) => fireEvent.click(within(screen.getByRole('group', { name: 'Consoles' })).getByRole('button', { name }));
const ticked = () => screen.queryAllByText('(done)', { exact: false }).length;

describe('a console', () => {
  it('takes lines, shows what the device says, and changes its prompt', () => {
    open(firstLogin);
    expect(log().textContent).toContain('Cisco IOS XE');
    type('enable', 'configure terminal', 'hostname SW-A');
    expect(log().textContent).toContain('(config)#hostname SW-A');
    expect(screen.getByText('SW-A(config)#')).toBeDefined();
    expect(line().value).toBe('');
  });

  it('answers a question mark at once and leaves the line as it was', () => {
    open(firstLogin);
    type('enable');
    fireEvent.change(line(), { target: { value: 'show ' } });
    fireEvent.change(line(), { target: { value: 'show ?' } });
    expect(line().value).toBe('show ');
    expect(log().textContent).toContain('running-config');
  });

  it('finishes words, repeats lines, and lets the keyboard out when nothing is typed', () => {
    open(firstLogin);
    type('enable');
    fireEvent.change(line(), { target: { value: 'conf' } });
    expect(fireEvent.keyDown(line(), { key: 'Tab' })).toBe(false);
    expect(line().value.trim()).toBe('configure');
    fireEvent.change(line(), { target: { value: '' } });
    expect(fireEvent.keyDown(line(), { key: 'Tab' })).toBe(true);
    fireEvent.keyDown(line(), { key: 'ArrowUp' });
    expect(line().value).toBe('enable');
    fireEvent.keyDown(line(), { key: 'ArrowDown' });
    expect(line().value).toBe('');
  });

  it('takes a whole configuration from the clipboard, line by line', () => {
    open(firstLogin);
    fireEvent.paste(line(), { clipboardData: { getData: () => 'enable\r\nconfigure terminal\r\nhostname PASTED\r\nend' } });
    expect(screen.getByText('PASTED(config)#')).toBeDefined();
    expect(line().value).toBe('end');
  });

  it('leaves configuration mode with Ctrl+Z, but only where there is something to leave', () => {
    open(firstLogin);
    type('enable');
    expect(fireEvent.keyDown(line(), { key: 'z', ctrlKey: true })).toBe(true);
    type('configure terminal');
    expect(fireEvent.keyDown(line(), { key: 'z', ctrlKey: true })).toBe(false);
    expect(log().textContent).toContain('(config)#end');
  });

  it('keeps what was typed on one device while the learner looks at another', () => {
    open(firstLogin);
    fireEvent.change(line(), { target: { value: 'half a li' } });
    tab('HUAWEI');
    expect(line().value).toBe('');
    type('system-view');
    expect(log().textContent).toContain('system-view');
    tab('CISCO');
    expect(line().value).toBe('half a li');
    expect(log().textContent).not.toContain('system-view');
  });
});

describe('the room', () => {
  it('opens a console from the drawing, by mouse and by keyboard', () => {
    open(branchTunnel);
    fireEvent.click(button(/^BRANCH, MikroTik/));
    expect(line().getAttribute('aria-label')).toBe('Command line of BRANCH');
    fireEvent.keyDown(button(/^BRANCH-PC, 10\.2\.0\.50/), { key: 'Enter' });
    type('ipconfig');
    expect(log().textContent).toContain('10.2.0.50');
  });

  it('says why a device of somebody else stays closed', () => {
    open(branchTunnel);
    fireEvent.click(button(/^ISP, Cisco/));
    expect(screen.getByText(/belongs to the provider/)).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('shows at once what a pulled cable does, and that a job ran well before counts it', () => {
    open(twoProviders);
    expect(screen.getByText('4 of 4 connections as they should be')).toBeDefined();
    fireEvent.click(button('Cables and power'));
    fireEvent.click(button('Pull out: R1 Gi0/0/0 to ISPA Gi0/0/0'));
    expect(screen.queryByText('4 of 4 connections as they should be')).toBeNull();
    expect(screen.getByText(/^Broken on the way/)).toBeDefined();
    fireEvent.click(button('Plug in: R1 Gi0/0/0 to ISPA Gi0/0/0'));
    expect(screen.getByText('4 of 4 connections as they should be')).toBeDefined();
  });

  it('switches a device off and on, and what was not saved is gone', () => {
    open(firstLogin);
    type('enable', 'configure terminal', 'hostname GONE', 'end');
    fireEvent.click(button('Cables and power'));
    fireEvent.click(button('Switch off CISCO'));
    expect(screen.getByText('CISCO is switched off. The screen stays dark.')).toBeDefined();
    fireEvent.click(screen.getAllByRole('button', { name: 'Switch on CISCO' })[0]);
    expect(screen.queryByText('GONE#')).toBeNull();
    expect(log().textContent).toContain('power on');
  });

  it('opens the phrase book in the language of the console', () => {
    open(firstLogin);
    tab('JUNIPER');
    fireEvent.click(button('Phrase book'));
    expect(button('Juniper').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('show configuration | display set')).toBeDefined();
    fireEvent.click(button('Huawei'));
    expect(screen.getByText('display current-configuration')).toBeDefined();
  });

  it('does a step for the learner, ticks it, survives a reload, and reports the end once', () => {
    const onComplete = open(firstLogin);
    for (let step = 0; step < firstLogin.objectives.length; step += 1) {
      fireEvent.click(button('Give me a hint'));
      fireEvent.click(button('Do this step for me'));
      if (step === 1) {
        expect(ticked()).toBe(2);
        cleanup();
        open(firstLogin, { onComplete });
        expect(ticked()).toBe(2);
      }
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ score: 100 }));
  });

  it('starts over with everything as it was', () => {
    open(firstLogin);
    type('enable', 'configure terminal', 'hostname OTHER');
    fireEvent.click(button('Start over'));
    fireEvent.click(button('Yes, start over'));
    expect(log().textContent).not.toContain('OTHER');
    expect(line().value).toBe('');
  });

  it('speaks Vietnamese everywhere around the consoles', () => {
    open(branchTunnel, { locale: 'vi' });
    expect(screen.getByRole('heading', { name: 'Sơ đồ mạng' })).toBeDefined();
    fireEvent.click(button('Kiểm tra'));
    expect(screen.getByText('Trụ sở mở được website')).toBeDefined();
    fireEvent.click(button('Sổ tay lệnh'));
    expect(screen.getByText('Nhìn quanh')).toBeDefined();
  });
});
