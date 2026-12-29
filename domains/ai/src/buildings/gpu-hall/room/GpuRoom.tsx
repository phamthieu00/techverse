import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { PracticeRoom, type RoomSetup, type Session } from '@techverse/practice-room';
import type { GpuJob, GpuPhase } from './job';
import { GpuScreen, rackOf } from './screens';
import { TEXT } from './text';

const SETUP: RoomSetup<Session, GpuPhase, GpuJob> = {
  storage: 'gpu-hall',
  name: L('GPU room', 'Phòng GPU'),
  welcome: L(
    'gpu-1, a machine of Paperboat with real work to do. The cards, the servers and the models are simulated in your browser, and the models are invented. Type help for the commands.',
    'gpu-1, một máy của Paperboat đang có việc thật để làm. Card, server và mô hình đều được mô phỏng trong trình duyệt, và tên các mô hình là tự đặt ra. Gõ help để xem các lệnh.',
  ),
  restartAsk: L('Set the machine back to the start and clear the terminal?', 'Đưa máy về trạng thái ban đầu và xoá terminal?'),
  side: { label: TEXT.cards, icon: 'layers', Screen: GpuScreen },
  rack: rackOf,
};

/** One job in front of the GPU machine. */
export const GpuRoom = ({ job, ...props }: CustomUnitProps & { job: GpuJob }) => <PracticeRoom setup={SETUP} job={job} {...props} />;
