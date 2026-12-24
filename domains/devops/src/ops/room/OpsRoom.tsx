import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { PracticeRoom, type RoomSetup, type Session } from '@techverse/practice-room';
import type { OpsJob, OpsPhase } from './job';
import { ClusterScreen, rackOf } from './screens';
import { TEXT } from './text';

const SETUP: RoomSetup<Session, OpsPhase, OpsJob> = {
  storage: 'ops-room',
  name: L('Ops room', 'Phòng vận hành'),
  welcome: L(
    'Bastion of Paperboat. Behind it: seven machines that run Kubernetes, and a shop with customers. All of it is simulated in your browser. Type help for the commands.',
    'Bastion của Paperboat. Phía sau nó: bảy máy chạy Kubernetes, và một shop đang có khách. Tất cả được mô phỏng trong trình duyệt. Gõ help để xem các lệnh.',
  ),
  restartAsk: L('Rebuild the whole cluster and clear the terminal?', 'Dựng lại toàn bộ cluster và xoá terminal?'),
  side: { label: TEXT.cluster, icon: 'topology', Screen: ClusterScreen },
  rack: rackOf,
};

/** One job in front of the production cluster. */
export const OpsRoom = ({ job, ...props }: CustomUnitProps & { job: OpsJob }) => <PracticeRoom setup={SETUP} job={job} {...props} />;
