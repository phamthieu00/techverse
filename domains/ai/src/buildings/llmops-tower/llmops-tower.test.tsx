import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, type Locale } from '@techverse/i18n';
import { RunawayBill } from './bill/RunawayBill';
import { GatewayConsole } from './console/GatewayConsole';
import { DriftWatch } from './drift/DriftWatch';
import { lesson as tables } from './lessons/mlops-for-tables.vi';
import { lesson as inside } from './lessons/seeing-inside.vi';
import { lesson as gateway } from './lessons/the-ai-gateway.vi';
import { lesson as costs } from './lessons/what-an-answer-costs.vi';
import { building } from './meta';
import { normalRequest, providerOutage, wrongHit } from './trace/scenarios';

const unit = (slug: string): UnitMeta => {
  const found = building.units.find((entry) => entry.id.endsWith(`.${slug}`));
  if (!found) throw new Error(slug);
  return found;
};

function show(Component: React.ComponentType<CustomUnitProps>, slug: string, locale: Locale = 'en', reducedMotion = true) {
  const onComplete = vi.fn();
  const view = render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Component unit={unit(slug)} reducedMotion={reducedMotion} onComplete={onComplete} />
    </LocaleProvider>,
  );
  return { onComplete, ...view };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const slide = (name: string | RegExp, value: number) => fireEvent.change(screen.getByRole('slider', { name }), { target: { value: String(value) } });
const pick = (name: string | RegExp, value: string) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });

/** Frames only when the test asks for them. */
function frames() {
  let next: FrameRequestCallback | null = null;
  let time = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    next = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    next = null;
  });
  return (count: number, step = 100) =>
    act(() => {
      for (let i = 0; i < count; i++) next?.((time += step));
    });
}

/**
 * True for a number in the English form: 13.5, 0.05, $1,234 or 6,601. Version numbers such as 0.1.0 are left alone.
 * A comma before three digits is right only after a 0, as in 0,058; 4.000 is four thousand in Vietnamese.
 */
const looksEnglish = (text: string) => /(^|[^\d.])(0\.\d+|\d+\.(\d{1,2}|\d{4,}))(?!\d|\.\d)/.test(text) || /(^|[^\d,])[1-9]\d{0,2},\d{3}(?![\d,])/.test(text);

/** Everything on the page that is read, or read aloud, and holds such a number. */
function englishNumbers(root: HTMLElement): string[] {
  const texts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('code, pre')) texts.push(walker.currentNode.textContent ?? '');
  for (const element of root.querySelectorAll('*')) for (const name of ['aria-label', 'aria-valuetext', 'title']) texts.push(element.getAttribute(name) ?? '');
  return texts.filter(looksEnglish);
}

