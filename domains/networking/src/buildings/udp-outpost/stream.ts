import { L } from '@techverse/i18n';
import { traceBuilder, type Packet, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { say } from '../../sim';

/**
 * Ten 20 ms frames of a G.711 (PCMU) voice call over RTP, with the delays a
 * busy Wi-Fi uplink might give them: one frame lost, one overtaken by the
 * next, one held up so long that it arrives after its playout time. The
 * receiver's jitter buffer delays playout by a fixed amount; a real one adapts.
 */

export const FRAME_MS = 20;
export const PLAYOUT_DELAY = 60;
export const FIRST_SEQ = 4711;
const FIRST_TS = 160_000;
const SSRC = '0x5f3a1c2e';

/** One-way delay of each frame in ms; `null` is a frame lost on the way. */
export const DELAYS: (number | null)[] = [42, 45, 40, null, 48, 71, 44, 43, 112, 46];

export type FrameFate = 'played' | 'lost' | 'late';

export interface Frame {
  index: number;
  seq: number;
  timestamp: number;
  sent: number;
  arrived: number | null;
  playAt: number;
  fate: FrameFate;
}

export function playout(delays: (number | null)[] = DELAYS, delay: number = PLAYOUT_DELAY): Frame[] {
  const first = delays[0] ?? 0;
  return delays.map((oneWay, index) => {
    const sent = index * FRAME_MS;
    const arrived = oneWay === null ? null : sent + oneWay;
    // Playout is scheduled from the first frame's arrival: frame i plays at first + delay + 20·i.
    const playAt = first + delay + index * FRAME_MS;
    const fate: FrameFate = arrived === null ? 'lost' : arrived <= playAt ? 'played' : 'late';
    return { index, seq: FIRST_SEQ + index, timestamp: FIRST_TS + index * 160, sent, arrived, playAt, fate };
  });
}

const NODES: TraceNode[] = [
  { id: 'caller', kind: 'client', label: L('Softphone', 'Softphone'), caption: '10.0.0.15:16384', position: { x: 0, y: 150 } },
  { id: 'internet', kind: 'internet', label: L('Wi-Fi and internet', 'Wi-Fi và Internet'), caption: '40–110 ms', position: { x: 260, y: 150 } },
  { id: 'callee', kind: 'client', label: L('Desk phone', 'Điện thoại bàn'), caption: '198.51.100.30:20000', position: { x: 520, y: 150 } },
];
const LINKS: TraceLink[] = [
  { id: 'caller-internet', a: 'caller', b: 'internet' },
  { id: 'internet-callee', a: 'internet', b: 'callee' },
];

function rtp(frame: Frame): Packet {
  return {
    id: `rtp-${frame.seq}`,
    summary: `10.0.0.15.16384 > 198.51.100.30.20000: UDP, length 172 · RTP PT=0 seq=${frame.seq} ts=${frame.timestamp}`,
    tone: 'udp',
    layers: [
      { name: 'UDP', fields: [{ name: 'Source port', value: '16384' }, { name: 'Destination port', value: '20000' }, { name: 'Length', value: '180' }] },
      {
        name: 'RTP',
        summary: `seq ${frame.seq}`,
        fields: [
          { name: 'Version', value: '2' },
          { name: 'Payload type', value: '0 (PCMU, 8 kHz)' },
          { name: 'Sequence number', value: String(frame.seq), note: L('Goes up by one per packet. A gap means loss; a smaller number than the last one means reordering.', 'Tăng một đơn vị mỗi gói. Một khoảng trống nghĩa là mất gói; một số nhỏ hơn số trước nghĩa là đảo thứ tự.') },
          { name: 'Timestamp', value: String(frame.timestamp), note: L('Counts audio samples: 160 per 20 ms at 8 kHz. It says when to play the frame, independent of when it arrived.', 'Đếm số mẫu âm thanh: 160 mẫu mỗi 20 ms ở 8 kHz. Nó cho biết khi nào phát frame, không phụ thuộc lúc gói tới.') },
          { name: 'SSRC', value: SSRC },
        ],
      },
      { name: 'Audio', fields: [{ name: 'Bytes', value: '160 (20 ms of G.711)' }] },
    ],
  };
}

function bufferPanel(frames: Frame[], now: number): StatePanel {
  return {
    id: 'jitter-buffer',
    nodeId: 'callee',
    title: L('Jitter buffer', 'Jitter buffer'),
    columns: ['seq', L('arrived', 'tới lúc'), L('plays at', 'phát lúc'), L('state', 'trạng thái')],
    rows: frames
      .filter((frame) => frame.arrived !== null && frame.arrived <= now)
      .map((frame) => [String(frame.seq), `${frame.arrived} ms`, `${frame.playAt} ms`, frame.playAt <= now ? (frame.fate === 'late' ? L('discarded', 'bị bỏ') : L('played', 'đã phát')) : frame.fate === 'late' ? L('too late', 'quá muộn') : L('waiting', 'đang chờ')]),
  };
}

type Event = { at: number; order: number; kind: 'send' | 'arrive' | 'play'; frame: Frame };

export function jitterScenario(): Trace {
  const frames = playout();
  const t = traceBuilder({ id: 'udp-jitter-buffer', title: L('A voice stream through a jitter buffer', 'Một luồng thoại qua jitter buffer'), nodes: NODES, links: LINKS, lanes: ['caller', 'internet', 'callee'] });
  const events: Event[] = [];
  for (const frame of frames) {
    events.push({ at: frame.sent, order: 0, kind: 'send', frame });
    if (frame.arrived !== null) events.push({ at: frame.arrived, order: 1, kind: 'arrive', frame });
    events.push({ at: frame.playAt, order: 2, kind: 'play', frame });
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order || a.frame.index - b.frame.index);

  t.phase(L('Twenty milliseconds at a time', 'Mỗi lần hai mươi mili giây'));
  let highest = FIRST_SEQ - 1;
  for (const event of events) {
    const { frame } = event;
    const wait = Math.max(0, event.at - t.now);
    if (event.kind === 'send') {
      t.hop('caller', 'internet', {
        title: say('RTP {seq}', 'RTP {seq}', { seq: frame.seq }),
        detail: frame.index === 0
          ? L('Every 20 ms the softphone sends one datagram: 160 bytes of audio behind a 12-byte RTP header with a sequence number and a timestamp. If one is lost, nobody resends it: by the time a retransmission arrived, its moment would be over.', 'Cứ mỗi 20 ms softphone gửi một datagram: 160 byte âm thanh sau một header RTP 12 byte có số thứ tự và timestamp. Nếu một gói mất, không ai gửi lại: khi bản gửi lại tới nơi thì thời điểm của nó đã qua.')
          : say('Frame {n} leaves on schedule at {at} ms.', 'Frame {n} rời đi đúng lịch ở mốc {at} ms.', { n: frame.index + 1, at: frame.sent }),
        packet: rtp(frame),
        wait,
        duration: 1,
        ...(frame.arrived === null ? { status: 'dropped' as const } : {}),
      });
      if (frame.arrived === null) {
        t.local('internet', { title: say('RTP {seq} lost', 'RTP {seq} bị mất', { seq: frame.seq }), detail: L('The Wi-Fi retries at layer 2 give up and the frame is gone.', 'Wi-Fi thử lại ở tầng 2 rồi bỏ cuộc, và frame biến mất.'), status: 'dropped' });
      }
      continue;
    }
    if (event.kind === 'arrive') {
      const reordered = frame.seq < highest;
      const gap = frame.seq > highest + 1;
      highest = Math.max(highest, frame.seq);
      t.hop('internet', 'callee', {
        title: say('RTP {seq} arrives', 'RTP {seq} tới', { seq: frame.seq }),
        detail: reordered
          ? say('Sequence {seq} after {highest}: overtaken on the way, {delay} ms in transit. The buffer slots it back in by sequence number.', 'Số thứ tự {seq} tới sau {highest}: bị vượt trên đường, {delay} ms trên đường truyền. Buffer xếp nó lại đúng chỗ theo số thứ tự.', { seq: frame.seq, highest, delay: (frame.arrived ?? 0) - frame.sent })
          : gap
            ? say('Sequence jumps to {seq}: something before it is missing. The buffer keeps the slot open in case it is only late.', 'Số thứ tự nhảy lên {seq}: có gói trước đó bị thiếu. Buffer giữ chỗ trống phòng khi nó chỉ đến muộn.', { seq: frame.seq })
            : say('{delay} ms in transit.', '{delay} ms trên đường truyền.', { delay: (frame.arrived ?? 0) - frame.sent }),
        packet: rtp(frame),
        wait,
        duration: 1,
        state: [bufferPanel(frames, event.at)],
      });
      continue;
    }
    const detail =
      frame.fate === 'played'
        ? say('Frame {seq} plays at {at} ms.', 'Frame {seq} được phát ở mốc {at} ms.', { seq: frame.seq, at: frame.playAt })
        : frame.fate === 'lost'
          ? say('Frame {seq} never came. The decoder fills its 20 ms by stretching the previous frame (packet loss concealment); the listener hears a short smear, not silence.', 'Frame {seq} không bao giờ tới. Bộ giải mã lấp 20 ms của nó bằng cách kéo dãn frame trước (packet loss concealment); người nghe thấy một đoạn nhoè ngắn chứ không phải khoảng lặng.', { seq: frame.seq })
          : say('Frame {seq} is due now and is not here: it is treated as lost and concealed. When it shows up at {arrived} ms it is thrown away, because playing it now would push every later frame back.', 'Frame {seq} đến hạn phát mà chưa có: nó bị coi như mất và được che lấp. Khi nó xuất hiện ở mốc {arrived} ms nó bị vứt bỏ, vì phát nó lúc đó sẽ đẩy lùi mọi frame sau.', { seq: frame.seq, arrived: frame.arrived ?? 0 });
    t.local('callee', {
      title: frame.fate === 'played' ? say('Play {seq}', 'Phát {seq}', { seq: frame.seq }) : say('Conceal {seq}', 'Che lấp {seq}', { seq: frame.seq }),
      detail: frame.index === 0 ? say('Playout starts {delay} ms after the first frame arrived: that delay is the jitter buffer. Frame {seq} plays.', 'Việc phát bắt đầu {delay} ms sau khi frame đầu tiên tới: khoảng trễ đó chính là jitter buffer. Frame {seq} được phát.', { delay: PLAYOUT_DELAY, seq: frame.seq }) : detail,
      wait,
      status: frame.fate === 'played' ? 'success' : 'error',
      state: [bufferPanel(frames, event.at)],
    });
  }
  const lost = frames.filter((frame) => frame.fate === 'lost').length;
  const late = frames.filter((frame) => frame.fate === 'late').length;
  // Overtaken by a later frame, yet still in time to be played.
  const reordered = frames.filter((frame, index) => frame.fate === 'played' && frames.slice(index + 1).some((other) => other.arrived !== null && other.arrived < (frame.arrived ?? 0))).length;
  t.phase(L('The receiver report', 'Báo cáo phía nhận'));
  t.local('callee', {
    title: L('What RTCP would report', 'Điều RTCP sẽ báo cáo'),
    detail: say('{played} of {n} frames played, {lost} lost on the network, {late} arrived too late, {reordered} overtaken but still in time. A deeper buffer would have saved the late one at the cost of {extra} ms more mouth-to-ear delay.', '{played}/{n} frame được phát, {lost} mất trên mạng, {late} tới quá muộn, {reordered} bị vượt nhưng vẫn kịp. Một buffer sâu hơn sẽ cứu được frame muộn, đổi lại thêm {extra} ms độ trễ từ miệng tới tai.', {
      played: frames.length - lost - late,
      n: frames.length,
      lost,
      late,
      reordered,
      extra: Math.max(0, ...frames.map((frame) => (frame.arrived ?? 0) - frame.playAt)),
    }),
    wait: 1,
    status: 'success',
    state: [{ id: 'summary', nodeId: 'callee', title: L('Stream statistics', 'Thống kê luồng'), columns: ['', L('value', 'giá trị')], rows: [[L('frames sent', 'frame đã gửi'), String(frames.length)], [L('lost', 'bị mất'), String(lost)], [L('late (discarded)', 'tới muộn (bị bỏ)'), String(late)], [L('reordered', 'đảo thứ tự'), String(reordered)], [L('playout delay', 'độ trễ phát'), `${PLAYOUT_DELAY} ms`]] }],
  });
  return t.build(
    { ok: lost + late < frames.length / 2, code: 'played', summary: say('{played} of {n} frames played; {gaps} gaps concealed. Lost and late are the same thing to a real-time stream.', '{played}/{n} frame được phát; {gaps} khoảng trống được che lấp. Với luồng thời gian thực, mất và muộn là như nhau.', { played: frames.length - lost - late, n: frames.length, gaps: lost + late }) },
    { lost, late, reordered },
  );
}
