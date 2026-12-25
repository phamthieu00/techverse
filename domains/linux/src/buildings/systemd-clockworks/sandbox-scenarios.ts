import { L, same } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { probes, unitLines, type Sandbox } from './sandbox';
import { LANES, LINKS, NODES, probeStep } from './sandbox-lab';

/**
 * The same break-in against an open and a hardened unit, and a deployment
 * that loses no connection because systemd holds the listening socket.
 */

const OPEN: Sandbox = { user: 'root', protectSystem: 'no', protectHome: false, storage: 'none', port: 'default', filter: 'none' };
const HARD: Sandbox = { user: 'static', protectSystem: 'strict', protectHome: true, storage: 'state', port: 'cap', filter: 'service' };

export function breakInScenario(hardened: boolean): Trace {
  const box = hardened ? HARD : OPEN;
  const t = traceBuilder({ id: `linux-break-in-${hardened ? 'hardened' : 'open'}`, title: hardened ? L('The same bug, in a sandbox', 'Cùng một lỗi, trong sandbox') : L('One bug, the whole host', 'Một lỗi, mất cả máy'), nodes: NODES, links: LINKS, lanes: LANES });
  t.phase(L('An ordinary day', 'Một ngày bình thường'));
  t.hop('systemd', 'service', { title: L('The service starts', 'Service khởi động'), detail: hardened ? L('Before the program runs, systemd gives it a private view of the file system, one capability and a list of allowed system calls.', 'Trước khi chương trình chạy, systemd cho nó một góc nhìn riêng về filesystem, một capability và một danh sách system call được phép.') : L('No User=, no protection: the program runs as root with every capability, because that is the default of a system service.', 'Không có User=, không có bảo vệ: chương trình chạy bằng root với mọi capability, vì đó là mặc định của một system service.'), state: [{ id: 'unit', nodeId: 'systemd', title: same('systemctl cat invoices'), rows: unitLines(box).map((line) => [line]) }] });
  t.hop('client', 'service', { status: 'success', title: same('GET /invoices/4471.pdf'), detail: L('Seen from outside, the open and the hardened service are the same.', 'Nhìn từ bên ngoài, service để ngỏ và service đã siết chặt giống hệt nhau.') });
  t.hop('service', 'state', { status: 'success', title: L('Invoice 4471 is saved', 'Hoá đơn 4471 được lưu'), detail: hardened ? L('StateDirectory= made this directory writable, and nothing else.', 'StateDirectory= làm cho thư mục này ghi được, và chỉ thư mục này.') : L('Root may write here, as it may write everywhere.', 'Root ghi được ở đây, cũng như ở mọi nơi khác.') });
  t.phase(L('The break-in', 'Vụ đột nhập'));
  t.hop('intruder', 'service', { status: 'error', title: L('A crafted order runs a command', 'Một đơn hàng được chế tác chạy được lệnh'), detail: L('No sandbox prevents this step. The bug is in the program. The question is what comes after it.', 'Không sandbox nào ngăn được bước này. Lỗi nằm trong chương trình. Vấn đề là chuyện gì xảy ra tiếp theo.') });
  const tried = probes(box);
  for (const probe of tried) probeStep(t, probe);
  const reached = tried.filter((probe) => !probe.blockedBy).length;
  t.local('service', { status: hardened ? 'info' : 'error', title: hardened ? L('What the intruder still has', 'Những gì kẻ xâm nhập vẫn còn') : L('The host is lost', 'Máy đã mất'), detail: hardened ? L('The invoices themselves, the memory of the service and the network. A sandbox limits the damage, it does not undo it: IPAddressDeny= and RestrictAddressFamilies= would be the next settings to look at.', 'Chính các hoá đơn, bộ nhớ của service và mạng. Sandbox giới hạn thiệt hại chứ không xoá được nó: IPAddressDeny= và RestrictAddressFamilies= là những thiết lập nên xem tiếp theo.') : L('From here the intruder owns every other service on this machine. Reinstall it.', 'Từ đây kẻ xâm nhập làm chủ mọi service khác trên máy này. Hãy cài lại máy.') });
  return t.build({ ok: reached === 0, code: reached === 0 ? 'contained' : 'host-lost', summary: L(`${reached} of ${tried.length} attempts succeeded.`, `${reached} trên ${tried.length} lần thử thành công.`) }, { reached });
}

// --- Socket activation ---------------------------------------------------------------------------------

