import { same } from '@techverse/i18n';
import type { StatePanel, TraceStep } from '@techverse/lab-engine';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PacketInspector } from './PacketInspector';

const stepWith = (panel: StatePanel): TraceStep => ({
  kind: 'local',
  nodeId: 'host',
  at: 0,
  duration: 1,
  status: 'info',
  title: same('step'),
  detail: same('detail'),
  state: [panel],
});

describe('PacketInspector state panels', () => {
  it('shows command output verbatim: spacing kept, command not restyled as a column title', () => {
    render(
      <PacketInspector
        step={stepWith({
          id: 'ss',
          title: same('ss'),
          columns: ['$ ss -tlnp'],
          rows: [['State   Recv-Q  Send-Q'], ['LISTEN  0       511']],
        })}
      />,
    );
    const output = document.querySelector('pre');
    expect(output?.textContent).toBe('$ ss -tlnp\nState   Recv-Q  Send-Q\nLISTEN  0       511');
    expect(output?.querySelector('.uppercase')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('keeps real tables as tables', () => {
    render(<PacketInspector step={stepWith({ id: 'nat', title: same('NAT'), columns: ['Inside', 'Outside'], rows: [['10.0.0.2:5000', '203.0.113.7:40001']] })} />);
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Inside', 'Outside']);
    expect(screen.getByRole('cell', { name: '10.0.0.2:5000' })).toBeTruthy();
    expect(document.querySelector('pre')).toBeNull();
  });
});