/** All texts inside a value; `keep` leaves out parts that are the same in every language. */
function textsIn(value: unknown, keep: (part: object) => boolean): string[] {
  if (typeof value === 'string') return [value.replace(/`[^`]*`/g, '')];
  if (typeof value !== 'object' || value === null || !keep(value)) return [];
  return Object.values(value).flatMap((part) => textsIn(part, keep));
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('the gateway console', () => {
  it('speaks both languages', () => {
    const { unmount } = show(GatewayConsole, 'gateway-console', 'vi');
    expect(button('Chạy đêm nay')).toBeTruthy();
    expect(screen.queryByText('Run the night')).toBeNull();
    unmount();
    show(GatewayConsole, 'gateway-console');
    expect(button('Run the night')).toBeTruthy();
  });

  it('runs live traffic, and an incident can be caused', () => {
    const forward = frames();
    show(GatewayConsole, 'gateway-console', 'en', false);
    press('Practice');
    forward(60);
    expect(screen.getByText('No incident at the moment.')).toBeTruthy();
    press('North hangs');
    forward(2);
    expect(screen.getByText('Provider North accepts requests and never answers them.')).toBeTruthy();
    expect(button('North hangs').getAttribute('aria-pressed')).toBe('true');
    press('Pause');
    expect(button('Go on')).toBeTruthy();
  });

  it('is finished by hand', () => {
    const { onComplete } = show(GatewayConsole, 'gateway-console');
    press('The whole night at once');
    expect(onComplete).not.toHaveBeenCalled();
    while (screen.queryAllByRole('button', { name: 'Hint' }).length > 0) fireEvent.click(screen.getAllByRole('button', { name: 'Hint' })[0]);
    expect(onComplete).not.toHaveBeenCalled();
    // The button beside the cost goal sets a policy that holds in every respect.
    const cost = screen.getByText(/The night costs at most/).closest('li')!;
    fireEvent.click(within(cost).getByRole('button', { name: 'Do this step for me' }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText('met').length).toBeGreaterThan(6);
  });
});

describe('Vietnamese numbers', () => {
  it('tells the two forms apart', () => {
    const { container } = render(<p title="0.05">{['13.5 lần', '$1,234', '6,601', '4.000 đơn', '13,5 lần', '$243.000', '0,058', '02:03:07'].map((text) => <span key={text}>{text}</span>)}</p>);
    expect(englishNumbers(container)).toEqual(['13.5 lần', '$1,234', '6,601', '0.05']);
  });

  it('stand in the lessons, outside their code blocks', () => {
    for (const lesson of [gateway, costs, inside, tables]) expect(textsIn(lesson, (part) => !('type' in part && part.type === 'code')).filter(looksEnglish)).toEqual([]);
  });

  it('stand in the traces', () => {
    for (const trace of [normalRequest(), providerOutage(), wrongHit()]) {
      const said: string[] = [];
      JSON.stringify(trace, (key, value) => (key === 'vi' && typeof value === 'string' && said.push(value), value));
      expect(said.length).toBeGreaterThan(20);
      expect(said.filter(looksEnglish)).toEqual([]);
    }
  });

  it('stand in the gateway console', () => {
    const { container } = show(GatewayConsole, 'gateway-console', 'vi');
    expect(englishNumbers(container)).toEqual([]);
    press('Ngữ nghĩa');
    slide('Độ tương đồng tối thiểu', 0.85);
    press('Chạy cả đêm ngay lập tức');
    expect(screen.getAllByText('chưa đạt').length).toBeGreaterThan(0);
    for (const tab of ['Chi phí', 'Chờ đợi', 'Mất']) {
      press(tab);
      expect(englishNumbers(container)).toEqual([]);
    }
  });

  it('stand in the drift watch', () => {
    const { container } = show(DriftWatch, 'drift-watch', 'vi');
    slide('Reo khi bắt được ít gian lận hơn', 10);
    while (screen.queryByText('Điều thật sự đã xảy ra') === null) {
      expect(englishNumbers(container)).toEqual([]);
      if (button('Một tuần').disabled) press(/^Không có gì sai/);
      else press('Một tuần');
    }
    for (const column of ['amount', 'age', 'distance', 'device', 'score']) {
      pick('Cột', column);
      expect(englishNumbers(container)).toEqual([]);
    }
    for (const tab of ['PSI', 'Bắt được', 'Chi phí']) {
      press(tab);
      expect(englishNumbers(container)).toEqual([]);
    }
  });

  it('stand in the runaway bill', () => {
    const { container } = show(RunawayBill, 'the-runaway-bill', 'vi');
    for (const group of ['service', 'model', 'status', 'attempt', 'part']) {
      pick('Gom theo', group);
      expect(englishNumbers(container)).toEqual([]);
    }
    press('Trace');
    for (const order of ['usual', 'slowest', 'lost', 'dearest']) {
      pick('Hiển thị', order);
      fireEvent.click(screen.getAllByRole('button', { name: /^(Gateway: lần thử|Tuyến dự phòng)/ })[0]);
      expect(englishNumbers(container)).toEqual([]);
    }
    press('Trong ngày');
    for (const metric of ['cost', 'tasks', 'perTask', 'spare', 'lost', 'tokens']) {
      pick('Chỉ số', metric);
      expect(englishNumbers(container)).toEqual([]);
    }
    press('Triển khai và chạy ngày kế tiếp');
    expect(screen.getByText(/không trụ được/)).toBeTruthy();
    expect(englishNumbers(container)).toEqual([]);
  });
});

describe('the drift watch', () => {
  it('speaks both languages', () => {
    const { unmount } = show(DriftWatch, 'drift-watch', 'vi');
    expect(button('Chạy tới khi có chuông')).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Reo khi PSI vượt' })).toBeTruthy();
    unmount();
    show(DriftWatch, 'drift-watch');
    expect(button('Run until something rings')).toBeTruthy();
  });

  it('runs by itself until an alarm stops the clock', () => {
    const forward = frames();
    show(DriftWatch, 'drift-watch');
    slide('Ring when a PSI is above', 0.2);
    press('Run until something rings');
    forward(120);
    expect(screen.getByText(/Week 6: time has stopped/)).toBeTruthy();
    expect(button('One week').disabled).toBe(true);
    expect(screen.getByText(/New Year sale/)).toBeTruthy();
  });

  it('is finished by reading the evidence and deciding', () => {
    const { onComplete } = show(DriftWatch, 'drift-watch');
    const weekly = () => {
      while (!button('One week').disabled) press('One week');
    };
    slide('Ring when a PSI is above', 0.2);
    slide('Ring when fewer frauds are caught', 10);
    weekly();
    press('Nothing is wrong, carry on');
    weekly();
    // The column that rings is on show: only the orders from the app have no account age.
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Column' }).value).toBe('age');
    const app = within(screen.getByRole('row', { name: /^App/ })).getAllByRole('cell').at(-1);
    expect(Number.parseFloat(app?.textContent ?? '')).toBeGreaterThan(30);
    press(/Have the pipeline checked/);
    expect(screen.getByText('A field was missing. Repaired from week 13 on.')).toBeTruthy();
    weekly();
    expect(screen.getByText(/Week 18: time has stopped/)).toBeTruthy();
    slide('Weeks of data', 1);
    fireEvent.click(screen.getByRole('checkbox', { name: /Leave out the weeks/ }));
    press(/Train a new model/);
    expect(onComplete).not.toHaveBeenCalled();
    weekly();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(screen.getByText('What was really going on')).toBeTruthy();
  });

  it('tells who repairs a healthy pipeline', () => {
    show(DriftWatch, 'drift-watch');
    press('One week');
    press(/Have the pipeline checked/);
    expect(screen.getByText('The data team found nothing wrong.')).toBeTruthy();
    press('Back to week 1');
    expect(screen.queryByText('The data team found nothing wrong.')).toBeNull();
  });
});

describe('the runaway bill', () => {
  it('speaks both languages', () => {
    const { unmount } = show(RunawayBill, 'the-runaway-bill', 'vi');
    expect(button('Triển khai và chạy ngày kế tiếp')).toBeTruthy();
    expect(screen.getByText('Danh sách thay đổi')).toBeTruthy();
    unmount();
    show(RunawayBill, 'the-runaway-bill');
    expect(screen.getByText('List of changes')).toBeTruthy();
  });

  it('lets the learner find both causes', () => {
    show(RunawayBill, 'the-runaway-bill');
    pick('Group by', 'status');
    expect(screen.getByText('timeout, billed')).toBeTruthy();
    press('Traces');
    pick('Show', 'dearest');
    expect(screen.getByText(/The same answer was paid for 27 times/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /^Gateway: attempt 1, timeout, billed, 8\.0 s/ })[0]);
    expect(screen.getByText(/The provider did not notice, finished the answer and billed it/)).toBeTruthy();
    press('Over the day');
    pick('Measure', 'spare');
    expect(screen.getByRole('img', { name: /% of chat calls on the spare provider, hour by hour\. Highest value: 100/ })).toBeTruthy();
  });

  it('answers a wrong repair with reasons and takes points', () => {
    const { onComplete } = show(RunawayBill, 'the-runaway-bill');
    pick('Daily cap', '150');
    press('Deploy and run the next day');
    expect(screen.getByText(/The cap stopped the bill, and everything else with it/)).toBeTruthy();
    expect(screen.getByText('Score 80')).toBeTruthy();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('is solved by repairing the causes', () => {
    const { onComplete } = show(RunawayBill, 'the-runaway-bill');
    pick(/^Exception for contract-reader/, '45');
    pick(/^Tries again after a failure/, '0');
    pick(/^Library tries again/, '0');
    pick(/^Returns from the spare route/, 'probe');
    press('Deploy and run the next day');
    expect(screen.getByText('The day held. Every goal is met.')).toBeTruthy();
    expect(onComplete).toHaveBeenCalledWith({ score: 100, hintsUsed: 0, attempts: 1 });
  });
});