const SOCKET_NODES: TraceNode[] = [
  { id: 'client', kind: 'client', label: L('Customer', 'Khách hàng'), position: { x: 0, y: 160 } },
  { id: 'socket', kind: 'service', label: same('invoices.socket'), caption: L('held by systemd, :443', 'do systemd giữ, :443'), position: { x: 260, y: 160 } },
  { id: 'old', kind: 'process', label: L('invoice-web, old', 'invoice-web, bản cũ'), caption: 'PID 2101', position: { x: 520, y: 60 } },
  { id: 'new', kind: 'process', label: L('invoice-web, new', 'invoice-web, bản mới'), caption: 'PID 2388', position: { x: 520, y: 260 } },
];
const SOCKET_LINKS: TraceLink[] = [
  { id: 'client-socket', a: 'client', b: 'socket', label: 'TCP' },
  { id: 'socket-old', a: 'socket', b: 'old', label: 'fd 3' },
  { id: 'socket-new', a: 'socket', b: 'new', label: 'fd 3' },
];

export function socketScenario(): Trace {
  const t = traceBuilder({ id: 'linux-socket-activation', title: L('A restart nobody notices', 'Một lần restart không ai nhận ra'), nodes: SOCKET_NODES, links: SOCKET_LINKS, lanes: ['client', 'socket', 'old', 'new'] });
  let waiting = 0;
  // The socket is never closed, so there is always a listener to queue the connection.
  const refused = 0;
  const queue = (id: string): StatePanel => ({ id, nodeId: 'socket', title: L('Accept queue of :443', 'Accept queue của :443'), rows: [{ label: L('waiting connections', 'kết nối đang chờ'), value: String(waiting) }, { label: L('refused connections', 'kết nối bị từ chối'), value: String(refused) }] });
  t.phase(L('First connection', 'Kết nối đầu tiên'));
  t.local('socket', { title: same('systemctl enable --now invoices.socket'), detail: L('systemd, which is root, opens port 443. The service is not running yet and will never need the right to open it.', 'systemd, vốn là root, mở cổng 443. Service chưa chạy, và sẽ không bao giờ cần quyền mở cổng này.'), state: [{ id: 'unit', nodeId: 'socket', title: same('invoices.socket'), rows: [['[Socket]'], ['ListenStream=443'], ['[Install]'], ['WantedBy=sockets.target']] }] });
  waiting += 1;
  t.hop('client', 'socket', { title: L('A customer connects', 'Một khách hàng kết nối'), detail: L('The kernel completes the handshake and queues the connection.', 'Kernel hoàn tất bắt tay và đưa kết nối vào hàng đợi.'), state: [queue('first')] });
  t.hop('socket', 'old', { title: same('LISTEN_FDS=1'), detail: L('systemd starts invoices.service and passes the listening socket as descriptor 3. The program must support this, for example with sd_listen_fds().', 'systemd khởi động invoices.service và truyền socket lắng nghe dưới dạng descriptor 3. Chương trình phải hỗ trợ việc này, chẳng hạn bằng sd_listen_fds().') });
  waiting = 0;
  t.local('old', { status: 'success', title: same('200 OK'), detail: L('The service calls accept4() on descriptor 3 and answers.', 'Service gọi accept4() trên descriptor 3 rồi trả lời.'), state: [queue('answered')] });
  t.phase(L('Deployment', 'Triển khai bản mới'));
  t.local('old', { title: same('systemctl restart invoices.service'), detail: L('The old process finishes its requests and exits. The socket belongs to the other unit and stays open.', 'Tiến trình cũ hoàn thành các request rồi thoát. Socket thuộc về unit kia nên vẫn mở.') });
  waiting += 3;
  t.hop('client', 'socket', { title: L('Three customers connect during the gap', 'Ba khách hàng kết nối đúng lúc đang trống'), detail: L('Without the socket unit they would get "Connection refused". Here they wait in the queue for a moment.', 'Nếu không có socket unit, họ sẽ nhận "Connection refused". Ở đây họ chờ trong hàng đợi một chút.'), state: [queue('gap')] });
  t.hop('socket', 'new', { wait: 800, title: L('The new version gets the same socket', 'Bản mới nhận đúng socket đó'), detail: L('Same socket, same queue, other process.', 'Cùng socket, cùng hàng đợi, khác tiến trình.') });
  const served = waiting;
  waiting = 0;
  t.local('new', { status: 'success', title: L(`${served} answers, a little late`, `${served} câu trả lời, trễ một chút`), detail: L('The queue is emptied. Its length is limited by Backlog= and net.core.somaxconn, so a long gap can still lose connections.', 'Hàng đợi được xử lý hết. Độ dài của nó bị giới hạn bởi Backlog= và net.core.somaxconn, nên khoảng trống quá dài vẫn có thể làm mất kết nối.'), state: [queue('empty')] });
  return t.build({ ok: refused === 0, code: 'seamless', summary: L('No connection was refused during the restart.', 'Không kết nối nào bị từ chối trong lúc restart.') }, { refused, served });
}
