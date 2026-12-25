import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L, type LocalizedText } from '@techverse/i18n';
import { droppedUploads } from './dropped-uploads';
import { rolloutLab } from './h3-rollout';
import { missedCommands } from './missed-commands';
import { probeScenario } from './probes';
import { amplificationScenario, migrationScenario, streamsScenario } from './quic-scenes';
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
    'networking.udp-outpost.quic-and-http3': theoryUnit({
      en: () => import('./lessons/quic-and-http3.en'),
      vi: () => import('./lessons/quic-and-http3.vi'),
    }),
    'networking.udp-outpost.inside-quic': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three moments that decide whether HTTP/3 is worth having. A packet is lost while three responses are under way. A server with a long certificate chain runs into the limit that protects others from forged addresses. And a phone leaves the Wi-Fi in the middle of an upload.',
        'Ba khoảnh khắc quyết định HTTP/3 có đáng dùng hay không. Một gói bị mất khi ba phản hồi đang trên đường. Một server có chuỗi chứng chỉ dài đụng phải giới hạn vốn để bảo vệ người khác khỏi địa chỉ giả mạo. Và một chiếc điện thoại rời Wi-Fi giữa lúc tải ảnh lên.',
      ),
      scenarios: [
        { id: 'streams', label: L('A loss with three streams', 'Mất gói khi có ba stream'), description: L('Two responses finish at once, one waits. TCP would hold back all three.', 'Hai phản hồi xong ngay, một phải chờ. TCP sẽ giữ lại cả ba.'), build: streamsScenario },
        { id: 'amplification', label: L('A chain that is too long', 'Chuỗi chứng chỉ quá dài'), description: L('The server may send three times what it received, and that is not enough.', 'Server được gửi gấp ba lượng đã nhận, và chừng đó không đủ.'), build: amplificationScenario },
        { id: 'migration', label: L('From Wi-Fi to LTE', 'Từ Wi-Fi sang LTE'), description: L('A new address, a spare connection ID and a path check.', 'Một địa chỉ mới, một connection ID dự phòng và một lần kiểm tra đường.'), build: migrationScenario },
      ],
    },
    'networking.udp-outpost.http3-rollout-lab': { kind: 'lab', lab: rolloutLab },
    'networking.udp-outpost.the-dropped-uploads': { kind: 'challenge', challenge: droppedUploads },
  },
};
