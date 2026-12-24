import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { missedCommands } from './missed-commands';
import { probeScenario } from './probes';
import { retryLab, retryScenario } from './retry';
import { jitterScenario } from './stream';

const SCENARIO_TEXT: Record<'probe' | 'retry' | 'jitter', { label: LocalizedText; description: LocalizedText }> = {
  probe: { label: L('Open, closed or filtered', 'Mở, đóng hay bị lọc'), description: L('Four UDP probes: one reply, one ICMP port unreachable, two silences.', 'Bốn gói dò UDP: một phản hồi, một ICMP port unreachable, hai lần im lặng.') },
  retry: { label: L('Retry and deduplicate', 'Gửi lại và khử trùng lặp'), description: L('A lost request and a lost reply, and still one row in the ledger.', 'Mất một yêu cầu và một phản hồi, mà ledger vẫn chỉ có một dòng.') },
  jitter: { label: L('Jitter buffer', 'Jitter buffer'), description: L('A voice stream with a lost, an overtaken and a late frame.', 'Một luồng thoại với một frame mất, một frame bị vượt và một frame tới muộn.') },
};

export const content: BuildingContent = {
  units: {
    'networking.udp-outpost.udp-datagrams': theoryUnit({
      en: () => import('./lessons/udp-datagrams.en'),
      vi: () => import('./lessons/udp-datagrams.vi'),
    }),
    'networking.udp-outpost.datagram-journeys': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three journeys with no connection behind them. First a UDP port scan, where only a reply or an ICMP port unreachable gives a definite answer. Then a kiosk that gets its sale recorded exactly once although a request and a reply are lost. Finally a voice stream, where a jitter buffer copes with loss, reordering and a frame that comes too late.',
        'Ba hành trình không có kết nối nào phía sau. Đầu tiên là một lần quét cổng UDP, nơi chỉ có phản hồi hoặc ICMP port unreachable mới cho câu trả lời dứt khoát. Sau đó là một kiosk được ghi nhận giao dịch đúng một lần dù mất một yêu cầu và một phản hồi. Cuối cùng là một luồng thoại, nơi jitter buffer xoay xở với mất gói, đảo thứ tự và một frame tới quá muộn.',
      ),
      scenarios: [
        { id: 'probe', ...SCENARIO_TEXT.probe, build: probeScenario },
        { id: 'retry', ...SCENARIO_TEXT.retry, build: retryScenario },
        { id: 'jitter', ...SCENARIO_TEXT.jitter, build: jitterScenario },
      ],
    },
    'networking.udp-outpost.retry-storm-lab': { kind: 'lab', lab: retryLab },
    'networking.udp-outpost.the-missed-commands': { kind: 'challenge', challenge: missedCommands },
  },
};
