import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomUnitProps, UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider } from '@techverse/i18n';
import type { ComponentType } from 'react';
import { content } from './index';
import { fastButWrong, firstModel, fitTheModel, outOfMemory, productionServer, slowAndIdle } from './jobs';
import { building } from './meta';
import type { GpuJob } from './room/job';

const JOBS: GpuJob[] = [firstModel, fitTheModel, productionServer, outOfMemory, slowAndIdle, fastButWrong];

/** Opens a unit the way the site does: the component comes from the content of the building, the title from its meta. */
function open(id: string, locale: 'en' | 'vi' = 'en') {
  const unit = building.units.find((entry: UnitMeta) => entry.id === `ai.gpu-hall.${id}`);
  const entry = content.units[`ai.gpu-hall.${id}`];
  if (!unit || entry?.kind !== 'custom') throw new Error(`${id} is not a custom unit`);
  const Unit: ComponentType<CustomUnitProps> = entry.component;
  const onComplete = vi.fn();
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <Unit unit={unit} reducedMotion onComplete={onComplete} />
    </LocaleProvider>,
  );
  return onComplete;
}

function type(...lines: string[]) {
  for (const text of lines) {
    const line = screen.getByRole('textbox');
    fireEvent.change(line, { target: { value: text } });
    fireEvent.keyDown(line, { key: 'Enter' });
  }
}
const log = () => screen.getByRole('log').textContent ?? '';

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

it('has a job behind every custom unit', () => {
  const custom = building.units.filter((unit) => content.units[unit.id]?.kind === 'custom').map((unit) => unit.id);
  expect(custom).toEqual(expect.arrayContaining(JOBS.map((job) => `ai.gpu-hall.${job.id}`)));
  expect(custom).toHaveLength(JOBS.length);
});

describe.each(JOBS.map((job) => [job.id, job] as const))('%s', (id, job) => {
  it('is completed by its own commands, once, and stays completed', () => {
    const onComplete = open(id);
    type(...job.objectives.flatMap((objective) => objective.commands));
    expect(onComplete).toHaveBeenCalledTimes(1);
    type('nvidia-smi');
    expect(onComplete).toHaveBeenCalledTimes(1);
    cleanup();
    expect(open(id)).not.toHaveBeenCalled();
    expect(log()).toContain('nvidia-smi');
  });

  it('speaks Vietnamese, while the programs keep their own words', () => {
    open(id, 'vi');
    expect(document.body.textContent).toContain(job.objectives[0].text.vi);
    expect(within(screen.getByRole('group', { name: 'Hướng nhìn' })).getAllByRole('button').length).toBeGreaterThan(2);
    expect(screen.getByRole('img', { name: /Màn hình của gpu-1\. GPU 0: đang dùng \d+,\d trên 22,2 GiB/ })).toBeDefined();
    type('nvidia-smi');
    expect(log()).toMatch(/22731 ?MiB/);
  });
});

describe('the screen beside the terminal', () => {
  it('follows the machine: empty, starting, ready, and stopped again', () => {
    open('first-model');
    const shows = (name: RegExp) => expect(screen.getByRole('img', { name })).toBeDefined();
    shows(/GPU 0: 0\.0 of 22\.2 GiB in use, utilisation 0%.*No model is loaded\./);
    type('hf download sampan/Sampan-1.7B-Instruct', 'vllm serve sampan/Sampan-1.7B-Instruct > serve.log 2>&1 &');
    shows(/starting/);
    type('sleep 30');
    shows(/GPU 0: 21\.\d of 22\.2 GiB in use.*0 running, 0 waiting, cache 0%/);
    type('kill %1', 'sleep 5');
    shows(/GPU 0: 0\.0 of 22\.2 GiB/);
  });

  it('says how much of a model the CPU computes, also in words', () => {
    open('slow-and-idle', 'vi');
    expect(screen.getByText(/\d+% trên CPU/)).toBeDefined();
    expect(screen.getByRole('img', { name: /GPU 1: đang dùng 21,\d trên 22,2 GiB/ })).toBeDefined();
  });

  it('takes a unit file that is pasted as several lines', () => {
    open('production-server');
    fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { getData: () => "cat > x.service <<'EOF'\n[Service]\nExecStart=/usr/bin/true\nEOF\ncat x.service\n" } });
    expect(log()).toContain('ExecStart=/usr/bin/true');
  });
});
