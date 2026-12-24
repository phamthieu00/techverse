import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitMeta } from '@techverse/domain-contracts';
import { LocaleProvider, L } from '@techverse/i18n';
import { clusterTour, dockerContainers } from '../../buildings/ops-bench/labs';
import type { OpsJob } from './job';
import { OpsRoom } from './OpsRoom';

const unit = (job: OpsJob): UnitMeta => ({ id: `devops.ops-bench.${job.id}`, kind: job.scored ? 'challenge' : 'lab', title: L('Lab', 'Bài'), summary: L('s', 't'), minutes: 20 });

function open(job: OpsJob, onComplete = vi.fn(), locale: 'en' | 'vi' = 'en') {
  render(
    <LocaleProvider locale={locale} onLocaleChange={() => {}}>
      <OpsRoom job={job} unit={unit(job)} reducedMotion onComplete={onComplete} />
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
const log = () => screen.getByRole('log').textContent ?? '';

beforeEach(() => sessionStorage.clear());
afterEach(cleanup);

describe('the ops room', () => {
  it('runs kubectl, ticks the checklist and shows the cluster on the second screen', () => {
    open(clusterTour);
    type('kubectl get nodes -o wide');
    expect(log()).toContain('worker-4');
    const items = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(items.filter((text) => text.includes('(done)'))).toHaveLength(1);
    expect(screen.getByRole('img', { name: /Dashboard: 100% good answers, 7 of 7 nodes ready, 0 alerts firing/ })).toBeDefined();
    type('ssh worker-1', 'sudo systemctl stop kubelet', 'exit', 'sleep 90');
    expect(screen.getByRole('img', { name: /6 of 7 nodes ready/ })).toBeDefined();
  });

  it('completes a lab once, and keeps it after leaving the page', () => {
    const onComplete = open(dockerContainers);
    type(...dockerContainers.objectives.flatMap((objective) => objective.commands));
    expect(onComplete).toHaveBeenCalledTimes(1);
    cleanup();
    const again = open(dockerContainers);
    expect(log()).toContain('docker');
    expect(again).not.toHaveBeenCalled();
  });

  it('takes a manifest that is pasted as several lines', () => {
    open(clusterTour);
    fireEvent.paste(line(), { clipboardData: { getData: () => "cat > cm.yaml <<'EOF'\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: pasted\nEOF\nkubectl apply -f cm.yaml\n" } });
    expect(log()).toContain('configmap/pasted created');
  });

  it('speaks Vietnamese, while the programs keep their own words', () => {
    open(clusterTour, vi.fn(), 'vi');
    const views = within(screen.getByRole('group', { name: 'Hướng nhìn' }));
    expect(views.getAllByRole('button').map((button) => button.textContent)).toEqual(['Phòng', 'Terminal', 'Bảng', 'Cluster']);
    type('kubectl get pod nope', 'help');
    expect(log()).toContain('Error from server (NotFound)');
    expect(log()).toContain('Phát hành và cấu hình');
  });
});
