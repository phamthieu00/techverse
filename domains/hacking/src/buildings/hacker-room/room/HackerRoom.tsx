import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { PracticeRoom, type RoomSetup, type Session } from '@techverse/practice-room';
import type { Job, Phase } from '../jobs/types';
import { hostLight, LIGHT_COLOR, NetworkScreen } from './screens';

const SETUP: RoomSetup<Session, Phase, Job> = {
  storage: 'hacker-room',
  name: L('Hacker Room', 'Phòng Hacker'),
  welcome: L('Paperboat test bench. Everything here is simulated in your browser: nothing you type leaves it. Type help for the commands.', 'Bàn kiểm thử Paperboat. Mọi thứ ở đây được mô phỏng trong trình duyệt: không gì bạn gõ đi ra ngoài. Gõ help để xem các lệnh.'),
  restartAsk: L('Rebuild all three machines and clear the terminal?', 'Dựng lại cả ba máy và xoá terminal?'),
  side: { label: L('Network', 'Mạng'), icon: 'topology', Screen: NetworkScreen },
  rack: (run) =>
    [...run.session.world.hosts.values()].map((host) => {
      const light = hostLight(run, host.id);
      return { id: host.id, name: host.name, light: LIGHT_COLOR[light], alarm: light === 'broken' };
    }),
};

/** One job in the Hacker Room. */
export const HackerRoom = ({ job, ...props }: CustomUnitProps & { job: Job }) => <PracticeRoom setup={SETUP} job={job} {...props} />;
